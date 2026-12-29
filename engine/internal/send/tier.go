// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"math"
	"time"

	"github.com/wycktor-dev/ghostseat/engine/internal/media"
)

const (
	// weakFor is how long a connection has to stay short before the person moves to a lighter version. A Wi-Fi that stops for
	// a moment is over before that (recovery.go).
	weakFor = 1500 * time.Millisecond
	// strongFor is how long it has to keep up before they go back.
	strongFor = 2 * time.Second
	// retryFirst and retryMax are the wait before leaving the light version. Each try that fails doubles it, so the picture
	// does not keep switching.
	retryFirst = 5 * time.Second
	retryMax   = 30 * time.Second
	// holdMax is the longest someone who keeps falling behind waits to try the full weight again.
	holdMax = 2 * time.Minute
	// settled is how long the full weight has to last for the waits to go back to the start.
	settled = time.Minute
	// Below behind of the full weight a person leaves it, and from caughtUp they take it again.
	behind   = 0.85
	caughtUp = 0.97
	// Below half of the best one in Thin, a person gets Slim, and from most of it they come back.
	half = 0.5
	most = 0.7
)

// chooser decides which version a person gets. The full weight never changes because of who watches: whoever does not take
// it moves to Thin or Slim, the same picture with less weight, and only to Low, the small one, when they cannot take
// even that. It is a pure machine: the caller passes the time.
type chooser struct {
	tier    media.Tier
	shortAt time.Time // since when the connection does not take even the minimum
	since   time.Time // since when there is a reason to go down, or back
	movedAt time.Time
	retry   time.Duration
	hold    time.Duration
	full    int
}

// room says what a person can move to now, in kbps.
type room struct {
	full  int  // the full weight
	thin  int  // what the best connection in Thin takes
	floor int  // the least the size of the stream is worth
	low   int  // the weight of the light version. Zero: there is none
	card  bool // there is a graphics card for versions apart
}

// step gets how much the connection of the person can take and its loss.
func (c *chooser) step(now time.Time, kbps int, loss float64, r room) media.Tier {
	if c.movedAt.IsZero() {
		c.movedAt, c.retry, c.hold = now, retryFirst, strongFor
	}
	if c.tier == media.Main && now.Sub(c.movedAt) > settled {
		c.retry, c.hold = retryFirst, strongFor
	}
	if r.full < c.full {
		c.hold = strongFor // Less to take than what they could not take before.
	}
	c.full = r.full
	// lasts says if the reason to change has been there for long enough.
	lasts := func(at *time.Time, yes bool, d time.Duration) bool {
		if !yes {
			*at = time.Time{}
			return false
		}
		if at.IsZero() {
			*at = now
		}
		return now.Sub(*at) >= d
	}
	move := func(t media.Tier) media.Tier {
		c.tier, c.movedAt, c.since, c.shortAt = t, now, time.Time{}, time.Time{}
		return t
	}
	of := func(share float64, all int) bool { return float64(kbps) >= share*float64(all) }
	short := r.low > 0 && kbps <= r.floor
	if c.tier != media.Low && lasts(&c.shortAt, short, 2*weakFor) {
		c.retry = min(c.retry*2, retryMax)
		return move(media.Low)
	}
	switch c.tier {
	case media.Low:
		// Here the estimate does not climb beyond what is sent. The only way to know is to try, with the light one
		// arriving clean.
		clean := lasts(&c.since, loss < 0.01 && kbps >= r.low, strongFor)
		if r.low == 0 || (clean && now.Sub(c.movedAt) >= c.retry) {
			if r.card {
				return move(media.Thin)
			}
			return move(media.Main)
		}
	case media.Slim:
		if !r.card {
			return move(media.Main)
		}
		if lasts(&c.since, of(most, r.thin), strongFor) {
			return move(media.Thin)
		}
	case media.Thin:
		if !r.card {
			return move(media.Main)
		}
		if !of(half, r.thin) {
			if lasts(&c.since, true, strongFor) {
				return move(media.Slim)
			}
		} else if lasts(&c.since, of(caughtUp, r.full), c.hold) {
			return move(media.Main)
		}
	default:
		if r.card && lasts(&c.since, !of(behind, r.full), weakFor) {
			if now.Sub(c.movedAt) < settled {
				c.hold = min(c.hold*2, holdMax)
			}
			return move(media.Thin)
		}
	}
	return c.tier
}

const (
	// climbAfter is how long the best connection has to sit at the current level for the automatic one to go up.
	climbAfter = 10 * time.Second
	climbMax   = 5 * time.Minute
	// dropAfter is how long it has to be missing for it to go down. With less than farBelow of the level, sending more only
	// fills the network of whoever streams, their voice included, and it goes sooner.
	dropAfter = 3 * time.Second
	dropSoon  = time.Second
	farBelow  = 0.6
)

// ladder is the level of the bitrate: a single value when the person fixed it, and several, from the lowest to the
// highest, in the automatic one, which starts in the middle. Between two levels there is one more step: from the medium to the
// high the weight almost doubles, and at once that was more than some connections took.
type ladder struct {
	steps    []int
	at       int
	fullAt   time.Time
	shortAt  time.Time
	climbed  time.Time
	patience time.Duration
}

func newLadder(levels []int) *ladder {
	var steps []int
	for i, l := range levels {
		if i > 0 {
			steps = append(steps, int(math.Sqrt(float64(levels[i-1])*float64(l))))
		}
		steps = append(steps, l)
	}
	return &ladder{steps: steps, at: len(steps) / 2, patience: climbAfter}
}

func (l *ladder) ceiling() int { return l.steps[l.at] }

// step gets what the best connection takes, whether anyone takes the full weight now, and the most each person may get of
// the upload limit (zero: no limit).
func (l *ladder) step(now time.Time, top int, anyone bool, share int) int {
	since := func(at *time.Time, yes bool) time.Duration {
		if !yes {
			*at = time.Time{}
			return 0
		}
		if at.IsZero() {
			*at = now
		}
		return now.Sub(*at)
	}
	full := since(&l.fullAt, anyone && float64(top) >= caughtUp*float64(l.ceiling()))
	short := since(&l.shortAt, !anyone)
	switch {
	case l.at+1 < len(l.steps) && full >= l.patience && (share == 0 || l.steps[l.at+1] <= share):
		l.at++
		l.climbed, l.fullAt = now, time.Time{}
	case l.at > 0 && (short >= dropAfter || short >= dropSoon && float64(top) < farBelow*float64(l.ceiling())):
		if !l.climbed.IsZero() && now.Sub(l.climbed) < settled {
			l.patience = min(l.patience*2, climbMax)
		}
		// Straight to what the connection takes: going one step at a time, it would be full for many seconds more.
		for l.at--; l.at > 0 && l.steps[l.at] > top; l.at-- {
		}
		l.shortAt = time.Time{}
	}
	return l.ceiling()
}
