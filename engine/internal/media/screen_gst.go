// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from Openlive, helper/internal/media/linux_gst.go and gststream_gst.go
// (https://github.com/henriquefps/openlive).

//go:build cgo && (linux || windows)

package media

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/go-gst/go-gst/pkg/gst"
	"github.com/go-gst/go-gst/pkg/gstapp"
	"github.com/go-gst/go-gst/pkg/gstvideo"

	"github.com/wycktor-dev/ghostseat/engine/internal/audio"
)

// origin is where the picture comes from: the part that changes from one system to the other.
type origin interface {
	// size is the size of the screen or window, in real pixels.
	size() (w, h int)
	// refresh is the speed of the monitor in Hz, or zero.
	refresh() float64
	label() string
	safePreview() bool
	// open describes a new capture (up to the proxysink) and returns what to release when it stops.
	open(p path, fps int) (desc string, release func(), err error)
	// slower tries a more compatible way of capturing. False when there is no other.
	slower() bool
	// resizes says if the capture has to start over when the window changes size.
	resizes() bool
	// follow follows the window until done closes.
	follow(done <-chan struct{}, on follower)
	// sound are the sound rules for this choice. False: there is no way to know which program it is.
	sound(self int) (audio.Rules, bool)
	close()
}

// follower gets what happens to the shared window.
type follower struct {
	hidden  func(bool)
	resized func()
	ended   func()
}

// vaGap is the shortest time between two bitrate changes on AMD and Intel with Linux: there, each change makes a
// full frame.
const vaGap = 3 * time.Second

// On AMD with Windows it is worse: GStreamer throws the encoder away and opens another one for each change, and the
// frames it was holding are lost. So the changes are few, and small ones are left out.
const (
	amfGap   = 6 * time.Second
	amfSlack = 0.2
)

// encodeWait is how long an encoder has to deliver the first frame. A card may open and only then refuse the picture.
const encodeWait = 5 * time.Second

// errNoVideo: the encoder opened, but nothing came out of it.
var errNoVideo = errors.New("the encoder delivered no video")

// maxRecoveries is how many times a stream changes encoder by itself.
const maxRecoveries = 3

// refused are the ways that opened here and then failed. The next streams of this engine do not lose time with them.
var refused = struct {
	sync.Mutex
	ways map[attempt]bool
}{ways: map[attempt]bool{}}

func refuse(a attempt) {
	refused.Lock()
	defer refused.Unlock()
	refused.ways[a] = true
}

func isRefused(a attempt) bool {
	refused.Lock()
	defer refused.Unlock()
	return refused.ways[a]
}

// trusted takes out the ways that already failed, unless nothing else is left.
func trusted(all []attempt) []attempt {
	refused.Lock()
	defer refused.Unlock()
	var out []attempt
	for _, a := range all {
		if !refused.ways[a] {
			out = append(out, a)
		}
	}
	if len(out) == 0 {
		return all
	}
	return out
}

// drainWait is how long to wait for the encoder to finish what it is holding before closing.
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

	// soundMu protects the sound, which starts over when the person swaps the screen or window.
	soundMu     sync.Mutex
	soundDone   chan struct{}
	audioPipe   gst.Pipeline
	audioDetach []func()
	capture     *audio.Capture

	// swapping lets one change through at a time, of quality or of source.
	swapping sync.Mutex
	// mu protects the choice and the chain, which are swapped in the middle of the stream.
	mu       sync.Mutex
	unfollow chan struct{}
	chain    *chain
	active   [Tiers]bool
	info     Info
	// first is the way to open before the others, found by the tuner, and asked the weight each version should have.
	first  *attempt
	asked  [Tiers]int
	tuner  tuner
	hidden bool

	restartReq  chan restartReason
	restartedAt atomic.Int64
	frames      atomic.Uint64
}

// chain is an assembled encoder, with the capture that feeds it.
type chain struct {
	s        *gstScreen
	how      attempt
	layers   [Tiers]Layer
	pipeline gst.Pipeline
	mixerPad gst.Pad
	bridge   gst.Element
	encoders [Tiers]gst.Element
	valves   [Tiers]gst.Element
	sinks    [Tiers]gstapp.AppSink
	// Only in pathCompute, without a mixer: the inputs of the encoders, which ones are in use, the size of what is being
	// captured and if it is black.
	feeds      [Tiers]gst.Element
	on         [Tiers]atomic.Bool
	capW, capH atomic.Int32
	dark       atomic.Bool
	composer   *composer
	// out counts the frames of the main version that came out of the encoder, and reported says the log already knows that
	// they are too few.
	out      atomic.Uint64
	reported bool
	// others are the ways the tuner may try after this one.
	others   []attempt
	lookOnce sync.Once
	gates    [Tiers]*bitrateGate
	detach   []func()
	done     chan struct{}
	broken   chan error

	policy     *capturePolicy
	firstFrame chan struct{}
	firstOnce  sync.Once
	// encoded closes when the first finished frame comes out.
	encoded     chan struct{}
	encodedOnce sync.Once
	// branch is the capture, in a pipeline apart from the encoder: when it gets stuck, the video goes on with the last
	// picture.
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
		// The sound channel always exists: the person may swap to a source with sound later.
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

// follow follows the picked window until the stream stops or the choice changes.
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

// SetSource implements Screen.
func (s *gstScreen) SetSource(ctx context.Context, c Choice) error {
	s.mu.Lock()
	o := s.opts
	s.mu.Unlock()
	o.Kind, o.Audio = c.Kind, c.Audio
	o.Window, o.Monitor, o.Title = c.Window, c.Monitor, c.Title
	from, err := pick(ctx, o)
	if err != nil {
		return err
	}
	s.swapping.Lock()
	defer s.swapping.Unlock()
	s.mu.Lock()
	old, before, was := s.chain, s.from, s.opts
	if old == nil || s.stopped() {
		s.mu.Unlock()
		from.close()
		return errors.New("the stream already stopped")
	}
	close(s.unfollow)
	s.chain, s.from, s.opts = nil, from, o
	s.asked = [Tiers]int{}
	s.tuner.restart()
	s.mu.Unlock()
	s.stopSound()
	old.close()
	s.setHidden(false)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	failed := s.assemble(ctx, s.picked)
	cancel()
	if failed != nil && !s.stopped() {
		// What was on air still works: better to go on with it than to end the stream for everyone.
		s.log.Warn("the new source did not open, going back to the one before", "err", failed)
		from.close()
		from, o = before, was
		s.mu.Lock()
		s.from, s.opts = from, o
		s.mu.Unlock()
		if err := s.reassemble(s.picked); err != nil {
			from.close()
			return err
		}
	} else {
		before.close()
		s.dropIfStopped()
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
	return failed
}

// reassemble builds the chain again in the middle of the stream. If it cannot, the stream ends.
func (s *gstScreen) reassemble(q Layer) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := s.assemble(ctx, q); err != nil {
		s.fail(err)
		return err
	}
	s.dropIfStopped()
	return nil
}

// dropIfStopped closes a chain that finished opening after the stream had stopped.
func (s *gstScreen) dropIfStopped() {
	if !s.stopped() {
		return
	}
	s.mu.Lock()
	c := s.chain
	s.chain = nil
	s.mu.Unlock()
	if c != nil {
		c.close()
	}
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

// assemble builds the chain for a quality. A card that exists may refuse to open (memory full, too many
// sessions): try the next way until one works.
func (s *gstScreen) assemble(ctx context.Context, q Layer) error {
	last := error(ErrNoEncoder)
	s.mu.Lock()
	from, o, first := s.from, s.opts, s.first
	s.mu.Unlock()
	w, h := from.size()
	ways := trusted(attempts(usable(o), gpuPaths, hasElement))
	if first != nil && !o.Software && !isRefused(*first) {
		ways = append([]attempt{*first}, slices.DeleteFunc(ways, func(a attempt) bool { return a == *first })...)
	}
	for _, a := range ways {
		layer := q
		if !a.enc.Hardware() {
			// Through the CPU, 720p30 is what fits next to a game.
			layer = layer.Limit(Qualities["720p30"].WithBitrate(min(layer.Kbps, Qualities["720p30"].Kbps)))
		}
		if hz := int(from.refresh() + 0.5); hz > 0 && layer.FPS > hz {
			layer.FPS = hz
		}
		layer = layer.Fit(w, h)
		c, err := s.build(a, versions(layer))
		if err == nil {
			if err = c.run(ctx); err == nil {
				s.mu.Lock()
				s.chain = c
				s.info = Info{Width: layer.Width, Height: layer.Height, FPS: layer.FPS, Kbps: layer.Kbps, Audio: o.Audio, Encoder: string(a.enc), Hardware: a.enc.Hardware()}
				for t := range Tiers {
					c.on[t].Store(s.active[t])
					if c.valves[t] == nil {
						continue
					}
					c.valves[t].SetObjectProperty("drop", !s.active[t])
				}
				c.applyHidden(s.hidden)
				s.mu.Unlock()
				s.log.Info("capturing", "size", fmt.Sprintf("%dx%d@%d", layer.Width, layer.Height, layer.FPS), "encoder", a.enc, "path", a.path)
				return nil
			}
			c.close()
		}
		if errors.Is(err, ErrEnded) || ctx.Err() != nil || s.stopped() {
			return err
		}
		s.log.Warn("did not open, trying the next way", "encoder", a.enc, "path", a.path, "err", err)
		last = err
	}
	return last
}

func (s *gstScreen) build(a attempt, layers [Tiers]Layer) (*chain, error) {
	desc, err := encodePipeline(a, layers)
	if err != nil {
		return nil, err
	}
	s.log.Debug("pipeline", "desc", desc)
	p, err := parse(desc)
	if err != nil {
		return nil, err
	}
	c := &chain{s: s, how: a, layers: layers, pipeline: p, done: make(chan struct{}), broken: make(chan error, 1), policy: newCapturePolicy(time.Now()), firstFrame: make(chan struct{}), encoded: make(chan struct{})}
	if a.path != pathCompute {
		c.bridge = p.GetByName(nameSource)
		c.mixerPad = p.GetByName(nameMixer).GetStaticPad("sink_1")
		if c.bridge == nil || c.mixerPad == nil {
			return nil, errors.New("incomplete pipeline")
		}
	}
	c.on[Main].Store(true)
	for i, l := range layers {
		t := Tier(i)
		if l.Kbps == 0 {
			continue
		}
		var ok bool
		if c.sinks[t], ok = p.GetByName(t.sink()).(gstapp.AppSink); !ok {
			return nil, errors.New("pipeline without a video output")
		}
		c.encoders[t] = p.GetByName(t.encoder())
		if a.path == pathCompute {
			c.feeds[t] = p.GetByName(t.feed())
		} else {
			c.valves[t] = p.GetByName(t.valve())
		}
		if a.enc.va() {
			c.gates[t] = newBitrateGate(vaGap, layers[t].Kbps, func(kbps int) { c.applyBitrate(t, kbps) })
		} else if a.enc == EncoderAMF || a.enc == EncoderAMFPlain {
			c.gates[t] = newBitrateGate(amfGap, layers[t].Kbps, func(kbps int) { c.applyBitrate(t, kbps) })
			c.gates[t].slack = amfSlack
		}
		c.detach = append(c.detach, s.connect(c.sinks[t], t, time.Second/time.Duration(layers[t].FPS), s.video, c.done, func() {
			if t == Main {
				c.out.Add(1)
				c.encodedOnce.Do(func() { close(c.encoded) })
			}
		}))
	}
	if a.path != pathCompute {
		for _, q := range []string{"capq", "bgq"} {
			c.fixLatency(p.GetByName(q))
		}
	}
	return c, nil
}

// fixLatency corrects the delay reported through a queue that drops. The black source answers with a maximum lower
// than the minimum, and the mixer would complain on every frame.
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

// connect copies each finished frame to out. If out fills up, it waits: that way what gets lost are raw frames
// before the encoder, never finished ones, which the next ones would miss.
func (s *gstScreen) connect(sink gstapp.AppSink, tier Tier, each time.Duration, out chan<- EncodedFrame, done <-chan struct{}, ready func()) func() {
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
		ready()
		select {
		case out <- f:
		case <-done:
		case <-s.done:
		}
		return gst.FlowOK
	})
	return func() { sink.HandlerDisconnect(h) }
}

// run starts the encoder and the first capture, and waits for the first picture to come out encoded.
func (c *chain) run(ctx context.Context) error {
	// A single clock for everything: the timestamps of the capture are valid in the encoder from the first frame.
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
	if c.how.path == pathCompute {
		var err error
		if c.composer, err = startComposer(c); err != nil {
			refuse(c.how)
			return err
		}
	}
	if err := c.addCapture(); err != nil {
		return err
	}
	for {
		err := c.wait(ctx)
		if err == nil {
			return c.waitEncoded(ctx)
		}
		// Before frames through memory, there is still the path through OpenGL, which takes more kinds of them.
		if !errors.Is(err, ErrStalled) || c.how.path == pathVA || !c.s.from.slower() {
			return err
		}
		c.s.log.Warn("the capture delivered no picture, trying a more compatible way")
		c.replaceCapture(restartTimeout)
	}
}

// waitEncoded makes sure the encoder really works before anyone is told that the stream is on air.
func (c *chain) waitEncoded(ctx context.Context) error {
	t := time.NewTimer(encodeWait)
	defer t.Stop()
	var err error
	select {
	case <-c.encoded:
		return nil
	case err = <-c.broken:
	case <-t.C:
		err = errNoVideo
	case <-ctx.Done():
		return ctx.Err()
	case <-c.s.done:
		return errNoVideo
	}
	refuse(c.how)
	return err
}

func (c *chain) wait(ctx context.Context) error {
	t := time.NewTimer(c.policy.frameTimeout)
	defer t.Stop()
	select {
	case <-c.firstFrame:
		return nil
	case err := <-c.broken:
		refuse(c.how)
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
	end := "proxysink"
	if c.composer != nil {
		end = "fakesink sync=false async=false"
	}
	p, err := parse(fmt.Sprintf("%s ! %s name=%s", desc, end, nameSink))
	if err != nil {
		return fail(err)
	}
	sink := p.GetByName(nameSink)
	pad := sink.GetStaticPad("sink")
	unwatch := func() {}
	if c.composer != nil {
		unwatch = c.composer.watch(pad)
	}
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
		unwatch()
		pad.RemoveProbe(frames)
		pad.RemoveProbe(caps)
	}}
	if c.bridge != nil {
		c.bridge.SetObjectProperty("proxysink", sink)
	}
	p.UseClock(c.pipeline.GetPipelineClock())
	p.SetStartTime(gst.ClockTimeNone)
	p.SetBaseTime(c.pipeline.GetBaseTime())
	if err := play(p); err != nil {
		b.detach()
		return fail(err)
	}
	switch {
	case c.how.path == pathCompute:
		raisePriority(c.s.log, p) // Only the capture still draws.
	case c.how.path != pathCPU:
		raisePriority(c.s.log, c.pipeline)
	}
	go watchBus(p, b.done, func(err error) {
		if sourceEnded(err.Error()) {
			c.s.fail(ErrEnded)
			return
		}
		c.s.log.Warn("error in the capture, starting over", "err", err)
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
	c.capW.Store(int32(w))
	c.capH.Store(int32(h))
	if c.mixerPad != nil {
		r := FitRect(w, h, c.layers[Main].Width, c.layers[Main].Height)
		for k, v := range map[string]int{"xpos": r.X, "ypos": r.Y, "width": r.W, "height": r.H} {
			c.mixerPad.SetObjectProperty(k, int32(v))
		}
	}
	if reason != restartNone && c.s.from.resizes() {
		c.s.askRestart(reason)
	}
}

// removeCapture stops the current capture. A stuck one may hang while stopping: past the deadline, it is left
// behind instead of freezing the stream.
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
		c.s.log.Warn("the old capture did not stop within 3 s")
	}
}

func (c *chain) replaceCapture(reason restartReason) {
	if !c.policy.allow(time.Now(), reason) {
		c.s.log.Warn("the capture started over too many times, waiting", "reason", reason)
		return
	}
	c.s.restartedAt.Store(time.Now().UnixNano())
	c.s.log.Info("starting the capture over", "reason", reason)
	c.removeCapture()
	if err := c.addCapture(); err != nil {
		c.s.fail(err)
	}
}

// control watches the capture and the encoder until the stream stops.
func (s *gstScreen) control() {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	recoveries := 0
	for {
		reason := restartNone
		select {
		case <-s.done:
			return
		case reason = <-s.restartReq:
			// A window being dragged asks many times: gather them into a single restart.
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
			s.mu.Unlock()
			s.log.Error("the encoder stopped", "encoder", c.how.enc, "path", c.how.path, "err", err)
			if recoveries++; recoveries > maxRecoveries {
				s.fail(err)
				return
			}
			s.recover(c)
			continue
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
		next, missing := s.tune(c)
		s.mu.Unlock()
		if missing {
			s.swapping.Lock() // The pipeline stays until the card answers.
			s.mu.Lock()
			same := s.chain == c && !s.stopped()
			s.mu.Unlock()
			if same {
				diagnose(s.log, c.pipeline)
			}
			s.swapping.Unlock()
		}
		if next != c.how {
			s.changeWay(c, next)
		}
	}
}

// tune counts the frames and says which way to go on with, and if they just went missing for the first time in this
// chain. The caller holds mu.
func (s *gstScreen) tune(c *chain) (next attempt, missing bool) {
	if !c.how.enc.Hardware() || c.how.path == pathCPU {
		return c.how, false
	}
	if !s.active[Main] {
		s.tuner.pause()
		return c.how, false
	}
	c.lookOnce.Do(func() { c.others = otherWays(c.how) })
	if len(c.others) == 0 {
		return c.how, false
	}
	next, fps, low := s.tuner.step(time.Now(), c.how, c.out.Load(), c.layers[Main].FPS, c.others)
	if low && !c.reported {
		c.reported = true
		s.log.Info("frames missing", "encoder", c.how.enc, "path", c.how.path, "fps", math.Round(fps), "wanted", c.layers[Main].FPS)
		return next, true
	}
	return next, false
}

// changeWay goes on with another way through the card. Viewers stay on the same connection.
func (s *gstScreen) changeWay(from *chain, to attempt) {
	s.swapping.Lock()
	defer s.swapping.Unlock()
	s.mu.Lock()
	if s.chain != from || s.stopped() {
		s.mu.Unlock()
		return
	}
	s.log.Info("trying another way through the card", "encoder", to.enc, "path", to.path)
	s.chain, s.first = nil, &to
	q := s.picked
	s.mu.Unlock()
	from.close()
	if s.reassemble(q) != nil {
		return // It ended the stream by itself.
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.chain == nil {
		return
	}
	if s.chain.how != to {
		s.tuner.failed(to)
		s.first = nil
	}
	for t, kbps := range s.asked {
		if g := s.chain.gates[t]; g != nil && kbps > 0 {
			g.set(kbps)
		}
	}
}

// recover goes on with the next encoder when the current one stops in the middle. Viewers stay on the same connection.
func (s *gstScreen) recover(broken *chain) {
	s.swapping.Lock()
	defer s.swapping.Unlock()
	refuse(broken.how)
	s.mu.Lock()
	if s.chain != broken || s.stopped() {
		s.mu.Unlock()
		return // Swapped meanwhile.
	}
	s.chain = nil
	q := s.picked
	s.mu.Unlock()
	broken.close()
	_ = s.reassemble(q) // When nothing works, it ends the stream by itself.
}

// SetQuality swaps the encoder for another one, with the same capture. Viewers get a full frame at the new size and
// stay on the same connection.
func (s *gstScreen) SetQuality(q Layer) error {
	s.swapping.Lock()
	defer s.swapping.Unlock()
	s.mu.Lock()
	old := s.chain
	if old == nil || s.stopped() {
		s.mu.Unlock()
		return errors.New("the stream already stopped")
	}
	if q == s.picked {
		s.mu.Unlock()
		return nil
	}
	s.picked = q
	s.chain = nil
	s.asked = [Tiers]int{}
	s.tuner.restart()
	s.mu.Unlock()
	old.close()
	return s.reassemble(q)
}

// setHidden shows black while the window is minimised: the system would repeat the last picture.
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
	c.dark.Store(on)
	if c.mixerPad == nil {
		return
	}
	alpha := 1.0
	if on {
		alpha = 0
	}
	c.mixerPad.SetObjectProperty("alpha", alpha)
}

// startSound turns the sound on. If it cannot, the stream goes on mute and the person is told.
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
		tell(audio.Sound{OK: err == nil, In: []audio.App{{Name: "test beep"}}})
		return
	}
	rules, ok := from.sound(o.Self)
	if !ok {
		s.log.Warn("sound: unknown program for the window, streaming without sound")
		tell(audio.Sound{})
		return
	}
	capture, err := audio.StartCapture(rules, s.log, tell)
	if err != nil {
		s.log.Warn("sound: did not start, streaming without sound", "err", err)
		tell(audio.Sound{})
		return
	}
	s.capture = capture
	p, err := s.openSound(soundSource(capture))
	if err != nil {
		s.log.Warn("sound: the encoder did not open, streaming without sound", "err", err)
		tell(audio.Sound{})
		return
	}
	s.audioPipe = p
	go watchBus(p, done, func(err error) {
		s.log.Warn("sound: stopped, the video goes on", "err", err)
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

// toneSource is a quiet beep per second.
const toneSource = "audiotestsrc is-live=true wave=ticks freq=440 volume=0.15 sine-periods-per-tick=80 tick-interval=1000000000 samplesperbuffer=960"

func (s *gstScreen) openSound(desc string, feed func(gst.Pipeline)) (gst.Pipeline, error) {
	p, err := parse(audioPipeline(desc))
	if err != nil {
		return nil, err
	}
	sink, ok := p.GetByName(nameAudio).(gstapp.AppSink)
	if !ok {
		return nil, errors.New("pipeline without a sound output")
	}
	s.audioDetach = append(s.audioDetach, s.connect(sink, Main, 20*time.Millisecond, s.audio, s.done, func() {}))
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
	if s.chain == nil {
		return
	}
	s.chain.on[t].Store(on)
	if s.chain.valves[t] != nil {
		s.chain.valves[t].SetObjectProperty("drop", !on)
	}
}

func (s *gstScreen) SetBitrate(t Tier, kbps int) error {
	if kbps <= 0 {
		return errors.New("invalid rate")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.asked[t] = kbps
	switch c := s.chain; {
	case c == nil || c.encoders[t] == nil:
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
	if s.chain == nil || s.chain.sinks[t] == nil {
		return nil // Changing quality: the first frame already comes out full.
	}
	if !s.chain.sinks[t].SendEvent(gstvideo.VideoEventNewUpstreamForceKeyUnit(gst.ClockTimeNone, true, 0)) {
		return errors.New("the encoder did not accept the request for a full frame")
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

// close takes the encoder and the capture apart. The person's choice still stands.
func (c *chain) close() {
	c.removeCapture()
	close(c.done)
	for _, g := range c.gates {
		if g != nil {
			g.close()
		}
	}
	if c.composer != nil {
		c.composer.close()
	}
	c.drain()
	c.pipeline.SetState(gst.StateNull)
	// Releasing the notices breaks a cycle between Go and GStreamer that would never be freed, with the card's memory
	// in it.
	for _, f := range c.detach {
		f()
	}
	c.detach = nil
}

// drain waits for the encoder to deliver what it has started. Closing an NVENC in the middle of a frame crashes the
// program seconds later.
func (c *chain) drain() {
	var wg sync.WaitGroup
	for _, e := range c.encoders {
		if e == nil {
			continue
		}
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
		c.s.log.Warn("the encoder did not finish in time")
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
		// Go only gives GStreamer's memory back when it collects garbage, and an idle engine makes almost none: without this
		// it would be held for minutes.
		time.AfterFunc(time.Second, runtime.GC)
	})
	return nil
}
