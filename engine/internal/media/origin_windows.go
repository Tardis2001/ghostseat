// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo

package media

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"github.com/go-gst/go-gst/pkg/gst"
	"github.com/go-gst/go-gst/pkg/gstapp"
	"golang.org/x/sys/windows"

	"github.com/wycktor-dev/ghostseat/engine/internal/audio"
)

// gpuPaths are the paths of the picture through the card on this system, the best first.
var gpuPaths = []path{pathCompute, pathD3DShort, pathD3D}

// prepareGst points GStreamer to the parts that come next to the engine in the installer. Without this it would
// look for the ones of another program installed on the computer.
func prepareGst() {
	exe, err := os.Executable()
	if err != nil {
		return
	}
	plugins := filepath.Join(filepath.Dir(exe), "gstreamer-1.0")
	if st, err := os.Stat(plugins); err != nil || !st.IsDir() {
		return
	}
	_ = os.Setenv("GST_PLUGIN_PATH_1_0", "")
	_ = os.Setenv("GST_PLUGIN_SYSTEM_PATH_1_0", plugins)
	// The list of parts is kept per user, so the engine opens fast the second time.
	if dir, err := os.UserCacheDir(); err == nil {
		dir = filepath.Join(dir, "ghostseat")
		if os.MkdirAll(dir, 0o700) == nil {
			_ = os.Setenv("GST_REGISTRY_1_0", filepath.Join(dir, "gstreamer.bin"))
		}
	}
}

// required are the parts only this system uses.
var required = []string{"d3d11screencapturesrc", "d3d11compositor", "d3d11convert", "d3d11download", "d3d11testsrc", "d3d11upload", "appsrc"}

var (
	user32 = windows.NewLazySystemDLL("user32.dll")

	procMonitorFromPoint    = user32.NewProc("MonitorFromPoint")
	procMonitorFromWindow   = user32.NewProc("MonitorFromWindow")
	procGetMonitorInfo      = user32.NewProc("GetMonitorInfoW")
	procEnumDisplaySettings = user32.NewProc("EnumDisplaySettingsW")
	procIsWindow            = user32.NewProc("IsWindow")
	procIsIconic            = user32.NewProc("IsIconic")
	procGetClientRect       = user32.NewProc("GetClientRect")
	procSetDPIAware         = user32.NewProc("SetProcessDpiAwarenessContext")
)

type rect struct{ Left, Top, Right, Bottom int32 }

type monitorInfo struct {
	Size          uint32
	Monitor, Work rect
	Flags         uint32
	Device        [32]uint16
}

// devMode is the start of a DEVMODEW, up to the speed of the monitor.
type devMode struct {
	DeviceName                               [32]uint16
	SpecVersion, DriverVersion, Size, Extra  uint16
	Fields                                   uint32
	_                                        [16]byte
	Color, Duplex, YResolution, TTOption     int16
	Collate                                  int16
	FormName                                 [32]uint16
	LogPixels                                uint16
	BitsPerPel, Width, Height, Flags, RateHz uint32
	_                                        [32]byte
}

// desktop is the screen or window picked in the app's own list.
type desktop struct {
	log     *slog.Logger
	kind    SourceKind
	window  uintptr
	monitor uintptr
	w, h    int
	hz      float64
	name    string
	pid     int
	pattern string
	// compat captures the screen in the newer Windows way, for when duplication does not open.
	compat bool
}

func pick(_ context.Context, o ScreenOptions) (origin, error) {
	// Sizes in real pixels, whatever the Windows scale is. -4: per monitor, version 2.
	_, _, _ = procSetDPIAware.Call(^uintptr(3))
	d := &desktop{log: o.Log, kind: o.Kind, name: o.Title}
	if o.Pattern != "" {
		d.pattern, d.w, d.h, d.name = o.Pattern, 1920, 1080, "test"
		if o.Kind == SourceWindow {
			d.w, d.h = 1024, 768 // A test window has another shape: the change can be seen.
		}
		d.pid = os.Getpid()
		return d, nil
	}
	if o.Kind == SourceWindow {
		d.window = uintptr(o.Window)
		if ok, _, _ := procIsWindow.Call(d.window); ok == 0 {
			return nil, ErrEnded
		}
		restore(d.window)
		var r rect
		_, _, _ = procGetClientRect.Call(d.window, uintptr(unsafe.Pointer(&r)))
		d.w, d.h = int(r.Right-r.Left), int(r.Bottom-r.Top)
		if d.w < smallest || d.h < smallest {
			// Minimised, or a game that did not draw yet: the right size arrives later, and the picture is fitted. No encoder
			// opens with a few pixels.
			d.w, d.h = 1920, 1080
		}
		d.pid = windowProcess(windows.HWND(d.window))
		const nearest = 2
		d.monitor, _, _ = procMonitorFromWindow.Call(d.window, nearest)
	} else {
		x, y := int32(o.Monitor.X+o.Monitor.W/2), int32(o.Monitor.Y+o.Monitor.H/2)
		const primary = 1
		d.monitor, _, _ = procMonitorFromPoint.Call(uintptr(uint64(uint32(x))|uint64(uint32(y))<<32), primary)
	}
	if d.monitor == 0 {
		return nil, fmt.Errorf("%w: monitor not found", ErrEnded)
	}
	mi := monitorInfo{Size: uint32(unsafe.Sizeof(monitorInfo{}))}
	if ok, _, _ := procGetMonitorInfo.Call(d.monitor, uintptr(unsafe.Pointer(&mi))); ok != 0 {
		if o.Kind == SourceScreen {
			d.w, d.h = int(mi.Monitor.Right-mi.Monitor.Left), int(mi.Monitor.Bottom-mi.Monitor.Top)
		}
		dm := devMode{Size: uint16(unsafe.Sizeof(devMode{}))}
		const current = ^uintptr(0)
		if ok, _, _ := procEnumDisplaySettings.Call(uintptr(unsafe.Pointer(&mi.Device[0])), current, uintptr(unsafe.Pointer(&dm))); ok != 0 && dm.RateHz > 1 {
			d.hz = float64(dm.RateHz)
			if dm.RateHz == 59 { // Windows cuts 59.94 down to 59. It is a monitor of 60.
				d.hz = 59.94
			}
		}
	}
	return d, nil
}

// smallest is the size, in pixels, below which a window has no picture worth sharing yet.
const smallest = 128

// windowProcess is the program that owns the window. The windows of store apps belong to a system program that
// only draws the frame: the owner is the one of the window inside.
func windowProcess(h windows.HWND) int {
	var pid uint32
	_, _ = windows.GetWindowThreadProcessId(h, &pid)
	procs, err := audio.NewSnapshot()
	if err != nil {
		return int(pid)
	}
	if p, ok := procs.Get(int(pid)); !ok || !strings.EqualFold(p.Exe, "ApplicationFrameHost") {
		return int(pid)
	}
	inner := pid
	cb := syscall.NewCallback(func(child windows.HWND, _ uintptr) uintptr {
		var c uint32
		_, _ = windows.GetWindowThreadProcessId(child, &c)
		if c != 0 && c != pid {
			inner = c
			return 0
		}
		return 1
	})
	windows.EnumChildWindows(h, cb, nil)
	return int(inner)
}

func (d *desktop) size() (int, int) { return d.w, d.h }
func (d *desktop) refresh() float64 { return d.hz }
func (d *desktop) label() string    { return d.name }
func (d *desktop) resizes() bool    { return false }
func (d *desktop) close()           {}

// safePreview: the app's window shows in a stream of the whole screen, on purpose: it helps to teach someone. There the
// preview would be a mirror inside a mirror.
func (d *desktop) safePreview() bool { return d.kind == SourceWindow }

func (d *desktop) slower() bool {
	if d.compat || d.kind == SourceWindow || d.pattern != "" {
		return false
	}
	d.compat = true
	return true
}

func (d *desktop) open(p path, fps int) (string, func(), error) {
	none := func() {}
	mem := "video/x-raw(memory:D3D11Memory)"
	tail := ""
	switch p {
	case pathCPU:
		tail = " ! d3d11download"
	case pathCompute:
		mem += ",format=BGRA"
	}
	switch {
	case d.pattern != "" && p == pathCompute:
		return fmt.Sprintf("videotestsrc is-live=true pattern=%s horizontal-speed=6 ! video/x-raw,format=BGRA,framerate=%d/1,width=%d,height=%d ! d3d11upload ! %s", d.pattern, fps, d.w, d.h, mem), none, nil
	case d.pattern != "":
		return fmt.Sprintf("videotestsrc is-live=true pattern=%s horizontal-speed=6 ! video/x-raw,format=BGRx,framerate=%d/1,width=%d,height=%d", d.pattern, fps, d.w, d.h), none, nil
	case d.kind == SourceWindow:
		return fmt.Sprintf("d3d11screencapturesrc capture-api=wgc window-handle=%d window-capture-mode=client show-cursor=true ! %s,framerate=%d/1%s", d.window, mem, fps, tail), none, nil
	case d.compat:
		return fmt.Sprintf("d3d11screencapturesrc capture-api=wgc monitor-handle=%d show-cursor=true ! %s,framerate=%d/1%s", d.monitor, mem, fps, tail), none, nil
	}
	return fmt.Sprintf("d3d11screencapturesrc capture-api=dxgi monitor-handle=%d show-cursor=true ! %s,framerate=%d/1%s", d.monitor, mem, fps, tail), none, nil
}

func (d *desktop) follow(done <-chan struct{}, on follower) {
	if d.kind != SourceWindow || d.pattern != "" {
		return
	}
	tick := time.NewTicker(300 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-done:
			return
		case <-tick.C:
		}
		if ok, _, _ := procIsWindow.Call(d.window); ok == 0 {
			on.ended()
			return
		}
		small, _, _ := procIsIconic.Call(d.window)
		on.hidden(small != 0)
	}
}

func (d *desktop) sound(self int) (audio.Rules, bool) {
	r := audio.Rules{Self: self}
	if d.kind == SourceWindow {
		r.Window = d.pid
		return r, d.pid > 0
	}
	return r, true
}

// soundSource hands the sound to GStreamer in 10 ms pieces: on Windows it cannot read from Go's pipe.
func soundSource(c *audio.Capture) (string, func(gst.Pipeline)) {
	desc := fmt.Sprintf("appsrc name=pcm is-live=true format=time do-timestamp=true block=false max-bytes=%d "+
		"caps=audio/x-raw,format=S16LE,layout=interleaved,rate=%d,channels=%d", audio.SampleRate/5*audio.Channels*2, audio.SampleRate, audio.Channels)
	return desc, func(p gst.Pipeline) {
		src, ok := p.GetByName("pcm").(gstapp.AppSrc)
		if !ok {
			return
		}
		chunk := make([]byte, audio.SampleRate/100*audio.Channels*2)
		for {
			if _, err := io.ReadFull(c.PCM(), chunk); err != nil {
				return
			}
			buf := gst.NewBufferAllocate(nil, uint(len(chunk)), nil)
			if buf == nil {
				return
			}
			m, ok := buf.Map(gst.MapWrite)
			if !ok {
				return
			}
			_, err := m.WriteAt(chunk, 0)
			m.Unmap()
			if err != nil || src.PushBuffer(buf) != gst.FlowOK {
				return
			}
		}
	}
}
