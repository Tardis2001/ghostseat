// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from Openlive, helper/internal/media/linux_gst.go (https://github.com/henriquefps/openlive).

//go:build cgo

package media

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"os"
	"strings"
	"time"

	"github.com/go-gst/go-gst/pkg/gst"

	"github.com/wycktor-dev/ghostseat/engine/internal/audio"
	"github.com/wycktor-dev/ghostseat/engine/internal/compositor"
	"github.com/wycktor-dev/ghostseat/engine/internal/portal"
)

// gpuPath is the path of the picture through the card on this system.
const gpuPath = pathGL

func prepareGst() {}

// required are the parts only this system uses.
var required = []string{"pipewiresrc", "fdsrc", "rawaudioparse", "glvideomixer", "glupload", "gldownload"}

// desktop is the screen or window picked in the system's own list (xdg-desktop-portal).
type desktop struct {
	log     *slog.Logger
	kind    SourceKind
	self    int
	session *portal.Session
	kwin    *compositor.KWin
	serial  uint64
	w, h    int
	hz      float64
	name    string
	window  compositor.Window
	// shm asks for frames through memory. A window that changes size gets stuck when it comes straight from the card.
	shm bool
	// unseen: the app's window stayed out of the capture.
	unseen bool
	// pattern replaces the screen with a test picture.
	pattern string
}

func pick(ctx context.Context, o ScreenOptions) (origin, error) {
	d := &desktop{log: o.Log, kind: o.Kind, self: o.Self}
	if o.Pattern != "" {
		d.pattern, d.w, d.h, d.name = o.Pattern, 1920, 1080, "test"
		if o.Kind == SourceWindow {
			d.w, d.h = 1024, 768 // A test window has another shape: the change can be seen.
		}
		d.window.PID = os.Getpid()
		return d, nil
	}
	if err := d.ask(ctx, o.Quality.FPS); err != nil {
		d.close()
		return nil, err
	}
	return d, nil
}

func (d *desktop) ask(ctx context.Context, fps int) error {
	kind := portal.KindMonitor
	if d.kind == SourceWindow {
		kind = portal.KindWindow
	}
	kctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	var err error
	d.kwin, err = compositor.WatchKWin(kctx)
	cancel()
	if err != nil {
		// Outside KDE: it works, but without knowing which program the window belongs to.
		d.log.Info("no answer from KWin", "err", err)
		d.kwin = nil
	}
	d.session, err = portal.Open(ctx, portal.Options{Kind: kind})
	if errors.Is(err, portal.ErrCancelled) {
		return ErrCancelled
	}
	if err != nil {
		return err
	}
	st := d.session.Streams[0]
	d.serial, d.shm = cmp.Or(st.Serial, uint64(st.NodeID)), kind == portal.KindWindow
	d.w, d.h = st.Width, st.Height
	if kind == portal.KindWindow || d.w <= 0 || d.h <= 0 {
		if d.w, d.h, err = d.probe(fps, 10*time.Second); err != nil {
			return err
		}
	}
	if d.kwin == nil {
		return nil
	}
	snap := d.kwin.Snapshot()
	if kind == portal.KindMonitor {
		d.unseen = d.kwin.HideFromCapture(d.self, true)
		if o, found := compositor.MatchOutput(snap.Outputs, st.X, st.Y, st.HasPosition, st.Width, st.Height); found {
			d.name, d.window.Output = o.Name, o.Name
			// The system reports the size already divided by the scale. The picture comes in real pixels.
			if o.Scale > 0 && o.Scale != 1 {
				d.w, d.h = int(math.Round(float64(o.Width)*o.Scale)), int(math.Round(float64(o.Height)*o.Scale))
			}
		}
	} else if win, found := compositor.MatchWindow(snap.Windows, d.w, d.h, ""); found {
		d.window, d.name = win, win.Caption
	} else if app, found := compositor.MatchApp(snap.Windows, d.w, d.h); found {
		d.window, d.name = app, app.Class
	} else {
		d.log.Warn("could not tell which program the window belongs to", "size", fmt.Sprintf("%dx%d", d.w, d.h))
	}
	if d.window.Output != "" {
		if rates, err := compositor.RefreshRates(ctx); err == nil {
			d.hz = rates[d.window.Output]
		}
	}
	return nil
}

// probe reads the real size of the window with a throwaway capture.
func (d *desktop) probe(fps int, timeout time.Duration) (int, int, error) {
	remote, err := d.session.OpenPipeWireRemote()
	if err != nil {
		return 0, 0, err
	}
	defer func() { _ = remote.Close() }()
	p, err := parse(fmt.Sprintf("pipewiresrc fd=%d target-object=%d ! video/x-raw,format=BGRx,max-framerate=%d/1 ! fakesink name=sink sync=false", remote.Fd(), d.serial, fps))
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

// replaces: the app's window stays out of the capture if the new choice also needs that.
func (d *desktop) replaces(old origin) {
	if o, ok := old.(*desktop); ok && d.unseen {
		o.unseen = false
	}
}

func (d *desktop) size() (int, int) { return d.w, d.h }
func (d *desktop) refresh() float64 { return d.hz }
func (d *desktop) label() string    { return d.name }
func (d *desktop) resizes() bool    { return d.pattern == "" }

func (d *desktop) safePreview() bool {
	return d.kind == SourceWindow || d.unseen || d.pattern != ""
}

func (d *desktop) slower() bool {
	if d.shm || d.pattern != "" {
		return false
	}
	d.shm = true
	return true
}

// open describes the capture. max-framerate is fixed: without it KDE goes at the speed of the monitor, and extra
// frames are wasted work. The keepalive repeats the picture of a still screen.
func (d *desktop) open(p path, fps int) (string, func(), error) {
	size := ""
	if d.kind == SourceScreen {
		size = fmt.Sprintf(",width=%d,height=%d", d.w, d.h)
	}
	if strings.Contains(d.pattern, "://") {
		// A real video, to see flaws a test picture hides.
		return fmt.Sprintf("uridecodebin uri=%s caps=video/x-raw ! clocksync ! videorate ! videoconvertscale ! video/x-raw,format=BGRx,framerate=%d/1,width=%d,height=%d", d.pattern, fps, d.w, d.h), func() {}, nil
	}
	if d.pattern != "" {
		return fmt.Sprintf("videotestsrc is-live=true pattern=%s horizontal-speed=6 ! video/x-raw,format=BGRx,framerate=%d/1,width=%d,height=%d", d.pattern, fps, d.w, d.h), func() {}, nil
	}
	remote, err := d.session.OpenPipeWireRemote()
	if err != nil {
		return "", nil, err
	}
	caps := fmt.Sprintf("video/x-raw(memory:DMABuf),max-framerate=%d/1%s", fps, size)
	if d.shm || p == pathCPU {
		caps = fmt.Sprintf("video/x-raw,format=BGRx,max-framerate=%d/1%s", fps, size)
	}
	return fmt.Sprintf("pipewiresrc fd=%d target-object=%d do-timestamp=true keepalive-time=1000 resend-last=true ! %s", remote.Fd(), d.serial, caps),
		func() { _ = remote.Close() }, nil
}

// resizeSettle is how long the size of the window has to stay still before starting over.
const resizeSettle = 300 * time.Millisecond

func (d *desktop) follow(done <-chan struct{}, on follower) {
	var updates <-chan compositor.Snapshot
	var closed <-chan struct{}
	var w, h int
	if d.kwin != nil && d.window.ID != "" {
		updates = d.kwin.Updates()
		if win, ok := d.kwin.Snapshot().Window(d.window.ID); ok {
			w, h = win.ClientW, win.ClientH
			on.hidden(win.Minimized)
		}
	}
	if d.session != nil {
		closed = d.session.Closed()
	}
	settle := time.NewTimer(time.Hour)
	settle.Stop()
	defer settle.Stop()
	for {
		select {
		case <-done:
			return
		case <-closed:
			on.ended()
			return
		case <-settle.C:
			on.resized()
		case snap := <-updates:
			win, ok := snap.Window(d.window.ID)
			if !ok {
				continue
			}
			on.hidden(win.Minimized)
			if win.ClientW != w || win.ClientH != h {
				w, h = win.ClientW, win.ClientH
				settle.Reset(resizeSettle)
			}
		}
	}
}

func (d *desktop) sound(self int) (audio.Rules, bool) {
	r := audio.Rules{Procs: audio.System{}, Self: self}
	if d.kind == SourceWindow {
		r.Window = d.window.PID
		return r, d.window.PID > 0
	}
	return r, true
}

func (d *desktop) close() {
	if d.session != nil {
		d.session.Close()
	}
	if d.kwin != nil {
		if d.unseen {
			d.kwin.HideFromCapture(d.self, false)
		}
		d.kwin.Close()
	}
}

// soundSource connects the sound capture to GStreamer, which reads straight from the pipe.
func soundSource(c *audio.Capture) (string, func(gst.Pipeline)) {
	return fmt.Sprintf("fdsrc fd=%d do-timestamp=true blocksize=3840 ! rawaudioparse use-sink-caps=false format=pcm pcm-format=s16le sample-rate=%d num-channels=%d",
		c.PCM().Fd(), audio.SampleRate, audio.Channels), nil
}
