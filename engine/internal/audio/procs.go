// SPDX-License-Identifier: AGPL-3.0-only

package audio

// Proc is what matters about a process to know which program a sound comes from.
type Proc struct {
	PID, Parent int
	// Comm is the short name the system keeps. Exe is the name of the executable file.
	Comm, Exe string
	Args      []string
	// Unit is the name the system gave the program when opening it ("app-discord-123.scope"). It carries the
	// Flatpak name when there is one.
	// On Windows it is the path of the executable: that catches a Discord whose file was renamed.
	Unit string
	// Started is when the process began, in the system's own count. Zero: unknown.
	Started int64
}

// Procs asks about the system's processes. Tests use a fake list.
type Procs interface {
	Get(pid int) (Proc, bool)
	All() []Proc
}

// lineage is the process followed by its parents, up to the start.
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
		// The number of a parent that closed may have gone to another program, newer than the child.
		if n := len(out); n > 0 && p.Started > 0 && out[n-1].Started > 0 && p.Started > out[n-1].Started {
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
