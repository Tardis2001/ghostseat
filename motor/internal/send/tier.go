// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"time"

	"github.com/wycktor-dev/ghostseat/motor/internal/media"
)

const (
	// weakFor é quanto a internet de uma pessoa precisa ficar abaixo do mínimo da versão principal
	// antes de ela passar para a leve.
	weakFor = 2 * time.Second
	// retryFirst e retryMax são a espera antes de tentar a principal de novo. Cada tentativa que falha
	// dobra a espera, para a imagem não ficar trocando.
	retryFirst = 20 * time.Second
	retryMax   = 5 * time.Minute
	// settled é quanto a principal precisa durar para a espera voltar ao começo.
	settled = time.Minute
)

// chooser decide qual versão uma pessoa recebe. É uma máquina pura: quem chama passa a hora.
type chooser struct {
	tier      media.Tier
	weakSince time.Time
	movedAt   time.Time
	retry     time.Duration
}

// step recebe quanto a internet da pessoa aguenta e a perda dela. floor é o mínimo da principal.
func (c *chooser) step(now time.Time, wantKbps, floor, lowKbps int, loss float64) media.Tier {
	if c.movedAt.IsZero() {
		c.movedAt, c.retry = now, retryFirst
	}
	if c.tier == media.Main {
		if c.retry > retryFirst && now.Sub(c.movedAt) > settled {
			c.retry = retryFirst
		}
		if wantKbps > floor {
			c.weakSince = time.Time{}
			return c.tier
		}
		if c.weakSince.IsZero() {
			c.weakSince = now
		}
		if now.Sub(c.weakSince) >= weakFor {
			if now.Sub(c.movedAt) < settled {
				c.retry = min(c.retry*2, retryMax)
			}
			c.tier, c.movedAt, c.weakSince = media.Low, now, time.Time{}
		}
		return c.tier
	}
	// Na leve, a conta da banda não sobe além do que é enviado. A única forma de saber se a principal
	// cabe é tentar, e só com a leve chegando limpa.
	if now.Sub(c.movedAt) >= c.retry && loss < 0.01 && wantKbps >= lowKbps {
		c.tier, c.movedAt = media.Main, now
	}
	return c.tier
}
