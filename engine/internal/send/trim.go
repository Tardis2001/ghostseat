// SPDX-License-Identifier: AGPL-3.0-only

package send

import "time"

const (
	// trimEvery is how long each measurement of an encoder lasts.
	trimEvery = 2 * time.Second
	// trimSlack is how far from the asked weight an encoder may be without a correction.
	trimSlack = 0.04
	trimMin   = 0.75
)

// trim corrects an encoder that delivers more than asked: the VA-API one of AMD gave 20% more in one path of the picture
// and exactly what was asked in another. It only goes down from the real value, and comes back: a still screen weighs
// little by itself, and that is not a reason to ask for more. It is a pure machine: the caller passes the time.
type trim struct {
	factor float64
	bytes  int
	since  time.Time
	kbps   int
}

// add counts a frame that came out.
func (t *trim) add(bytes int) { t.bytes += bytes }

// step gets the weight wanted now and returns the one to ask for.
func (t *trim) step(now time.Time, kbps int) int {
	if t.factor == 0 {
		t.factor = 1
	}
	if t.kbps != kbps || t.since.IsZero() {
		// The measurement only means something with the same weight from start to end.
		t.kbps, t.since, t.bytes = kbps, now, 0
	} else if d := now.Sub(t.since); d >= trimEvery {
		got := float64(t.bytes) * 8 / float64(d.Milliseconds()) / float64(kbps)
		if got > 1+trimSlack || (t.factor < 1 && got < 1-trimSlack && got > 0.8) {
			t.factor = min(1, max(trimMin, t.factor/got))
		}
		t.since, t.bytes = now, 0
	}
	return int(float64(kbps) * t.factor)
}
