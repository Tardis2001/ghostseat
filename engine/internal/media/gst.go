// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from Openlive, helper/internal/media/gststream_gst.go (https://github.com/henriquefps/openlive).

//go:build cgo && (linux || windows)

package media

import (
	"errors"
	"fmt"
	"os"
	"sync"
	"time"

	"github.com/go-gst/go-gst/pkg/gst"
)

// ScreenAvailable says if this engine captures the screen.
const ScreenAvailable = true

var initOnce sync.Once

func initGst() {
	initOnce.Do(func() {
		prepareGst()
		// Why a card refused the picture only shows in the warnings of its encoder. They go to the log of the app.
		if os.Getenv("GST_DEBUG") == "" {
			_ = os.Setenv("GST_DEBUG", "amf*:3,mf*:3,nvenc*:3,nvd3d11*:3,qsv*:3,amfh265*:1,amfav1*:1,mftransform:1")
			_ = os.Setenv("GST_DEBUG_NO_COLOR", "1")
		}
		gst.Init()
	})
}

func hasElement(name string) bool {
	initGst()
	if gst.ElementFactoryFind(name) == nil {
		return false
	}
	return name != elements[EncoderMF] || mfOnGPU()
}

// mfOnGPU says if Media Foundation encodes on the card. Without a card that serves, Windows offers a CPU encoder
// under the same name, and x264 is better for that.
var mfOnGPU = sync.OnceValue(func() bool {
	e := gst.ElementFactoryMake(elements[EncoderMF], "")
	if e == nil {
		return false
	}
	aware, _ := e.ObjectProperty("d3d11-aware").(bool)
	return aware
})

// Missing lists the GStreamer parts that are missing to capture and encode on this computer.
func Missing() []string {
	var out []string
	for _, n := range append(required, "appsink", "queue", "tee", "valve", "videorate", "h264parse", "proxysrc", "proxysink", "opusenc", "audioconvert", "audioresample", "audiomixer", "audiotestsrc", "compositor", "videoscale", "videoconvert") {
		if !hasElement(n) {
			out = append(out, n)
		}
	}
	if len(AvailableEncoders()) == 0 {
		out = append(out, "H.264 encoder")
	}
	return out
}

// AvailableEncoders lists the encoders of this computer, in the order of choice.
func AvailableEncoders() []Encoder { return Encoders(hasElement) }

func parse(desc string) (gst.Pipeline, error) {
	el, err := gst.ParseLaunch(desc)
	if err != nil {
		return nil, fmt.Errorf("build pipeline: %w", err)
	}
	p, ok := el.(gst.Pipeline)
	if !ok {
		return nil, errors.New("build pipeline: invalid description")
	}
	return p, nil
}

func play(p gst.Pipeline) error {
	if p.SetState(gst.StatePlaying) == gst.StateChangeFailure {
		err := errors.New("the pipeline did not start")
		if msg := p.GetBus().TimedPop(0); msg != nil && msg.Type() == gst.MessageError {
			err = busError(msg)
		}
		p.SetState(gst.StateNull)
		return err
	}
	return nil
}

// watchBus calls fail on the first error, or on an unexpected end, until done closes.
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
			err = errors.New("unexpected end")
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
