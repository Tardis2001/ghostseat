// SPDX-License-Identifier: AGPL-3.0-only

package audio

import (
	"bytes"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// System lê /proc.
type System struct{}

// Get lê um processo.
func (System) Get(pid int) (Proc, bool) {
	dir := "/proc/" + strconv.Itoa(pid)
	stat, err := os.ReadFile(dir + "/stat")
	if err != nil {
		return Proc{}, false
	}
	p := Proc{PID: pid}
	open, end := bytes.IndexByte(stat, '('), bytes.LastIndexByte(stat, ')')
	if open < 0 || end < open {
		return Proc{}, false
	}
	p.Comm = string(stat[open+1 : end])
	if f := strings.Fields(string(stat[end+1:])); len(f) > 1 {
		p.Parent, _ = strconv.Atoi(f[1])
	}
	if exe, err := os.Readlink(dir + "/exe"); err == nil {
		// Um programa atualizado enquanto está aberto ganha este final.
		p.Exe = filepath.Base(strings.TrimSuffix(exe, " (deleted)"))
	}
	if raw, err := os.ReadFile(dir + "/cmdline"); err == nil {
		for _, a := range bytes.Split(bytes.TrimRight(raw, "\x00"), []byte{0}) {
			p.Args = append(p.Args, string(a))
		}
	}
	if raw, err := os.ReadFile(dir + "/cgroup"); err == nil {
		p.Unit = filepath.Base(strings.TrimSpace(string(raw)))
	}
	return p, true
}

// All lista todos os processos.
func (s System) All() []Proc {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil
	}
	var out []Proc
	for _, e := range entries {
		if pid, err := strconv.Atoi(e.Name()); err == nil {
			if p, ok := s.Get(pid); ok {
				out = append(out, p)
			}
		}
	}
	return out
}
