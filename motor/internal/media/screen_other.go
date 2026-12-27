// SPDX-License-Identifier: AGPL-3.0-only

//go:build !(cgo && (linux || windows))

package media

import "context"

// ScreenAvailable diz se este motor captura a tela.
const ScreenAvailable = false

func startScreen(context.Context, ScreenOptions) (Screen, error) { return nil, ErrUnavailable }

// AvailableEncoders lista os codificadores deste computador.
func AvailableEncoders() []Encoder { return nil }

// Missing: sem captura neste motor, falta tudo.
func Missing() []string { return []string{"captura"} }
