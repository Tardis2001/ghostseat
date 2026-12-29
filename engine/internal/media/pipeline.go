// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from Openlive, helper/internal/media/linux.go (https://github.com/henriquefps/openlive):
// here there is only one quality at a time and no thumbnail.

package media

import (
	"fmt"
	"math"
	"os"
	"slices"
	"strings"
	"sync"
	"time"
)

// Names of the elements the code looks for in GStreamer.
const (
	nameMixer  = "mix"
	nameSource = "capsrc"
	nameSink   = "capsink"
	nameAudio  = "audio"
)

// mixerWait is the extra wait for a late frame. At zero, a slightly late frame would become a black
// one.
const mixerWait = 20 * time.Millisecond

// path is the way the picture takes to the encoder.
type path string

const (
	// pathVA puts the picture together, sizes it and changes its colours in the video part of the card, in one step. A game
	// fills the queue that draws, where pathGL waits several times per frame. On AMD this one uses another queue.
	pathVA path = "va-api"
	// pathGL and pathD3D keep the picture on the card, on Linux and Windows.
	pathGL  path = "opengl"
	pathD3D path = "d3d11"
	// pathD3DShort is pathD3D with the picture already mixed in the colours of the encoder: one step in the queue of the
	// card where the other has two. The other stays as its reserve.
	pathD3DShort path = "d3d11-short"
	// pathCompute prepares the picture in the queue of the card that computes, away from the one a game fills (cardqueue).
	// It only works when there is a new picture, and has no mixer.
	pathCompute path = "compute"
	// pathCPU is the reserve: it works anywhere, but cannot sustain 1080p60.
	pathCPU path = "cpu"
)

// needs are the elements each path depends on.
func (p path) needs(e Encoder) []string {
	switch p {
	case pathVA:
		return []string{"vacompositor", "vapostproc"}
	case pathGL:
		n := []string{"glupload", "glcolorconvert", "glcolorscale", "glvideomixer", "gldownload"}
		if e == EncoderNVENC {
			return append(n, "cudaupload")
		}
		if e.va() {
			return append(n, "vapostproc")
		}
		return n
	case pathCompute:
		return []string{"appsrc", "d3d11download"}
	case pathD3D, pathD3DShort:
		return []string{"d3d11compositor", "d3d11convert", "d3d11testsrc", "d3d11download"}
	}
	return []string{"compositor", "videoscale", "videoconvert"}
}

// attempt is one way of encoding.
type attempt struct {
	enc  Encoder
	path path
}

// avoided are paths left out by hand, separated by commas, to compare one with the other.
var avoided = func() map[path]bool {
	out := map[path]bool{}
	for _, p := range strings.Split(os.Getenv("GHOSTSEAT_AVOID"), ",") {
		out[path(p)] = true
	}
	return out
}()

// attempts lists the ways possible here, from the best to the last reserve: first every encoder with the picture
// on the card, then through the CPU.
func attempts(encoders []Encoder, gpu []path, has func(string) bool) []attempt {
	var out []attempt
	add := func(e Encoder, p path) {
		if p == pathVA && !e.va() || avoided[p] {
			return
		}
		for _, n := range p.needs(e) {
			if !has(n) {
				return
			}
		}
		out = append(out, attempt{e, p})
	}
	for _, e := range encoders {
		for _, p := range gpu {
			add(e, p)
		}
	}
	for _, e := range encoders {
		add(e, pathCPU)
	}
	return out
}

// Tier separates the two versions of the video: the one the person chose, and a light one for whoever has a slow
// connection or is watching in a thumbnail. The light one is only made when someone needs it.
type Tier int

const (
	Main Tier = iota
	Low
	// Thin and Slim have the size and pace of Main with less weight, for whoever's connection does not take it: Main always
	// goes out with the weight that was chosen. Two, so that a bad connection does not pull down a fair one.
	Thin
	Slim
	// Picks are the ones a viewer asks for by name, in the order of PickNames. They are only made while someone wants them.
	Picks
)

// PickNames are the qualities a viewer may ask for, below the one of the stream.
var PickNames = [...]string{"360p30", "360p60", "480p30", "480p60", "720p30", "720p60", "1080p30"}

// Tiers is how many versions there can be.
const Tiers = int(Picks) + len(PickNames)

func (t Tier) String() string {
	switch {
	case t == Main:
		return "main"
	case t == Low:
		return "light"
	case t == Thin:
		return "thin"
	case t == Slim:
		return "slim"
	}
	return PickNames[t-Picks]
}
func (t Tier) valve() string   { return fmt.Sprintf("valve%d", int(t)) }
func (t Tier) encoder() string { return fmt.Sprintf("enc%d", int(t)) }
func (t Tier) feed() string    { return fmt.Sprintf("feed%d", int(t)) }
func (t Tier) sink() string    { return fmt.Sprintf("video%d", int(t)) }

// PickTier is the version with this name.
func PickTier(name string) (Tier, bool) {
	i := slices.Index(PickNames[:], name)
	return Picks + Tier(i), i >= 0
}

// versions are all the layers of a stream. The ones that would be larger than it, or the same as another, stay empty.
func versions(main Layer) (out [Tiers]Layer) {
	out[Main], out[Low], out[Thin], out[Slim] = main, lowOf(main), main, main
	// The qualities viewers pick follow the level of the bitrate of the stream.
	level, near := 1.0, math.MaxInt
	for _, q := range Qualities {
		// A window has any size: the closest quality counts.
		if far := max(q.Height-main.Height, main.Height-q.Height)*2 + max(q.FPS-main.FPS, main.FPS-q.FPS); far < near {
			level, near = max(1, float64(main.Kbps)/float64(q.Kbps)), far
		}
	}
	for i, name := range PickNames {
		q := Qualities[name]
		if q.FPS > main.FPS+1 { // A monitor of 59.94 Hz is one of 60.
			continue
		}
		q.FPS, q.Kbps = min(q.FPS, main.FPS), min(int(float64(q.Kbps)*level), main.Kbps)
		smaller := q.Height < main.Height || (q.Height == main.Height && q.FPS < main.FPS)
		q.MinKbps = min(q.MinKbps, q.Kbps)
		// The light one serves only if it is the same: it does not follow the level, and whoever picks a quality by hand is
		// not on a slow connection.
		same := q.Height == Qualities["480p30"].Height && q.FPS == out[Low].FPS && out[Low].Height >= q.Height-mbAlign && q.Kbps <= out[Low].Kbps
		if smaller && !same {
			out[int(Picks)+i] = q.Fit(main.Width, main.Height)
		}
	}
	return out
}

// lowOf is the light version of a quality: 480 lines at 30 frames, in the same proportion, or 360 when the chosen one
// is already that small.
func lowOf(l Layer) Layer {
	q := Qualities["480p30"]
	if l.Height <= q.Height {
		q = Qualities["360p30"]
	}
	q.FPS = min(q.FPS, l.FPS)
	q.Kbps = min(q.Kbps, l.Kbps, lightKbps)
	return q.Fit(l.Width, l.Height)
}

// encodePipeline is the part that encodes. It does not stop while the stream exists: the capture comes in over a
// bridge (proxysrc) and can be swapped on the way, for example when the window changes size. The black input of
// the mixer guarantees frames even without a capture, and is the border of whatever does not have the same
// proportion.
//
// On AMD with Linux, the card already delivers the picture in NV12, the format of the encoder. Two reasons: it is
// less than half the data, and vapostproc swaps the colours of an RGBA picture (measured with Mesa 26.3 and
// GStreamer 1.28; docs/testing.md).
func encodePipeline(a attempt, layers [Tiers]Layer) (string, error) {
	if a.path == pathCompute {
		return computePipeline(a, layers)
	}
	top := layers[Main]
	bridge := fmt.Sprintf("proxysrc name=%s ! queue name=capq max-size-buffers=1 max-size-bytes=0 max-size-time=100000000 leaky=downstream", nameSource)
	mixer := fmt.Sprintf("name=%s background=black latency=%d start-time-selection=first sink_0::width=%d sink_0::height=%d sink_0::zorder=0",
		nameMixer, mixerWait.Nanoseconds(), top.Width, top.Height)
	size := fmt.Sprintf("width=%d,height=%d,framerate=%d/1,pixel-aspect-ratio=1/1", top.Width, top.Height, top.FPS)
	black := fmt.Sprintf("width=16,height=16,framerate=%d/1 ! queue name=bgq max-size-buffers=1 leaky=downstream ! %s.sink_0", top.FPS, nameMixer)

	var b strings.Builder
	switch a.path {
	case pathVA:
		// Its background is already black. The black input still sets the pace: there is a frame even without a capture.
		const va = "(memory:VAMemory)"
		fmt.Fprintf(&b, "vacompositor %s ! video/x-raw%s,format=NV12,%s ! tee name=t "+
			"videotestsrc is-live=true pattern=black ! video/x-raw,format=NV12,%s "+
			"%s ! %s.sink_1 ", strings.Replace(mixer, " background=black", "", 1), va, size, strings.Replace(black, "width=16,height=16", "width=64,height=64", 1), bridge, nameMixer)
	case pathGL:
		fmt.Fprintf(&b, "glvideomixer %s ! video/x-raw(memory:GLMemory),format=RGBA,%s ! tee name=t "+
			"gltestsrc is-live=true pattern=black ! video/x-raw(memory:GLMemory),format=RGBA,%s "+
			"%s ! glupload ! glcolorconvert ! video/x-raw(memory:GLMemory),format=RGBA ! %s.sink_1 ", mixer, size, black, bridge, nameMixer)
	case pathD3DShort:
		fmt.Fprintf(&b, "d3d11compositor %s ! video/x-raw(memory:D3D11Memory),format=NV12,%s ! tee name=t "+
			"d3d11testsrc is-live=true pattern=black ! video/x-raw(memory:D3D11Memory),format=BGRA,%s "+
			"%s ! d3d11upload ! %s.sink_1 ", mixer, size, black, bridge, nameMixer)
	case pathD3D:
		fmt.Fprintf(&b, "d3d11compositor %s ! video/x-raw(memory:D3D11Memory),format=BGRA,%s ! tee name=t "+
			"d3d11testsrc is-live=true pattern=black ! video/x-raw(memory:D3D11Memory),format=BGRA,%s "+
			"%s ! d3d11upload ! d3d11convert ! video/x-raw(memory:D3D11Memory),format=BGRA ! %s.sink_1 ", mixer, size, black, bridge, nameMixer)
	default:
		fmt.Fprintf(&b, "compositor %s ! video/x-raw,format=I420,%s ! tee name=t "+
			"videotestsrc is-live=true pattern=black ! video/x-raw,%s "+
			"%s ! videoconvert ! %s.sink_1 ", mixer, size, black, bridge, nameMixer)
	}
	for i, l := range layers {
		t := Tier(i)
		if l.Kbps == 0 {
			continue
		}
		enc, err := encoderElement(a.enc, l, t.encoder())
		if err != nil {
			return "", err
		}
		if name, frames, ok := strings.Cut(os.Getenv("GHOSTSEAT_TEST_BROKEN"), ":"); ok && name == string(a.enc) && t == Main {
			enc = "identity error-after=" + frames + " ! " + enc
		}
		// A closed valve does not even let the conversion happen: a version nobody sees costs nothing. What leaves frames
		// out comes before it: after a valve that was closed for ten minutes, videorate lets every frame through for the
		// next ten, to catch up.
		fmt.Fprintf(&b, "t. ! queue max-size-buffers=2 leaky=downstream ! %svalve name=%s drop=%t ! %s ! %s "+
			"! h264parse config-interval=-1 ! video/x-h264,stream-format=byte-stream,alignment=au "+
			"! appsink name=%s emit-signals=true sync=false async=false max-buffers=4 drop=false ",
			pace(a, l, top.FPS), t.valve(), t != Main, prepare(a, l), enc, t.sink())
	}
	return strings.TrimSpace(b.String()), nil
}

// computePipeline is only the encoders: each one gets its pictures ready, through an appsrc.
func computePipeline(a attempt, layers [Tiers]Layer) (string, error) {
	var b strings.Builder
	for i, l := range layers {
		t := Tier(i)
		if l.Kbps == 0 {
			continue
		}
		enc, err := encoderElement(a.enc, l, t.encoder())
		if err != nil {
			return "", err
		}
		if name, frames, ok := strings.Cut(os.Getenv("GHOSTSEAT_TEST_BROKEN"), ":"); ok && name == string(a.enc) && t == Main {
			enc = "identity error-after=" + frames + " ! " + enc
		}
		if !a.enc.Hardware() {
			enc = "d3d11download ! videoconvert ! video/x-raw,format=I420 ! " + enc
		}
		fmt.Fprintf(&b, "appsrc name=%s is-live=true format=time block=false max-buffers=1 max-bytes=0 leaky-type=downstream "+
			"caps=\"video/x-raw(memory:D3D11Memory),format=NV12,width=%d,height=%d,framerate=%d/1,pixel-aspect-ratio=1/1,interlace-mode=progressive,colorimetry=bt709\" "+
			"! %s ! h264parse config-interval=-1 ! video/x-h264,stream-format=byte-stream,alignment=au "+
			"! appsink name=%s emit-signals=true sync=false async=false max-buffers=4 drop=false ",
			t.feed(), l.Width, l.Height, l.FPS, enc, t.sink())
	}
	return strings.TrimSpace(b.String()), nil
}

// pace leaves frames out, for a version slower than the main one. It touches no picture, so it costs nothing.
func pace(a attempt, l Layer, fps int) string {
	if l.FPS == fps {
		return ""
	}
	mem := map[path]string{pathVA: "(memory:VAMemory)", pathGL: "(memory:GLMemory)", pathD3D: "(memory:D3D11Memory)", pathD3DShort: "(memory:D3D11Memory)"}[a.path]
	return fmt.Sprintf("videorate drop-only=true ! video/x-raw%s,framerate=%d/1 ! ", mem, l.FPS)
}

// prepare takes the picture from the mixer to the size and format of the encoder.
func prepare(a attempt, l Layer) string {
	size := fmt.Sprintf("width=%d,height=%d", l.Width, l.Height)
	switch a.path {
	case pathVA:
		const va = "(memory:VAMemory)"
		// The same size goes straight to the encoder: vapostproc lets it through.
		return "vapostproc ! video/x-raw" + va + ",format=NV12," + size
	case pathGL:
		const gl = "(memory:GLMemory)"
		scale := "glcolorscale ! video/x-raw" + gl + "," + size + " ! "
		switch {
		case a.enc == EncoderNVENC:
			return scale + "cudaupload ! video/x-raw(memory:CUDAMemory)"
		case a.enc.va():
			return scale + "glcolorconvert ! video/x-raw" + gl + ",format=NV12 ! gldownload ! vapostproc ! video/x-raw(memory:VAMemory),format=NV12"
		}
		return scale + "glcolorconvert ! video/x-raw" + gl + ",format=I420 ! gldownload"
	case pathD3D, pathD3DShort:
		const d3d = "(memory:D3D11Memory)"
		out := "d3d11convert ! video/x-raw" + d3d + ",format=NV12," + size
		if !a.enc.Hardware() {
			return out + " ! d3d11download ! videoconvert ! video/x-raw,format=I420"
		}
		return out
	}
	format := "I420"
	if a.enc.Hardware() {
		format = "NV12"
	}
	return "videoscale ! videoconvert ! video/x-raw,format=" + format + "," + size
}

// audioPipeline encodes the sound that arrives through src. Constant silence keeps the sound running when
// no program plays.
func audioPipeline(src string) string {
	return fmt.Sprintf("audiomixer name=amix ! opusenc bitrate=128000 frame-size=20 audio-type=generic "+
		"! appsink name=%s emit-signals=true sync=false max-buffers=16 drop=false "+
		"%s ! audioconvert ! audioresample ! audio/x-raw,rate=48000,channels=2 ! queue max-size-time=200000000 max-size-buffers=0 max-size-bytes=0 leaky=downstream ! amix. "+
		"audiotestsrc wave=silence is-live=true samplesperbuffer=960 ! audio/x-raw,rate=48000,channels=2 ! amix.",
		nameAudio, src)
}

// restartReason says why the capture has to start over.
type restartReason string

const (
	restartNone    restartReason = ""
	restartResize  restartReason = "changed size"
	restartTimeout restartReason = "no frames"
)

// capturePolicy decides when the capture starts over. It comes from Openlive, sourcePolicy.
//
//   - The size changed: start over, because pipewiresrc negotiates the new size and gets stuck.
//   - No frames for frameTimeout: start over once. If there is still nothing, the capture died.
//   - Restarts have a limit, so a window being dragged does not restart without end.
type capturePolicy struct {
	frameTimeout time.Duration
	burst        int
	burstWindow  time.Duration

	mu        sync.Mutex
	w, h      int
	started   time.Time
	lastFrame time.Time
	frames    uint64
	restarts  []time.Time
	timedOut  bool
}

func newCapturePolicy(now time.Time) *capturePolicy {
	return &capturePolicy{frameTimeout: 10 * time.Second, burst: 6, burstWindow: 30 * time.Second, started: now}
}

func (p *capturePolicy) onCaps(w, h int) restartReason {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.w == 0 && p.h == 0 {
		p.w, p.h = w, h
		return restartNone
	}
	if w == p.w && h == p.h {
		return restartNone
	}
	return restartResize
}

func (p *capturePolicy) onFrame(now time.Time) {
	p.mu.Lock()
	p.lastFrame = now
	p.frames++
	p.timedOut = false
	p.mu.Unlock()
}

// alive says the capture works, with nothing new to show.
func (p *capturePolicy) alive(now time.Time) {
	p.mu.Lock()
	p.lastFrame, p.timedOut = now, false
	p.mu.Unlock()
}

func (p *capturePolicy) count() uint64 {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.frames
}

func (p *capturePolicy) check(now time.Time) (restartReason, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	since := p.started
	if p.lastFrame.After(since) {
		since = p.lastFrame
	}
	if now.Sub(since) < p.frameTimeout {
		return restartNone, nil
	}
	if p.timedOut {
		return restartNone, ErrStalled
	}
	return restartTimeout, nil
}

// allow says if one more restart fits, and counts it.
func (p *capturePolicy) allow(now time.Time, reason restartReason) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	kept := p.restarts[:0]
	for _, t := range p.restarts {
		if now.Sub(t) < p.burstWindow {
			kept = append(kept, t)
		}
	}
	p.restarts = kept
	if len(p.restarts) >= p.burst {
		return false
	}
	p.restarts = append(p.restarts, now)
	p.w, p.h = 0, 0
	p.started = now
	p.timedOut = reason == restartTimeout
	return true
}

// sourceEnded recognises the pipewiresrc error when the window closes.
func sourceEnded(text string) bool {
	t := strings.ToLower(text)
	return strings.Contains(t, "target not found") || strings.Contains(t, "stream error: unconnected") || strings.Contains(t, "node has been removed")
}
