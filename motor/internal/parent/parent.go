// SPDX-License-Identifier: AGPL-3.0-only

// Package parent finds the process of the app that started this engine.
package parent

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
)

// PID is the app's process, as the rest of the system sees it.
//
// From a Flatpak the engine runs outside the sandbox, so it is not a child of the app, and the app only
// knows its own number inside the sandbox. app/engine.mjs passes that number and the sandbox instance.
var PID = sync.OnceValue(func() int {
	instance, inner := os.Getenv("GHOSTSEAT_SANDBOX"), os.Getenv("GHOSTSEAT_SANDBOX_PID")
	if instance == "" || inner == "" {
		return os.Getppid()
	}
	return inSandbox("/proc", filepath.Join(os.Getenv("XDG_RUNTIME_DIR"), ".flatpak", filepath.Base(instance), "bwrapinfo.json"), inner)
})

// inSandbox translates a process number from inside a sandbox. Zero: not found.
func inSandbox(proc, info, inner string) int {
	raw, err := os.ReadFile(info)
	if err != nil {
		return 0
	}
	var box struct {
		Child int `json:"child-pid"`
	}
	if json.Unmarshal(raw, &box) != nil || box.Child == 0 {
		return 0
	}
	entries, err := os.ReadDir(proc)
	if err != nil {
		return 0
	}
	parents, found := map[int]int{}, []int{}
	for _, e := range entries {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		status, err := os.ReadFile(filepath.Join(proc, e.Name(), "status"))
		if err != nil {
			continue
		}
		for line := range strings.Lines(string(status)) {
			key, value, _ := strings.Cut(line, ":")
			f := strings.Fields(value)
			switch {
			case key == "PPid" && len(f) == 1:
				parents[pid], _ = strconv.Atoi(f[0])
			case key == "NSpid" && len(f) > 1 && f[len(f)-1] == inner:
				found = append(found, pid)
			}
		}
	}
	// Other sandboxes reuse the same small numbers: only a descendant of this one counts.
	for _, pid := range found {
		for p := pid; p > 1; p = parents[p] {
			if p == box.Child {
				return pid
			}
		}
	}
	return 0
}
