// SPDX-License-Identifier: AGPL-3.0-only

package audio

import "sync"

const (
	// frameLen is a 10 ms piece, left and right interleaved.
	frameLen = SampleRate / 100 * Channels
	// prebuffer is how much to gather before playing a program: it absorbs uneven arrivals.
	prebuffer = 2 * frameLen
	// maxBuffer is the most kept per program. Beyond that, the old part is thrown away.
	maxBuffer = 12 * frameLen
)

// voice is the sound of a program waiting for its turn in the mix.
type voice struct {
	mu      sync.Mutex
	buf     []int16
	playing bool
}

// push keeps what arrived. It never piles up delay.
func (v *voice) push(s []int16) {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.buf = append(v.buf, s...)
	if len(v.buf) > maxBuffer {
		v.buf = append(v.buf[:0], v.buf[len(v.buf)-prebuffer:]...)
	}
}

// addTo adds 10 ms of this program to the mix. Without enough, it stays quiet until it gathers again.
func (v *voice) addTo(mix []int32) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if !v.playing {
		if len(v.buf) < prebuffer {
			return
		}
		v.playing = true
	}
	n := min(len(v.buf), len(mix))
	for i, s := range v.buf[:n] {
		mix[i] += int32(s)
	}
	v.buf = append(v.buf[:0], v.buf[n:]...)
	if n < len(mix) {
		v.playing = false
	}
}

// clip brings the mix back to 16 bits, without overflowing.
func clip(mix []int32, out []int16) {
	for i, s := range mix {
		out[i] = int16(max(-32768, min(32767, s)))
	}
}
