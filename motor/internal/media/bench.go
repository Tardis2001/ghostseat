// SPDX-License-Identifier: AGPL-3.0-only

package media

import (
	"context"
	"log/slog"
	"time"
)

// benchOrder são as qualidades testadas, da mais pesada para a mais leve.
var benchOrder = []string{"1080p60", "720p60", "720p30", "480p30"}

// Benchmark codifica uma imagem em movimento por pouco mais de um segundo em cada qualidade, até achar
// a maior que este computador sustenta. Não mostra nem captura nada.
func Benchmark(ctx context.Context, log *slog.Logger) (best string, info Info) {
	for _, name := range benchOrder {
		q := Qualities[name]
		s, err := StartScreen(ctx, ScreenOptions{Kind: SourceScreen, Quality: q, Pattern: "smpte", Log: log})
		if err != nil {
			log.Warn("teste do computador", "qualidade", name, "err", err)
			return "", Info{}
		}
		info = s.Info()
		// O começo não conta: a placa ainda está acordando.
		warm := time.After(400 * time.Millisecond)
		for run := true; run; {
			select {
			case <-s.Video():
			case <-warm:
				run = false
			}
		}
		frames := 0
		const measure = time.Second
		end := time.After(measure)
		for run := true; run; {
			select {
			case <-s.Video():
				frames++
			case <-end:
				run = false
			}
		}
		_ = s.Stop()
		// Sem placa, a captura já veio limitada: o que conta é a qualidade que saiu de verdade.
		if info.Height < q.Height || info.FPS < q.FPS {
			continue
		}
		if float64(frames) >= 0.93*float64(q.FPS)*measure.Seconds() {
			return name, info
		}
		log.Info("teste do computador", "qualidade", name, "quadros", frames)
	}
	return benchOrder[len(benchOrder)-1], info
}
