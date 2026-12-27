// SPDX-License-Identifier: AGPL-3.0-only
// Adaptado do Openlive, helper/internal/media/linux_gst.go e gststream_gst.go
// (https://github.com/henriquefps/openlive).

//go:build linux && cgo

package media

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"os"
	"runtime"
	"sync"
	"sync/atomic"
	"time"

	"github.com/go-gst/go-gst/pkg/gst"
	"github.com/go-gst/go-gst/pkg/gstapp"
	"github.com/go-gst/go-gst/pkg/gstvideo"

	"github.com/wycktor-dev/ghostseat/motor/internal/audio"
	"github.com/wycktor-dev/ghostseat/motor/internal/compositor"
	"github.com/wycktor-dev/ghostseat/motor/internal/portal"
)

// ScreenAvailable diz se este motor captura a tela.
const ScreenAvailable = true

var initOnce sync.Once

func initGst() { initOnce.Do(func() { gst.Init() }) }

func hasElement(name string) bool {
	initGst()
	return gst.ElementFactoryFind(name) != nil
}

// AvailableEncoders lista os codificadores deste computador, na ordem de escolha.
func AvailableEncoders() []Encoder { return Encoders(hasElement) }

// vaGap é o menor intervalo entre duas mudanças de taxa na AMD e na Intel: lá, cada mudança gera um
// quadro completo.
const vaGap = 3 * time.Second

// drainWait é quanto esperar o codificador terminar o que tem na mão antes de fechar.
const drainWait = 2 * time.Second

type linuxScreen struct {
	log   *slog.Logger
	opts  ScreenOptions
	info  Info
	enc   Encoder
	gl    bool
	label string

	video, audio chan EncodedFrame
	errs         chan error
	done         chan struct{}
	stopOnce     sync.Once
	detach       []func()

	pipeline  gst.Pipeline
	audioPipe gst.Pipeline
	encoder   gst.Element
	sink      gstapp.AppSink
	mixerPad  gst.Pad
	bridge    gst.Element
	gate      *bitrateGate

	session  *portal.Session
	kwin     *compositor.KWin
	windowID string
	sound    *audio.Capture

	// branchMu protege a captura, que é trocada enquanto a transmissão segue.
	branchMu    sync.Mutex
	branch      *captureBranch
	spec        captureSpec
	policy      *capturePolicy
	restartReq  chan restartReason
	restartedAt atomic.Int64
	firstFrame  chan struct{}
	firstOnce   sync.Once
	hidden      atomic.Bool
	// unseen: a janela do aplicativo ficou fora da captura.
	unseen bool
}

// captureBranch é uma captura. Fica num pipeline separado do codificador: quando ela emperra, o
// vídeo segue com a última imagem.
type captureBranch struct {
	pipeline gst.Pipeline
	remote   *os.File
	done     chan struct{}
	detach   func()
}

func startScreen(ctx context.Context, o ScreenOptions) (Screen, error) {
	initGst()
	encoders := AvailableEncoders()
	if o.Software {
		for len(encoders) > 0 && encoders[0].Hardware() {
			encoders = encoders[1:]
		}
	}
	if len(encoders) == 0 {
		return nil, ErrNoEncoder
	}
	s := &linuxScreen{
		log: o.Log, opts: o,
		video: make(chan EncodedFrame, 16), errs: make(chan error, 1), done: make(chan struct{}),
		policy: newCapturePolicy(time.Now()), restartReq: make(chan restartReason, 4), firstFrame: make(chan struct{}),
	}
	if o.Audio {
		s.audio = make(chan EncodedFrame, 32)
	}
	ok := false
	defer func() {
		if !ok {
			_ = s.Stop()
		}
	}()

	w, h, window, err := s.pick(ctx)
	if err != nil {
		return nil, err
	}
	layer := o.Quality
	if hz := s.refresh(ctx, window.Output); hz > 0 && float64(layer.FPS) > math.Round(hz) {
		layer.FPS = int(math.Round(hz))
	}
	picked := layer

	// A placa que existe pode recusar abrir (memória cheia, sessões demais): tenta a próxima.
	// Sem aceleração de imagem (uma máquina virtual, por exemplo), refaz pelo processador.
	type attempt struct {
		enc Encoder
		gl  bool
	}
	var attempts []attempt
	for _, e := range encoders {
		if useGL(e, hasElement) {
			attempts = append(attempts, attempt{e, true})
		}
	}
	for _, e := range encoders {
		attempts = append(attempts, attempt{e, false})
	}
	var last error
	for _, a := range attempts {
		s.enc, s.gl = a.enc, a.gl
		layer = picked
		if !a.enc.Hardware() {
			// Pelo processador, 720p30 é o que cabe junto de um jogo.
			layer = layer.Limit(Qualities["720p30"])
		}
		s.spec.fps = layer.FPS
		layer = layer.Fit(w, h)
		if last = s.build(layer); last == nil {
			if last = s.run(ctx); last == nil {
				break
			}
		}
		if errors.Is(last, ErrEnded) || ctx.Err() != nil {
			return nil, last
		}
		s.log.Warn("não abriu; tentando o próximo jeito", "codificador", a.enc, "na placa", a.gl, "err", last)
		s.teardown()
	}
	if last != nil {
		return nil, last
	}
	s.info = Info{Width: layer.Width, Height: layer.Height, FPS: layer.FPS, Kbps: layer.Kbps, Audio: o.Audio, Encoder: string(s.enc), Hardware: s.enc.Hardware()}
	if o.Audio {
		s.startSound(window)
	}
	go s.control()
	ok = true
	s.log.Info("capturando", "tamanho", fmt.Sprintf("%dx%d@%d", layer.Width, layer.Height, layer.FPS), "codificador", s.enc, "na placa", s.gl)
	return s, nil
}

// pick abre a escolha do sistema e descobre o tamanho e, numa janela, de que programa ela é.
func (s *linuxScreen) pick(ctx context.Context) (w, h int, window compositor.Window, err error) {
	if s.opts.Pattern != "" {
		s.label = "teste"
		s.spec = captureSpec{pattern: s.opts.Pattern, width: 1920, height: 1080}
		return 1920, 1080, compositor.Window{PID: os.Getpid()}, nil
	}
	kind := portal.KindMonitor
	if s.opts.Kind == SourceWindow {
		kind = portal.KindWindow
	}
	kctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	s.kwin, err = compositor.WatchKWin(kctx)
	cancel()
	if err != nil {
		// Fora do KDE: funciona, mas sem saber de que programa é a janela.
		s.log.Info("sem consulta ao KWin", "err", err)
		s.kwin = nil
	}
	s.session, err = portal.Open(ctx, portal.Options{Kind: kind})
	if errors.Is(err, portal.ErrCancelled) {
		return 0, 0, window, ErrCancelled
	}
	if err != nil {
		return 0, 0, window, err
	}
	st := s.session.Streams[0]
	s.spec = captureSpec{serial: cmp.Or(st.Serial, uint64(st.NodeID)), fps: s.opts.Quality.FPS, shm: kind == portal.KindWindow}
	w, h = st.Width, st.Height
	if kind == portal.KindWindow || w <= 0 || h <= 0 {
		if w, h, err = s.probe(10 * time.Second); err != nil {
			return 0, 0, window, err
		}
	}
	if s.kwin == nil {
		return w, h, window, nil
	}
	snap := s.kwin.Snapshot()
	if kind == portal.KindMonitor {
		s.unseen = s.kwin.HideFromCapture(s.opts.Self, true)
		if o, found := compositor.MatchOutput(snap.Outputs, st.X, st.Y, st.HasPosition, st.Width, st.Height); found {
			s.label, window.Output = o.Name, o.Name
			// O sistema informa o tamanho já dividido pela escala; a imagem vem em pontos reais.
			if o.Scale > 0 && o.Scale != 1 {
				w, h = int(math.Round(float64(o.Width)*o.Scale)), int(math.Round(float64(o.Height)*o.Scale))
			}
		}
		return w, h, window, nil
	}
	if win, found := compositor.MatchWindow(snap.Windows, w, h, ""); found {
		window, s.windowID, s.label = win, win.ID, win.Caption
	} else if app, found := compositor.MatchApp(snap.Windows, w, h); found {
		window, s.label = app, app.Class
	} else {
		s.log.Warn("não deu para saber de que programa é a janela", "tamanho", fmt.Sprintf("%dx%d", w, h))
	}
	return w, h, window, nil
}

func (s *linuxScreen) refresh(ctx context.Context, output string) float64 {
	if output == "" {
		return 0
	}
	rates, err := compositor.RefreshRates(ctx)
	if err != nil {
		return 0
	}
	return rates[output]
}

// probe lê o tamanho real da janela com uma captura descartável.
func (s *linuxScreen) probe(timeout time.Duration) (int, int, error) {
	remote, err := s.session.OpenPipeWireRemote()
	if err != nil {
		return 0, 0, err
	}
	defer func() { _ = remote.Close() }()
	p, err := parse(fmt.Sprintf("pipewiresrc fd=%d target-object=%d ! video/x-raw,format=BGRx,max-framerate=%d/1 ! fakesink name=sink sync=false", remote.Fd(), s.spec.serial, s.spec.fps))
	if err != nil {
		return 0, 0, err
	}
	defer p.SetState(gst.StateNull)
	got := make(chan [2]int, 1)
	pad := p.GetByName("sink").GetStaticPad("sink")
	id := pad.AddProbe(gst.PadProbeTypeEventDownstream, func(_ gst.Pad, info *gst.PadProbeInfo) gst.PadProbeReturn {
		if w, h, ok := capsSize(info); ok {
			select {
			case got <- [2]int{w, h}:
			default:
			}
		}
		return gst.PadProbeOK
	})
	defer pad.RemoveProbe(id)
	if err := play(p); err != nil {
		return 0, 0, err
	}
	bus := p.GetBus()
	for end := time.Now().Add(timeout); time.Now().Before(end); {
		select {
		case v := <-got:
			return v[0], v[1], nil
		default:
		}
		if msg := bus.TimedPop(gst.ClockTime(50 * time.Millisecond)); msg != nil && msg.Type() == gst.MessageError {
			err := busError(msg)
			if sourceEnded(err.Error()) {
				return 0, 0, ErrEnded
			}
			return 0, 0, err
		}
	}
	return 0, 0, ErrStalled
}

func (s *linuxScreen) build(l Layer) error {
	desc, err := encodePipeline(s.gl, l, s.enc)
	if err != nil {
		return err
	}
	s.log.Debug("pipeline", "desc", desc)
	if s.pipeline, err = parse(desc); err != nil {
		return err
	}
	var ok bool
	if s.sink, ok = s.pipeline.GetByName(nameVideo).(gstapp.AppSink); !ok {
		return errors.New("pipeline sem saída de vídeo")
	}
	s.encoder = s.pipeline.GetByName("enc")
	s.bridge = s.pipeline.GetByName(nameSource)
	s.mixerPad = s.pipeline.GetByName(nameMixer).GetStaticPad("sink_1")
	if s.encoder == nil || s.bridge == nil || s.mixerPad == nil {
		return errors.New("pipeline incompleto")
	}
	if s.enc.va() {
		s.gate = newBitrateGate(vaGap, l.Kbps, s.applyBitrate)
	}
	for _, q := range []string{"capq", "bgq"} {
		s.fixLatency(s.pipeline.GetByName(q))
	}
	s.connect(s.sink, time.Second/time.Duration(l.FPS), s.video)
	s.info.Width, s.info.Height = l.Width, l.Height
	return nil
}

// fixLatency corrige o atraso informado através de uma fila que descarta. A fonte preta responde com
// um máximo menor que o mínimo, e o misturador reclamaria a cada quadro.
func (s *linuxScreen) fixLatency(queue gst.Element) {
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
	s.detach = append(s.detach, func() { pad.RemoveProbe(id) })
}

// connect copia cada quadro pronto para out. Se out encher, espera: assim o que se perde são
// quadros crus antes do codificador, nunca quadros prontos, que fariam falta aos seguintes.
func (s *linuxScreen) connect(sink gstapp.AppSink, each time.Duration, out chan<- EncodedFrame) {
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
		f := EncodedFrame{Data: append([]byte(nil), m.Data()...), Duration: each, Keyframe: !buf.HasFlags(gst.BufferFlagDeltaUnit)}
		m.Unmap()
		if pts := buf.PTS(); pts != gst.ClockTimeNone {
			f.PTS = time.Duration(pts)
		}
		select {
		case out <- f:
		case <-s.done:
		}
		return gst.FlowOK
	})
	s.detach = append(s.detach, func() { sink.HandlerDisconnect(h) })
}

// run liga o codificador e a primeira captura, e espera a primeira imagem.
func (s *linuxScreen) run(ctx context.Context) error {
	// Um relógio só para tudo: os carimbos da captura valem no codificador desde o primeiro quadro.
	clock := gst.SystemClockObtain()
	s.pipeline.UseClock(clock)
	s.pipeline.SetStartTime(gst.ClockTimeNone)
	s.pipeline.SetBaseTime(clock.GetTime())
	if err := play(s.pipeline); err != nil {
		return err
	}
	broken := make(chan error, 1)
	stop := make(chan struct{})
	s.detach = append([]func(){func() { close(stop) }}, s.detach...)
	go watchBus(s.pipeline, stop, func(err error) {
		select {
		case broken <- err:
		default:
		}
		s.fail(err)
	})
	s.branchMu.Lock()
	err := s.addCapture()
	s.branchMu.Unlock()
	if err != nil {
		return err
	}
	wait := func() error {
		t := time.NewTimer(s.policy.frameTimeout)
		defer t.Stop()
		select {
		case <-s.firstFrame:
			return nil
		case err := <-broken:
			// O erro era só desta tentativa.
			select {
			case <-s.errs:
			default:
			}
			return err
		case err := <-s.errs:
			return err
		case <-ctx.Done():
			return ctx.Err()
		case <-t.C:
			return ErrStalled
		}
	}
	err = wait()
	if errors.Is(err, ErrStalled) && s.spec.pattern == "" && !s.spec.shm && s.gl {
		s.log.Warn("a placa não entregou imagem direto; tentando pela memória")
		s.replaceCapture(restartTimeout, func(c *captureSpec) { c.shm = true })
		err = wait()
	}
	return err
}

func (s *linuxScreen) addCapture() error {
	spec := s.spec
	var remote *os.File
	if spec.pattern == "" {
		var err error
		if remote, err = s.session.OpenPipeWireRemote(); err != nil {
			return err
		}
		spec.fd = int(remote.Fd())
	}
	fail := func(err error) error {
		if remote != nil {
			_ = remote.Close()
		}
		return err
	}
	p, err := parse(capturePipeline(s.gl, spec))
	if err != nil {
		return fail(err)
	}
	sink := p.GetByName(nameSink)
	pad := sink.GetStaticPad("sink")
	frames := pad.AddProbe(gst.PadProbeTypeBuffer, func(gst.Pad, *gst.PadProbeInfo) gst.PadProbeReturn {
		s.policy.onFrame(time.Now())
		s.firstOnce.Do(func() { close(s.firstFrame) })
		return gst.PadProbeOK
	})
	caps := pad.AddProbe(gst.PadProbeTypeEventDownstream, func(_ gst.Pad, info *gst.PadProbeInfo) gst.PadProbeReturn {
		if w, h, ok := capsSize(info); ok {
			s.onCaps(w, h)
		}
		return gst.PadProbeOK
	})
	b := &captureBranch{pipeline: p, remote: remote, done: make(chan struct{}), detach: func() {
		pad.RemoveProbe(frames)
		pad.RemoveProbe(caps)
	}}
	s.bridge.SetObjectProperty("proxysink", sink)
	p.UseClock(s.pipeline.GetPipelineClock())
	p.SetStartTime(gst.ClockTimeNone)
	p.SetBaseTime(s.pipeline.GetBaseTime())
	if err := play(p); err != nil {
		b.detach()
		return fail(err)
	}
	go watchBus(p, b.done, func(err error) {
		if sourceEnded(err.Error()) {
			s.fail(ErrEnded)
			return
		}
		s.log.Warn("erro na captura; recomeçando", "err", err)
		s.askRestart(restartTimeout)
	})
	s.branch = b
	return nil
}

func (s *linuxScreen) askRestart(r restartReason) {
	select {
	case s.restartReq <- r:
	default:
	}
}

func (s *linuxScreen) onCaps(w, h int) {
	reason := s.policy.onCaps(w, h)
	r := FitRect(w, h, s.info.Width, s.info.Height)
	for k, v := range map[string]int{"xpos": r.X, "ypos": r.Y, "width": r.W, "height": r.H} {
		s.mixerPad.SetObjectProperty(k, int32(v))
	}
	if reason != restartNone {
		s.askRestart(reason)
	}
}

// removeCapture para a captura atual. Um pipewiresrc emperrado pode travar ao parar: passado o
// prazo, fica para trás em vez de travar a transmissão.
func (s *linuxScreen) removeCapture() {
	b := s.branch
	if b == nil {
		return
	}
	s.branch = nil
	close(b.done)
	stopped := make(chan struct{})
	go func() {
		b.pipeline.SetState(gst.StateNull)
		b.detach()
		if b.remote != nil {
			_ = b.remote.Close()
		}
		close(stopped)
	}()
	select {
	case <-stopped:
	case <-time.After(3 * time.Second):
		s.log.Warn("a captura antiga não parou em 3 s")
	}
}

func (s *linuxScreen) replaceCapture(reason restartReason, changes ...func(*captureSpec)) {
	s.branchMu.Lock()
	defer s.branchMu.Unlock()
	if s.stopped() {
		return
	}
	for _, c := range changes {
		c(&s.spec)
	}
	if !s.policy.allow(time.Now(), reason) {
		s.log.Warn("captura recomeçou vezes demais; esperando", "motivo", reason)
		return
	}
	s.restartedAt.Store(time.Now().UnixNano())
	s.log.Info("recomeçando a captura", "motivo", reason)
	s.removeCapture()
	if err := s.addCapture(); err != nil {
		s.fail(err)
	}
}

// resizeSettle é quanto o tamanho da janela precisa ficar parado antes de recomeçar.
const resizeSettle = 300 * time.Millisecond

// control acompanha a janela (tamanho, minimizada), vigia os quadros e termina com o sistema.
func (s *linuxScreen) control() {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	var updates <-chan compositor.Snapshot
	var winW, winH int
	if s.kwin != nil && s.windowID != "" {
		updates = s.kwin.Updates()
		if w, ok := s.kwin.Snapshot().Window(s.windowID); ok {
			winW, winH = w.ClientW, w.ClientH
			s.setHidden(w.Minimized)
		}
	}
	var closed <-chan struct{}
	if s.session != nil {
		closed = s.session.Closed()
	}
	settle := time.NewTimer(time.Hour)
	settle.Stop()
	defer settle.Stop()
	var resizedAt time.Time
	for {
		select {
		case <-s.done:
			return
		case <-closed:
			s.fail(ErrEnded)
			return
		case r := <-s.restartReq:
			s.replaceCapture(r)
		case <-settle.C:
			if time.Unix(0, s.restartedAt.Load()).Before(resizedAt) {
				s.replaceCapture(restartResize)
			}
		case <-tick.C:
			r, err := s.policy.check(time.Now())
			if err != nil {
				s.fail(err)
				return
			}
			if r != restartNone {
				s.replaceCapture(r)
			}
		case snap := <-updates:
			w, ok := snap.Window(s.windowID)
			if !ok {
				continue
			}
			s.setHidden(w.Minimized)
			if w.ClientW != winW || w.ClientH != winH {
				winW, winH = w.ClientW, w.ClientH
				resizedAt = time.Now()
				settle.Reset(resizeSettle)
			}
		}
	}
}

// setHidden mostra preto enquanto a janela está minimizada: o KDE repetiria a última imagem.
func (s *linuxScreen) setHidden(on bool) {
	if s.hidden.Swap(on) == on {
		return
	}
	alpha := 1.0
	if on {
		alpha = 0
	}
	s.mixerPad.SetObjectProperty("alpha", alpha)
	if s.opts.OnHidden != nil {
		s.opts.OnHidden(on)
	}
}

// startSound liga o som. Se não der, a transmissão segue muda e a pessoa é avisada.
func (s *linuxScreen) startSound(window compositor.Window) {
	tell := func(v audio.Sound) {
		if s.opts.OnSound != nil {
			s.opts.OnSound(v)
		}
	}
	rules := audio.Rules{Procs: audio.System{}, Self: s.opts.Self}
	if s.opts.Kind == SourceWindow {
		if window.PID <= 0 {
			s.log.Warn("som: programa da janela desconhecido; transmitindo sem som")
			tell(audio.Sound{})
			return
		}
		rules.Window = window.PID
	}
	capture, err := audio.StartCapture(rules, s.log, tell)
	if err != nil {
		s.log.Warn("som: não começou; transmitindo sem som", "err", err)
		tell(audio.Sound{})
		return
	}
	s.sound = capture
	p, err := parse(audioPipeline(int(capture.PCM().Fd()), audio.SampleRate, audio.Channels))
	if err == nil {
		s.audioPipe = p
		if sink, ok := p.GetByName(nameAudio).(gstapp.AppSink); ok {
			s.connect(sink, 20*time.Millisecond, s.audio)
			err = play(p)
		} else {
			err = errors.New("pipeline sem saída de som")
		}
	}
	if err != nil {
		s.log.Warn("som: codificador não abriu; transmitindo sem som", "err", err)
		tell(audio.Sound{})
		return
	}
	go watchBus(p, s.done, func(err error) {
		s.log.Warn("som: parou; o vídeo continua", "err", err)
		tell(audio.Sound{})
	})
}

func (s *linuxScreen) Info() Info    { return s.info }
func (s *linuxScreen) Label() string { return s.label }
func (s *linuxScreen) SafePreview() bool {
	return s.opts.Kind == SourceWindow || s.unseen || s.opts.Pattern != ""
}
func (s *linuxScreen) Video() <-chan EncodedFrame { return s.video }
func (s *linuxScreen) Captured() uint64           { return s.policy.count() }
func (s *linuxScreen) Err() <-chan error          { return s.errs }

func (s *linuxScreen) Audio() <-chan EncodedFrame {
	if s.audio == nil {
		return nil
	}
	return s.audio
}

func (s *linuxScreen) SetAllowCalls(on bool) {
	if s.sound != nil {
		s.sound.SetAllowCalls(on)
	}
}

func (s *linuxScreen) SetBitrate(kbps int) error {
	if kbps <= 0 {
		return errors.New("taxa inválida")
	}
	if s.gate != nil {
		s.gate.set(kbps)
	} else {
		s.applyBitrate(kbps)
	}
	return nil
}

func (s *linuxScreen) applyBitrate(kbps int) {
	if !s.stopped() {
		s.encoder.SetObjectProperty("bitrate", s.enc.bitrateValue(kbps))
	}
}

func (s *linuxScreen) RequestKeyframe() error {
	if !s.sink.SendEvent(gstvideo.VideoEventNewUpstreamForceKeyUnit(gst.ClockTimeNone, true, 0)) {
		return errors.New("o codificador não aceitou o pedido de quadro completo")
	}
	return nil
}

func (s *linuxScreen) fail(err error) {
	select {
	case s.errs <- err:
	default:
	}
}

func (s *linuxScreen) stopped() bool {
	select {
	case <-s.done:
		return true
	default:
		return false
	}
}

// teardown desmonta o codificador e a captura. A escolha da pessoa continua valendo.
func (s *linuxScreen) teardown() {
	s.branchMu.Lock()
	s.removeCapture()
	s.branchMu.Unlock()
	if s.gate != nil {
		s.gate.close()
		s.gate = nil
	}
	if s.pipeline != nil {
		s.drain()
		s.pipeline.SetState(gst.StateNull)
	}
	if s.audioPipe != nil {
		s.audioPipe.SetState(gst.StateNull)
	}
	// Soltar os avisos quebra um ciclo entre o Go e o GStreamer que nunca seria liberado, com a
	// memória da placa junto.
	for _, f := range s.detach {
		f()
	}
	s.detach = nil
	s.pipeline, s.audioPipe = nil, nil
	s.policy = newCapturePolicy(time.Now())
	s.firstFrame, s.firstOnce = make(chan struct{}), sync.Once{}
}

// drain espera o codificador entregar o que já começou. Fechar um NVENC no meio de um quadro derruba
// o programa segundos depois.
func (s *linuxScreen) drain() {
	if s.encoder == nil {
		return
	}
	pad := s.encoder.GetStaticPad("sink")
	if pad == nil {
		return
	}
	done := make(chan struct{})
	go func() {
		pad.SendEvent(gst.NewEventEOS())
		close(done)
	}()
	// Sem ninguém lendo, o codificador ficaria preso na entrega.
	timeout := time.After(drainWait)
	for {
		select {
		case <-done:
			return
		case <-s.video:
		case <-timeout:
			s.log.Warn("o codificador não terminou a tempo")
			return
		}
	}
}

func (s *linuxScreen) Stop() error {
	s.stopOnce.Do(func() {
		close(s.done)
		if s.sound != nil {
			s.sound.Stop()
		}
		s.teardown()
		if s.session != nil {
			s.session.Close()
		}
		if s.kwin != nil {
			if s.unseen {
				s.kwin.HideFromCapture(s.opts.Self, false)
			}
			s.kwin.Close()
		}
		// O Go só devolve a memória do GStreamer quando recolhe o lixo, e um motor parado quase não
		// gera lixo: sem isto ela ficaria presa por minutos.
		time.AfterFunc(time.Second, runtime.GC)
	})
	return nil
}

func parse(desc string) (gst.Pipeline, error) {
	el, err := gst.ParseLaunch(desc)
	if err != nil {
		return nil, fmt.Errorf("montar pipeline: %w", err)
	}
	p, ok := el.(gst.Pipeline)
	if !ok {
		return nil, errors.New("montar pipeline: descrição inválida")
	}
	return p, nil
}

func play(p gst.Pipeline) error {
	if p.SetState(gst.StatePlaying) == gst.StateChangeFailure {
		err := errors.New("o pipeline não começou")
		if msg := p.GetBus().TimedPop(0); msg != nil && msg.Type() == gst.MessageError {
			err = busError(msg)
		}
		p.SetState(gst.StateNull)
		return err
	}
	return nil
}

// watchBus chama fail no primeiro erro, ou no fim inesperado, até done fechar.
func watchBus(p gst.Pipeline, done <-chan struct{}, fail func(error)) {
	bus := p.GetBus()
	for {
		select {
		case <-done:
			return
		default:
		}
		msg := bus.TimedPop(gst.ClockTime(100 * time.Millisecond))
		if msg == nil {
			continue
		}
		var err error
		switch msg.Type() {
		case gst.MessageError:
			err = busError(msg)
		case gst.MessageEOS:
			err = errors.New("fim inesperado")
		default:
			continue
		}
		select {
		case <-done:
		default:
			fail(err)
		}
		return
	}
}

func busError(msg *gst.Message) error {
	debug, err := msg.ParseError()
	return fmt.Errorf("gstreamer: %w (%s)", err, debug)
}

func capsSize(info *gst.PadProbeInfo) (int, int, bool) {
	ev := info.GetEvent()
	if ev == nil {
		return 0, 0, false
	}
	if st := ev.GetStructure(); st == nil || st.GetName() != "GstEventCaps" {
		return 0, 0, false
	}
	caps := ev.ParseCaps()
	if caps == nil || caps.GetSize() == 0 {
		return 0, 0, false
	}
	st := caps.GetStructure(0)
	w, ok1 := st.GetInt("width")
	h, ok2 := st.GetInt("height")
	return int(w), int(h), ok1 && ok2 && w > 0 && h > 0
}
