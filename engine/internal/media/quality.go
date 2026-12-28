// SPDX-License-Identifier: AGPL-3.0-only

package media

import (
	"cmp"
	"fmt"
	"math"
	"time"
)

// Layer is the size, pace and weight of the encoded video.
type Layer struct {
	Width, Height, FPS int
	// Kbps is the target. MinKbps is the lowest the bandwidth control may ask for.
	Kbps, MinKbps int
}

// vbv is the slack of the encoder, in time. It limits the size of a full frame, so it does not clog the
// connection of whoever receives it.
const vbv = 250 * time.Millisecond

// Qualities are the ones the person picks. The smaller ones are for when resources run short.
var Qualities = map[string]Layer{
	"1080p60": {1920, 1080, 60, 8000, 2000},
	"1080p30": {1920, 1080, 30, 6000, 1500},
	"720p60":  {1280, 720, 60, 4000, 1000},
	"720p30":  {1280, 720, 30, 2500, 700},
	"480p60":  {854, 480, 60, 2000, 500},
	"480p30":  {854, 480, 30, 1200, 300},
	"360p60":  {640, 360, 60, 1000, 300},
	"360p30":  {640, 360, 30, 700, 200},
}

// DefaultQuality comes already selected on screen.
const DefaultQuality = "720p60"

// FindQuality finds a quality by name. Empty is the default.
func FindQuality(name string) (Layer, error) {
	l, ok := Qualities[cmp.Or(name, DefaultQuality)]
	if !ok {
		return Layer{}, fmt.Errorf("unknown quality: %q", name)
	}
	return l, nil
}

// The limits of the bitrate chosen by hand, in kbps.
const (
	minBitrate = 1000
	// What H.264 allows for 1080p60 (level 4.2).
	maxBitrate = 50000
)

// WithBitrate replaces the bitrate of the quality with the one the person chose. Zero: the one of the quality
// stays. ceiling says the picture is already reduced for lack of resources: the choice only counts if it is lower.
// In both cases it is a ceiling, and the bandwidth control can still go below it.
func (l Layer) WithBitrate(kbps int, ceiling bool) Layer {
	if kbps <= 0 {
		return l
	}
	kbps = min(max(kbps, minBitrate), maxBitrate)
	if ceiling {
		kbps = min(kbps, l.Kbps)
	}
	l.Kbps, l.MinKbps = kbps, min(l.MinKbps, kbps/2)
	return l
}

// Limit returns the lower of the two qualities.
func (l Layer) Limit(other Layer) Layer {
	if l.Height > other.Height || l.FPS > other.FPS {
		return other
	}
	return l
}

const (
	// maxWidth is the H.264 limit on NVIDIA cards.
	maxWidth = 4096
	// mbAlign is the H.264 block. Widths that are multiples of it need no cropping.
	mbAlign = 16
)

// Fit gives the video the proportion of the shared screen or window. It keeps the chosen height, never enlarges
// the picture and respects the limit of the cards. The size stays fixed during the stream: a window that changes
// size is fitted into it. It comes from Openlive, FitLayers in
// helper/internal/media/linux.go (https://github.com/henriquefps/openlive).
func (l Layer) Fit(srcW, srcH int) Layer {
	if srcW <= 0 || srcH <= 0 {
		return l
	}
	h := l.Height
	if srcH < h {
		h = max(mbAlign, srcH/mbAlign*mbAlign)
	}
	exact := float64(srcW*h) / float64(srcH)
	limit := min(srcW, maxWidth)
	w := int(math.Round(exact/mbAlign)) * mbAlign
	if w > limit {
		w = limit / mbAlign * mbAlign
	}
	w = max(mbAlign, w)
	if exact > maxWidth {
		h = max(2, (srcH*w/srcW)&^1)
	}
	l.Width, l.Height = w, h
	return l
}

// Rect is a place inside the frame.
type Rect struct{ X, Y, W, H int }

// FitRect fits a picture into the frame without stretching, with black bars where there is room left. It comes from
// Openlive, helper/internal/media/linux.go.
func FitRect(srcW, srcH, outW, outH int) Rect {
	if srcW <= 0 || srcH <= 0 {
		return Rect{0, 0, outW, outH}
	}
	even := func(v int) int { return max(2, v&^1) }
	w, h := outW, srcH*outW/srcW
	if h > outH {
		w, h = srcW*outH/srcH, outH
	}
	w, h = min(even(w), outW), min(even(h), outH)
	return Rect{X: (outW - w) / 2, Y: (outH - h) / 2, W: w, H: h}
}
