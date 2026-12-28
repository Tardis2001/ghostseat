// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"testing"
	"time"
)

func TestPauses(t *testing.T) {
	now := time.Unix(1000, 0)
	var p pauses
	frames := func(n int, gap time.Duration) (found time.Duration) {
		for range n {
			now = now.Add(gap)
			found = max(found, p.add(now))
		}
		return found
	}
	if got := frames(120, 16*time.Millisecond); got != 0 {
		t.Fatalf("a normal stream: %v", got)
	}
	if got := frames(1, 700*time.Millisecond); got != 700*time.Millisecond {
		t.Fatalf("a freeze: %v", got)
	}
	if got := frames(20, 800*time.Millisecond); got != 0 {
		t.Fatalf("a still screen: %v", got)
	}
	frames(120, 16*time.Millisecond)
	if got := frames(1, 150*time.Millisecond); got != 0 {
		t.Fatalf("a short one: %v", got)
	}
}
