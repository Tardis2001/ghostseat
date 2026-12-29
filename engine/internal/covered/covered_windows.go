// SPDX-License-Identifier: AGPL-3.0-only

package covered

import (
	"context"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	user32          = windows.NewLazySystemDLL("user32.dll")
	dwmapi          = windows.NewLazySystemDLL("dwmapi.dll")
	isIconic        = user32.NewProc("IsIconic")
	windowLong      = user32.NewProc("GetWindowLongW")
	windowAttribute = dwmapi.NewProc("DwmGetWindowAttribute")
)

const (
	frameBounds = 9            // DWMWA_EXTENDED_FRAME_BOUNDS: what is seen, without the shadow.
	cloaked     = 14           // DWMWA_CLOAKED: on another virtual desktop, for example.
	exStyle     = ^uintptr(19) // GWL_EXSTYLE, -20.
	// seeThrough are the styles of what lets the windows behind show: the overlays of Discord, Steam and NVIDIA cover the whole
	// screen all the time.
	seeThrough = 0x20 | 0x80000 // WS_EX_TRANSPARENT | WS_EX_LAYERED
)

// watch looks once per second. A window has to be covered twice in a row, so going by another one does not count.
func watch(ctx context.Context, pid int, tell func(bool)) error {
	var above []rect
	var mine *rect
	// EnumWindows goes from top to bottom. One callback for the whole life: Windows never gives them back.
	cb := syscall.NewCallback(func(h windows.HWND, _ uintptr) uintptr {
		if !windows.IsWindowVisible(h) {
			return 1
		}
		if m, _, _ := isIconic.Call(uintptr(h)); m != 0 {
			return 1
		}
		var hidden uint32
		_, _, _ = windowAttribute.Call(uintptr(h), cloaked, uintptr(unsafe.Pointer(&hidden)), unsafe.Sizeof(hidden))
		var b struct{ Left, Top, Right, Bottom int32 }
		if hr, _, _ := windowAttribute.Call(uintptr(h), frameBounds, uintptr(unsafe.Pointer(&b)), unsafe.Sizeof(b)); hr != 0 || hidden != 0 {
			return 1
		}
		r := rect{int(b.Left), int(b.Top), int(b.Right - b.Left), int(b.Bottom - b.Top)}
		var owner uint32
		_, _ = windows.GetWindowThreadProcessId(h, &owner)
		if int(owner) == pid {
			// The app has small helper windows.
			if r.w >= 200 && r.h >= 150 {
				mine = &r
				return 0
			}
			return 1
		}
		if style, _, _ := windowLong.Call(uintptr(h), exStyle); style&seeThrough == 0 {
			above = append(above, r)
		}
		return 1
	})
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	said, times := false, 0
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-tick.C:
		}
		above, mine = above[:0], nil
		_ = windows.EnumWindows(cb, nil)
		now := false
		for _, r := range above {
			now = now || mine != nil && over(r, *mine)
		}
		if times++; !now {
			times = 0
		}
		if now = times >= 2; now != said {
			said = now
			tell(now)
		}
	}
}
