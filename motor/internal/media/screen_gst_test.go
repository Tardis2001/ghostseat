// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo && (linux || windows)

package media

import (
	"context"
	"testing"
	"time"
)

// TestRealEncoders uses every encoder of this computer with a test picture in the place of the
// screen.
func TestCodificaDeVerdade(t *testing.T) {
	encoders := AvailableEncoders()
	if len(encoders) == 0 {
		t.Skip("sem codificador H.264 neste computador")
	}
	t.Log("codificadores:", encoders)
	for _, c := range []struct {
		quality  string
		software bool
	}{{"720p60", false}, {"1080p60", false}, {"720p30", true}} {
		t.Run(c.quality, func(t *testing.T) {
			if c.software && encoders[len(encoders)-1].Hardware() {
				t.Skip("sem codificador no processador")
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
			t.Logf("%+v, primeira imagem em %v", info, time.Since(begin).Round(time.Millisecond))
			if c.software && info.Hardware {
				t.Errorf("codificador %s, software pedido: %v", info.Encoder, c.software)
			}
			f := <-s.Video()
			if !f.Keyframe || !IsKeyframe(f.Data) {
				t.Error("não começou por um quadro completo")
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
			t.Logf("%.1f fps, %d kbps, %d quadros completos, pedido atendido em %v", float64(frames)/2, bytes*8/2000, keys, answered.Sub(asked).Round(time.Millisecond))
			if frames < info.FPS*2*9/10 {
				t.Errorf("%d quadros em 2 s", frames)
			}
			if answered.IsZero() || answered.Sub(asked) > 300*time.Millisecond {
				t.Error("pedido de quadro completo não atendido a tempo")
			}
			if err := s.SetBitrate(Main, q.Kbps/2); err != nil {
				t.Error(err)
			}
			stop := time.Now()
			if err := s.Stop(); err != nil {
				t.Error(err)
			}
			if d := time.Since(stop); d > 3*time.Second {
				t.Errorf("demorou %v para parar", d)
			}
		})
	}
}

// count receives frames for a while and splits them by version.
func count(t *testing.T, s Screen, d time.Duration) (n [tiers]int, keys [tiers]int) {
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

func TestVersaoLeveETrocaDeQualidade(t *testing.T) {
	if len(AvailableEncoders()) == 0 {
		t.Skip("sem codificador H.264 neste computador")
	}
	s, err := StartScreen(context.Background(), ScreenOptions{Kind: SourceScreen, Quality: Qualities["1080p60"], Pattern: "smpte"})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Stop() }()
	count(t, s, 500*time.Millisecond)
	if n, _ := count(t, s, time.Second); n[Low] != 0 || n[Main] < s.Info().FPS*8/10 {
		t.Errorf("sem ninguém na leve: %v", n)
	}
	s.SetActive(Low, true)
	if n, keys := count(t, s, 1500*time.Millisecond); n[Low] < 30 || keys[Low] == 0 || n[Main] < s.Info().FPS {
		t.Errorf("com a leve ligada: %v, completos %v", n, keys)
	}
	s.SetActive(Main, false)
	count(t, s, 300*time.Millisecond)
	if n, _ := count(t, s, time.Second); n[Main] != 0 || n[Low] < 20 {
		t.Errorf("só a leve: %v", n)
	}
	s.SetActive(Main, true)
	if err := s.RequestKeyframe(Main); err != nil {
		t.Error(err)
	}
	if _, keys := count(t, s, 500*time.Millisecond); keys[Main] == 0 {
		t.Error("a principal voltou sem um quadro completo")
	}
	begin := time.Now()
	if err := s.SetQuality(Qualities["480p30"]); err != nil {
		t.Fatal(err)
	}
	took := time.Since(begin)
	n, keys := count(t, s, time.Second)
	info := s.Info()
	t.Logf("troca em %v, agora %dx%d@%d, %v", took.Round(time.Millisecond), info.Width, info.Height, info.FPS, n)
	if info.Height != 480 || info.FPS != 30 || n[Main] < 22 || keys[Main] == 0 {
		t.Errorf("depois da troca: %+v %v %v", info, n, keys)
	}
}

func TestTrocaDeFonteSemParar(t *testing.T) {
	if len(AvailableEncoders()) == 0 {
		t.Skip("sem codificador H.264 neste computador")
	}
	s, err := StartScreen(context.Background(), ScreenOptions{Kind: SourceScreen, Quality: Qualities["720p60"], Pattern: "smpte"})
	if err != nil {
		t.Fatal(err)
	}
	count(t, s, 500*time.Millisecond)
	if s.Audio() == nil {
		t.Fatal("sem canal de som, não dá para trocar para uma fonte com som")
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
		t.Logf("%s: troca em %v, agora %dx%d, %v", c.kind, took.Round(time.Millisecond), info.Width, info.Height, n)
		limit := info.FPS // Through the CPU the pace is different.
		if info.Width != c.w || info.Height != c.h || n[Main] < limit*7/10 || keys[Main] == 0 {
			t.Errorf("depois da troca: %+v %v %v", info, n, keys)
		}
	}
	if err := s.Stop(); err != nil {
		t.Error(err)
	}
	if err := s.SetSource(context.Background(), Choice{Kind: SourceScreen}); err == nil {
		t.Error("trocou a fonte de uma transmissão que já parou")
	}
}
