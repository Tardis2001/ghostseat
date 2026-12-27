// SPDX-License-Identifier: AGPL-3.0-only

package usage

import (
	"bytes"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

// tick is the unit of CPU time in /proc: 100 per second on Linux.
const tick = time.Second / 100

// read adds up the engine and the sound tools it opens.
func read() (busy time.Duration, mem uint64) {
	pids := []string{"self"}
	lists, _ := filepath.Glob("/proc/self/task/*/children")
	for _, f := range lists {
		if raw, err := os.ReadFile(f); err == nil {
			pids = append(pids, strings.Fields(string(raw))...)
		}
	}
	for _, pid := range pids {
		if raw, err := os.ReadFile("/proc/" + pid + "/stat"); err == nil {
			if f := strings.Fields(string(raw[bytes.LastIndexByte(raw, ')')+1:])); len(f) > 12 {
				user, _ := strconv.ParseInt(f[11], 10, 64)
				system, _ := strconv.ParseInt(f[12], 10, 64)
				busy += time.Duration(user+system) * tick
			}
		}
		if raw, err := os.ReadFile("/proc/" + pid + "/smaps_rollup"); err == nil {
			for line := range strings.Lines(string(raw)) {
				if f := strings.Fields(line); len(f) > 1 && f[0] == "Pss:" {
					kb, _ := strconv.ParseUint(f[1], 10, 64)
					mem += kb << 10
				}
			}
		}
	}
	return busy, mem
}

func pin(n int) error {
	var set unix.CPUSet
	if err := unix.SchedGetaffinity(0, &set); err != nil {
		return err
	}
	for cpu, kept := 0, 0; cpu < len(set)*64; cpu++ {
		if set.IsSet(cpu) {
			if kept++; kept > n {
				set.Clear(cpu)
			}
		}
	}
	// Threads that already exist do not inherit the change: go through them one by one.
	tasks, err := os.ReadDir("/proc/self/task")
	if err != nil {
		return err
	}
	for _, t := range tasks {
		if tid, err := strconv.Atoi(t.Name()); err == nil {
			_ = unix.SchedSetaffinity(tid, &set)
		}
	}
	return unix.SchedSetaffinity(0, &set)
}
