// SPDX-License-Identifier: AGPL-3.0-only

package audio

import (
	"context"
	"log/slog"
)

// Look diz o que entraria no som agora, sem transmitir nada. Serve para avisar antes, na janela de
// transmitir, que um navegador está em chamada.
func Look(ctx context.Context, rules Rules, log *slog.Logger) (Sound, error) {
	got := make(chan Sound, 1)
	c, err := StartCapture(rules, log, func(s Sound) {
		select {
		case got <- s:
		default:
		}
	})
	if err != nil {
		return Sound{}, err
	}
	defer c.Stop()
	select {
	case s := <-got:
		return s, nil
	case <-ctx.Done():
		return Sound{}, ctx.Err()
	}
}
