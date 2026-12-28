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
		{3440, 1440, 2576, 1080}, // ultrawide
		{1280, 720, 1280, 720},   // never enlarges
		{801, 603, 784, 592},     // small window
		{1080, 1920, 608, 1080},  // portrait
		{0, 0, 1920, 1080},
	} {
		if l := q.Fit(c.srcW, c.srcH); l.Width != c.w || l.Height != c.h {
			t.Errorf("%dx%d became %dx%d, want %dx%d", c.srcW, c.srcH, l.Width, l.Height, c.w, c.h)
		}
	}
	if l, err := FindQuality(""); err != nil || l != Qualities["720p60"] {
		t.Errorf("default: %+v %v", l, err)
	}
	if _, err := FindQuality("8k"); err == nil {
		t.Error("accepted 8k")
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

func TestWaysOfEncoding(t *testing.T) {
	has := func(missing ...string) func(string) bool {
		return func(n string) bool { return !slices.Contains(missing, n) }
	}
	got := attempts([]Encoder{EncoderVA, EncoderX264}, []path{pathVA, pathGL}, has())
	want := []attempt{{EncoderVA, pathVA}, {EncoderVA, pathGL}, {EncoderX264, pathGL}, {EncoderVA, pathCPU}, {EncoderX264, pathCPU}}
	if !slices.Equal(got, want) {
		t.Errorf("%v", got)
	}
	if got := attempts([]Encoder{EncoderVA}, []path{pathVA, pathGL}, has("vapostproc")); !slices.Equal(got, []attempt{{EncoderVA, pathCPU}}) {
		t.Errorf("no vapostproc: %v", got)
	}
	main := Qualities["1080p60"]
	low := lowOf(main)
	if low.Height != 480 || low.FPS != 30 || low.Width != 848 {
		t.Errorf("light version: %+v", low)
	}
	for _, p := range []path{pathVA, pathGL, pathD3D, pathCPU} {
		for e := range elements {
			d, err := encodePipeline(attempt{e, p}, [Tiers]Layer{Main: main, Low: low})
			if err != nil || strings.Count(d, elements[e]+" ") != 2 || strings.Contains(d, "%!") {
				t.Errorf("%s %s: %v %s", p, e, err, d)
			}
		}
	}
}

func TestCapturePolicy(t *testing.T) {
	now := time.Now()
	p := newCapturePolicy(now)
	if p.onCaps(800, 600) != restartNone || p.onCaps(800, 600) != restartNone || p.onCaps(900, 600) != restartResize {
		t.Error("change of size")
	}
	if r, err := p.check(now.Add(11 * time.Second)); r != restartTimeout || err != nil {
		t.Errorf("no frames: %q %v", r, err)
	}
	if !p.allow(now.Add(11*time.Second), restartTimeout) {
		t.Error("did not allow a restart")
	}
	if _, err := p.check(now.Add(22 * time.Second)); err != ErrStalled {
		t.Errorf("stopped twice: %v", err)
	}
	for i := range 5 {
		if !p.allow(now.Add(12*time.Second), restartResize) {
			t.Fatalf("refused restart %d", i)
		}
	}
	if p.allow(now.Add(12*time.Second), restartResize) {
		t.Error("did not limit the restarts")
	}
}

func TestChosenBitrate(t *testing.T) {
	q := Qualities["1080p60"]
	for _, c := range []struct {
		kbps, want, lo int
	}{{0, 12000, 2000}, {12000, 12000, 2000}, {3000, 3000, 1500}, {100, 500, 250}, {90000, 50000, 2000}} {
		if got := q.WithBitrate(c.kbps); got.Kbps != c.want || got.MinKbps != c.lo || got.Height != 1080 {
			t.Errorf("%d kbps: %+v", c.kbps, got)
		}
	}
	if low := lowOf(q.WithBitrate(1000)); low.Kbps != 1000 {
		t.Errorf("the light version went over the choice: %d", low.Kbps)
	}
}

func TestVersions(t *testing.T) {
	names := func(main Layer) (out []string) {
		for i, l := range versions(main) {
			if Tier(i) >= Picks && l.Kbps > 0 {
				out = append(out, Tier(i).String())
				if l.Height > main.Height || l.FPS > main.FPS || l.Kbps > main.Kbps {
					t.Errorf("%v is larger than the stream %+v: %+v", Tier(i), main, l)
				}
			}
		}
		return out
	}
	for _, c := range []struct {
		main string
		want []string
	}{
		{"1080p60", []string{"360p30", "360p60", "480p30", "480p60", "720p30", "720p60", "1080p30"}},
		{"720p30", []string{"360p30", "480p30"}},
		{"360p30", nil},
	} {
		if got := names(Qualities[c.main]); !slices.Equal(got, c.want) {
			t.Errorf("%s: %v, want %v", c.main, got, c.want)
		}
	}
	// Each quality follows the level of the bitrate of the stream, and the one apart is the same picture.
	high := versions(Qualities["1080p60"].WithBitrate(24_000))
	if t60, _ := PickTier("720p60"); high[t60].Kbps != 12000 || high[Low].Kbps != 1200 || high[Thin] != high[Main] {
		t.Errorf("high level: %+v", high)
	}
	if t30, _ := PickTier("480p30"); high[t30].Kbps != 4000 || high[t30].FPS != 30 {
		t.Errorf("480p30 picked by hand on the high level: %+v", high[t30])
	}
	// A monitor of 59 Hz does not turn the same quality into another one.
	odd := Qualities["720p60"]
	odd.FPS = 59
	if got := names(odd); slices.Contains(got, "720p60") {
		t.Errorf("59 Hz: %v", got)
	}
}
