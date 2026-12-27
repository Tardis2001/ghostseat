// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"testing"
	"time"
)

const piece = 20 * time.Millisecond

func TestSomVelhoNaoSegueDepoisDeUmEngasgo(t *testing.T) {
	var c audioClock
	var tr audioTrack
	t0 := time.Now()
	sent, skipped := 0, time.Duration(0)
	// arrive tells the clock that piece n, captured at n*20 ms, arrived at `when`.
	arrive := func(n int, when time.Duration) bool {
		at, ok := c.stamp(t0.Add(when), time.Duration(n+1)*piece)
		if !ok {
			return false
		}
		skip, ok := tr.gap(at, piece)
		if ok {
			sent++
			skipped += skip
		}
		return ok
	}
	n := 0
	for ; n < 100; n++ {
		if !arrive(n, time.Duration(n+1)*piece+time.Duration(n%3)*4*time.Millisecond) {
			t.Fatalf("o pedaço normal %d não seguiu", n)
		}
	}
	// A 700 ms stutter: 35 pieces arrive together.
	back := time.Duration(n+35) * piece
	old := 0
	for i := range 35 {
		if arrive(n+i, back+time.Duration(i)*100*time.Microsecond) {
			old++
		}
	}
	if old > 6 {
		t.Fatalf("%d pedaços velhos seguiram", old)
	}
	n += 35
	for end := n + 100; n < end; n++ {
		if !arrive(n, time.Duration(n+1)*piece) {
			t.Fatalf("o pedaço %d, depois do engasgo, não seguiu", n)
		}
	}
	// The clock of the connection moved as much as the real one.
	if total := time.Duration(sent)*piece + skipped; (total - time.Duration(n)*piece).Abs() > 2*audioDrift {
		t.Fatalf("o relógio da conexão andou %v em %v", total, time.Duration(n)*piece)
	}
}

func TestAtrasoNovoVoltaATerSom(t *testing.T) {
	var c audioClock
	t0 := time.Now()
	for n := range 50 {
		c.stamp(t0.Add(time.Duration(n+1)*piece), time.Duration(n+1)*piece)
	}
	// The capture started over 300 ms later, at the normal pace.
	quiet := 0
	for n := 50; n < 150; n++ {
		if _, ok := c.stamp(t0.Add(time.Duration(n+1)*piece+300*time.Millisecond), time.Duration(n+1)*piece); ok {
			break
		}
		quiet++
	}
	if quiet > steadyAudio {
		t.Fatalf("ficou %v sem som", time.Duration(quiet)*piece)
	}
}

func TestSilencioESomNoMesmoRelogio(t *testing.T) {
	var c audioClock
	var tr audioTrack
	t0 := time.Now()
	for n := range 10 {
		at, _ := c.stamp(t0.Add(time.Duration(n)*piece), 0)
		if skip, ok := tr.gap(at, piece); !ok || skip != 0 {
			t.Fatalf("silêncio %d: pulou %v, seguiu %v", n, skip, ok)
		}
	}
	// Two pieces lost on the way: the clock skips their time.
	if skip, ok := tr.gap(12*piece, piece); !ok || skip != 2*piece {
		t.Fatalf("pulou %v, seguiu %v", skip, ok)
	}
}
