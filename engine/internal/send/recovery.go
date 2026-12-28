// SPDX-License-Identifier: AGPL-3.0-only

package send

import "time"

const (
	// badLoss is the loss that already means a full network.
	badLoss = 0.05
	// firstWait and lastWait are the calm required before trying to climb. Each try that fails doubles it.
	firstWait = 3 * time.Second
	lastWait  = time.Minute
	// between is the time between two climbs.
	between = 2 * time.Second
	// trial is for how long a problem still counts as the fault of the last climb.
	trial = 10 * time.Second
)

// recovery gives the quality back quickly after a stutter.
//
// WebRTC's bandwidth estimate (GCC) drops at once and climbs slowly: after a hiccup of the computer or the network it
// takes more than 40 seconds to come back, and with little moving on the screen it does not climb at all, because it
// only knows what was sent. Here the absence of problems also counts: after a calm while, it tries again near what
// already worked. If the network complains, it goes back at once and waits longer the next time.
//
// It is a pure machine: the caller passes the time.
type recovery struct {
	estimate int // the last estimate, in bits per second
	floor    int // what to try despite the estimate, in kbps. Zero: only the estimate counts
	good     int // the highest weight sent without a problem
	out      int
	badAt    time.Time
	raisedAt time.Time
	wait     time.Duration
	// hurt: the network already complained once. Before that, a new connection climbs faster to where it was meant to be.
	hurt bool
}

// step gets the GCC estimate, the loss, what was really sent in the last second and the target the normal control
// would give. It returns the weight to use.
func (r *recovery) step(now time.Time, estimateBps int, loss float64, sentKbps, target, maxKbps int) int {
	if r.wait == 0 {
		r.wait, r.badAt = firstWait, now
	}
	// The estimate climbs at most 8% per second. A jump, either way, is GCC marking a full network.
	jumped := r.estimate > 0 && (estimateBps < r.estimate*97/100 || estimateBps > r.estimate*104/100)
	r.estimate = estimateBps
	if (jumped && sentKbps >= r.out*2/5) || loss >= badLoss {
		r.hurt = true
		if r.floor > 0 && now.Sub(r.raisedAt) < trial {
			r.wait = min(r.wait*2, lastWait)
			r.good = r.good * 7 / 10
		}
		r.floor, r.badAt = 0, now
		r.out = target
		return r.out
	}
	if jumped {
		// Almost nothing was being sent: it was not us who filled the network. Stay where it was.
		r.floor = max(r.floor, r.out)
	}
	calm := now.Sub(r.badAt)
	if calm > time.Minute {
		r.wait = firstWait
	}
	r.out = min(max(target, r.floor), maxKbps)
	if calm > between {
		r.good = max(r.good, min(sentKbps, r.out))
	}
	up, gap := r.out*5/4, between
	if !r.hurt {
		up, gap = r.out*3/2, between/2
	}
	if r.out < maxKbps && calm >= r.wait && now.Sub(r.raisedAt) >= gap {
		r.floor = min(max(up, r.good*85/100), maxKbps)
		r.raisedAt = now
		r.out = r.floor
	}
	return r.out
}
