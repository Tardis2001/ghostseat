// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo && linux

package media

import (
	"errors"
	"log/slog"

	"github.com/go-gst/go-gst/pkg/gst"
)

// composer is only for Windows (composer_windows.go). On Linux, pathVA already stays away from the queue of the game.
type composer struct{}

func startComposer(*chain) (*composer, error) { return nil, errors.New("only on Windows") }

func (*composer) screen(origin) (*branch, error) { return nil, nil }
func (*composer) watch(gst.Pad) (stop func())    { return func() {} }
func (*composer) close()                         {}

func diagnose(*slog.Logger, gst.Pipeline) {}
