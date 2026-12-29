// SPDX-License-Identifier: AGPL-3.0-only

package media

import (
	"testing"
	"time"
)

var (
	wayA = attempt{EncoderAMF, pathD3DShort}
	wayB = attempt{EncoderAMF, pathCompute}
	wayC = attempt{EncoderMF, pathD3DShort}
)

// play60 runs the tuner for a while with what each way manages, and returns where it ends and how often it changed.
func play60(t *tuner, how attempt, fps map[attempt]int, seconds int) (attempt, int) {
	now, frames, changes := time.Unix(1000, 0), uint64(0), 0
	for range seconds {
		now = now.Add(time.Second)
		frames += uint64(fps[how])
		next, _, _ := t.step(now, how, frames, 60, []attempt{wayB, wayC})
		if next != how {
			how, frames = next, 0
			changes++
		}
	}
	return how, changes
}

func TestTuner(t *testing.T) {
	for name, c := range map[string]struct {
		fps     map[attempt]int
		want    attempt
		changes int
	}{
		"enough from the start":               {map[attempt]int{wayA: 58}, wayA, 0},
		"the second is enough":                {map[attempt]int{wayA: 5, wayB: 60}, wayB, 1},
		"the third is the best":               {map[attempt]int{wayA: 5, wayB: 10, wayC: 30}, wayC, 2},
		"back to the best":                    {map[attempt]int{wayA: 5, wayB: 30, wayC: 8}, wayB, 3},
		"nothing is much better, so it stays": {map[attempt]int{wayA: 30, wayB: 29, wayC: 28}, wayC, 2},
	} {
		if got, n := play60(&tuner{}, wayA, c.fps, 120); got != c.want || n != c.changes {
			t.Errorf("%s: ended in %v after %d changes, want %v after %d", name, got, n, c.want, c.changes)
		}
	}
}

func TestTunerLeavesOutWhatDidNotOpen(t *testing.T) {
	var u tuner
	u.failed(wayB)
	if got, _ := play60(&u, wayA, map[attempt]int{wayA: 5, wayC: 50}, 60); got != wayC {
		t.Errorf("ended in %v", got)
	}
}
