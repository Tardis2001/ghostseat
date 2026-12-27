// SPDX-License-Identifier: AGPL-3.0-only

package audio

import (
	"path/filepath"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Snapshot is the list of processes at one moment. The path and the start time are read only for the ones that
// matter, and once.
type Snapshot struct {
	procs map[int]*snapProc
}

type snapProc struct {
	Proc
	detailed bool
}

// NewSnapshot reads the processes of right now.
func NewSnapshot() (*Snapshot, error) {
	h, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil, err
	}
	defer func() { _ = windows.CloseHandle(h) }()
	s := &Snapshot{procs: map[int]*snapProc{}}
	e := windows.ProcessEntry32{}
	e.Size = uint32(unsafe.Sizeof(e))
	for err = windows.Process32First(h, &e); err == nil; err = windows.Process32Next(h, &e) {
		name := trimExe(windows.UTF16ToString(e.ExeFile[:]))
		s.procs[int(e.ProcessID)] = &snapProc{Proc: Proc{PID: int(e.ProcessID), Parent: int(e.ParentProcessID), Exe: name, Comm: name}}
	}
	return s, nil
}

func trimExe(name string) string {
	if strings.EqualFold(filepath.Ext(name), ".exe") {
		return name[:len(name)-4]
	}
	return name
}

// Get returns a process, with the details.
func (s *Snapshot) Get(pid int) (Proc, bool) {
	p, ok := s.procs[pid]
	if !ok {
		return Proc{}, false
	}
	if !p.detailed {
		p.detailed = true
		if h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid)); err == nil {
			buf := make([]uint16, 1024)
			n := uint32(len(buf))
			if windows.QueryFullProcessImageName(h, 0, &buf[0], &n) == nil {
				p.Unit = windows.UTF16ToString(buf[:n])
			}
			var created, exited, kernel, user windows.Filetime
			if windows.GetProcessTimes(h, &created, &exited, &kernel, &user) == nil {
				p.Started = created.Nanoseconds()
			}
			_ = windows.CloseHandle(h)
		}
	}
	return p.Proc, true
}

// All lists everyone, without reading the details of each.
func (s *Snapshot) All() []Proc {
	out := make([]Proc, 0, len(s.procs))
	for _, p := range s.procs {
		out = append(out, p.Proc)
	}
	return out
}
