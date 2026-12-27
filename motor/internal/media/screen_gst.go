// SPDX-License-Identifier: AGPL-3.0-only
// Adaptado do Openlive, helper/internal/media/linux_gst.go e gststream_gst.go
// (https://github.com/henriquefps/openlive).

//go:build cgo && (linux || windows)

package media

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/go-gst/go-gst/pkg/gst"
	"github.com/go-gst/go-gst/pkg/gstapp"
	"github.com/go-gst/go-gst/pkg/gstvideo"

	"github.com/wycktor-dev/ghostseat/motor/internal/audio"
)

// origin é de onde vem a imagem: a parte que muda de um sistema para o outro.
type origin interface {
	// size é o tamanho da tela ou janela, em pontos reais.
	size() (w, h int)
	// refresh é a velocidade do monitor em Hz, ou zero.
	refresh() float64
	label() string
	safePreview() bool
	// open descreve uma captura nova (até o proxysink) e devolve o que soltar quando ela parar.
	open(p path, fps int) (desc string, release func(), err error)
	// replaces avisa que esta escolha entra no lugar de old, que vai fechar em seguida.
	replaces(old origin)
	// slower tenta um jeito mais compatível de capturar. Falso quando não há outro.
	slower() bool
	// resizes diz se a captura precisa recomeçar quando a janela muda de tamanho.
	resizes() bool
	// follow acompanha a janela até done fechar.
	follow(done <-chan struct{}, on follower)
	// sound são as regras do som para esta escolha. Falso: não dá para saber de que programa é.
	sound(self int) (audio.Rules, bool)
	close()
}

// follower recebe o que acontece com a janela transmitida.
type follower struct {
	hidden  func(bool)
	resized func()
	ended   func()
}

// vaGap é o menor intervalo entre duas mudanças de taxa na AMD e na Intel do Linux: lá, cada mudança
// gera um quadro completo.
const vaGap = 3 * time.Second

// drainWait é quanto esperar o codificador terminar o que tem na mão antes de fechar.
const drainWait = 2 * time.Second

type gstScreen struct {
	log    *slog.Logger
	opts   ScreenOptions
	from   origin
	picked Layer

	video, audio chan EncodedFrame
	errs         chan error
	done         chan struct{}
	stopOnce     sync.Once

	// soundMu protege o som, que recomeça quando a pessoa troca de tela ou janela.
	soundMu     sync.Mutex
	soundDone   chan struct{}
	audioPipe   gst.Pipeline
	audioDetach []func()
	capture     *audio.Capture

	// swapping deixa passar uma troca de cada vez, de qualidade ou de fonte.
	swapping sync.Mutex
	// mu protege a escolha e a cadeia, que são trocadas no meio da transmissão.
	mu       sync.Mutex
	unfollow chan struct{}
	chain    *chain
	active   [tiers]bool
	info     Info
	hidden   bool

	restartReq  chan restartReason
	restartedAt atomic.Int64
	frames      atomic.Uint64
}

// chain é um codificador montado, com a captura que o alimenta.
type chain struct {
	s        *gstScreen
	how      attempt
	layers   [tiers]Layer
	pipeline gst.Pipeline
	mixerPad gst.Pad
	bridge   gst.Element
	encoders [tiers]gst.Element
	valves   [tiers]gst.Element
	sinks    [tiers]gstapp.AppSink
	gates    [tiers]*bitrateGate
	detach   []func()
	done     chan struct{}
	broken   chan error

	policy     *capturePolicy
	firstFrame chan struct{}
	firstOnce  sync.Once
	// branch é a captura, num pipeline separado do codificador: quando ela emperra, o vídeo segue com
	// a última imagem.
	branch *branch
}

type branch struct {
	pipeline gst.Pipeline
	release  func()
	done     chan struct{}
	detach   func()
}

func startScreen(ctx context.Context, o ScreenOptions) (Screen, error) {
	initGst()
	if len(usable(o)) == 0 {
		return nil, ErrNoEncoder
	}
	from, err := pick(ctx, o)
	if err != nil {
		return nil, err
	}
	s := &gstScreen{
		log: o.Log, opts: o, from: from, picked: o.Quality,
		// O canal de som existe sempre: a pessoa pode trocar para uma fonte com som depois.
		video: make(chan EncodedFrame, 16), audio: make(chan EncodedFrame, 32), errs: make(chan error, 1), done: make(chan struct{}),
		restartReq: make(chan restartReason, 4),
	}
	s.active[Main] = true
	if err := s.assemble(ctx, o.Quality); err != nil {
		_ = s.Stop()
		return nil, err
	}
	if o.Audio {
		s.startSound()
	}
	go s.control()
	s.follow(from)
	return s, nil
}

// follow acompanha a janela escolhida até a transmissão parar ou a escolha mudar.
func (s *gstScreen) follow(from origin) {
	done := make(chan struct{})
	s.mu.Lock()
	s.unfollow = done
	if s.stopped() {
		close(done)
	}
	s.mu.Unlock()
	mine := func(f func()) {
		select {
		case <-done:
		default:
			f()
		}
	}
	go from.follow(done, follower{
		hidden:  func(on bool) { mine(func() { s.setHidden(on) }) },
		resized: func() { mine(func() { s.askRestart(restartResize) }) },
		ended:   func() { mine(func() { s.fail(ErrEnded) }) },
	})
}

// SetSource implementa Screen.
func (s *gstScreen) SetSource(ctx context.Context, c Choice) error {
	s.mu.Lock()
	o := s.opts
	s.mu.Unlock()
	o.Kind, o.Audio, o.AllowCalls = c.Kind, c.Audio, c.AllowCalls
	o.Window, o.Monitor, o.Title = c.Window, c.Monitor, c.Title
	from, err := pick(ctx, o)
	if err != nil {
		return err
	}
	s.swapping.Lock()
	defer s.swapping.Unlock()
	s.mu.Lock()
	old, before := s.chain, s.from
	if old == nil || s.stopped() {
		s.mu.Unlock()
		from.close()
		return errors.New("a transmissão já parou")
	}
	close(s.unfollow)
	s.chain, s.from, s.opts = nil, from, o
	s.mu.Unlock()
	s.stopSound()
	old.close()
	from.replaces(before)
	before.close()
	s.setHidden(false)
	if err := s.reassemble(s.picked); err != nil {
		return err
	}
	if o.Audio {
		s.startSound()
	} else if o.OnSound != nil {
		o.OnSound(audio.Sound{})
	}
	s.follow(from)
	if s.stopped() {
		s.stopSound()
	}
	return nil
}

// reassemble monta a cadeia no meio da transmissão. Se não der, a transmissão acaba.
func (s *gstScreen) reassemble(q Layer) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := s.assemble(ctx, q); err != nil {
		s.fail(err)
		return err
	}
	if !s.stopped() {
		return nil
	}
	s.mu.Lock()
	c := s.chain
	s.chain = nil
	s.mu.Unlock()
	if c != nil {
		c.close()
	}
	return nil
}

func usable(o ScreenOptions) []Encoder {
	var out []Encoder
	for _, e := range AvailableEncoders() {
		if !o.Software || !e.Hardware() {
			out = append(out, e)
		}
	}
	return out
}

// assemble monta a cadeia para uma qualidade. A placa que existe pode recusar abrir (memória cheia,
// sessões demais): tenta o próximo jeito até um funcionar.
func (s *gstScreen) assemble(ctx context.Context, q Layer) error {
	last := error(ErrNoEncoder)
	s.mu.Lock()
	from, o := s.from, s.opts
	s.mu.Unlock()
	w, h := from.size()
	for _, a := range attempts(usable(o), gpuPath, hasElement) {
		layer := q
		if !a.enc.Hardware() {
			// Pelo processador, 720p30 é o que cabe junto de um jogo.
			layer = layer.Limit(Qualities["720p30"])
		}
		if hz := int(from.refresh() + 0.5); hz > 0 && layer.FPS > hz {
			layer.FPS = hz
		}
		layer = layer.Fit(w, h)
		c, err := s.build(a, [tiers]Layer{Main: layer, Low: lowOf(layer)})
		if err == nil {
			if err = c.run(ctx); err == nil {
				s.mu.Lock()
				s.chain = c
				s.info = Info{Width: layer.Width, Height: layer.Height, FPS: layer.FPS, Kbps: layer.Kbps, Audio: o.Audio, Encoder: string(a.enc), Hardware: a.enc.Hardware()}
				for t := range tiers {
					c.valves[t].SetObjectProperty("drop", !s.active[t])
				}
				c.applyHidden(s.hidden)
				s.mu.Unlock()
				s.log.Info("capturando", "tamanho", fmt.Sprintf("%dx%d@%d", layer.Width, layer.Height, layer.FPS), "codificador", a.enc, "caminho", a.path)
				return nil
			}
			c.close()
		}
		if errors.Is(err, ErrEnded) || ctx.Err() != nil || s.stopped() {
			return err
		}
		s.log.Warn("não abriu; tentando o próximo jeito", "codificador", a.enc, "caminho", a.path, "err", err)
		last = err
	}
	return last
}

func (s *gstScreen) build(a attempt, layers [tiers]Layer) (*chain, error) {
	desc, err := encodePipeline(a, layers)
	if err != nil {
		return nil, err
	}
	s.log.Debug("pipeline", "desc", desc)
	p, err := parse(desc)
	if err != nil {
		return nil, err
	}
	c := &chain{s: s, how: a, layers: layers, pipeline: p, done: make(chan struct{}), broken: make(chan error, 1), policy: newCapturePolicy(time.Now()), firstFrame: make(chan struct{})}
	c.bridge = p.GetByName(nameSource)
	c.mixerPad = p.GetByName(nameMixer).GetStaticPad("sink_1")
	if c.bridge == nil || c.mixerPad == nil {
		return nil, errors.New("pipeline incompleto")
	}
	for t := range tiers {
		var ok bool
		if c.sinks[t], ok = p.GetByName(t.sink()).(gstapp.AppSink); !ok {
			return nil, errors.New("pipeline sem saída de vídeo")
		}
		c.encoders[t], c.valves[t] = p.GetByName(t.encoder()), p.GetByName(t.valve())
		if a.enc.va() {
			c.gates[t] = newBitrateGate(vaGap, layers[t].Kbps, func(kbps int) { c.applyBitrate(t, kbps) })
		}
		c.detach = append(c.detach, s.connect(c.sinks[t], t, time.Second/time.Duration(layers[t].FPS), s.video, c.done))
	}
	for _, q := range []string{"capq", "bgq"} {
		c.fixLatency(p.GetByName(q))
	}
	return c, nil
}

// fixLatency corrige o atraso informado através de uma fila que descarta. A fonte preta responde com
// um máximo menor que o mínimo, e o misturador reclamaria a cada quadro.
func (c *chain) fixLatency(queue gst.Element) {
	pad := queue.GetStaticPad("src")
	id := pad.AddProbe(gst.PadProbeTypeQueryUpstream|gst.PadProbeTypePull, func(_ gst.Pad, info *gst.PadProbeInfo) gst.PadProbeReturn {
		q := info.GetQuery()
		if q == nil {
			return gst.PadProbeOK
		}
		if st := q.GetStructure(); st == nil || st.GetName() != "GstQueryLatency" {
			return gst.PadProbeOK
		}
		if live, lo, hi := q.ParseLatency(); hi != gst.ClockTimeNone && hi < lo {
			q.SetLatency(live, lo, gst.ClockTimeNone)
		}
		return gst.PadProbeOK
	})
	c.detach = append(c.detach, func() { pad.RemoveProbe(id) })
}

// connect copia cada quadro pronto para out. Se out encher, espera: assim o que se perde são
// quadros crus antes do codificador, nunca quadros prontos, que fariam falta aos seguintes.
func (s *gstScreen) connect(sink gstapp.AppSink, tier Tier, each time.Duration, out chan<- EncodedFrame, done <-chan struct{}) func() {
	h := sink.ConnectNewSample(func(sink gstapp.AppSink) gst.FlowReturn {
		sample := sink.PullSample()
		if sample == nil {
			return gst.FlowEOS
		}
		buf := sample.GetBuffer()
		if buf == nil {
			return gst.FlowError
		}
		m, ok := buf.Map(gst.MapRead)
		if !ok {
			return gst.FlowError
		}
		f := EncodedFrame{Tier: tier, Data: append([]byte(nil), m.Data()...), Duration: each, Keyframe: !buf.HasFlags(gst.BufferFlagDeltaUnit)}
		m.Unmap()
		if pts := buf.PTS(); pts != gst.ClockTimeNone {
			f.PTS = time.Duration(pts)
		}
		select {
		case out <- f:
		case <-done:
		case <-s.done:
		}
		return gst.FlowOK
	})
	return func() { sink.HandlerDisconnect(h) }
}

// run liga o codificador e a primeira captura, e espera a primeira imagem.
func (c *chain) run(ctx context.Context) error {
	// Um relógio só para tudo: os carimbos da captura valem no codificador desde o primeiro quadro.
	clock := gst.SystemClockObtain()
	c.pipeline.UseClock(clock)
	c.pipeline.SetStartTime(gst.ClockTimeNone)
	c.pipeline.SetBaseTime(clock.GetTime())
	if err := play(c.pipeline); err != nil {
		return err
	}
	go watchBus(c.pipeline, c.done, func(err error) {
		select {
		case c.broken <- err:
		default:
		}
	})
	if err := c.addCapture(); err != nil {
		return err
	}
	for {
		err := c.wait(ctx)
		if !errors.Is(err, ErrStalled) || !c.s.from.slower() {
			return err
		}
		c.s.log.Warn("a captura não entregou imagem; tentando um jeito mais compatível")
		c.replaceCapture(restartTimeout)
	}
}

func (c *chain) wait(ctx context.Context) error {
	t := time.NewTimer(c.policy.frameTimeout)
	defer t.Stop()
	select {
	case <-c.firstFrame:
		return nil
	case err := <-c.broken:
		return err
	case err := <-c.s.errs:
		return err
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return ErrStalled
	}
}

func (c *chain) addCapture() error {
	desc, release, err := c.s.from.open(c.how.path, c.layers[Main].FPS)
	if err != nil {
		return err
	}
	fail := func(err error) error {
		release()
		return err
	}
	p, err := parse(fmt.Sprintf("%s ! proxysink name=%s", desc, nameSink))
	if err != nil {
		return fail(err)
	}
	sink := p.GetByName(nameSink)
	pad := sink.GetStaticPad("sink")
	frames := pad.AddProbe(gst.PadProbeTypeBuffer, func(gst.Pad, *gst.PadProbeInfo) gst.PadProbeReturn {
		c.policy.onFrame(time.Now())
		c.s.frames.Add(1)
		c.firstOnce.Do(func() { close(c.firstFrame) })
		return gst.PadProbeOK
	})
	caps := pad.AddProbe(gst.PadProbeTypeEventDownstream, func(_ gst.Pad, info *gst.PadProbeInfo) gst.PadProbeReturn {
		if w, h, ok := capsSize(info); ok {
			c.onCaps(w, h)
		}
		return gst.PadProbeOK
	})
	b := &branch{pipeline: p, release: release, done: make(chan struct{}), detach: func() {
		pad.RemoveProbe(frames)
		pad.RemoveProbe(caps)
	}}
	c.bridge.SetObjectProperty("proxysink", sink)
	p.UseClock(c.pipeline.GetPipelineClock())
	p.SetStartTime(gst.ClockTimeNone)
	p.SetBaseTime(c.pipeline.GetBaseTime())
	if err := play(p); err != nil {
		b.detach()
		return fail(err)
	}
	go watchBus(p, b.done, func(err error) {
		if sourceEnded(err.Error()) {
			c.s.fail(ErrEnded)
			return
		}
		c.s.log.Warn("erro na captura; recomeçando", "err", err)
		c.s.askRestart(restartTimeout)
	})
	c.branch = b
	return nil
}

func (s *gstScreen) askRestart(r restartReason) {
	select {
	case s.restartReq <- r:
	default:
	}
}

func (c *chain) onCaps(w, h int) {
	reason := c.policy.onCaps(w, h)
	r := FitRect(w, h, c.layers[Main].Width, c.layers[Main].Height)
	for k, v := range map[string]int{"xpos": r.X, "ypos": r.Y, "width": r.W, "height": r.H} {
		c.mixerPad.SetObjectProperty(k, int32(v))
	}
	if reason != restartNone && c.s.from.resizes() {
		c.s.askRestart(reason)
	}
}

// removeCapture para a captura atual. Uma captura emperrada pode travar ao parar: passado o prazo,
// fica para trás em vez de travar a transmissão.
func (c *chain) removeCapture() {
	b := c.branch
	if b == nil {
		return
	}
	c.branch = nil
	close(b.done)
	stopped := make(chan struct{})
	go func() {
		b.pipeline.SetState(gst.StateNull)
		b.detach()
		b.release()
		close(stopped)
	}()
	select {
	case <-stopped:
	case <-time.After(3 * time.Second):
		c.s.log.Warn("a captura antiga não parou em 3 s")
	}
}

func (c *chain) replaceCapture(reason restartReason) {
	if !c.policy.allow(time.Now(), reason) {
		c.s.log.Warn("captura recomeçou vezes demais; esperando", "motivo", reason)
		return
	}
	c.s.restartedAt.Store(time.Now().UnixNano())
	c.s.log.Info("recomeçando a captura", "motivo", reason)
	c.removeCapture()
	if err := c.addCapture(); err != nil {
		c.s.fail(err)
	}
}

// control vigia a captura e o codificador até a transmissão parar.
func (s *gstScreen) control() {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		reason := restartNone
		select {
		case <-s.done:
			return
		case reason = <-s.restartReq:
			// Uma janela sendo arrastada pede várias vezes: junta num recomeço só.
			for more := true; more; {
				select {
				case reason = <-s.restartReq:
				default:
					more = false
				}
			}
			if reason == restartResize && time.Since(time.Unix(0, s.restartedAt.Load())) < 200*time.Millisecond {
				continue
			}
		case <-tick.C:
		}
		s.mu.Lock()
		c := s.chain
		if c == nil || s.stopped() {
			s.mu.Unlock()
			continue
		}
		select {
		case err := <-c.broken:
			s.log.Error("o codificador parou", "err", err)
			s.fail(err)
			s.mu.Unlock()
			return
		default:
		}
		if reason == restartNone {
			var err error
			if reason, err = c.policy.check(time.Now()); err != nil {
				s.fail(err)
				s.mu.Unlock()
				return
			}
		}
		if reason != restartNone {
			c.replaceCapture(reason)
		}
		s.mu.Unlock()
	}
}

// SetQuality troca o codificador por outro, com a mesma captura. Quem assiste recebe um quadro
// completo no tamanho novo e segue na mesma conexão.
func (s *gstScreen) SetQuality(q Layer) error {
	s.swapping.Lock()
	defer s.swapping.Unlock()
	s.mu.Lock()
	old := s.chain
	if old == nil || s.stopped() {
		s.mu.Unlock()
		return errors.New("a transmissão já parou")
	}
	if q == s.picked {
		s.mu.Unlock()
		return nil
	}
	s.picked = q
	s.chain = nil
	s.mu.Unlock()
	old.close()
	return s.reassemble(q)
}

// setHidden mostra preto enquanto a janela está minimizada: o sistema repetiria a última imagem.
func (s *gstScreen) setHidden(on bool) {
	s.mu.Lock()
	same := s.hidden == on
	s.hidden = on
	if s.chain != nil {
		s.chain.applyHidden(on)
	}
	s.mu.Unlock()
	if !same && s.opts.OnHidden != nil {
		s.opts.OnHidden(on)
	}
}

func (c *chain) applyHidden(on bool) {
	alpha := 1.0
	if on {
		alpha = 0
	}
	c.mixerPad.SetObjectProperty("alpha", alpha)
}

// startSound liga o som. Se não der, a transmissão segue muda e a pessoa é avisada.
func (s *gstScreen) startSound() {
	s.mu.Lock()
	from, o := s.from, s.opts
	s.mu.Unlock()
	tell := func(v audio.Sound) {
		if o.OnSound != nil {
			o.OnSound(v)
		}
	}
	s.soundMu.Lock()
	defer s.soundMu.Unlock()
	done := make(chan struct{})
	s.soundDone = done
	if o.Tone {
		tone := toneSource
		if strings.Contains(o.Pattern, "://") {
			tone = "uridecodebin uri=" + o.Pattern + " caps=audio/x-raw ! clocksync"
		}
		p, err := s.openSound(tone, nil)
		s.audioPipe = p
		tell(audio.Sound{OK: err == nil, In: []audio.App{{Name: "bipe de teste"}}})
		return
	}
	rules, ok := from.sound(o.Self)
	if !ok {
		s.log.Warn("som: programa da janela desconhecido; transmitindo sem som")
		tell(audio.Sound{})
		return
	}
	rules.AllowCalls = o.AllowCalls
	capture, err := audio.StartCapture(rules, s.log, tell)
	if err != nil {
		s.log.Warn("som: não começou; transmitindo sem som", "err", err)
		tell(audio.Sound{})
		return
	}
	s.capture = capture
	p, err := s.openSound(soundSource(capture))
	if err != nil {
		s.log.Warn("som: codificador não abriu; transmitindo sem som", "err", err)
		tell(audio.Sound{})
		return
	}
	s.audioPipe = p
	go watchBus(p, done, func(err error) {
		s.log.Warn("som: parou; o vídeo continua", "err", err)
		tell(audio.Sound{})
	})
}

func (s *gstScreen) stopSound() {
	s.soundMu.Lock()
	defer s.soundMu.Unlock()
	if s.soundDone != nil {
		close(s.soundDone)
		s.soundDone = nil
	}
	if s.capture != nil {
		s.capture.Stop()
		s.capture = nil
	}
	if s.audioPipe != nil {
		s.audioPipe.SetState(gst.StateNull)
		s.audioPipe = nil
	}
	for _, f := range s.audioDetach {
		f()
	}
	s.audioDetach = nil
}

// toneSource é um bipe baixo por segundo.
const toneSource = "audiotestsrc is-live=true wave=ticks freq=440 volume=0.15 sine-periods-per-tick=80 tick-interval=1000000000 samplesperbuffer=960"

func (s *gstScreen) openSound(desc string, feed func(gst.Pipeline)) (gst.Pipeline, error) {
	p, err := parse(audioPipeline(desc))
	if err != nil {
		return nil, err
	}
	sink, ok := p.GetByName(nameAudio).(gstapp.AppSink)
	if !ok {
		return nil, errors.New("pipeline sem saída de som")
	}
	s.audioDetach = append(s.audioDetach, s.connect(sink, Main, 20*time.Millisecond, s.audio, s.done))
	if err := play(p); err != nil {
		return nil, err
	}
	if feed != nil {
		go feed(p)
	}
	return p, nil
}

func (s *gstScreen) Info() Info {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.info
}

func (s *gstScreen) Label() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.from.label()
}

func (s *gstScreen) SafePreview() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.from.safePreview()
}

func (s *gstScreen) Video() <-chan EncodedFrame { return s.video }
func (s *gstScreen) Captured() uint64           { return s.frames.Load() }
func (s *gstScreen) Err() <-chan error          { return s.errs }

func (s *gstScreen) Audio() <-chan EncodedFrame { return s.audio }

func (s *gstScreen) SetAllowCalls(on bool) {
	s.mu.Lock()
	s.opts.AllowCalls = on
	s.mu.Unlock()
	s.soundMu.Lock()
	defer s.soundMu.Unlock()
	if s.capture != nil {
		s.capture.SetAllowCalls(on)
	}
}

func (s *gstScreen) Layer(t Tier) Layer {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.chain == nil {
		return Layer{}
	}
	return s.chain.layers[t]
}

func (s *gstScreen) SetActive(t Tier, on bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.active[t] == on {
		return
	}
	s.active[t] = on
	if s.chain != nil {
		s.chain.valves[t].SetObjectProperty("drop", !on)
	}
}

func (s *gstScreen) SetBitrate(t Tier, kbps int) error {
	if kbps <= 0 {
		return errors.New("taxa inválida")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	switch c := s.chain; {
	case c == nil:
		return nil
	case c.gates[t] != nil:
		c.gates[t].set(kbps)
	default:
		c.applyBitrate(t, kbps)
	}
	return nil
}

func (c *chain) applyBitrate(t Tier, kbps int) {
	select {
	case <-c.done:
	default:
		c.encoders[t].SetObjectProperty("bitrate", c.how.enc.bitrateValue(kbps))
	}
}

func (s *gstScreen) RequestKeyframe(t Tier) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.chain == nil {
		return nil // Trocando de qualidade: o primeiro quadro já sai completo.
	}
	if !s.chain.sinks[t].SendEvent(gstvideo.VideoEventNewUpstreamForceKeyUnit(gst.ClockTimeNone, true, 0)) {
		return errors.New("o codificador não aceitou o pedido de quadro completo")
	}
	return nil
}

func (s *gstScreen) fail(err error) {
	select {
	case s.errs <- err:
	default:
	}
}

func (s *gstScreen) stopped() bool {
	select {
	case <-s.done:
		return true
	default:
		return false
	}
}

// close desmonta o codificador e a captura. A escolha da pessoa continua valendo.
func (c *chain) close() {
	c.removeCapture()
	close(c.done)
	for _, g := range c.gates {
		if g != nil {
			g.close()
		}
	}
	c.drain()
	c.pipeline.SetState(gst.StateNull)
	// Soltar os avisos quebra um ciclo entre o Go e o GStreamer que nunca seria liberado, com a
	// memória da placa junto.
	for _, f := range c.detach {
		f()
	}
	c.detach = nil
}

// drain espera o codificador entregar o que já começou. Fechar um NVENC no meio de um quadro derruba
// o programa segundos depois.
func (c *chain) drain() {
	var wg sync.WaitGroup
	for _, e := range c.encoders {
		if pad := e.GetStaticPad("sink"); pad != nil {
			wg.Add(1)
			go func() {
				defer wg.Done()
				pad.SendEvent(gst.NewEventEOS())
			}()
		}
	}
	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(drainWait):
		c.s.log.Warn("o codificador não terminou a tempo")
	}
}

func (s *gstScreen) Stop() error {
	s.stopOnce.Do(func() {
		close(s.done)
		s.stopSound()
		s.mu.Lock()
		c, from := s.chain, s.from
		s.chain = nil
		if s.unfollow != nil {
			select {
			case <-s.unfollow:
			default:
				close(s.unfollow)
			}
		}
		s.mu.Unlock()
		if c != nil {
			c.close()
		}
		from.close()
		// O Go só devolve a memória do GStreamer quando recolhe o lixo, e um motor parado quase não
		// gera lixo: sem isto ela ficaria presa por minutos.
		time.AfterFunc(time.Second, runtime.GC)
	})
	return nil
}
