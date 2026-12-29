// SPDX-License-Identifier: AGPL-3.0-only

// Package covered says when the window of the app is entirely behind another one, like a game in full screen. Nobody sees it
// then, and the preview of the stream does not have to be decoded. The browser inside the app only knows about minimised.
package covered

import (
	"context"
	"errors"
)

// ErrUnsupported: this system does not tell.
var ErrUnsupported = errors.New("covered: this system does not tell")

// rect is a place on the screen, in the units of the system.
type rect struct{ x, y, w, h int }

// slack forgives a thin line left uncovered, as with rounded corners and borders.
const slack = 8

// over says if a hides all of b.
func over(a, b rect) bool {
	return a.x <= b.x+slack && a.y <= b.y+slack && a.x+a.w >= b.x+b.w-slack && a.y+a.h >= b.y+b.h-slack
}

// Watch tells every change to tell, until ctx ends. It starts as not covered.
func Watch(ctx context.Context, pid int, tell func(bool)) error { return watch(ctx, pid, tell) }
