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
	// blame is for how long a problem still counts as the fault of the last climb.
	blame = 4 * time.Second
	// sameTrouble is how long a stop may last and still be only that: a Wi-Fi that stopped for a moment, and not a network
	// that got slower. Then only a part of the weight goes away, and backSoon later it is all back.
	sameTrouble = time.Second
	backSoon    = 1200 * time.Millisecond
	// plenty is the estimate, as a percentage of what is sent, from which its ups and downs mean nothing: what is sent
	// still fits, with the slack of the normal control.
	plenty = 118
)

// Why the weight went down.
const (
	whyLoss  = "loss"
	whyDelay = "delay"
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
	// raisedAt is the last climb to where it had not been before, and steppedAt the last one of any kind.
	raisedAt  time.Time
	steppedAt time.Time
	wait      time.Duration
	// hurt: the network already complained once. Before that, a new connection climbs faster to where it was meant to be.
	hurt bool
	max  int
	// troubleAt is when the current trouble started, serious if the network cannot take the weight, and why is for the
	// statistics.
	troubleAt time.Time
	serious   bool
	why       string
}

// step gets the GCC estimate, the loss, what was really sent in the last second and the target the normal control
// would give. It returns the weight to use.
func (r *recovery) step(now time.Time, estimateBps int, loss float64, sentKbps, target, maxKbps int) int {
	if r.wait == 0 {
		r.wait, r.badAt = firstWait, now
	}
	if maxKbps < r.max {
		// Less is asked for than what it could not take: what was learned about trying does not apply.
		r.wait, r.good = firstWait, min(r.good, maxKbps)
	}
	r.max = maxKbps
	// The estimate climbs at most 8% per second. A jump, either way, is GCC marking a full network.
	jumped := r.estimate > 0 && (estimateBps < r.estimate*97/100 || estimateBps > r.estimate*104/100)
	r.estimate = estimateBps
	if estimateBps/1000 >= maxKbps*plenty/100 && loss < badLoss {
		// Whatever moved the estimate, there is still room. Seen on the owner's phone: 15 Mbps sent, an estimate that wandered
		// between 20 and 100, and it went down for nothing.
		r.out, r.good, r.floor, r.troubleAt, r.wait = maxKbps, maxKbps, 0, time.Time{}, firstWait
		return r.out
	}
	if (jumped && sentKbps >= r.out*2/5) || loss >= badLoss {
		r.hurt = true
		if now.Sub(r.badAt) > sameTrouble || r.troubleAt.IsZero() {
			// Right after a climb, it was the climb. Otherwise it may be a Wi-Fi that stopped for a moment.
			r.troubleAt, r.serious = now, now.Sub(r.raisedAt) < blame
			if r.serious {
				r.wait = min(r.wait*2, lastWait)
				r.good = r.good * 7 / 10
			}
		}
		if now.Sub(r.troubleAt) > sameTrouble {
			r.serious = true // It goes on: the network really got slower.
		}
		if r.why = whyDelay; loss >= badLoss {
			r.why = whyLoss
		}
		r.floor, r.badAt = 0, now
		if !r.serious {
			r.floor = r.good * 6 / 10
		}
		r.out = min(max(target, r.floor), maxKbps)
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
	if !r.troubleAt.IsZero() && !r.serious && calm >= backSoon {
		r.floor, r.troubleAt = max(r.floor, r.good*95/100), time.Time{}
	}
	r.out = min(max(target, r.floor), maxKbps)
	if calm > between {
		r.good = max(r.good, min(sentKbps, r.out))
	}
	up, gap := r.out*5/4, between
	if !r.hurt {
		up, gap = r.out*3/2, between/2
	}
	if r.out < maxKbps && calm >= r.wait && now.Sub(r.steppedAt) >= gap {
		r.floor = min(max(up, r.good*85/100), maxKbps)
		r.steppedAt = now
		if r.floor > r.good*105/100 {
			r.raisedAt = now // Below that it already worked: a problem now has another cause.
		}
		r.out = r.floor
	}
	return r.out
}
