// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo && (linux || windows)

package media

import (
	"context"
	"log/slog"
	"testing"
	"time"
)

// TestRealEncoders uses every encoder of this computer with a test picture in the place of the
// screen.
func TestRealEncoders(t *testing.T) {
	encoders := AvailableEncoders()
	if len(encoders) == 0 {
		t.Skip("no H.264 encoder on this computer")
	}
	t.Log("codificadores:", encoders)
	for _, c := range []struct {
		quality  string
		software bool
	}{{"720p60", false}, {"1080p60", false}, {"720p30", true}} {
		t.Run(c.quality, func(t *testing.T) {
			if c.software && encoders[len(encoders)-1].Hardware() {
				t.Skip("no CPU encoder")
			}
			q, _ := FindQuality(c.quality)
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			begin := time.Now()
			s, err := StartScreen(ctx, ScreenOptions{Kind: SourceScreen, Quality: q, Pattern: "smpte", Software: c.software})
			if err != nil {
				t.Fatal(err)
			}
			info := s.Info()
			t.Logf("%+v, first picture in %v", info, time.Since(begin).Round(time.Millisecond))
			if c.software && info.Hardware {
				t.Errorf("encoder %s, software requested: %v", info.Encoder, c.software)
			}
			f := <-s.Video()
			if !f.Keyframe || !IsKeyframe(f.Data) {
				t.Error("did not start with a full frame")
			}
			// Half a second to settle, then count for 2 seconds.
			for end := time.After(500 * time.Millisecond); ; {
				select {
				case <-s.Video():
					continue
				case <-end:
				}
				break
			}
			frames, bytes, keys := 0, 0, 0
			var asked, answered time.Time
			for end := time.After(2 * time.Second); ; {
				select {
				case f := <-s.Video():
					frames++
					bytes += len(f.Data)
					if f.Keyframe {
						keys++
						if !asked.IsZero() && answered.IsZero() {
							answered = time.Now()
						}
					}
					if frames == info.FPS {
						asked = time.Now()
						if err := s.RequestKeyframe(Main); err != nil {
							t.Error(err)
						}
					}
					continue
				case err := <-s.Err():
					t.Fatal(err)
				case <-end:
				}
				break
			}
			t.Logf("%.1f fps, %d kbps, %d full frames, request met in %v", float64(frames)/2, bytes*8/2000, keys, answered.Sub(asked).Round(time.Millisecond))
			if frames < info.FPS*2*9/10 {
				t.Errorf("%d frames in 2 s", frames)
			}
			if answered.IsZero() || answered.Sub(asked) > 300*time.Millisecond {
				t.Error("request for a full frame not met in time")
			}
			if err := s.SetBitrate(Main, q.Kbps/2); err != nil {
				t.Error(err)
			}
			stop := time.Now()
			if err := s.Stop(); err != nil {
				t.Error(err)
			}
			if d := time.Since(stop); d > 3*time.Second {
				t.Errorf("took %v to stop", d)
			}
		})
	}
}

// count receives frames for a while and splits them by version.
func count(t *testing.T, s Screen, d time.Duration) (n [Tiers]int, keys [Tiers]int) {
	t.Helper()
	for end := time.After(d); ; {
		select {
		case f := <-s.Video():
			n[f.Tier]++
			if f.Keyframe {
				keys[f.Tier]++
			}
		case err := <-s.Err():
			t.Fatal(err)
		case <-end:
			return n, keys
		}
	}
}

func TestLightVersionAndQualityChange(t *testing.T) {
	if len(AvailableEncoders()) == 0 {
		t.Skip("no H.264 encoder on this computer")
	}
	s, err := StartScreen(context.Background(), ScreenOptions{Kind: SourceScreen, Quality: Qualities["1080p60"], Pattern: "smpte"})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Stop() }()
	count(t, s, 500*time.Millisecond)
	if n, _ := count(t, s, time.Second); n[Low] != 0 || n[Main] < s.Info().FPS*8/10 {
		t.Errorf("nobody on the light one: %v", n)
	}
	s.SetActive(Low, true)
	if n, keys := count(t, s, 1500*time.Millisecond); n[Low] < 30 || keys[Low] == 0 || n[Main] < s.Info().FPS {
		t.Errorf("with the light one on: %v, full %v", n, keys)
	}
	s.SetActive(Main, false)
	count(t, s, 300*time.Millisecond)
	if n, _ := count(t, s, time.Second); n[Main] != 0 || n[Low] < 20 {
		t.Errorf("only the light one: %v", n)
	}
	s.SetActive(Main, true)
	if err := s.RequestKeyframe(Main); err != nil {
		t.Error(err)
	}
	if _, keys := count(t, s, 500*time.Millisecond); keys[Main] == 0 {
		t.Error("the main one came back without a full frame")
	}
	begin := time.Now()
	if err := s.SetQuality(Qualities["480p30"]); err != nil {
		t.Fatal(err)
	}
	took := time.Since(begin)
	n, keys := count(t, s, time.Second)
	info := s.Info()
	t.Logf("change in %v, now %dx%d@%d, %v", took.Round(time.Millisecond), info.Width, info.Height, info.FPS, n)
	if info.Height != 480 || info.FPS != 30 || n[Main] < 22 || keys[Main] == 0 {
		t.Errorf("after the change: %+v %v %v", info, n, keys)
	}
}

func TestSourceChangeWithoutStopping(t *testing.T) {
	if len(AvailableEncoders()) == 0 {
		t.Skip("no H.264 encoder on this computer")
	}
	s, err := StartScreen(context.Background(), ScreenOptions{Kind: SourceScreen, Quality: Qualities["720p60"], Pattern: "smpte"})
	if err != nil {
		t.Fatal(err)
	}
	count(t, s, 500*time.Millisecond)
	if s.Audio() == nil {
		t.Fatal("without a sound channel, there is no changing to a source with sound")
	}
	for _, c := range []struct {
		kind SourceKind
		w, h int
	}{{SourceWindow, 960, 720}, {SourceScreen, 1280, 720}, {SourceWindow, 960, 720}} {
		begin := time.Now()
		if err := s.SetSource(context.Background(), Choice{Kind: c.kind}); err != nil {
			t.Fatal(err)
		}
		took := time.Since(begin)
		n, keys := count(t, s, time.Second)
		info := s.Info()
		t.Logf("%s: change in %v, now %dx%d, %v", c.kind, took.Round(time.Millisecond), info.Width, info.Height, n)
		limit := info.FPS // Through the CPU the pace is different.
		if info.Width != c.w || info.Height != c.h || n[Main] < limit*7/10 || keys[Main] == 0 {
			t.Errorf("after the change: %+v %v %v", info, n, keys)
		}
	}
	// A source that no encoder opens: the one before goes on.
	real := s.(*gstScreen)
	before := s.Info()
	real.mu.Lock()
	real.opts.Pattern = "nothing-like-this"
	real.mu.Unlock()
	if err := s.SetSource(context.Background(), Choice{Kind: SourceScreen}); err == nil {
		t.Error("changed to a source that does not exist")
	}
	if n, keys := count(t, s, time.Second); n[Main] == 0 || keys[Main] == 0 || s.Info() != before {
		t.Errorf("the source before did not come back: %+v %v %v", s.Info(), n, keys)
	}
	if err := s.Stop(); err != nil {
		t.Error(err)
	}
	if err := s.SetSource(context.Background(), Choice{Kind: SourceScreen}); err == nil {
		t.Error("changed the source of a stream that already stopped")
	}
}

// TestBrokenEncoder: a card that opens and then refuses the picture gives way to the next encoder, at the start and in
// the middle of the stream.
func TestBrokenEncoder(t *testing.T) {
	encoders := AvailableEncoders()
	if len(encoders) < 2 {
		t.Skip("a single encoder on this computer")
	}
	forget := func() {
		refused.Lock()
		clear(refused.ways)
		refused.Unlock()
	}
	for name, frames := range map[string]string{"at the start": "1", "in the middle": "60"} {
		t.Run(name, func(t *testing.T) {
			forget()
			defer forget()
			t.Setenv("GHOSTSEAT_TEST_BROKEN", string(encoders[0])+":"+frames)
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			s, err := StartScreen(ctx, ScreenOptions{Kind: SourceScreen, Quality: Qualities["720p30"], Pattern: "smpte"})
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = s.Stop() }()
			if frames == "1" && s.Info().Encoder == string(encoders[0]) {
				t.Fatalf("started with the broken encoder: %+v", s.Info())
			}
			last, end := time.Now(), time.After(9*time.Second)
			for run := true; run; {
				select {
				case <-s.Video():
					last = time.Now()
				case err := <-s.Err():
					t.Fatal("the stream ended:", err)
				case <-end:
					run = false
				}
			}
			if time.Since(last) > time.Second {
				t.Errorf("no video for %v", time.Since(last))
			}
			if s.Info().Encoder == string(encoders[0]) && len(encoders) > 1 && !s.Info().Hardware {
				t.Errorf("still on the broken encoder")
			}
			t.Logf("%+v", s.Info())
		})
	}
}

// A version for 30 frames per second has to come out at 30, on each way of encoding: twice the frames with the same
// weight is a worse picture.
func TestEachVersionHasItsPace(t *testing.T) {
	if len(AvailableEncoders()) == 0 || !AvailableEncoders()[0].Hardware() {
		t.Skip("no graphics card on this computer")
	}
	for _, avoid := range []string{"", string(pathVA)} {
		t.Run("without "+avoid, func(t *testing.T) {
			t.Setenv("GHOSTSEAT_AVOID", avoid)
			s, err := StartScreen(context.Background(), ScreenOptions{Kind: SourceScreen, Quality: Qualities["1080p60"], Pattern: "smpte"})
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = s.Stop() }()
			t.Log(s.Info().Encoder)
			for _, name := range []string{"360p30", "720p30", "720p60"} {
				tier, _ := PickTier(name)
				s.SetActive(tier, true)
				count(t, s, time.Second)
				n, _ := count(t, s, 2*time.Second)
				s.SetActive(tier, false)
				fps := s.Layer(tier).FPS
				t.Logf("%s: %d frames in 2 s, main %d", name, n[tier], n[Main])
				if n[tier] > fps*2+4 {
					t.Errorf("%s came out at %d frames per second", name, n[tier]/2)
				}
			}
		})
	}
}

// TestBenchmarkStops: a stream that starts ends the test of the computer at once.
func TestBenchmarkStops(t *testing.T) {
	if len(AvailableEncoders()) == 0 {
		t.Skip("no H.264 encoder on this computer")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 600*time.Millisecond)
	defer cancel()
	begin := time.Now()
	best, _ := Benchmark(ctx, slog.New(slog.DiscardHandler))
	if took := time.Since(begin); best != "" || took > 4*time.Second {
		t.Errorf("answered %q after %v", best, took)
	}
}
