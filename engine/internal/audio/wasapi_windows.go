// SPDX-License-Identifier: AGPL-3.0-only

package audio

import (
	"errors"
	"fmt"
	"runtime"
	"sync"
	"sync/atomic"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// This file talks to the Windows sound (WASAPI) directly, without a library. It does two things: lists the
// programs that play or record, and captures the sound of a program with its children. The second exists since
// Windows 10 build 19041.

var (
	ole32    = windows.NewLazySystemDLL("ole32.dll")
	mmdevapi = windows.NewLazySystemDLL("mmdevapi.dll")

	procCoCreateInstance = ole32.NewProc("CoCreateInstance")
	procActivateAsync    = mmdevapi.NewProc("ActivateAudioInterfaceAsync")
)

func guid(s string) *windows.GUID {
	g, err := windows.GUIDFromString(s)
	if err != nil {
		panic(err)
	}
	return &g
}

var (
	clsidDeviceEnumerator = guid("{BCDE0395-E52F-467C-8E3D-C4579291692E}")
	iidDeviceEnumerator   = guid("{A95664D2-9614-4F35-A746-DE8DB63617E6}")
	iidSessionManager2    = guid("{77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F}")
	iidSessionControl2    = guid("{BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D}")
	iidAudioClient        = guid("{1CB9AD4C-DBFA-4C32-B178-C2F568A703B2}")
	iidCaptureClient      = guid("{C8ADBD64-E71E-48A0-A4DE-185C395CD317}")
	iidUnknown            = guid("{00000000-0000-0000-C000-000000000046}")
	iidAgileObject        = guid("{94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90}")
	iidCompletionHandler  = guid("{41D949AB-9862-444A-80F6-C261334DA5EB}")
)

// Position of each function in the table of the COM interface.
const (
	vQueryInterface = 0
	vRelease        = 2

	vEnumAudioEndpoints   = 3 // IMMDeviceEnumerator
	vCollectionCount      = 3 // IMMDeviceCollection
	vCollectionItem       = 4
	vDeviceActivate       = 3 // IMMDevice
	vManagerEnumerator    = 5 // IAudioSessionManager2
	vSessionsCount        = 3 // IAudioSessionEnumerator
	vSessionsGet          = 4
	vSessionState         = 3 // IAudioSessionControl
	vSessionProcess       = 14
	vClientInitialize     = 3 // IAudioClient
	vClientStart          = 10
	vClientStop           = 11
	vClientSetEvent       = 13
	vClientGetService     = 14
	vCaptureGetBuffer     = 3 // IAudioCaptureClient
	vCaptureReleaseBuffer = 4
	vCaptureNextPacket    = 5
	vOperationResult      = 3 // IActivateAudioInterfaceAsyncOperation
)

const (
	dataFlowRender      = 0
	dataFlowCapture     = 1
	deviceStateActive   = 1
	clsctxAll           = 23
	sessionStateActive  = 1
	bufferSilent        = 2
	shareModeShared     = 0
	flagLoopback        = 0x00020000
	flagEventCallback   = 0x00040000
	flagAutoConvert     = 0x80000000
	flagDefaultQuality  = 0x08000000
	activationLoopback  = 1
	includeProcessTree  = 0
	vtBlob              = 65
	processLoopbackPath = `VAD\Process_Loopback`
)

// com is any COM interface: a pointer to its table of functions.
type com struct{ vtbl *[32]uintptr }

// errNoObject: Windows said it worked, but gave nothing. It happens when a program closes its sound at the very moment
// of the listing.
var errNoObject = errors.New("Windows delivered no object")

func (c *com) call(i int, args ...uintptr) error {
	if c == nil || c.vtbl == nil {
		return errNoObject
	}
	r, _, _ := syscall.SyscallN(c.vtbl[i], append([]uintptr{uintptr(unsafe.Pointer(c))}, args...)...)
	if int32(r) < 0 {
		return syscall.Errno(uint32(r))
	}
	return nil
}

func (c *com) release() {
	if c != nil {
		_ = c.call(vRelease)
	}
}

func (c *com) query(iid *windows.GUID) (*com, error) {
	var out *com
	err := c.call(vQueryInterface, uintptr(unsafe.Pointer(iid)), uintptr(unsafe.Pointer(&out)))
	return out, err
}

// withCOM runs f in a thread with COM on. A mistake in it costs the sound, never the whole stream.
func withCOM(f func() error) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("sound: %v", r)
		}
	}()
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_MULTITHREADED); err != nil && !errors.Is(err, syscall.Errno(1)) {
		return fmt.Errorf("COM: %w", err)
	}
	defer windows.CoUninitialize()
	return f()
}

// session is a program using a sound card.
type session struct {
	pid    int
	active bool
}

// sessions lists the programs that play (render) or record (capture) on any connected device.
func sessions(flow uintptr) ([]session, error) {
	var out []session
	err := withCOM(func() error {
		var enum *com
		if r, _, _ := procCoCreateInstance.Call(uintptr(unsafe.Pointer(clsidDeviceEnumerator)), 0, clsctxAll, uintptr(unsafe.Pointer(iidDeviceEnumerator)), uintptr(unsafe.Pointer(&enum))); int32(r) < 0 {
			return fmt.Errorf("sound devices: %w", syscall.Errno(uint32(r)))
		}
		defer enum.release()
		var devices *com
		if err := enum.call(vEnumAudioEndpoints, flow, deviceStateActive, uintptr(unsafe.Pointer(&devices))); err != nil {
			return fmt.Errorf("sound devices: %w", err)
		}
		defer devices.release()
		var n uint32
		if err := devices.call(vCollectionCount, uintptr(unsafe.Pointer(&n))); err != nil {
			return err
		}
		for i := range n {
			var dev *com
			if devices.call(vCollectionItem, uintptr(i), uintptr(unsafe.Pointer(&dev))) != nil {
				continue
			}
			out = append(out, deviceSessions(dev)...)
			dev.release()
		}
		return nil
	})
	return out, err
}

func deviceSessions(dev *com) []session {
	var manager, list *com
	if dev.call(vDeviceActivate, uintptr(unsafe.Pointer(iidSessionManager2)), clsctxAll, 0, uintptr(unsafe.Pointer(&manager))) != nil {
		return nil
	}
	defer manager.release()
	if manager.call(vManagerEnumerator, uintptr(unsafe.Pointer(&list))) != nil {
		return nil
	}
	defer list.release()
	var n int32
	if list.call(vSessionsCount, uintptr(unsafe.Pointer(&n))) != nil {
		return nil
	}
	var out []session
	for i := range n {
		var ctl *com
		if list.call(vSessionsGet, uintptr(i), uintptr(unsafe.Pointer(&ctl))) != nil {
			continue
		}
		if full, err := ctl.query(iidSessionControl2); err == nil {
			var state int32
			var pid uint32
			// With more than one process the call returns success with a warning, and one pid will do.
			if full.call(vSessionState, uintptr(unsafe.Pointer(&state))) == nil && full.call(vSessionProcess, uintptr(unsafe.Pointer(&pid))) == nil && pid != 0 {
				out = append(out, session{pid: int(pid), active: state == sessionStateActive})
			}
			full.release()
		}
		ctl.release()
	}
	return out
}

// waveFormat is WAVEFORMATEX.
type waveFormat struct {
	tag, channels     uint16
	rate, bytesPerSec uint32
	blockAlign, bits  uint16
	extra             uint16
	_                 uint16
}

type loopbackParams struct {
	kind   int32
	target uint32
	mode   int32
}

// propVariant is a PROPVARIANT with a block of bytes inside.
type propVariant struct {
	vt   uint16
	_    [3]uint16
	size uint32
	_    uint32
	data unsafe.Pointer
}

// completion is the COM object Windows calls when the capture is ready.
type completion struct {
	vtbl  *[4]uintptr
	refs  atomic.Int32
	ready windows.Handle
}

var (
	completionOnce sync.Once
	completionVtbl [4]uintptr
	// alive holds the objects while Windows may call them: Go's collector does not see them.
	alive sync.Map
)

func newCompletion() (*completion, error) {
	completionOnce.Do(func() {
		const noInterface, notImplemented = 0x80004002, 0x80004001
		completionVtbl = [4]uintptr{
			syscall.NewCallback(func(this *completion, iid *windows.GUID, out *unsafe.Pointer) uintptr {
				if out == nil {
					return notImplemented
				}
				if *iid != *iidUnknown && *iid != *iidAgileObject && *iid != *iidCompletionHandler {
					*out = nil
					return noInterface
				}
				this.refs.Add(1)
				*out = unsafe.Pointer(this)
				return 0
			}),
			syscall.NewCallback(func(this *completion) uintptr { return uintptr(this.refs.Add(1)) }),
			syscall.NewCallback(func(this *completion) uintptr {
				n := this.refs.Add(-1)
				if n == 0 {
					alive.Delete(this)
				}
				return uintptr(n)
			}),
			syscall.NewCallback(func(this *completion, _ uintptr) uintptr {
				_ = windows.SetEvent(this.ready)
				return 0
			}),
		}
	})
	ev, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return nil, err
	}
	c := &completion{vtbl: &completionVtbl, ready: ev}
	c.refs.Store(1)
	alive.Store(c, struct{}{})
	return c, nil
}

// activateLoopback asks Windows for the sound of a process and its children. It needs COM on.
func activateLoopback(pid int) (*com, error) {
	if err := procActivateAsync.Find(); err != nil {
		return nil, fmt.Errorf("this Windows cannot capture sound per program: %w", err)
	}
	path, err := windows.UTF16PtrFromString(processLoopbackPath)
	if err != nil {
		return nil, err
	}
	done, err := newCompletion()
	if err != nil {
		return nil, err
	}
	defer func() {
		if done.refs.Add(-1) == 0 {
			alive.Delete(done)
		}
	}()
	params := &loopbackParams{kind: activationLoopback, target: uint32(pid), mode: includeProcessTree}
	prop := &propVariant{vt: vtBlob, size: uint32(unsafe.Sizeof(*params)), data: unsafe.Pointer(params)}
	var op *com
	r, _, _ := procActivateAsync.Call(uintptr(unsafe.Pointer(path)), uintptr(unsafe.Pointer(iidAudioClient)), uintptr(unsafe.Pointer(prop)), uintptr(unsafe.Pointer(done)), uintptr(unsafe.Pointer(&op)))
	runtime.KeepAlive(params)
	if int32(r) < 0 {
		_ = windows.CloseHandle(done.ready)
		return nil, fmt.Errorf("ask for the sound of the process: %w", syscall.Errno(uint32(r)))
	}
	defer op.release()
	if ev, err := windows.WaitForSingleObject(done.ready, 5000); err != nil || ev != windows.WAIT_OBJECT_0 {
		// The notice may still arrive: the event stays open on purpose.
		return nil, errors.New("Windows did not deliver the sound of the process")
	}
	_ = windows.CloseHandle(done.ready)
	var result int32
	var client *com
	if err := op.call(vOperationResult, uintptr(unsafe.Pointer(&result)), uintptr(unsafe.Pointer(&client))); err != nil {
		return nil, err
	}
	if result < 0 || client == nil {
		return nil, fmt.Errorf("sound of the process: %w", syscall.Errno(uint32(result)))
	}
	audio, err := client.query(iidAudioClient)
	client.release()
	return audio, err
}

// captureProcess delivers the sound of a process and its children to push, until stop closes.
func captureProcess(pid int, stop <-chan struct{}, started func(), push func([]int16)) error {
	return withCOM(func() error {
		client, err := activateLoopback(pid)
		if err != nil {
			return err
		}
		defer client.release()
		format := &waveFormat{tag: 1, channels: Channels, rate: SampleRate, bytesPerSec: SampleRate * Channels * 2, blockAlign: Channels * 2, bits: 16}
		const buffer = 200 * 10_000 // 200 ms, in hundreds of nanoseconds
		if err := client.call(vClientInitialize, shareModeShared, flagLoopback|flagEventCallback|flagAutoConvert|flagDefaultQuality, buffer, 0, uintptr(unsafe.Pointer(format)), 0); err != nil {
			return fmt.Errorf("open the sound of the process: %w", err)
		}
		ready, err := windows.CreateEvent(nil, 0, 0, nil)
		if err != nil {
			return err
		}
		defer func() { _ = windows.CloseHandle(ready) }()
		if err := client.call(vClientSetEvent, uintptr(ready)); err != nil {
			return err
		}
		var reader *com
		if err := client.call(vClientGetService, uintptr(unsafe.Pointer(iidCaptureClient)), uintptr(unsafe.Pointer(&reader))); err != nil {
			return err
		}
		defer reader.release()
		if err := client.call(vClientStart); err != nil {
			return err
		}
		defer func() { _ = client.call(vClientStop) }()
		started()
		silence := make([]int16, frameLen)
		for {
			select {
			case <-stop:
				return nil
			default:
			}
			if _, err := windows.WaitForSingleObject(ready, 100); err != nil {
				return err
			}
			for {
				var frames uint32
				if err := reader.call(vCaptureNextPacket, uintptr(unsafe.Pointer(&frames))); err != nil {
					return fmt.Errorf("read the sound of the process: %w", err)
				}
				if frames == 0 {
					break
				}
				var data *int16
				var flags uint32
				if err := reader.call(vCaptureGetBuffer, uintptr(unsafe.Pointer(&data)), uintptr(unsafe.Pointer(&frames)), uintptr(unsafe.Pointer(&flags)), 0, 0); err != nil {
					return fmt.Errorf("read the sound of the process: %w", err)
				}
				switch n := int(frames) * Channels; {
				case flags&bufferSilent != 0 || data == nil:
					for n > 0 {
						k := min(n, len(silence))
						push(silence[:k])
						n -= k
					}
				default:
					push(unsafe.Slice(data, n))
				}
				if err := reader.call(vCaptureReleaseBuffer, uintptr(frames)); err != nil {
					return err
				}
			}
		}
	})
}
