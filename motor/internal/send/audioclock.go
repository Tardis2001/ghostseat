// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"slices"
	"time"
)

const (
	// staleAudio is how late a piece of sound may be, compared with the others, before it is thrown away.
	staleAudio = 80 * time.Millisecond
	// audioDrift is the time difference not worth correcting: the normal pace varies less than this.
	audioDrift = 10 * time.Millisecond
	// steadyAudio is how many late pieces, arriving at the normal pace, make the delay the new normal.
	steadyAudio = 25
	// audioWindow is how many pieces count to know the normal delay: 10 seconds.
	audioWindow = 500
)

// audioClock tells the time of each piece of sound and which ones are already old.
//
// When the computer stutters, the sound that was held comes out all at once. Sending that makes the viewer's program
// think the network is bad and hold back sound and picture for almost a minute (measured in
// testes/sincronia.mjs). Old sound is good for nothing: only the current one goes on, with the right time.
type audioClock struct {
	start time.Time
	// lags are the latest delays between the capture and the arrival here. The smallest is the normal one.
	lags   []time.Duration
	at     int
	steady int
	last   time.Time
}

// stamp returns the capture time of the piece, counted from the start. ok false: it is old.
func (c *audioClock) stamp(now time.Time, pts time.Duration) (at time.Duration, ok bool) {
	if c.start.IsZero() {
		c.start, c.last = now, now
	}
	elapsed := now.Sub(c.start)
	apart := now.Sub(c.last)
	c.last = now
	if pts <= 0 {
		return elapsed, true // Silence made here: it is from now.
	}
	lag := elapsed - pts
	if len(c.lags) < audioWindow {
		c.lags = append(c.lags, lag)
	} else {
		c.lags[c.at] = lag
		c.at = (c.at + 1) % audioWindow
	}
	usual := slices.Min(c.lags)
	if lag-usual <= staleAudio {
		c.steady = 0
		return pts + usual, true
	}
	// Late. The pieces of a stutter arrive glued together. At the normal pace, it was the capture that changed.
	if apart < audioDrift {
		c.steady = 0
		return 0, false
	}
	if c.steady++; c.steady < steadyAudio {
		return 0, false
	}
	c.lags, c.at, c.steady = append(c.lags[:0], lag), 0, 0
	return elapsed, true
}

// audioTrack carries the times of the pieces to the clock of the connection, which can only add durations.
type audioTrack struct {
	started bool
	next    time.Duration
}

// gap is how much to skip before the piece of time at and duration d. send false: it covers a time already gone.
func (t *audioTrack) gap(at, d time.Duration) (skip time.Duration, send bool) {
	if !t.started {
		t.started, t.next = true, at+d
		return 0, true
	}
	off := at - t.next
	switch {
	case off > audioDrift:
		t.next = at + d
		return off, true
	case off < -staleAudio:
		return 0, false
	}
	t.next += d
	return 0, true
}
