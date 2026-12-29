// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo

package media

import (
	"fmt"
	"log/slog"
	"os"
	"sync"
	"syscall"
	"unsafe"

	"github.com/go-gst/go-gst/pkg/gst"
	"golang.org/x/sys/windows"
)

// On Windows the capture, the mixer and the colours use the queue that draws, the same one as the game. With the card at
// 100%, each step waited behind a whole frame of the game. Windows lets a program ask to go first, and the work here is a
// few small steps per frame. OBS and Sunshine do the same.

var (
	gdi32     = windows.NewLazySystemDLL("gdi32.dll")
	gstCore   = windows.NewLazyDLL("gstreamer-1.0-0.dll")
	gobject   = windows.NewLazyDLL("gobject-2.0-0.dll")
	gstD3D11  = windows.NewLazyDLL("gstd3d11-1.0-0.dll")
	procClass = gdi32.NewProc("D3DKMTSetProcessSchedulingPriorityClass")

	procContextStructure = gstCore.NewProc("gst_context_get_structure")
	procStructureValue   = gstCore.NewProc("gst_structure_get_value")
	procValueObject      = gobject.NewProc("g_value_get_object")
	procDeviceHandle     = gstD3D11.NewProc("gst_d3d11_device_get_device_handle")
)

// The classes of D3DKMT_SCHEDULINGPRIORITYCLASS. Never "realtime": with it, the encoder of some NVIDIA drivers freezes.
var priorityClasses = []struct {
	name  string
	value uintptr
}{{"high", 4}, {"above normal", 3}}

// threadPriority is the highest of IDXGIDevice::SetGPUThreadPriority.
const threadPriority = 7

// raiseProcess asks for the priority of the whole engine. It says which one Windows gave: the highest may be only for an
// administrator, and the app never asks to be one.
var raiseProcess = sync.OnceValue(func() string {
	if procClass.Find() != nil {
		return "not available"
	}
	status := uintptr(0)
	for _, c := range priorityClasses {
		if status, _, _ = procClass.Call(uintptr(windows.CurrentProcess()), c.value); uint32(status) == 0 {
			return c.name
		}
	}
	return fmt.Sprintf("refused (%#x)", uint32(status))
})

// comObject is any COM interface: a pointer to the table of its functions.
type comObject struct{ table *[16]uintptr }

func (o *comObject) call(n int, args ...uintptr) uint32 {
	r, _, _ := syscall.SyscallN(o.table[n], append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)...)
	return uint32(r)
}

var iidDXGIDevice = windows.GUID{Data1: 0x54ec77fa, Data2: 0x1377, Data3: 0x44e6, Data4: [8]byte{0x8c, 0x32, 0x88, 0xfd, 0x5f, 0x44, 0xc8, 0x4c}}

// Places in the table of IDXGIDevice.
const (
	comQuery         = 0
	comRelease       = 2
	dxgiSetGPUThread = 10
)

// pointer turns what a function of a DLL returned into a pointer. It is not memory of Go: it never moves.
func pointer[T any](r uintptr) *T { return *(**T)(unsafe.Pointer(&r)) }

// cardContext is the name under which GStreamer keeps the device of a pipeline.
const cardContext = "gst.d3d11.device.handle"

// cardHandle is the device of the card a pipeline works with: the object of GStreamer and the one of Windows inside it.
// Both live as long as the pipeline.
type cardHandle struct{ gst, device unsafe.Pointer }

func cardDevice(p gst.Pipeline) (cardHandle, bool) {
	none := cardHandle{}
	for _, proc := range []*windows.LazyProc{procContextStructure, procStructureValue, procValueObject, procDeviceHandle} {
		if proc.Find() != nil {
			return none, false
		}
	}
	ctx := p.GetContext(cardContext)
	if ctx == nil {
		return none, false
	}
	field := []byte("device\x00")
	st, _, _ := procContextStructure.Call(uintptr(gst.UnsafeContextToGlibNone(ctx)))
	if st == 0 {
		return none, false
	}
	value, _, _ := procStructureValue.Call(st, uintptr(unsafe.Pointer(&field[0])))
	if value == 0 {
		return none, false
	}
	device, _, _ := procValueObject.Call(value)
	if device == 0 {
		return none, false
	}
	handle, _, _ := procDeviceHandle.Call(device)
	return cardHandle{unsafe.Pointer(pointer[byte](device)), unsafe.Pointer(pointer[byte](handle))}, handle != 0
}

func raiseDevice(d *comObject) error {
	var dxgi *comObject
	if hr := d.call(comQuery, uintptr(unsafe.Pointer(&iidDXGIDevice)), uintptr(unsafe.Pointer(&dxgi))); hr != 0 || dxgi == nil {
		return fmt.Errorf("no DXGI device (%#x)", hr)
	}
	defer dxgi.call(comRelease)
	if hr := dxgi.call(dxgiSetGPUThread, threadPriority); hr != 0 {
		return fmt.Errorf("refused (%#x)", hr)
	}
	return nil
}

// raisePriority puts the work of the stream ahead of the game in the queue of the card, and tells the log what Windows
// allowed. The capture finds the device of the encoder by itself, so there is only one.
func raisePriority(log *slog.Logger, p gst.Pipeline) {
	if os.Getenv("GHOSTSEAT_TEST_PRIORITY") == "off" { // To compare one with the other.
		return
	}
	device := "not found"
	if d, ok := cardDevice(p); ok {
		device = "raised"
		if err := raiseDevice((*comObject)(d.device)); err != nil {
			device = err.Error()
		}
	}
	log.Info("priority on the card", "process", raiseProcess(), "device", device)
}
