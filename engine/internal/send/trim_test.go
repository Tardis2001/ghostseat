// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"math"
	"testing"
	"time"
)

func TestTheWeightThatWasChosenIsTheOneThatGoesOut(t *testing.T) {
	// off is how much the encoder delivers for each kbps asked, and busy how much of it the picture uses.
	run := func(off, busy float64) float64 {
		var c trim
		now, asked, out := time.Now(), 15_000, 0.0
		for i := range 300 {
			now = now.Add(100 * time.Millisecond)
			c.add(int(float64(asked) * off * busy * 100 / 8))
			asked = c.step(now, 15_000)
			if i >= 200 {
				out += float64(asked) * off * busy / 100
			}
		}
		return out
	}
	for _, c := range []struct{ off, busy, want float64 }{{1, 1, 15_000}, {1.2, 1, 15_000}, {1.03, 1, 15_450}, {1, 0.1, 1500}} {
		if got := run(c.off, c.busy); math.Abs(got-c.want) > c.want*0.05 {
			t.Errorf("encoder %v, picture %v: %.0f kbps, want %.0f", c.off, c.busy, got, c.want)
		}
	}
}
