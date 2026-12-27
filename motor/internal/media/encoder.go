// SPDX-License-Identifier: AGPL-3.0-only
// Os ajustes dos codificadores vêm do Openlive, helper/internal/media/encoder.go
// (https://github.com/henriquefps/openlive).

package media

import (
	"errors"
	"fmt"
	"time"
)

// Encoder é um codificador H.264.
type Encoder string

const (
	EncoderNVENC Encoder = "nvenc"
	// EncoderVA é o das placas AMD e Intel no Linux. O de baixo consumo é o de algumas Intel.
	EncoderVA         Encoder = "vaapi"
	EncoderVALowPower Encoder = "vaapi-lp"
	EncoderX264       Encoder = "x264"
	// EncoderOpenH264 é a última saída, quando o x264 não está instalado.
	EncoderOpenH264 Encoder = "openh264"
)

var elements = map[Encoder]string{
	EncoderNVENC:      "nvh264enc",
	EncoderVA:         "vah264enc",
	EncoderVALowPower: "vah264lpenc",
	EncoderX264:       "x264enc",
	EncoderOpenH264:   "openh264enc",
}

// encoderOrder é a ordem de escolha: a placa primeiro, o processador como reserva.
var encoderOrder = []Encoder{EncoderNVENC, EncoderVA, EncoderVALowPower, EncoderX264, EncoderOpenH264}

// ErrNoEncoder: o computador não tem nenhum codificador H.264.
var ErrNoEncoder = errors.New("sem codificador H.264")

// Hardware diz se o codificador roda na placa de vídeo.
func (e Encoder) Hardware() bool { return e == EncoderNVENC || e.va() }

func (e Encoder) va() bool { return e == EncoderVA || e == EncoderVALowPower }

// Encoders lista os que existem aqui, na ordem de escolha. has diz se o GStreamer tem um elemento.
func Encoders(has func(string) bool) []Encoder {
	var out []Encoder
	for _, e := range encoderOrder {
		if has(elements[e]) {
			out = append(out, e)
		}
	}
	return out
}

// gop é o maior intervalo entre quadros completos. Eles normalmente saem só a pedido.
const gop = 10 * time.Second

// vaMaxGOP é o limite do vah264enc.
const vaMaxGOP = 1024

// encoderElement é o trecho do codificador. Todos: taxa constante, sem quadros B, o menor atraso
// possível e H.264 básico, que qualquer navegador abre.
func encoderElement(e Encoder, l Layer) (string, error) {
	frames := int(gop.Seconds()) * l.FPS
	millis := int(vbv.Milliseconds())
	kbit := l.Kbps * millis / 1000
	switch e {
	case EncoderNVENC:
		return fmt.Sprintf("nvh264enc name=enc preset=p1 tune=ultra-low-latency rc-mode=cbr bitrate=%d vbv-buffer-size=%d "+
			"gop-size=%d bframes=0 zerolatency=true aud=true repeat-sequence-header=true ! video/x-h264,profile=constrained-baseline",
			l.Kbps, kbit, frames), nil
	case EncoderVA, EncoderVALowPower:
		return fmt.Sprintf("%s name=enc rate-control=cbr bitrate=%d cpb-size=%d key-int-max=%d b-frames=0 ref-frames=1 "+
			"cabac=false dct8x8=false aud=true target-usage=7 ! video/x-h264,profile=constrained-baseline",
			elements[e], l.Kbps, kbit, min(frames, vaMaxGOP)), nil
	case EncoderX264:
		// Fatias em vez de quadros em paralelo: quadros em paralelo atrasariam cada imagem.
		return fmt.Sprintf("x264enc name=enc tune=zerolatency speed-preset=ultrafast sliced-threads=true bitrate=%d "+
			"vbv-buf-capacity=%d key-int-max=%d bframes=0 aud=true ! video/x-h264,profile=constrained-baseline",
			l.Kbps, millis, frames), nil
	case EncoderOpenH264:
		return fmt.Sprintf("openh264enc name=enc rate-control=bitrate usage-type=screen complexity=low bitrate=%d gop-size=%d "+
			"! video/x-h264,profile=constrained-baseline", l.Kbps*1000, frames), nil
	}
	return "", fmt.Errorf("codificador desconhecido: %q", e)
}

// bitrateValue converte kbps para a unidade do codificador.
func (e Encoder) bitrateValue(kbps int) uint32 {
	if e == EncoderOpenH264 {
		return uint32(kbps) * 1000
	}
	return uint32(kbps)
}
