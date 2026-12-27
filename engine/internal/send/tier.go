// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"time"

	"github.com/wycktor-dev/ghostseat/engine/internal/media"
)

const (
	// weakFor is how long someone's connection has to stay below the minimum of the main version before they go
	// to the light one.
	weakFor = 2 * time.Second
	// retryFirst and retryMax are the wait before trying the main one again. Each try that fails doubles the wait, so the
	// picture does not keep switching.
	retryFirst = 20 * time.Second
	retryMax   = 5 * time.Minute
	// settled is how long the main one has to last for the wait to go back to the start.
	settled = time.Minute
)

// chooser decides which version a person gets. It is a pure machine: the caller passes the time.
type chooser struct {
	tier      media.Tier
	weakSince time.Time
	movedAt   time.Time
	retry     time.Duration
}

// step gets how much the person's connection can take and its loss. floor is the minimum of the main one.
func (c *chooser) step(now time.Time, wantKbps, floor, lowKbps int, loss float64) media.Tier {
	if c.movedAt.IsZero() {
		c.movedAt, c.retry = now, retryFirst
	}
	if c.tier == media.Main {
		if c.retry > retryFirst && now.Sub(c.movedAt) > settled {
			c.retry = retryFirst
		}
		if wantKbps > floor {
			c.weakSince = time.Time{}
			return c.tier
		}
		if c.weakSince.IsZero() {
			c.weakSince = now
		}
		if now.Sub(c.weakSince) >= weakFor {
			if now.Sub(c.movedAt) < settled {
				c.retry = min(c.retry*2, retryMax)
			}
			c.tier, c.movedAt, c.weakSince = media.Low, now, time.Time{}
		}
		return c.tier
	}
	// On the light one, the bandwidth estimate does not climb beyond what is sent. The only way to know if the main one
	// fits is to try, and only with the light one arriving clean.
	if now.Sub(c.movedAt) >= c.retry && loss < 0.01 && wantKbps >= lowKbps {
		c.tier, c.movedAt = media.Main, now
	}
	return c.tier
}
