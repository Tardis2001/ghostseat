// SPDX-License-Identifier: AGPL-3.0-only

package audio

import "sync"

const (
	// frameLen é um pedaço de 10 ms, esquerda e direita intercaladas.
	frameLen = SampleRate / 100 * Channels
	// prebuffer é quanto juntar antes de tocar um programa: absorve a chegada irregular.
	prebuffer = 2 * frameLen
	// maxBuffer é o máximo guardado por programa. Passou disso, o velho é jogado fora.
	maxBuffer = 12 * frameLen
)

// voice é o som de um programa esperando a vez na mistura.
type voice struct {
	mu      sync.Mutex
	buf     []int16
	playing bool
}

// push guarda o que chegou. Nunca acumula atraso.
func (v *voice) push(s []int16) {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.buf = append(v.buf, s...)
	if len(v.buf) > maxBuffer {
		v.buf = append(v.buf[:0], v.buf[len(v.buf)-prebuffer:]...)
	}
}

// addTo soma 10 ms deste programa na mistura. Sem o bastante, fica quieto até juntar de novo.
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

// clip devolve a mistura ao tamanho de 16 bits, sem estourar.
func clip(mix []int32, out []int16) {
	for i, s := range mix {
		out[i] = int16(max(-32768, min(32767, s)))
	}
}
