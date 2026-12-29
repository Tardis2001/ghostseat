// SPDX-License-Identifier: AGPL-3.0-only

package media

import "time"

const (
	// tunerWindow is how long the frames are counted before deciding, and tunerRest how long a way has to settle in.
	tunerWindow = 5 * time.Second
	tunerRest   = 2 * time.Second
	// tunerLow is the part of the frames below which another way is tried, and tunerGain how much better another one has to
	// be to be worth going back to.
	tunerLow  = 0.7
	tunerGain = 1.2
)

// tuner looks for a better way through the card when a game leaves the stream without frames. Every way is one of the
// graphics card: going to the processor is only for the person to choose. It is a pure machine: the caller passes the time.
type tuner struct {
	got     map[attempt]float64
	settled bool

	how    attempt
	since  time.Time
	frames uint64
}

// restart forgets the results: with another size or another window, they may not be true anymore.
func (t *tuner) restart() { *t = tuner{} }

// pause starts the count over: a moment without frames on purpose is not a shortage.
func (t *tuner) pause() { t.since = time.Time{} }

// step gets the frames encoded so far by a way and returns the one to change to, when it is worth it. `others` are the ways
// left to try, from the best. fps is what was measured, and low says it was too little.
func (t *tuner) step(now time.Time, how attempt, frames uint64, want int, others []attempt) (next attempt, fps float64, low bool) {
	if how != t.how || t.since.IsZero() || frames < t.frames {
		rest := tunerRest
		if t.how == how && !t.since.IsZero() {
			rest = 0
		}
		t.how, t.since, t.frames = how, now.Add(rest), frames
		return how, 0, false
	}
	if now.Before(t.since) {
		t.frames = frames
		return how, 0, false
	}
	d := now.Sub(t.since)
	if d < tunerWindow {
		return how, 0, false
	}
	fps = float64(frames-t.frames) / d.Seconds()
	t.since, t.frames = now, frames
	if fps >= tunerLow*float64(want) {
		return how, fps, false
	}
	if t.settled {
		return how, fps, true
	}
	if t.got == nil {
		t.got = map[attempt]float64{}
	}
	t.got[how] = fps
	for _, a := range others {
		if _, done := t.got[a]; !done {
			return a, fps, true
		}
	}
	t.settled = true
	best := how
	for a, v := range t.got {
		if v > t.got[best] {
			best = a
		}
	}
	if t.got[best] < fps*tunerGain {
		best = how
	}
	return best, fps, true
}

// failed says a way did not even open.
func (t *tuner) failed(a attempt) {
	if t.got == nil {
		t.got = map[attempt]float64{}
	}
	t.got[a] = 0
}
