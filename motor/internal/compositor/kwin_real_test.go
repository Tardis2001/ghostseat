// SPDX-License-Identifier: AGPL-3.0-only

package compositor

import (
	"context"
	"errors"
	"testing"
	"time"
)

// TestKWinDeVerdade só roda dentro de uma sessão do KDE.
func TestKWinDeVerdade(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	k, err := WatchKWinAs(ctx, "ghostseat-teste")
	if errors.Is(err, ErrUnsupported) || (err != nil && k == nil && ctx.Err() == nil && !errors.Is(err, context.DeadlineExceeded)) {
		t.Skip("sem KWin aqui:", err)
	}
	if err != nil {
		t.Fatal(err)
	}
	defer k.Close()
	s := k.Snapshot()
	pids := 0
	for _, w := range s.Windows {
		if w.PID > 0 {
			pids++
		}
	}
	rates, err := RefreshRates(ctx)
	t.Logf("%d janelas (%d com processo), %d telas, taxas %v, erro %v", len(s.Windows), pids, len(s.Outputs), rates, err)
	if len(s.Outputs) == 0 {
		t.Error("nenhuma tela")
	}
}
