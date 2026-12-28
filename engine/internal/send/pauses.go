// SPDX-License-Identifier: AGPL-3.0-only

package send

import "time"

const (
	// tellEvery is the shortest time between two lines of the log about the same kind of trouble.
	tellEvery = 5 * time.Second
	// longPause is a gap between frames that a viewer sees as a freeze.
	longPause = 300 * time.Millisecond
	// evenGap is the gap up to which the picture counts as moving. A still screen sends a frame only now and then, and a
	// gap there is not a freeze.
	evenGap = 60 * time.Millisecond
	// moving is how many even frames in a row show that the picture was moving.
	moving = 30
)

// pauses finds when a moving picture stopped arriving from the encoder, to tell a freeze of the computer from one of
// the network.
type pauses struct {
	last, told time.Time
	run        int
}

// add gets the time of a frame and returns how long the picture stopped before it, or zero.
func (p *pauses) add(now time.Time) time.Duration {
	gap := now.Sub(p.last)
	first := p.last.IsZero()
	p.last = now
	if !first && gap <= evenGap {
		p.run++
		return 0
	}
	moved := p.run >= moving
	p.run = 0
	if first || !moved || gap < longPause || now.Sub(p.told) < tellEvery {
		return 0
	}
	p.told = now
	return gap
}
