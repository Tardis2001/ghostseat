// SPDX-License-Identifier: AGPL-3.0-only

package covered

import "testing"

func TestOver(t *testing.T) {
	screen, app := rect{0, 0, 1920, 1080}, rect{200, 100, 1200, 800}
	for name, c := range map[string]struct {
		a, b rect
		want bool
	}{
		"a game in full screen":        {screen, app, true},
		"the same place":               {app, app, true},
		"a window over part of it":     {rect{0, 0, 900, 1080}, app, false},
		"another monitor":              {rect{1920, 0, 1920, 1080}, app, false},
		"the app maximised, thin edge": {screen, rect{-7, -7, 1934, 1094}, true},
	} {
		if got := over(c.a, c.b); got != c.want {
			t.Errorf("%s: %v", name, got)
		}
	}
}
