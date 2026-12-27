// SPDX-License-Identifier: AGPL-3.0-only

package audio

import (
	"bytes"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Proc é o que interessa de um processo para saber de que programa é um som.
type Proc struct {
	PID, Parent int
	// Comm é o nome curto que o sistema guarda; Exe, o nome do arquivo executado.
	Comm, Exe string
	Args      []string
	// Unit é o nome que o sistema deu ao programa ao abrir ("app-discord-123.scope"). Traz o nome
	// do Flatpak quando há um.
	Unit string
}

// Procs consulta os processos do sistema. Os testes usam uma lista falsa.
type Procs interface {
	Get(pid int) (Proc, bool)
	All() []Proc
}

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

// lineage é o processo seguido dos pais dele, até o começo.
func lineage(ps Procs, pid int) []Proc {
	var out []Proc
	for range 64 {
		if pid <= 1 {
			break
		}
		p, ok := ps.Get(pid)
		if !ok {
			break
		}
		out = append(out, p)
		pid = p.Parent
	}
	return out
}

func descends(ps Procs, pid, ancestor int) bool {
	if ancestor <= 1 {
		return false
	}
	for _, p := range lineage(ps, pid) {
		if p.PID == ancestor {
			return true
		}
	}
	return false
}
