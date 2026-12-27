// SPDX-License-Identifier: AGPL-3.0-only

//go:build !(cgo && (linux || windows))

package media

import "context"

// ScreenAvailable says if this engine captures the screen.
const ScreenAvailable = false

func startScreen(context.Context, ScreenOptions) (Screen, error) { return nil, ErrUnavailable }

// AvailableEncoders lists the encoders of this computer.
func AvailableEncoders() []Encoder { return nil }

// Missing: with no capture in this engine, everything is missing.
func Missing() []string { return []string{"captura"} }
