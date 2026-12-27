// SPDX-License-Identifier: AGPL-3.0-only

package media

import (
	"slices"
	"strings"
	"testing"
	"time"
)

func TestFit(t *testing.T) {
	q := Qualities["1080p60"]
	for _, c := range []struct{ srcW, srcH, w, h int }{
		{1920, 1080, 1920, 1080},
		{3840, 2160, 1920, 1080},
		{3440, 1440, 2576, 1080}, // ultralargo
		{1280, 720, 1280, 720},   // nunca aumenta
		{801, 603, 784, 592},     // janela pequena
		{1080, 1920, 608, 1080},  // em pé
		{0, 0, 1920, 1080},
	} {
		if l := q.Fit(c.srcW, c.srcH); l.Width != c.w || l.Height != c.h {
			t.Errorf("%dx%d virou %dx%d, esperava %dx%d", c.srcW, c.srcH, l.Width, l.Height, c.w, c.h)
		}
	}
	if l, err := FindQuality(""); err != nil || l != Qualities["720p60"] {
		t.Errorf("padrão: %+v %v", l, err)
	}
	if _, err := FindQuality("8k"); err == nil {
		t.Error("aceitou 8k")
	}
}

func TestFitRect(t *testing.T) {
	if r := FitRect(1000, 1000, 1920, 1080); r != (Rect{420, 0, 1080, 1080}) {
		t.Errorf("%+v", r)
	}
	if r := FitRect(1920, 1080, 1920, 1080); r != (Rect{0, 0, 1920, 1080}) {
		t.Errorf("%+v", r)
	}
}

func TestOrdemDosCodificadores(t *testing.T) {
	has := func(names ...string) func(string) bool {
		return func(n string) bool { return slices.Contains(names, n) }
	}
	if got := Encoders(has("x264enc", "vah264enc")); !slices.Equal(got, []Encoder{EncoderVA, EncoderX264}) {
		t.Errorf("%v", got)
	}
	if got := Encoders(has()); got != nil {
		t.Errorf("%v", got)
	}
	for _, e := range encoderOrder {
		d, err := encodePipeline(e.Hardware(), Qualities["720p60"], e)
		if err != nil || !strings.Contains(d, elements[e]) || strings.Contains(d, "%!") {
			t.Errorf("%s: %v %s", e, err, d)
		}
	}
}

func TestPoliticaDaCaptura(t *testing.T) {
	now := time.Now()
	p := newCapturePolicy(now)
	if p.onCaps(800, 600) != restartNone || p.onCaps(800, 600) != restartNone || p.onCaps(900, 600) != restartResize {
		t.Error("mudança de tamanho")
	}
	if r, err := p.check(now.Add(11 * time.Second)); r != restartTimeout || err != nil {
		t.Errorf("sem quadros: %q %v", r, err)
	}
	if !p.allow(now.Add(11*time.Second), restartTimeout) {
		t.Error("não deixou recomeçar")
	}
	if _, err := p.check(now.Add(22 * time.Second)); err != ErrStalled {
		t.Errorf("parada duas vezes: %v", err)
	}
	for i := range 5 {
		if !p.allow(now.Add(12*time.Second), restartResize) {
			t.Fatalf("recusou o recomeço %d", i)
		}
	}
	if p.allow(now.Add(12*time.Second), restartResize) {
		t.Error("não limitou os recomeços")
	}
}
