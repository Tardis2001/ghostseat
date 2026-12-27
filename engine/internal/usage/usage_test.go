// SPDX-License-Identifier: AGPL-3.0-only

package usage

import (
	"testing"
	"time"
)

func TestMeasures(t *testing.T) {
	var m Meter
	m.Read()
	end := time.Now().Add(300 * time.Millisecond)
	for n := 0; time.Now().Before(end); n++ {
		_ = n * n
	}
	got := m.Read()
	if got.CPU <= 0 || got.CPU > 100 || got.MemMB <= 0 || got.MemMB > 2000 {
		t.Errorf("%+v", got)
	}
}
