// SPDX-License-Identifier: AGPL-3.0-only
// Adaptado do Openlive, helper/internal/media/gststream_gst.go (https://github.com/henriquefps/openlive).

//go:build cgo && (linux || windows)

package media

import (
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/go-gst/go-gst/pkg/gst"
)

// ScreenAvailable diz se este motor captura a tela.
const ScreenAvailable = true

var initOnce sync.Once

func initGst() {
	initOnce.Do(func() {
		prepareGst()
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

// mfOnGPU diz se o Media Foundation codifica na placa. Sem placa que sirva, o Windows oferece um
// codificador do processador com o mesmo nome, e para isso o x264 é melhor.
var mfOnGPU = sync.OnceValue(func() bool {
	e := gst.ElementFactoryMake(elements[EncoderMF], "")
	if e == nil {
		return false
	}
	aware, _ := e.ObjectProperty("d3d11-aware").(bool)
	return aware
})

// Missing lista as peças do GStreamer que faltam para capturar e codificar neste computador.
func Missing() []string {
	var out []string
	for _, n := range append(required, "appsink", "queue", "tee", "valve", "videorate", "h264parse", "proxysrc", "proxysink", "opusenc", "audioconvert", "audioresample", "audiomixer", "audiotestsrc", "compositor", "videoscale", "videoconvert") {
		if !hasElement(n) {
			out = append(out, n)
		}
	}
	if len(AvailableEncoders()) == 0 {
		out = append(out, "codificador H.264")
	}
	return out
}

// AvailableEncoders lista os codificadores deste computador, na ordem de escolha.
func AvailableEncoders() []Encoder { return Encoders(hasElement) }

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
