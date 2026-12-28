// SPDX-License-Identifier: AGPL-3.0-only
// The encoder settings come from Openlive, helper/internal/media/encoder.go
// (https://github.com/henriquefps/openlive).

package media

import (
	"errors"
	"fmt"
	"runtime"
	"time"
)

// Encoder is an H.264 encoder.
type Encoder string

const (
	EncoderNVENC Encoder = "nvenc"
	// The Windows ones. Media Foundation is the generic one of the system: it uses the card when it can.
	EncoderNVD3D Encoder = "nvenc-d3d11"
	EncoderAMF   Encoder = "amf"
	// EncoderAMFPlain is the same one with the settings of the driver, for a card that refuses ours (seen on 0.5.0).
	EncoderAMFPlain Encoder = "amf-plain"
	EncoderQSV      Encoder = "quicksync"
	EncoderMF       Encoder = "mediafoundation"
	// EncoderVA is the one for AMD and Intel cards on Linux. The low power one belongs to some Intel cards.
	EncoderVA         Encoder = "vaapi"
	EncoderVALowPower Encoder = "vaapi-lp"
	EncoderX264       Encoder = "x264"
	// EncoderOpenH264 is the last resort, when x264 is not installed.
	EncoderOpenH264 Encoder = "openh264"
)

var elements = map[Encoder]string{
	EncoderNVENC:      "nvh264enc",
	EncoderNVD3D:      "nvd3d11h264enc",
	EncoderAMF:        "amfh264enc",
	EncoderAMFPlain:   "amfh264enc",
	EncoderQSV:        "qsvh264enc",
	EncoderMF:         "mfh264enc",
	EncoderVA:         "vah264enc",
	EncoderVALowPower: "vah264lpenc",
	EncoderX264:       "x264enc",
	EncoderOpenH264:   "openh264enc",
}

// encoderOrder is the order of choice: the card first, the CPU in reserve.
var encoderOrder = map[string][]Encoder{
	"linux":   {EncoderNVENC, EncoderVA, EncoderVALowPower, EncoderX264, EncoderOpenH264},
	"windows": {EncoderNVD3D, EncoderAMF, EncoderAMFPlain, EncoderQSV, EncoderMF, EncoderX264, EncoderOpenH264},
}

// ErrNoEncoder: the computer has no H.264 encoder.
var ErrNoEncoder = errors.New("no H.264 encoder")

// Hardware says if the encoder runs on the graphics card.
func (e Encoder) Hardware() bool { return e != EncoderX264 && e != EncoderOpenH264 }

func (e Encoder) va() bool { return e == EncoderVA || e == EncoderVALowPower }

// Encoders lists the ones that exist here, in the order of choice. has says if GStreamer has an element.
func Encoders(has func(string) bool) []Encoder {
	var out []Encoder
	for _, e := range encoderOrder[runtime.GOOS] {
		if has(elements[e]) {
			out = append(out, e)
		}
	}
	return out
}

// gop is the longest gap between full frames. They normally come only on request.
const gop = 10 * time.Second

// vaMaxGOP is the limit of vah264enc.
const vaMaxGOP = 1024

// encoderElement is the encoder part. All of them: constant rate, no B-frames, the lowest delay possible and
// baseline H.264, which any browser opens.
func encoderElement(e Encoder, l Layer, name string) (string, error) {
	frames := int(gop.Seconds()) * l.FPS
	millis := int(vbv.Milliseconds())
	kbit := l.Kbps * millis / 1000
	switch e {
	case EncoderNVENC:
		return fmt.Sprintf("nvh264enc name=%s preset=p1 tune=ultra-low-latency rc-mode=cbr bitrate=%d vbv-buffer-size=%d "+
			"gop-size=%d bframes=0 zerolatency=true aud=true repeat-sequence-header=true ! video/x-h264,profile=constrained-baseline",
			name, l.Kbps, kbit, frames), nil
	case EncoderNVD3D:
		return fmt.Sprintf("nvd3d11h264enc name=%s preset=p1 tune=ultra-low-latency rc-mode=cbr bitrate=%d vbv-buffer-size=%d "+
			"gop-size=%d bframes=0 zerolatency=true aud=true repeat-sequence-header=true ! video/x-h264,profile=constrained-baseline",
			name, l.Kbps, kbit, frames), nil
	case EncoderAMF:
		// Without "usage": with the ultra low latency one, the driver refuses our bitrate control (AMF_ACCESS_DENIED).
		return fmt.Sprintf("amfh264enc name=%s rate-control=cbr bitrate=%d gop-size=%d preset=speed "+
			"aud=true ! video/x-h264,profile=constrained-baseline", name, l.Kbps, frames), nil
	case EncoderAMFPlain:
		return fmt.Sprintf("amfh264enc name=%s rate-control=cbr bitrate=%d gop-size=%d ! video/x-h264,profile=main", name, l.Kbps, frames), nil
	case EncoderQSV:
		return fmt.Sprintf("qsvh264enc name=%s rate-control=cbr bitrate=%d gop-size=%d b-frames=0 ref-frames=1 low-latency=true target-usage=7 "+
			"cabac=off ! video/x-h264,profile=constrained-baseline", name, l.Kbps, frames), nil
	case EncoderMF:
		return fmt.Sprintf("mfh264enc name=%s rc-mode=cbr bitrate=%d gop-size=%d bframes=0 low-latency=true quality-vs-speed=100 "+
			"! video/x-h264,profile=constrained-baseline", name, l.Kbps, frames), nil
	case EncoderVA, EncoderVALowPower:
		return fmt.Sprintf("%s name=%s rate-control=cbr bitrate=%d cpb-size=%d key-int-max=%d b-frames=0 ref-frames=1 "+
			"cabac=false dct8x8=false aud=true target-usage=7 ! video/x-h264,profile=constrained-baseline",
			elements[e], name, e.bitrateValue(l.Kbps), kbit, min(frames, vaMaxGOP)), nil
	case EncoderX264:
		// Slices instead of parallel frames: parallel frames would delay every picture.
		return fmt.Sprintf("x264enc name=%s tune=zerolatency speed-preset=ultrafast sliced-threads=true bitrate=%d "+
			"vbv-buf-capacity=%d key-int-max=%d bframes=0 aud=true ! video/x-h264,profile=constrained-baseline",
			name, l.Kbps, millis, frames), nil
	case EncoderOpenH264:
		return fmt.Sprintf("openh264enc name=%s rate-control=bitrate usage-type=screen complexity=low bitrate=%d gop-size=%d "+
			"! video/x-h264,profile=constrained-baseline", name, e.bitrateValue(l.Kbps), frames), nil
	}
	return "", fmt.Errorf("unknown encoder: %q", e)
}

// bitrateValue converts kbps to what the encoder expects. The one for AMD cards on Linux delivers about 20% more
// than asked (measured on an RX 9060 XT): the discount makes the upload add up.
func (e Encoder) bitrateValue(kbps int) uint32 {
	switch {
	case e == EncoderOpenH264:
		return uint32(kbps) * 1000
	case e.va():
		return uint32(kbps * 84 / 100)
	}
	return uint32(kbps)
}
