// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo && !windows

package media

import (
	"log/slog"

	"github.com/go-gst/go-gst/pkg/gst"
)

// raisePriority does nothing here: on Linux only an administrator may ask the card for it, and pathVA stays out of the
// queue of the game.
func raisePriority(*slog.Logger, gst.Pipeline) {}
