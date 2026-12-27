// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"testing"
	"time"

	"github.com/wycktor-dev/ghostseat/engine/internal/media"
)

func TestSlowConnectionGetsLightVersion(t *testing.T) {
	var c chooser
	now := time.Now()
	// run moves the clock with the connection at a value and says when the version changed.
	run := func(d time.Duration, want int, loss float64) (changed time.Duration) {
		start, before := now, c.tier
		for now.Sub(start) < d {
			now = now.Add(100 * time.Millisecond)
			if c.step(now, want, 2000, 1200, loss) != before {
				return now.Sub(start)
			}
		}
		return 0
	}
	if run(5*time.Second, 4000, 0) != 0 || c.tier != media.Main {
		t.Fatal("switched with a good connection")
	}
	if run(time.Second, 1000, 0) != 0 {
		t.Fatal("switched over a short drop")
	}
	run(time.Second, 4000, 0)
	if d := run(5*time.Second, 1000, 0); d < weakFor || d > weakFor+300*time.Millisecond || c.tier != media.Low {
		t.Fatalf("went to the light one after %v", d)
	}
	if run(time.Minute, 1200, 0.05) != 0 {
		t.Fatal("tried to come back with loss")
	}
	if d := run(time.Minute, 1200, 0); d == 0 || c.tier != media.Main {
		t.Fatal("did not try to come back")
	}
	// It failed soon: the next try takes longer.
	run(5*time.Second, 1000, 0)
	if c.tier != media.Low || c.retry <= retryFirst*2 {
		t.Fatalf("version %v, wait %v", c.tier, c.retry)
	}
	if d := run(10*time.Minute, 1200, 0); d < c.retry {
		t.Fatalf("came back too early: %v", d)
	}
	run(2*time.Minute, 4000, 0)
	if c.retry != retryFirst {
		t.Fatalf("the wait did not go back to the start: %v", c.retry)
	}
}
