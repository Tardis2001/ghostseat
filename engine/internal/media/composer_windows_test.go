// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo

package media

import (
	"context"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// onlyCompute leaves pathCompute as the only way through the card.
func onlyCompute(t *testing.T) {
	before := gpuPaths
	gpuPaths = []path{pathCompute}
	t.Cleanup(func() { gpuPaths = before })
}

func testLog(t *testing.T) *slog.Logger { return slog.New(slog.NewTextHandler(t.Output(), nil)) }

func startCompute(t *testing.T, o ScreenOptions) *gstScreen {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	o.Log = testLog(t)
	s, err := StartScreen(ctx, o)
	if err != nil {
		t.Fatal(err)
	}
	real := s.(*gstScreen)
	t.Cleanup(func() { _ = s.Stop() })
	if real.chain.how.path != pathCompute {
		t.Fatalf("the picture took another way: %v", real.chain.how)
	}
	return real
}

// TestComputeColours decodes what was encoded and looks at the colours.
func TestComputeColours(t *testing.T) {
	launch, err := exec.LookPath("gst-launch-1.0")
	if err != nil {
		t.Skip("no gst-launch")
	}
	onlyCompute(t)
	for name, want := range map[string][3]int{"red": {255, 0, 0}, "green": {0, 255, 0}, "blue": {0, 0, 255}, "white": {255, 255, 255}} {
		t.Run(name, func(t *testing.T) {
			s := startCompute(t, ScreenOptions{Kind: SourceScreen, Quality: Qualities["720p30"], Pattern: name})
			var video []byte
			for end := time.After(3 * time.Second); len(video) == 0 || end != nil; {
				select {
				case f := <-s.Video():
					video = append(video, f.Data...)
					continue
				case err := <-s.Err():
					t.Fatal(err)
				case <-end:
				}
				break
			}
			dir := t.TempDir()
			in, out := filepath.Join(dir, "in.h264"), filepath.Join(dir, "out.rgb")
			if err := os.WriteFile(in, video, 0o600); err != nil {
				t.Fatal(err)
			}
			slash := filepath.ToSlash
			text, err := exec.Command(launch, "-q", "filesrc", "location="+slash(in), "!", "h264parse", "!", "openh264dec", "!", "videoconvert", "!", "video/x-raw,format=RGB", "!", "filesink", "location="+slash(out)).CombinedOutput()
			if err != nil {
				t.Fatalf("decode: %v\n%s", err, text)
			}
			rgb, err := os.ReadFile(out)
			if err != nil {
				t.Fatal(err)
			}
			w, h := s.Info().Width, s.Info().Height
			stride := (w*3 + 3) &^ 3
			frame := stride * h
			if len(rgb) < frame*30 {
				t.Fatalf("only %d frames", len(rgb)/frame)
			}
			last := rgb[(len(rgb)/frame-1)*frame:]
			for _, at := range [][2]int{{2, 2}, {w / 2, h / 2}, {w - 3, h - 3}} {
				p := last[at[1]*stride+at[0]*3:]
				for i := range want {
					if d := int(p[i]) - want[i]; d < -12 || d > 12 {
						t.Errorf("at %v: %v, want %v", at, p[:3], want)
						break
					}
				}
			}
		})
	}
}

func TestComputePace(t *testing.T) {
	onlyCompute(t)
	s := startCompute(t, ScreenOptions{Kind: SourceScreen, Quality: Qualities["720p60"], Pattern: "smpte"})
	count(t, s, 500*time.Millisecond)
	s.SetActive(Low, true)
	n, keys := count(t, s, 3*time.Second)
	t.Logf("%+v: %v, full %v", s.Info(), n, keys)
	if n[Main] < s.Info().FPS*2 || n[Low] < 60 || keys[Low] == 0 {
		t.Errorf("weak: %v %v", n, keys)
	}
	s.SetActive(Low, false)
	count(t, s, 300*time.Millisecond)
	if n, _ := count(t, s, time.Second); n[Low] != 0 {
		t.Errorf("the light one did not stop: %v", n)
	}
	if err := s.SetSource(context.Background(), Choice{Kind: SourceWindow}); err != nil {
		t.Fatal(err)
	}
	if n, _ := count(t, s, time.Second); n[Main] < s.Info().FPS*6/10 || s.Info().Width != 960 {
		t.Errorf("after the change of source: %+v %v", s.Info(), n)
	}
	diagnose(s.log, s.chain.pipeline)
	t.Log("other ways:", otherWays(attempt{EncoderAMF, pathD3DShort}))
}

// TestChangeOfWay goes from the usual path to this one and back in the middle of a stream, as the tuner does.
func TestChangeOfWay(t *testing.T) {
	s, err := StartScreen(context.Background(), ScreenOptions{Kind: SourceScreen, Quality: Qualities["720p60"], Pattern: "smpte", Log: testLog(t)})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Stop() }()
	real := s.(*gstScreen)
	count(t, s, 500*time.Millisecond)
	usual := real.chain.how
	for _, to := range []attempt{{usual.enc, pathCompute}, usual} {
		begin := time.Now()
		real.changeWay(real.chain, to)
		took := time.Since(begin)
		n, keys := count(t, s, 2*time.Second)
		t.Logf("%v in %v: %d frames", real.chain.how, took.Round(time.Millisecond), n[Main])
		if real.chain.how != to || n[Main] < s.Info().FPS || keys[Main] == 0 {
			t.Errorf("wanted %v: %v %v", to, n, keys)
		}
	}
}
