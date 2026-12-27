// SPDX-License-Identifier: AGPL-3.0-only

package audio

// Format of the sound delivered by PCM: 16-bit integers, left and right interleaved.
const (
	SampleRate = 48000
	Channels   = 2
)

// App is a program with sound, to show to the person.
type App struct {
	Name   string `json:"name"`
	Reason Reason `json:"reason,omitempty"`
}

// Sound is what is going into the stream and what stayed out.
type Sound struct {
	// OK false: the capture stopped, and the stream goes on without sound.
	OK  bool  `json:"ok"`
	In  []App `json:"in"`
	Out []App `json:"out"`
}
