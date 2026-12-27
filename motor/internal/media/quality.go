// SPDX-License-Identifier: AGPL-3.0-only

package media

import (
	"cmp"
	"fmt"
	"math"
	"time"
)

// Layer é o tamanho, o ritmo e o peso do vídeo codificado.
type Layer struct {
	Width, Height, FPS int
	// Kbps é o alvo; MinKbps, o menor que o controle de banda pode pedir.
	Kbps, MinKbps int
}

// vbv é a folga do codificador, em tempo. Limita o tamanho de um quadro completo, para ele não
// entupir a internet de quem recebe.
const vbv = 250 * time.Millisecond

// Qualities são as qualidades que a pessoa escolhe. As menores servem para quando falta recurso.
var Qualities = map[string]Layer{
	"1080p60": {1920, 1080, 60, 8000, 2000},
	"1080p30": {1920, 1080, 30, 6000, 1500},
	"720p60":  {1280, 720, 60, 4000, 1000},
	"720p30":  {1280, 720, 30, 2500, 700},
	"480p60":  {854, 480, 60, 2000, 500},
	"480p30":  {854, 480, 30, 1200, 300},
}

// DefaultQuality já vem marcada na tela.
const DefaultQuality = "720p60"

// FindQuality acha uma qualidade pelo nome; vazio é a padrão.
func FindQuality(name string) (Layer, error) {
	l, ok := Qualities[cmp.Or(name, DefaultQuality)]
	if !ok {
		return Layer{}, fmt.Errorf("qualidade desconhecida: %q", name)
	}
	return l, nil
}

// Os limites da taxa de bits escolhida à mão, em kbps.
const (
	minBitrate = 1000
	maxBitrate = 20000
)

// WithBitrate troca a taxa de bits da qualidade pela que a pessoa escolheu. Zero: fica a da qualidade.
// ceiling diz que a imagem já está reduzida por falta de recurso: a escolha só vale se for menor. Nos dois
// casos ela é um teto, e o controle de banda ainda pode baixar.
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

// Limit devolve a menor das duas qualidades.
func (l Layer) Limit(other Layer) Layer {
	if l.Height > other.Height || l.FPS > other.FPS {
		return other
	}
	return l
}

const (
	// maxWidth é o limite de H.264 nas placas NVIDIA.
	maxWidth = 4096
	// mbAlign é o bloco do H.264. Larguras múltiplas dele não precisam de corte.
	mbAlign = 16
)

// Fit dá ao vídeo a proporção da tela ou janela transmitida. Mantém a altura escolhida, nunca
// aumenta a imagem e respeita o limite das placas. O tamanho fica fixo durante a transmissão: uma
// janela que muda de tamanho é encaixada nele. Vem do Openlive, FitLayers em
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

// Rect é um lugar dentro do quadro.
type Rect struct{ X, Y, W, H int }

// FitRect encaixa uma imagem no quadro sem esticar, com barras pretas no que sobra. Vem do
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
