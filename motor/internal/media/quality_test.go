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

func TestJeitosDeCodificar(t *testing.T) {
	has := func(missing ...string) func(string) bool {
		return func(n string) bool { return !slices.Contains(missing, n) }
	}
	got := attempts([]Encoder{EncoderVA, EncoderX264}, pathGL, has())
	want := []attempt{{EncoderVA, pathGL}, {EncoderX264, pathGL}, {EncoderVA, pathCPU}, {EncoderX264, pathCPU}}
	if !slices.Equal(got, want) {
		t.Errorf("%v", got)
	}
	if got := attempts([]Encoder{EncoderVA}, pathGL, has("vapostproc")); !slices.Equal(got, []attempt{{EncoderVA, pathCPU}}) {
		t.Errorf("sem vapostproc: %v", got)
	}
	main := Qualities["1080p60"]
	low := lowOf(main)
	if low.Height != 480 || low.FPS != 30 || low.Width != 848 {
		t.Errorf("versão leve: %+v", low)
	}
	for _, p := range []path{pathGL, pathD3D, pathCPU} {
		for e := range elements {
			d, err := encodePipeline(attempt{e, p}, [tiers]Layer{Main: main, Low: low})
			if err != nil || strings.Count(d, elements[e]+" ") != 2 || strings.Contains(d, "%!") {
				t.Errorf("%s %s: %v %s", p, e, err, d)
			}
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
