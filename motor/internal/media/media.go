// SPDX-License-Identifier: AGPL-3.0-only
// Adaptado do Openlive, helper/internal/media/media.go (https://github.com/henriquefps/openlive).

// Package media captura e codifica. Quem envia (internal/send) só conhece Stream.
package media

import "time"

// EncodedFrame é um quadro de vídeo em H.264 (Annex B) ou um pacote de som em Opus.
type EncodedFrame struct {
	Tier     Tier
	Data     []byte
	Keyframe bool
	PTS      time.Duration
	Duration time.Duration
}

// Info descreve o que está sendo transmitido.
type Info struct {
	Width   int    `json:"w"`
	Height  int    `json:"h"`
	FPS     int    `json:"fps"`
	Kbps    int    `json:"kbps"`
	Audio   bool   `json:"audio"`
	Encoder string `json:"encoder"`
	// Hardware: a codificação roda na placa de vídeo.
	Hardware bool `json:"hardware"`
}

// Stream é uma captura em andamento, já codificada. Existe uma por transmissão, seja qual for
// o número de pessoas assistindo.
type Stream interface {
	Info() Info
	Video() <-chan EncodedFrame
	// Audio é nil quando a transmissão não tem som.
	Audio() <-chan EncodedFrame
	// Layer descreve uma versão do vídeo. Kbps zero: esta transmissão não tem essa versão.
	Layer(Tier) Layer
	// SetActive liga ou desliga uma versão. Desligada, ela não gasta nada.
	SetActive(t Tier, on bool)
	SetBitrate(t Tier, kbps int) error
	// RequestKeyframe pede um quadro completo agora (alguém entrou ou perdeu pacotes).
	RequestKeyframe(Tier) error
	// Err avisa uma vez se a captura morreu.
	Err() <-chan error
	Stop() error
}
