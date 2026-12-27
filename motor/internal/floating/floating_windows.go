// SPDX-License-Identifier: AGPL-3.0-only

package floating

import (
	"context"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"

	"github.com/wycktor-dev/ghostseat/motor/internal/audio"
)

var (
	user32          = windows.NewLazySystemDLL("user32.dll")
	dwmapi          = windows.NewLazySystemDLL("dwmapi.dll")
	isVisible       = user32.NewProc("IsWindowVisible")
	isIconic        = user32.NewProc("IsIconic")
	setAware        = user32.NewProc("SetProcessDpiAwarenessContext")
	windowAttribute = dwmapi.NewProc("DwmGetWindowAttribute")
)

const (
	frameBounds = 9  // DWMWA_EXTENDED_FRAME_BOUNDS: o que se vê, sem a sombra.
	cloaked     = 14 // DWMWA_CLOAKED: em outra área de trabalho, por exemplo.
)

// Apply só acha a janela do Discord, em pontos reais: no Windows o aplicativo move a si mesmo.
func Apply(_ context.Context, _ int, r Request) (Result, error) {
	if !r.On {
		return Result{}, nil
	}
	_, _, _ = setAware.Call(^uintptr(3))
	procs, err := audio.NewSnapshot()
	if err != nil {
		return Result{}, err
	}
	var out Result
	// EnumWindows vai de cima para baixo: vale o Discord que a pessoa está vendo.
	cb := syscall.NewCallback(func(h windows.HWND, _ uintptr) uintptr {
		if v, _, _ := isVisible.Call(uintptr(h)); v == 0 {
			return 1
		}
		if m, _, _ := isIconic.Call(uintptr(h)); m != 0 {
			return 1
		}
		var hidden uint32
		_, _, _ = windowAttribute.Call(uintptr(h), cloaked, uintptr(unsafe.Pointer(&hidden)), unsafe.Sizeof(hidden))
		if hidden != 0 {
			return 1
		}
		var pid uint32
		_, _ = windows.GetWindowThreadProcessId(h, &pid)
		p, ok := procs.Get(int(pid))
		if !ok || !audio.IsVoiceApp(p) {
			return 1
		}
		var b struct{ Left, Top, Right, Bottom int32 }
		if hr, _, _ := windowAttribute.Call(uintptr(h), frameBounds, uintptr(unsafe.Pointer(&b)), unsafe.Sizeof(b)); hr != 0 {
			return 1
		}
		w, hgt := int(b.Right-b.Left), int(b.Bottom-b.Top)
		// O Discord tem janelas auxiliares pequenas.
		if w < 400 || hgt < 300 {
			return 1
		}
		out.Found, out.Anchor = true, &Rect{X: int(b.Left), Y: int(b.Top), W: w, H: hgt}
		return 0
	})
	_ = windows.EnumWindows(cb, nil)
	return out, nil
}
