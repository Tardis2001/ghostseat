// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from Openlive, helper/internal/media/media.go (https://github.com/henriquefps/openlive).

// Package media captures and encodes. The sender (internal/send) only knows Stream.
package media

import "time"

// EncodedFrame is an H.264 video frame (Annex B) or an Opus sound packet.
type EncodedFrame struct {
	Tier     Tier
	Data     []byte
	Keyframe bool
	PTS      time.Duration
	Duration time.Duration
}

// Info describes what is being streamed.
type Info struct {
	Width   int    `json:"w"`
	Height  int    `json:"h"`
	FPS     int    `json:"fps"`
	Kbps    int    `json:"kbps"`
	Audio   bool   `json:"audio"`
	Encoder string `json:"encoder"`
	// Hardware: the encoding runs on the graphics card.
	Hardware bool `json:"hardware"`
}

// Stream is a capture in progress, already encoded. There is one per stream, however many people are
// watching.
type Stream interface {
	Info() Info
	Video() <-chan EncodedFrame
	// Audio is nil when the stream has no sound.
	Audio() <-chan EncodedFrame
	// Layer describes one version of the video. Zero Kbps: this stream does not have that version.
	Layer(Tier) Layer
	// SetActive turns a version on or off. When off, it costs nothing.
	SetActive(t Tier, on bool)
	SetBitrate(t Tier, kbps int) error
	// RequestKeyframe asks for a full frame now (someone joined or lost packets).
	RequestKeyframe(Tier) error
	// Err says once if the capture died.
	Err() <-chan error
	Stop() error
}
