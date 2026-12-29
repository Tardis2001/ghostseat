// SPDX-License-Identifier: AGPL-3.0-only

package media

import (
	"context"
	"log/slog"
	"time"
)

// benchOrder are the qualities tested, from the heaviest to the lightest.
var benchOrder = []string{"1080p60", "1080p30", "720p60", "720p30", "480p30", "360p30"}

// Benchmark encodes a moving picture for a little over a second in each quality, until it finds the highest one
// this computer can sustain. It does not show or capture anything. Cancelled, it answers nothing.
func Benchmark(ctx context.Context, log *slog.Logger) (best string, info Info) {
	for _, name := range benchOrder {
		if ctx.Err() != nil {
			return "", Info{}
		}
		q := Qualities[name]
		s, err := StartScreen(ctx, ScreenOptions{Kind: SourceScreen, Quality: q, Pattern: "smpte", Log: log})
		if err != nil {
			log.Warn("computer test", "quality", name, "err", err)
			return "", Info{}
		}
		info = s.Info()
		// The start does not count: the graphics card is still waking up.
		warm := time.After(400 * time.Millisecond)
		for run := true; run; {
			select {
			case <-s.Video():
			case <-warm:
				run = false
			case <-ctx.Done():
				_ = s.Stop()
				return "", Info{}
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
			case <-ctx.Done():
				_ = s.Stop()
				return "", Info{}
			}
		}
		_ = s.Stop()
		// Without a card the capture already came limited: what counts is the quality that really came out.
		if info.Height < q.Height || info.FPS < q.FPS {
			continue
		}
		if float64(frames) >= 0.93*float64(q.FPS)*measure.Seconds() {
			return name, info
		}
		log.Info("computer test", "quality", name, "frames", frames)
	}
	return benchOrder[len(benchOrder)-1], info
}
