// SPDX-License-Identifier: AGPL-3.0-only

package usage

import (
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	kernel32               = windows.NewLazySystemDLL("kernel32.dll")
	procGetProcessMemory   = kernel32.NewProc("K32GetProcessMemoryInfo")
	procSetProcessAffinity = kernel32.NewProc("SetProcessAffinityMask")
	procGetProcessAffinity = kernel32.NewProc("GetProcessAffinityMask")
)

// memoryCounters é o PROCESS_MEMORY_COUNTERS_EX.
type memoryCounters struct {
	size, faults                             uint32
	peakWorking, working                     uintptr
	peakPaged, paged, peakNonPaged, nonPaged uintptr
	pagefile, peakPagefile, private          uintptr
}

func read() (busy time.Duration, mem uint64) {
	self := windows.CurrentProcess()
	var created, exited, kernel, user windows.Filetime
	if windows.GetProcessTimes(self, &created, &exited, &kernel, &user) == nil {
		ticks := func(f windows.Filetime) time.Duration {
			return time.Duration(uint64(f.HighDateTime)<<32|uint64(f.LowDateTime)) * 100
		}
		busy = ticks(kernel) + ticks(user)
	}
	m := memoryCounters{}
	m.size = uint32(unsafe.Sizeof(m))
	if ok, _, _ := procGetProcessMemory.Call(uintptr(self), uintptr(unsafe.Pointer(&m)), uintptr(m.size)); ok != 0 {
		mem = uint64(m.private)
	}
	return busy, mem
}

func pin(n int) error {
	self := uintptr(windows.CurrentProcess())
	var mine, system uintptr
	if ok, _, err := procGetProcessAffinity.Call(self, uintptr(unsafe.Pointer(&mine)), uintptr(unsafe.Pointer(&system))); ok == 0 {
		return err
	}
	var mask uintptr
	for bit := uintptr(1); bit != 0 && n > 0; bit <<= 1 {
		if mine&bit != 0 {
			mask |= bit
			n--
		}
	}
	if ok, _, err := procSetProcessAffinity.Call(self, mask); ok == 0 {
		return err
	}
	return nil
}
