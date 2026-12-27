// SPDX-License-Identifier: AGPL-3.0-only

package audio

import (
	"cmp"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"slices"
	"sync"
	"time"
)

// lookEvery é o intervalo entre duas leituras dos programas. Um Discord aberto como filho de um
// programa capturado leva segundos até fazer som: a leitura seguinte já o tira.
const lookEvery = 400 * time.Millisecond

// Capture ouve cada programa aprovado em separado e mistura. O Windows só sabe excluir um programa
// por captura, e aqui é preciso excluir pelo menos dois: o Discord e o próprio Ghostseat.
type Capture struct {
	log      *slog.Logger
	onChange func(Sound)

	pcm, feed *os.File

	mu     sync.Mutex
	rules  Rules
	last   Sound
	voices map[int]*source

	cancel context.CancelFunc
	wg     sync.WaitGroup
	poke   chan struct{}
}

// source é a captura de um programa.
type source struct {
	voice
	stop chan struct{}
	name string
	// failed é quando a captura falhou. Tenta de novo depois de um tempo.
	failed time.Time
	ended  bool
}

// StartCapture começa a ouvir os sons que rules aprova. onChange recebe cada mudança na lista.
func StartCapture(rules Rules, log *slog.Logger, onChange func(Sound)) (*Capture, error) {
	if err := procActivateAsync.Find(); err != nil {
		return nil, fmt.Errorf("este Windows não captura o som por programa: %w", err)
	}
	if _, err := sessions(dataFlowRender); err != nil {
		return nil, err
	}
	r, w, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	c := &Capture{log: log, onChange: onChange, rules: rules, pcm: r, feed: w, voices: map[int]*source{}, cancel: cancel, poke: make(chan struct{}, 1)}
	c.wg.Add(2)
	go c.watch(ctx)
	go c.mix(ctx)
	return c, nil
}

// PCM é de onde sai o som.
func (c *Capture) PCM() *os.File { return c.pcm }

// SetAllowCalls muda a escolha da pessoa sobre o navegador em chamada.
func (c *Capture) SetAllowCalls(on bool) {
	c.mu.Lock()
	c.rules.AllowCalls = on
	c.mu.Unlock()
	select {
	case c.poke <- struct{}{}:
	default:
	}
}

// Stop encerra a captura.
func (c *Capture) Stop() {
	c.cancel()
	_ = c.pcm.Close()
	c.wg.Wait()
	_ = c.feed.Close()
}

// watch acompanha os programas que abrem e fecham.
func (c *Capture) watch(ctx context.Context) {
	defer c.wg.Done()
	tick := time.NewTicker(lookEvery)
	defer tick.Stop()
	for {
		wanted, sound, err := c.look()
		if err != nil {
			// Sem ver os programas, não dá para garantir nada: cala tudo.
			c.log.Warn("som: não deu para ler os programas; seguindo sem som", "err", err)
			wanted, sound = nil, Sound{}
		}
		c.apply(ctx, wanted)
		c.report(sound)
		select {
		case <-tick.C:
		case <-c.poke:
		case <-ctx.Done():
			c.apply(ctx, nil)
			return
		}
	}
}

// look julga os programas com som agora. Devolve os que devem ser capturados, por processo.
func (c *Capture) look() (map[int]string, Sound, error) {
	procs, err := NewSnapshot()
	if err != nil {
		return nil, Sound{}, err
	}
	playing, err := sessions(dataFlowRender)
	if err != nil {
		return nil, Sound{}, err
	}
	// Sem microfone nenhum no computador, a lista de quem grava é vazia, não um erro.
	recording, _ := sessions(dataFlowCapture)
	wanted, sound := decide(c.currentRules(procs), nodes(procs, playing, classPlayback), nodes(procs, recording, classRecord))
	return wanted, sound, nil
}

func (c *Capture) currentRules(p Procs) Rules {
	c.mu.Lock()
	defer c.mu.Unlock()
	r := c.rules
	r.Procs = p
	return r
}

func nodes(ps *Snapshot, list []session, class string) []Node {
	byPID := map[int]*Node{}
	var out []*Node
	for _, s := range list {
		if n := byPID[s.pid]; n != nil {
			n.Running = n.Running || s.active
			continue
		}
		name := ""
		if p, ok := ps.Get(s.pid); ok {
			name = p.Exe
		}
		n := &Node{ID: uint32(s.pid), PID: s.pid, Name: name, Binary: name, MediaClass: class, Running: s.active}
		byPID[s.pid] = n
		out = append(out, n)
	}
	flat := make([]Node, len(out))
	for i, n := range out {
		flat[i] = *n
	}
	return flat
}

// decide escolhe os processos a capturar. Como a captura de um processo já traz os filhos, um filho de
// outro escolhido não entra de novo: o som dele sairia dobrado.
func decide(r Rules, playing, recording []Node) (map[int]string, Sound) {
	s := Sound{OK: true, In: []App{}, Out: []App{}}
	var allowed []Node
	for _, n := range playing {
		reason := r.JudgeTree(n, recording)
		if reason == Allowed {
			allowed = append(allowed, n)
		}
		// Programas com a sessão aberta e em silêncio não aparecem na lista para a pessoa.
		if !n.Running {
			continue
		}
		app := App{Name: cmp.Or(n.AppName, n.Binary, "?"), Reason: reason}
		list := &s.Out
		if reason == Allowed {
			list = &s.In
		}
		if !slices.Contains(*list, app) {
			*list = append(*list, app)
		}
	}
	slices.SortFunc(s.In, func(a, b App) int { return cmp.Compare(a.Name, b.Name) })
	slices.SortFunc(s.Out, func(a, b App) int { return cmp.Compare(a.Name, b.Name) })
	wanted := map[int]string{}
	for _, n := range allowed {
		if !slices.ContainsFunc(allowed, func(o Node) bool { return o.PID != n.PID && descends(r.Procs, n.PID, o.PID) }) {
			wanted[n.PID] = n.Binary
		}
	}
	return wanted, s
}

// retryAfter é quanto esperar para tentar de novo um programa cuja captura falhou.
const retryAfter = 5 * time.Second

func (c *Capture) apply(ctx context.Context, wanted map[int]string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for pid, s := range c.voices {
		_, keep := wanted[pid]
		if keep && !(s.ended && time.Since(s.failed) > retryAfter) {
			continue
		}
		if !s.ended {
			close(s.stop)
			c.log.Info("som: saiu", "programa", s.name)
		}
		delete(c.voices, pid)
	}
	if ctx.Err() != nil {
		return
	}
	for pid, name := range wanted {
		if c.voices[pid] != nil {
			continue
		}
		s := &source{stop: make(chan struct{}), name: name}
		c.voices[pid] = s
		c.wg.Add(1)
		go func() {
			defer c.wg.Done()
			err := captureProcess(pid, s.stop, func() { c.log.Info("som: entrou", "programa", name) }, s.push)
			if err == nil {
				return
			}
			c.log.Warn("som: a captura de um programa falhou", "programa", name, "err", err)
			c.mu.Lock()
			s.ended, s.failed = true, time.Now()
			c.mu.Unlock()
		}()
	}
}

// mix junta os programas a cada 10 ms, no relógio do computador. Sem ninguém tocando, sai silêncio.
func (c *Capture) mix(ctx context.Context) {
	defer c.wg.Done()
	sum := make([]int32, frameLen)
	out := make([]int16, frameLen)
	raw := make([]byte, frameLen*2)
	start := time.Now()
	for n := 0; ; n++ {
		at := time.Duration(n) * 10 * time.Millisecond
		if late := time.Since(start) - at; late > time.Second {
			// O computador dormiu ou travou: segue do agora, sem correr atrás.
			start = start.Add(late)
		}
		if d := time.Until(start.Add(at)); d > 0 {
			select {
			case <-time.After(d):
			case <-ctx.Done():
				return
			}
		}
		if ctx.Err() != nil {
			return
		}
		clear(sum)
		c.mu.Lock()
		for _, s := range c.voices {
			s.addTo(sum)
		}
		c.mu.Unlock()
		clip(sum, out)
		for i, v := range out {
			binary.LittleEndian.PutUint16(raw[i*2:], uint16(v))
		}
		if _, err := c.feed.Write(raw); err != nil {
			if !errors.Is(err, os.ErrClosed) && ctx.Err() == nil {
				c.log.Warn("som: a mistura parou", "err", err)
			}
			return
		}
	}
}

func (c *Capture) report(s Sound) {
	c.mu.Lock()
	same := c.last.OK == s.OK && slices.Equal(c.last.In, s.In) && slices.Equal(c.last.Out, s.Out)
	c.last = s
	c.mu.Unlock()
	if !same && c.onChange != nil {
		c.onChange(s)
	}
}
