// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"testing"
	"time"
)

const piece = 20 * time.Millisecond

func TestOldSoundDoesNotGoOnAfterAStutter(t *testing.T) {
	var c audioClock
	var tr audioTrack
	t0 := time.Now()
	sent, skipped := 0, time.Duration(0)
	// arrive tells the clock that piece n, captured at n*20 ms, arrived at `when`.
	arrive := func(n int, when time.Duration) bool {
		at, ok := c.stamp(t0.Add(when), time.Duration(n+1)*piece)
		if !ok {
			return false
		}
		skip, ok := tr.gap(at, piece)
		if ok {
			sent++
			skipped += skip
		}
		return ok
	}
	n := 0
	for ; n < 100; n++ {
		if !arrive(n, time.Duration(n+1)*piece+time.Duration(n%3)*4*time.Millisecond) {
			t.Fatalf("normal piece %d did not go on", n)
		}
	}
	// A 700 ms stutter: 35 pieces arrive together.
	back := time.Duration(n+35) * piece
	old := 0
	for i := range 35 {
		if arrive(n+i, back+time.Duration(i)*100*time.Microsecond) {
			old++
		}
	}
	if old > 6 {
		t.Fatalf("%d old pieces went on", old)
	}
	n += 35
	for end := n + 100; n < end; n++ {
		if !arrive(n, time.Duration(n+1)*piece) {
			t.Fatalf("piece %d, after the stutter, did not go on", n)
		}
	}
	// The clock of the connection moved as much as the real one.
	if total := time.Duration(sent)*piece + skipped; (total - time.Duration(n)*piece).Abs() > 2*audioDrift {
		t.Fatalf("the clock of the connection moved %v in %v", total, time.Duration(n)*piece)
	}
}

func TestNewDelayGetsSoundBack(t *testing.T) {
	var c audioClock
	t0 := time.Now()
	for n := range 50 {
		c.stamp(t0.Add(time.Duration(n+1)*piece), time.Duration(n+1)*piece)
	}
	// The capture started over 300 ms later, at the normal pace.
	quiet := 0
	for n := 50; n < 150; n++ {
		if _, ok := c.stamp(t0.Add(time.Duration(n+1)*piece+300*time.Millisecond), time.Duration(n+1)*piece); ok {
			break
		}
		quiet++
	}
	if quiet > steadyAudio {
		t.Fatalf("stayed %v without sound", time.Duration(quiet)*piece)
	}
}

func TestSilenceAndSoundOnTheSameClock(t *testing.T) {
	var c audioClock
	var tr audioTrack
	t0 := time.Now()
	for n := range 10 {
		at, _ := c.stamp(t0.Add(time.Duration(n)*piece), 0)
		if skip, ok := tr.gap(at, piece); !ok || skip != 0 {
			t.Fatalf("silence %d: skipped %v, went on %v", n, skip, ok)
		}
	}
	// Two pieces lost on the way: the clock skips their time.
	if skip, ok := tr.gap(12*piece, piece); !ok || skip != 2*piece {
		t.Fatalf("skipped %v, went on %v", skip, ok)
	}
}
