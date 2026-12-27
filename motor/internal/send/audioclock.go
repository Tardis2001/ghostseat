// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"slices"
	"time"
)

const (
	// staleAudio é quanto um pedaço de som pode atrasar em relação aos outros antes de ser jogado fora.
	staleAudio = 80 * time.Millisecond
	// audioDrift é a diferença de tempo que não vale corrigir: o ritmo normal varia menos que isto.
	audioDrift = 10 * time.Millisecond
	// steadyAudio é quantos pedaços atrasados, chegando no ritmo normal, fazem do atraso o novo normal.
	steadyAudio = 25
	// audioWindow é quantos pedaços contam para saber qual é o atraso normal: 10 segundos.
	audioWindow = 500
)

// audioClock diz a hora de cada pedaço de som e quais já estão velhos.
//
// Quando o computador engasga, o som que ficou parado sai todo de uma vez. Mandar isso faz o programa
// de quem assiste achar que a rede é ruim e segurar som e imagem por quase um minuto (medido em
// testes/sincronia.mjs). Som velho não serve para nada: só o atual segue, com a hora certa.
type audioClock struct {
	start time.Time
	// lags são os últimos atrasos entre a captura e a chegada aqui. O menor é o normal.
	lags   []time.Duration
	at     int
	steady int
	last   time.Time
}

// stamp devolve a hora de captura do pedaço, contada do começo. ok falso: está velho.
func (c *audioClock) stamp(now time.Time, pts time.Duration) (at time.Duration, ok bool) {
	if c.start.IsZero() {
		c.start, c.last = now, now
	}
	elapsed := now.Sub(c.start)
	apart := now.Sub(c.last)
	c.last = now
	if pts <= 0 {
		return elapsed, true // Silêncio feito aqui: é de agora.
	}
	lag := elapsed - pts
	if len(c.lags) < audioWindow {
		c.lags = append(c.lags, lag)
	} else {
		c.lags[c.at] = lag
		c.at = (c.at + 1) % audioWindow
	}
	usual := slices.Min(c.lags)
	if lag-usual <= staleAudio {
		c.steady = 0
		return pts + usual, true
	}
	// Atrasado. Os pedaços de um engasgo chegam colados; no ritmo normal, foi a captura que mudou.
	if apart < audioDrift {
		c.steady = 0
		return 0, false
	}
	if c.steady++; c.steady < steadyAudio {
		return 0, false
	}
	c.lags, c.at, c.steady = append(c.lags[:0], lag), 0, 0
	return elapsed, true
}

// audioTrack leva as horas dos pedaços para o relógio da conexão, que só sabe somar durações.
type audioTrack struct {
	started bool
	next    time.Duration
}

// gap é quanto pular antes do pedaço de hora at e duração d. send falso: ele cobre um tempo que já foi.
func (t *audioTrack) gap(at, d time.Duration) (skip time.Duration, send bool) {
	if !t.started {
		t.started, t.next = true, at+d
		return 0, true
	}
	off := at - t.next
	switch {
	case off > audioDrift:
		t.next = at + d
		return off, true
	case off < -staleAudio:
		return 0, false
	}
	t.next += d
	return 0, true
}
