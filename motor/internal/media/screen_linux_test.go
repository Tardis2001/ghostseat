// SPDX-License-Identifier: AGPL-3.0-only

//go:build linux && cgo

package media

import (
	"context"
	"testing"
	"time"
)

// TestCodificaDeVerdade usa cada codificador deste computador com uma imagem de teste no lugar da
// tela.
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
			// Meio segundo para assentar; depois conta 2 segundos.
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
						if err := s.RequestKeyframe(); err != nil {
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
			if err := s.SetBitrate(q.Kbps / 2); err != nil {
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
