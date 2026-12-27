// SPDX-License-Identifier: AGPL-3.0-only

package compositor

import (
	"context"
	"errors"
	"testing"
	"time"
)

// TestRealKWin only runs inside a KDE session.
func TestRealKWin(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	k, err := WatchKWinAs(ctx, "ghostseat-test")
	if errors.Is(err, ErrUnsupported) || (err != nil && k == nil && ctx.Err() == nil && !errors.Is(err, context.DeadlineExceeded)) {
		t.Skip("no KWin here:", err)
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
	t.Logf("%d windows (%d with a process), %d screens, rates %v, error %v", len(s.Windows), pids, len(s.Outputs), rates, err)
	if len(s.Outputs) == 0 {
		t.Error("no screen")
	}
}
