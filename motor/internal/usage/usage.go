// SPDX-License-Identifier: AGPL-3.0-only

// Package usage mede e limita o que o próprio motor gasta.
package usage

import (
	"runtime"
	"time"
)

// Now é o gasto do motor neste instante.
type Now struct {
	// CPU é a parte usada do processador inteiro, em %.
	CPU float64 `json:"cpu"`
	// MemMB é a memória só dele, sem contar o que divide com outros programas.
	MemMB int `json:"memMB"`
}

// Meter compara duas leituras para saber o uso do processador.
type Meter struct {
	at   time.Time
	busy time.Duration
}

// Read devolve o gasto desde a leitura anterior. A primeira leitura só marca o começo.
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

// Limit prende o motor aos primeiros n núcleos. Vale para tudo o que ele abrir depois. Zero: todos.
func Limit(n int) error {
	if n <= 0 || n >= runtime.NumCPU() {
		return nil
	}
	runtime.GOMAXPROCS(n)
	return pin(n)
}
