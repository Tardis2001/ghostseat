// SPDX-License-Identifier: AGPL-3.0-only

// Package floating puts the app's window on top of the others, at the top right corner of the Discord window. It
// only uses the position of that window: it does not talk to Discord or read its content.
package floating

import "errors"

// ErrUnsupported: on this system a program cannot move windows around.
var ErrUnsupported = errors.New("este sistema não deixa mudar a janela de lugar")

// Rect is a place on the desktop.
type Rect struct {
	X int `json:"x"`
	Y int `json:"y"`
	W int `json:"w"`
	H int `json:"h"`
}

// Request is what the app asks for.
type Request struct {
	On bool `json:"on"`
	// W and H are the size of the floating window, and DX and DY its distance to the top right corner.
	W  int `json:"w"`
	H  int `json:"h"`
	DX int `json:"dx"`
	DY int `json:"dy"`
	// Back is the previous place, to return to when turning it off.
	Back *Rect `json:"back,omitempty"`
}

// Result is what happened.
type Result struct {
	// Done: the engine already placed the window. False: the app moves it, starting from Anchor.
	Done bool `json:"done"`
	// Anchor is the Discord window, or the free area of the screen if it is not visible.
	Anchor *Rect `json:"anchor,omitempty"`
	// Found says if Anchor really is Discord.
	Found bool `json:"found"`
	// Was is where the app's window was before this request.
	Was *Rect `json:"was,omitempty"`
}
