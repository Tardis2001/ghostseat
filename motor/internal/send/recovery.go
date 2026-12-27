// SPDX-License-Identifier: AGPL-3.0-only

package send

import "time"

const (
	// badLoss é a perda que já é sinal de rede cheia.
	badLoss = 0.05
	// firstWait e lastWait são a calma exigida antes de tentar subir. Cada tentativa que falha dobra.
	firstWait = 3 * time.Second
	lastWait  = time.Minute
	// between é o espaço entre duas subidas.
	between = 2 * time.Second
	// trial é por quanto tempo um problema ainda conta como culpa da última subida.
	trial = 10 * time.Second
)

// recovery devolve a qualidade depressa depois de um engasgo.
//
// A conta de banda do WebRTC (GCC) desce na hora e sobe devagar: depois de um soluço do computador ou da
// rede, ela leva mais de 40 segundos para voltar, e com pouca coisa se mexendo na tela nem sobe, porque
// só conhece o que foi enviado. Aqui a ausência de problema também conta: passado um tempo calmo, tenta
// de novo perto do que já funcionou. Se a rede reclamar, volta na hora e espera mais na próxima.
//
// É uma máquina pura: quem chama passa a hora.
type recovery struct {
	estimate int // a última conta, em bits por segundo
	floor    int // o que tentar apesar da conta, em kbps; zero: só ela vale
	good     int // o maior peso enviado sem problema
	out      int
	badAt    time.Time
	raisedAt time.Time
	wait     time.Duration
}

// step recebe a conta do GCC, a perda, o que foi enviado de verdade no último segundo e o alvo que o
// controle normal daria. Devolve o peso a usar.
func (r *recovery) step(now time.Time, estimateBps int, loss float64, sentKbps, target, maxKbps int) int {
	if r.wait == 0 {
		r.wait, r.badAt = firstWait, now
	}
	// A conta sobe no máximo 8% por segundo. Um pulo, para qualquer lado, é o GCC marcando rede cheia.
	jumped := r.estimate > 0 && (estimateBps < r.estimate*97/100 || estimateBps > r.estimate*104/100)
	r.estimate = estimateBps
	if (jumped && sentKbps >= r.out*2/5) || loss >= badLoss {
		if r.floor > 0 && now.Sub(r.raisedAt) < trial {
			r.wait = min(r.wait*2, lastWait)
			r.good = r.good * 7 / 10
		}
		r.floor, r.badAt = 0, now
		r.out = target
		return r.out
	}
	if jumped {
		// Quase nada estava sendo enviado: não fomos nós que enchemos a rede. Fica onde estava.
		r.floor = max(r.floor, r.out)
	}
	calm := now.Sub(r.badAt)
	if calm > time.Minute {
		r.wait = firstWait
	}
	r.out = min(max(target, r.floor), maxKbps)
	if calm > between {
		r.good = max(r.good, min(sentKbps, r.out))
	}
	if r.out < maxKbps && calm >= r.wait && now.Sub(r.raisedAt) >= between {
		r.floor = min(max(r.out*5/4, r.good*85/100), maxKbps)
		r.raisedAt = now
		r.out = r.floor
	}
	return r.out
}
