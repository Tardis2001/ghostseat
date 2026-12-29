// SPDX-License-Identifier: AGPL-3.0-only

package media

import (
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	windowDLL = windows.NewLazySystemDLL("user32.dll")
	dwmDLL    = windows.NewLazySystemDLL("dwmapi.dll")

	procWindowText      = windowDLL.NewProc("GetWindowTextW")
	procWindowLong      = windowDLL.NewProc("GetWindowLongW")
	procWindowOwner     = windowDLL.NewProc("GetWindow")
	procMinimized       = windowDLL.NewProc("IsIconic")
	procShowWindowAsync = windowDLL.NewProc("ShowWindowAsync")
	procDwmAttribute    = dwmDLL.NewProc("DwmGetWindowAttribute")
)

// MinimizedWindows lists the minimised windows a person would know: with a title, and with a place in the taskbar.
func MinimizedWindows() []Minimized {
	var out []Minimized
	cb := syscall.NewCallback(func(w windows.HWND, _ uintptr) uintptr {
		h := uintptr(w)
		if small, _, _ := procMinimized.Call(h); small == 0 || !windows.IsWindowVisible(w) {
			return 1
		}
		const (
			exStyle   = ^uintptr(19) // GWL_EXSTYLE, -20.
			toolStyle = 0x80
			appStyle  = 0x40000
			owner     = 4
			cloaked   = 14
		)
		style, _, _ := procWindowLong.Call(h, exStyle)
		over, _, _ := procWindowOwner.Call(h, owner)
		if style&toolStyle != 0 || over != 0 && style&appStyle == 0 {
			return 1
		}
		var hidden uint32
		_, _, _ = procDwmAttribute.Call(h, cloaked, uintptr(unsafe.Pointer(&hidden)), unsafe.Sizeof(hidden))
		var text [256]uint16
		n, _, _ := procWindowText.Call(h, uintptr(unsafe.Pointer(&text[0])), uintptr(len(text)))
		if hidden != 0 || n == 0 {
			return 1
		}
		out = append(out, Minimized{Window: uint64(h), Title: windows.UTF16ToString(text[:])})
		return 1
	})
	_ = windows.EnumWindows(cb, nil)
	return out
}

// restore brings back a minimised window that was picked: while it is small, Windows has no picture of it.
func restore(h uintptr) {
	const normal = 9
	if small, _, _ := procMinimized.Call(h); small == 0 {
		return
	}
	_, _, _ = procShowWindowAsync.Call(h, normal)
	for range 30 {
		time.Sleep(100 * time.Millisecond)
		if small, _, _ := procMinimized.Call(h); small == 0 {
			// A game in full screen still takes a moment to change the size of the monitor.
			time.Sleep(300 * time.Millisecond)
			return
		}
	}
}
