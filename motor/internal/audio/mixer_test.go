// SPDX-License-Identifier: AGPL-3.0-only

package audio

import "testing"

func filled(n int, v int16) []int16 {
	s := make([]int16, n)
	for i := range s {
		s[i] = v
	}
	return s
}

func TestMistura(t *testing.T) {
	var a, b voice
	mix := make([]int32, frameLen)
	a.push(filled(frameLen, 100))
	a.addTo(mix)
	if mix[0] != 0 {
		t.Fatal("tocou antes de juntar o bastante")
	}
	a.push(filled(frameLen, 100))
	b.push(filled(2*frameLen, 30000))
	a.addTo(mix)
	b.addTo(mix)
	b.addTo(mix)
	if mix[0] != 60100 {
		t.Fatalf("soma %d", mix[0])
	}
	out := make([]int16, frameLen)
	clip(mix, out)
	if out[0] != 32767 {
		t.Fatalf("estourou: %d", out[0])
	}
	// Whoever gets too far ahead loses the start, and does not delay the others.
	a.push(filled(maxBuffer, 7))
	if len(a.buf) != prebuffer || a.buf[0] != 7 {
		t.Fatalf("guardou %d", len(a.buf))
	}
	// Whoever runs dry gathers again before playing.
	clear(mix)
	for range 3 {
		a.addTo(mix)
	}
	if a.playing {
		t.Fatal("continuou tocando sem som")
	}
}
