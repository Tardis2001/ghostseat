// SPDX-License-Identifier: AGPL-3.0-only

//go:build !windows

package media

// MinimizedWindows is only for Windows: on Linux the system itself shows the list.
func MinimizedWindows() []Minimized { return nil }
