// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo

package media

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/wycktor-dev/ghostseat/engine/internal/media/cardqueue"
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
			w, h := s.Info().Width, s.Info().Height
			last, stride := decode(t, video, w, h)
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
}

// desktopOf is the picture of the only monitor of a test machine.
func desktopOf(t *testing.T, q string) *gstScreen {
	return startCompute(t, ScreenOptions{Kind: SourceScreen, Quality: Qualities[q]})
}

// perSecond counts the frames of a stream for a while, of a screen where only the test does something.
func perSecond(t *testing.T, s *gstScreen, d time.Duration) float64 {
	n, _ := count(t, s, d)
	return float64(n[Main]) / d.Seconds()
}

// TestOnlyNewPictures: a still screen goes out at half the pace, and a busy one at the pace of the stream.
func TestOnlyNewPictures(t *testing.T) {
	onlyCompute(t)
	s := desktopOf(t, "720p60")
	want := float64(s.Info().FPS)
	count(t, s, time.Second)
	before := s.Captured()
	fps := perSecond(t, s, 4*time.Second)
	t.Logf("still: %.0f of %.0f per second, %d new pictures", fps, want, s.Captured()-before)
	if fps < want*0.35 || fps > want*0.75 {
		t.Errorf("a still screen goes out at %.0f per second", fps)
	}
	due, ok := s.Due()
	if !ok || due == 0 {
		t.Error("does not say how many frames there were")
	}
	stop := busyWindow(t, 640, 360)
	defer stop()
	time.Sleep(3 * time.Second)
	count(t, s, 200*time.Millisecond)
	before = s.Captured()
	fps = perSecond(t, s, 4*time.Second)
	t.Logf("busy: %.0f per second, %d new pictures", fps, s.Captured()-before)
	if fps < want*0.75 || fps > want*1.1 {
		t.Errorf("a busy screen goes out at %.0f per second", fps)
	}
}

// TestSixty: 60 pictures per second go in, and 60 come out. Without a card a stream is limited to 30, so this one is put
// together by hand, small enough for the CPU.
func TestSixty(t *testing.T) {
	onlyCompute(t)
	s := startCompute(t, ScreenOptions{Kind: SourceScreen, Quality: Qualities["360p30"], Pattern: "smpte"})
	enc := s.chain.how.enc
	s.chain.close()
	c, err := s.build(attempt{enc, pathCompute}, versions(Qualities["360p60"]))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := c.run(ctx); err != nil {
		t.Fatal(err)
	}
	s.mu.Lock()
	s.chain = c
	s.mu.Unlock()
	count(t, s, time.Second)
	captured, due := s.Captured(), c.due.Load()
	fps := perSecond(t, s, 5*time.Second)
	t.Logf("%.1f per second came out, %d captured, %d due", fps, (s.Captured()-captured)/5, (c.due.Load()-due)/5)
	if fps < 55 || fps > 63 {
		t.Error("the pace is wrong")
	}
}

// busyWindow is another program that draws all the time, with the card. With more steps, it draws as fast as it can, like a
// game without a limit.
func busyWindow(t *testing.T, w, h int, more ...string) (stop func()) {
	t.Helper()
	launch, err := exec.LookPath("gst-launch-1.0")
	if err != nil {
		t.Skip("no gst-launch")
	}
	args := []string{"-q", "d3d11testsrc", fmt.Sprintf("is-live=%t", len(more) == 0), "pattern=snow", "!", fmt.Sprintf("video/x-raw(memory:D3D11Memory),width=%d,height=%d,framerate=60/1", w, h), "!"}
	args = append(args, more...)
	cmd := exec.Command(launch, append(args, "d3d11videosink", "sync=false")...)
	var said bytes.Buffer
	cmd.Stdout, cmd.Stderr = &said, &said
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	ended := make(chan struct{})
	go func() { _ = cmd.Wait(); close(ended) }()
	return func() {
		select {
		case <-ended:
			t.Errorf("the other program ended by itself: %s", said.String())
		default:
			_ = cmd.Process.Kill()
			<-ended
		}
	}
}

// decode turns H.264 into pictures and returns the last one: RGB, with the size of each line.
func decode(t *testing.T, video []byte, w, h int) (rgb []byte, stride int) {
	t.Helper()
	launch, err := exec.LookPath("gst-launch-1.0")
	if err != nil {
		t.Skip("no gst-launch")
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
	if rgb, err = os.ReadFile(out); err != nil {
		t.Fatal(err)
	}
	stride = (w*3 + 3) &^ 3
	if len(rgb) < stride*h {
		t.Fatal("no picture")
	}
	return rgb[(len(rgb)/(stride*h)-1)*stride*h:], stride
}

func record(t *testing.T, s *gstScreen, d time.Duration) (video []byte) {
	t.Helper()
	for end := time.After(d); ; {
		select {
		case f := <-s.Video():
			if f.Tier == Main {
				video = append(video, f.Data...)
			}
		case err := <-s.Err():
			t.Fatal(err)
		case <-end:
			return video
		}
	}
}

// TestPointer draws the three kinds of pointer of Windows over a white screen. A test machine has no mouse, so the shapes
// come from here.
func TestPointer(t *testing.T) {
	onlyCompute(t)
	const size = 64
	colour := make([]byte, size*size*4) // The left half is solid red, the right one lets everything through.
	masked := make([]byte, size*size*4) // The left half is solid blue, the right one inverts.
	mono := make([]byte, 2*size*size/8) // From left to right, 16 points each: black, white, clear, inverted.
	for y := range size {
		for x := range size {
			at := (y*size + x) * 4
			if x < size/2 {
				copy(colour[at:], []byte{0, 0, 255, 255})
				copy(masked[at:], []byte{255, 0, 0, 0})
			} else {
				copy(masked[at:], []byte{255, 255, 255, 255})
			}
		}
		row := y * size / 8
		copy(mono[row:], []byte{0, 0, 0, 0, 255, 255, 255, 255})
		copy(mono[size*size/8+row:], []byte{0, 0, 255, 255, 0, 0, 255, 255})
	}
	black, white, red, blue := [3]int{0, 0, 0}, [3]int{255, 255, 255}, [3]int{255, 0, 0}, [3]int{0, 0, 255}
	s := startCompute(t, ScreenOptions{Kind: SourceScreen, Quality: Qualities["1080p30"], Pattern: "white"})
	info := s.Info()
	look := func(name string, want map[[2]int][3]int) {
		record(t, s, 500*time.Millisecond)
		if err := s.RequestKeyframe(Main); err != nil {
			t.Fatal(err)
		}
		rgb, stride := decode(t, record(t, s, 2*time.Second), info.Width, info.Height)
		for at, c := range want {
			// The places are of the monitor, and the stream may be smaller.
			p := rgb[at[1]*info.Height/1080*stride+at[0]*info.Width/1920*3:]
			for i := range c {
				if d := int(p[i]) - c[i]; d < -40 || d > 40 {
					t.Errorf("%s at %v: %v, want %v", name, at, p[:3], c)
					break
				}
			}
		}
	}
	q := s.chain.composer.queue
	q.Pretend(cardqueue.PointerColour, size, size, size*4, colour, 400, 300, 0)
	look("colour", map[[2]int][3]int{{416, 332}: red, {448, 332}: white, {390, 332}: white, {416, 290}: white, {416, 370}: white})
	q.Pretend(cardqueue.PointerMasked, size, size, size*4, masked, 1000, 700, 0)
	look("masked", map[[2]int][3]int{{1016, 732}: blue, {1048, 732}: black, {416, 332}: white})
	q.Pretend(cardqueue.PointerMono, size, 2*size, size/8, mono, -8, 500, 0)
	look("mono, partly outside", map[[2]int][3]int{{2, 532}: black, {16, 532}: white, {32, 532}: white, {48, 532}: black})
}

// TestTurnedMonitor: the panel gives the picture lying down, and people see it as it is on the desk. The directions are the ones
// of the example of Microsoft for the desktop duplication.
func TestTurnedMonitor(t *testing.T) {
	onlyCompute(t)
	s := startCompute(t, ScreenOptions{Kind: SourceScreen, Quality: Qualities["720p30"], Pattern: "gradient"})
	// The light at the four sides, in the order of the clock, from the top.
	light := func(quarters int) (out [4]int) {
		s.chain.composer.queue.Pretend(cardqueue.PointerColour, 1, 1, 4, make([]byte, 4), 0, 0, quarters)
		record(t, s, 500*time.Millisecond)
		_ = s.RequestKeyframe(Main)
		w, h := s.Info().Width, s.Info().Height
		rgb, stride := decode(t, record(t, s, 2*time.Second), w, h)
		for i, at := range [4][2]int{{w / 2, 4}, {w - 5, h / 2}, {w / 2, h - 5}, {4, h / 2}} {
			out[i] = int(rgb[at[1]*stride+at[0]*3+1])
		}
		return out
	}
	straight := light(0)
	t.Log("straight:", straight)
	if d := straight[0] - straight[2]; d > -100 && d < 100 {
		t.Skip("the test picture has no top and bottom")
	}
	for quarters := 1; quarters < 4; quarters++ {
		got := light(quarters)
		t.Logf("%d: %v", quarters*90, got)
		for side := range got {
			if d := got[(side+quarters)%4] - straight[side]; d < -40 || d > 40 {
				t.Errorf("turned by %d: %v from %v", quarters*90, got, straight)
				break
			}
		}
	}
}
