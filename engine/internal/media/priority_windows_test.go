// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo

package media

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"
	"time"
)

// The device the stream works with gets the highest priority Windows allows. What this machine allowed shows in the log.
func TestPriorityOnTheCard(t *testing.T) {
	if len(AvailableEncoders()) == 0 {
		t.Skip("no encoder")
	}
	var log bytes.Buffer
	s, err := StartScreen(context.Background(), ScreenOptions{Kind: SourceScreen, Quality: Qualities["720p30"], Log: slog.New(slog.NewTextHandler(&log, nil))})
	if err != nil {
		t.Fatal(err)
	}
	n, _ := count(t, s, 2*time.Second)
	_ = s.Stop()
	t.Log(s.Info(), n[Main])
	t.Log(log.String())
	line := ""
	for _, l := range strings.Split(log.String(), "\n") {
		if strings.Contains(l, "priority on the card") {
			line = l
		}
	}
	if !strings.Contains(line, "device=raised") || !strings.Contains(line, "process=") || strings.Contains(line, "refused") {
		t.Errorf("the card: %q", line)
	}
	if !strings.Contains(log.String(), "path="+string(pathCompute)) {
		t.Error("it did not take the way of new pictures")
	}
}
