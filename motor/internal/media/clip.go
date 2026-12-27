// SPDX-License-Identifier: AGPL-3.0-only

package media

import (
	"bytes"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"sync"
	"time"

	"github.com/pion/webrtc/v4/pkg/media/oggreader"
)

//go:embed teste/video.h264
var clipVideo []byte

//go:embed teste/som.ogg
var clipAudio []byte

const (
	clipFPS = 60
	opusLen = 20 * time.Millisecond
)

// Clip repete um vídeo de teste já codificado (720p60, 4 Mbps). Não captura nem codifica: serve
// para provar a rede em qualquer computador, sem depender de placa de vídeo.
type Clip struct {
	video, audio chan EncodedFrame
	errs         chan error
	done         chan struct{}
	once         sync.Once
	wg           sync.WaitGroup
}

// NewClip começa a tocar o vídeo de teste.
func NewClip() (*Clip, error) {
	frames := SplitAccessUnits(clipVideo)
	if len(frames) == 0 || !IsKeyframe(frames[0]) {
		return nil, errors.New("vídeo de teste inválido")
	}
	packets, err := opusPackets(clipAudio)
	if err != nil {
		return nil, fmt.Errorf("som de teste: %w", err)
	}
	c := &Clip{
		video: make(chan EncodedFrame, 16),
		audio: make(chan EncodedFrame, 16),
		errs:  make(chan error, 1),
		done:  make(chan struct{}),
	}
	c.wg.Add(2)
	go c.play(frames, time.Second/clipFPS, c.video, true)
	go c.play(packets, opusLen, c.audio, false)
	return c, nil
}

// play entrega as partes no ritmo do relógio. Se atrasar, pula o tempo perdido em vez de acumular.
func (c *Clip) play(parts [][]byte, every time.Duration, out chan<- EncodedFrame, video bool) {
	defer c.wg.Done()
	defer close(out)
	start := time.Now()
	timer := time.NewTimer(0)
	defer timer.Stop()
	for n := 0; ; n++ {
		at := time.Duration(n) * every
		if late := time.Since(start) - at; late > time.Second {
			start = start.Add(late)
		}
		timer.Reset(time.Until(start.Add(at)))
		select {
		case <-timer.C:
		case <-c.done:
			return
		}
		data := parts[n%len(parts)]
		f := EncodedFrame{Data: data, PTS: at, Duration: every, Keyframe: video && IsKeyframe(data)}
		select {
		case out <- f:
		case <-c.done:
			return
		}
	}
}

func (c *Clip) Info() Info {
	return Info{Width: 1280, Height: 720, FPS: clipFPS, Kbps: 4000, Audio: true, Encoder: "teste", Hardware: true}
}
func (c *Clip) Video() <-chan EncodedFrame { return c.video }
func (c *Clip) Audio() <-chan EncodedFrame { return c.audio }

// Layer: o vídeo de teste só tem a versão principal.
func (c *Clip) Layer(t Tier) Layer {
	if t != Main {
		return Layer{}
	}
	return Layer{Width: 1280, Height: 720, FPS: clipFPS, Kbps: 4000, MinKbps: 4000}
}

// SetActive não faz nada: o vídeo de teste toca sempre.
func (c *Clip) SetActive(Tier, bool) {}

// SetBitrate não faz nada: o vídeo de teste já está pronto.
func (c *Clip) SetBitrate(Tier, int) error { return nil }

// RequestKeyframe não faz nada: o vídeo de teste tem um quadro completo a cada segundo.
func (c *Clip) RequestKeyframe(Tier) error { return nil }
func (c *Clip) Err() <-chan error          { return c.errs }

func (c *Clip) Stop() error {
	c.once.Do(func() { close(c.done) })
	c.wg.Wait()
	return nil
}

// nalAt acha o próximo código de início (00 00 01 ou 00 00 00 01) a partir de from: onde ele
// começa e onde começa o conteúdo. -1 quando não há mais.
func nalAt(b []byte, from int) (start, payload int) {
	i := bytes.Index(b[from:], []byte{0, 0, 1})
	if i < 0 {
		return -1, -1
	}
	start = from + i
	payload = start + 3
	if start > from && b[start-1] == 0 {
		start--
	}
	return start, payload
}

// SplitAccessUnits separa um H.264 Annex B em quadros, pelo marcador de início de quadro (AUD).
func SplitAccessUnits(b []byte) [][]byte {
	var out [][]byte
	begin := -1
	for pos := 0; ; {
		start, payload := nalAt(b, pos)
		if start < 0 || payload >= len(b) {
			break
		}
		if b[payload]&0x1f == 9 {
			if begin >= 0 {
				out = append(out, b[begin:start])
			}
			begin = start
		}
		pos = payload
	}
	if begin >= 0 {
		out = append(out, b[begin:])
	}
	return out
}

// IsKeyframe diz se o quadro pode ser visto sem os anteriores (tem um IDR).
func IsKeyframe(au []byte) bool {
	for pos := 0; ; {
		start, payload := nalAt(au, pos)
		if start < 0 || payload >= len(au) {
			return false
		}
		if t := au[payload] & 0x1f; t == 5 {
			return true
		} else if t == 1 {
			return false
		}
		pos = payload
	}
}

func opusPackets(ogg []byte) ([][]byte, error) {
	r, _, err := oggreader.NewWith(bytes.NewReader(ogg))
	if err != nil {
		return nil, err
	}
	var out [][]byte
	for {
		p, _, err := r.ParseNextPage()
		if errors.Is(err, io.EOF) {
			return out, nil
		}
		if err != nil {
			return nil, err
		}
		if !bytes.HasPrefix(p, []byte("OpusTags")) {
			out = append(out, p)
		}
	}
}
