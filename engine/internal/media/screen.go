// SPDX-License-Identifier: AGPL-3.0-only

package media

import (
	"context"
	"errors"
	"log/slog"

	"github.com/wycktor-dev/ghostseat/engine/internal/audio"
)

// SourceKind is what the person chose to share.
type SourceKind string

const (
	SourceScreen SourceKind = "screen"
	SourceWindow SourceKind = "window"
)

// ScreenOptions set up a capture.
type ScreenOptions struct {
	Kind    SourceKind
	Quality Layer
	Audio   bool
	// Self is the app's process: its sound never goes in.
	Self int
	// Software forces the CPU encoder.
	Software bool
	// Window and Monitor come from the app's list on Windows. On Linux the system asks.
	Window  uint64
	Monitor Rect
	// Title is the name of what was picked in that list.
	Title string
	// Pattern replaces the screen with a test picture (tests and measurements).
	Pattern string
	// Tone replaces the sound of the programs with one beep per second (tests with a real person on the same PC).
	Tone bool
	Log  *slog.Logger
	// OnSound gets what goes into the sound and what stays out.
	OnSound func(audio.Sound)
	// OnHidden says when the shared window is minimised and when it comes back.
	OnHidden func(bool)
}

// Choice is a new pick in the middle of the stream.
type Choice struct {
	Kind    SourceKind
	Audio   bool
	Window  uint64
	Monitor Rect
	Title   string
}

// Screen is a capture of a screen or window.
type Screen interface {
	Stream
	// Label is the name of what is being shared.
	Label() string
	// SetQuality changes the quality in the middle of the stream, without reconnecting anyone.
	SetQuality(Layer) error
	// SetSource swaps the screen or window without reconnecting anyone. The current one stays on air while the person
	// picks, and goes on if they give up (ErrCancelled).
	SetSource(context.Context, Choice) error
	// SafePreview says if whoever streams can see the preview without a mirror inside a mirror: it is a
	// window. In the whole screen, the app's own window shows too.
	SafePreview() bool
	// Captured counts the frames that arrived from the screen.
	Captured() uint64
	// Due counts the frames that should have come out of the encoder. False: always the pace of the stream.
	Due() (frames uint64, ok bool)
	// Diagnose tells the log how busy the card is. It takes a moment.
	Diagnose()
}

var (
	// ErrCancelled: the person closed the picker.
	ErrCancelled = errors.New("cancelled")
	// ErrEnded: the shared window closed, or the person stopped it in the system.
	ErrEnded = errors.New("the shared window closed")
	// ErrStalled: the screen stopped sending pictures, even after starting over.
	ErrStalled = errors.New("the capture stopped answering")
	// ErrUnavailable: this engine does not capture the screen on this system.
	ErrUnavailable = errors.New("capture not available on this system")
)

// StartScreen opens the system's picker of screens and windows and starts capturing.
func StartScreen(ctx context.Context, o ScreenOptions) (Screen, error) {
	if o.Log == nil {
		o.Log = slog.New(slog.DiscardHandler)
	}
	return startScreen(ctx, o)
}
