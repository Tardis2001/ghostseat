// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo

package media

import (
	"context"
	"os/exec"
	"slices"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var procFindWindow = user32.NewProc("FindWindowW")

// TestRealCapture captures the screen and a window of this computer.
func TestRealCapture(t *testing.T) {
	if len(AvailableEncoders()) == 0 {
		t.Skip("no encoder")
	}
	try := func(name string, o ScreenOptions) {
		t.Run(name, func(t *testing.T) {
			o.Quality = Qualities["720p30"]
			ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
			defer cancel()
			s, err := StartScreen(ctx, o)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = s.Stop() }()
			n, keys := count(t, s, 3*time.Second)
			t.Logf("%+v, %d frames from the screen, encoded %v, full %v", s.Info(), s.Captured(), n, keys)
			if s.Captured() == 0 || n[Main] < 38 || keys[Main] == 0 { // A still picture goes out at half the pace.
				t.Error("weak capture")
			}
		})
	}
	try("screen", ScreenOptions{Kind: SourceScreen})

	cmd := exec.Command("notepad.exe")
	if err := cmd.Start(); err != nil {
		t.Skip("no Notepad")
	}
	defer func() { _ = exec.Command("taskkill", "/F", "/IM", "notepad.exe").Run() }()
	class, _ := windows.UTF16PtrFromString("Notepad")
	var hwnd uintptr
	for range 40 {
		time.Sleep(250 * time.Millisecond)
		if hwnd, _, _ = procFindWindow.Call(uintptr(unsafe.Pointer(class)), 0); hwnd != 0 {
			break
		}
	}
	if hwnd == 0 {
		t.Skip("the window did not open")
	}
	if pid := windowProcess(windows.HWND(hwnd)); pid == 0 {
		t.Error("did not find the program of the window")
	}
	try("window", ScreenOptions{Kind: SourceWindow, Window: uint64(hwnd), Title: "Notepad"})

	const minimize = 6
	_, _, _ = procShowWindowAsync.Call(hwnd, minimize)
	time.Sleep(time.Second)
	listed := MinimizedWindows()
	t.Logf("minimised: %+v", listed)
	if !slices.ContainsFunc(listed, func(m Minimized) bool { return m.Window == uint64(hwnd) }) {
		t.Error("the minimised window is not in the list")
	}
	try("minimised window", ScreenOptions{Kind: SourceWindow, Window: uint64(hwnd), Title: "Notepad"})

	// The same, through the queue that computes.
	onlyCompute(t)
	try("minimised window, compute", ScreenOptions{Kind: SourceWindow, Window: uint64(hwnd), Title: "Notepad"})
	try("screen, compute", ScreenOptions{Kind: SourceScreen})
}
