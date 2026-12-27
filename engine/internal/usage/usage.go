// SPDX-License-Identifier: AGPL-3.0-only

// Package usage measures and limits what the engine itself spends.
package usage

import (
	"runtime"
	"time"
)

// Now is what the engine is spending at this moment.
type Now struct {
	// CPU is the share of the whole processor, in %.
	CPU float64 `json:"cpu"`
	// MemMB is the memory that is only its own, without what it shares with other programs.
	MemMB int `json:"memMB"`
}

// Meter compares two readings to know the CPU use.
type Meter struct {
	at   time.Time
	busy time.Duration
}

// Read returns the use since the previous reading. The first one only marks the start.
func (m *Meter) Read() Now {
	busy, mem := read()
	now := time.Now()
	out := Now{MemMB: int(mem >> 20)}
	if !m.at.IsZero() {
		if wall := now.Sub(m.at); wall > 0 {
			out.CPU = float64(busy-m.busy) / float64(wall) / float64(runtime.NumCPU()) * 100
		}
	}
	m.at, m.busy = now, busy
	return out
}

// Limit ties the engine to the first n cores. Also valid for whatever it opens later. Zero: all of them.
func Limit(n int) error {
	if n <= 0 || n >= runtime.NumCPU() {
		return nil
	}
	runtime.GOMAXPROCS(n)
	return pin(n)
}
