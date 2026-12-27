// SPDX-License-Identifier: AGPL-3.0-only
// A ideia do nó solto, ligado só por ferramentas do PipeWire, vem do Openlive,
// helper/internal/audio/capture.go (https://github.com/henriquefps/openlive).

package audio

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

// Capture grava os sons aprovados e entrega em PCM. Se algo falhar, entrega nada: nunca troca para
// o som geral do sistema.
type Capture struct {
	log      *slog.Logger
	node     string
	onChange func(Sound)

	pcm, feed *os.File
	// open deixa o som passar. Fecha na hora se aparecer uma ligação que ninguém aprovou.
	open atomic.Bool

	mu    sync.Mutex
	rules Rules
	last  Sound

	cancel context.CancelFunc
	wg     sync.WaitGroup
	poke   chan struct{}
}

// StartCapture começa a ouvir os sons que rules aprova. onChange recebe cada mudança na lista.
func StartCapture(rules Rules, log *slog.Logger, onChange func(Sound)) (*Capture, error) {
	for _, tool := range []string{"pw-record", "pw-link", "pw-dump"} {
		if _, err := exec.LookPath(tool); err != nil {
			return nil, fmt.Errorf("som: falta a ferramenta %s do PipeWire: %w", tool, err)
		}
	}
	r, w, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	if rules.Procs == nil {
		rules.Procs = System{}
	}
	ctx, cancel := context.WithCancel(context.Background())
	c := &Capture{
		log: log, onChange: onChange, rules: rules, pcm: r, feed: w, cancel: cancel,
		node: fmt.Sprintf("ghostseat-captura-%d", os.Getpid()),
		poke: make(chan struct{}, 1),
	}
	c.wg.Add(1)
	go c.supervise(ctx)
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
	c.wg.Wait()
	_ = c.feed.Close()
	_ = c.pcm.Close()
}

// supervise reabre a captura se ela cair. Enquanto isso, não há som.
func (c *Capture) supervise(ctx context.Context) {
	defer c.wg.Done()
	for wait := time.Second; ; wait = min(wait*2, 15*time.Second) {
		started := time.Now()
		err := c.run(ctx)
		c.open.Store(false)
		if ctx.Err() != nil {
			return
		}
		c.log.Warn("som: a captura parou; a transmissão segue sem som", "err", err)
		c.report(Sound{})
		if time.Since(started) > time.Minute {
			wait = time.Second
		}
		select {
		case <-time.After(wait):
		case <-ctx.Done():
			return
		}
	}
}

func tool(ctx context.Context, name string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Cancel = func() error { return cmd.Process.Signal(os.Interrupt) }
	cmd.WaitDelay = 2 * time.Second
	// As ferramentas são do sistema e usam as bibliotecas dele, mesmo quando o motor usa as que vieram
	// no instalador.
	cmd.Env = slices.DeleteFunc(os.Environ(), func(v string) bool { return strings.HasPrefix(v, "LD_LIBRARY_PATH=") })
	// Se o motor morrer, as ferramentas morrem junto e nada fica gravando.
	cmd.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGKILL}
	return cmd
}

// run mantém o nó de captura e a leitura do grafo. Se qualquer um dos dois cair, os dois param: sem
// ver o grafo não dá para garantir o que está ligado.
func (c *Capture) run(parent context.Context) error {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()

	rec := tool(ctx, "pw-record", "--raw", "--rate", strconv.Itoa(SampleRate), "--channels", strconv.Itoa(Channels),
		"--format", "s16", "--latency", "10ms",
		"-P", fmt.Sprintf(`{ node.name=%s node.description="Ghostseat" node.autoconnect=false node.dont-reconnect=true }`, c.node), "-")
	sound, err := rec.StdoutPipe()
	if err != nil {
		return err
	}
	mon := tool(ctx, "pw-dump", "--monitor", "--no-colors")
	dump, err := mon.StdoutPipe()
	if err != nil {
		return err
	}
	if err := rec.Start(); err != nil {
		return fmt.Errorf("pw-record: %w", err)
	}
	if err := mon.Start(); err != nil {
		cancel()
		_ = rec.Wait()
		return fmt.Errorf("pw-dump: %w", err)
	}

	errs := make(chan error, 2)
	go func() { errs <- fmt.Errorf("pw-record parou: %w", cmp.Or(c.copySound(sound), io.EOF)) }()

	graph := NewGraph()
	var graphMu sync.Mutex
	dirty := make(chan struct{}, 1)
	go func() {
		errs <- fmt.Errorf("pw-dump parou: %w", graph.Read(dump, &graphMu, func() {
			select {
			case dirty <- struct{}{}:
			default:
			}
		}))
	}()

	defer func() {
		cancel()
		_ = rec.Wait()
		_ = mon.Wait()
	}()
	ready := time.NewTimer(5 * time.Second)
	defer ready.Stop()
	found := false
	for {
		select {
		case <-dirty:
			// Um programa que abre cria nó e portas em seguida: espera o conjunto.
			time.Sleep(15 * time.Millisecond)
		case <-c.poke:
		case err := <-errs:
			return err
		case <-ready.C:
			if !found {
				return errors.New("o nó de captura não apareceu")
			}
			continue
		case <-ctx.Done():
			return ctx.Err()
		}
		graphMu.Lock()
		ok, p, s := c.look(graph)
		graphMu.Unlock()
		if !ok {
			c.open.Store(false)
			continue
		}
		found = true
		c.open.Store(len(p.remove) == 0)
		if err := c.link(ctx, p); err != nil {
			c.log.Warn("som: ligar", "err", err)
		}
		c.report(s)
	}
}

// look julga cada som do grafo e diz o que ligar e desligar.
func (c *Capture) look(g *Graph) (bool, plan, Sound) {
	me, ok := g.nodeByName(c.node)
	if !ok || len(g.PortsOf(me.ID, false)) == 0 {
		return false, plan{}, Sound{}
	}
	c.mu.Lock()
	rules := c.rules
	c.mu.Unlock()
	recording := g.ofClass(classRecord)
	playing := g.ofClass(classPlayback)
	slices.SortFunc(playing, func(a, b Node) int { return cmp.Compare(a.Serial, b.Serial) })
	s := Sound{OK: true, In: []App{}, Out: []App{}}
	var allowed []Node
	for _, n := range playing {
		reason := rules.Judge(n, recording)
		app := App{Name: cmp.Or(n.AppName, n.Binary, n.Name), Reason: reason}
		list := &s.Out
		if reason == Allowed {
			allowed = append(allowed, n)
			list = &s.In
		}
		if !slices.Contains(*list, app) {
			*list = append(*list, app)
		}
	}
	return true, g.planCapture(me.ID, allowed), s
}

func (c *Capture) link(ctx context.Context, p plan) error {
	id := func(v uint32) string { return strconv.FormatUint(uint64(v), 10) }
	var errs []error
	for _, l := range p.remove {
		if out, err := tool(ctx, "pw-link", "-d", id(l.ID)).CombinedOutput(); err != nil {
			errs = append(errs, fmt.Errorf("desligar %d: %w %s", l.ID, err, bytes.TrimSpace(out)))
		}
	}
	for _, l := range p.create {
		out, err := tool(ctx, "pw-link", id(l.Out), id(l.In)).CombinedOutput()
		if err != nil && !strings.Contains(string(out), "File exists") {
			errs = append(errs, fmt.Errorf("ligar %d em %d: %w %s", l.Out, l.In, err, bytes.TrimSpace(out)))
		}
	}
	return errors.Join(errs...)
}

// copySound passa o som adiante enquanto estiver liberado. Fechado, o que chega é descartado.
func (c *Capture) copySound(r io.Reader) error {
	buf := make([]byte, SampleRate/100*Channels*2)
	for {
		n, err := io.ReadFull(r, buf)
		if err != nil {
			return err
		}
		if !c.open.Load() {
			continue
		}
		if _, err := c.feed.Write(buf[:n]); err != nil {
			return err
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
