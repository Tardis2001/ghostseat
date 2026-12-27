// SPDX-License-Identifier: AGPL-3.0-only

package audio

// Formato do som entregue por PCM: inteiros de 16 bits, esquerda e direita intercaladas.
const (
	SampleRate = 48000
	Channels   = 2
)

// App é um programa com som, para mostrar à pessoa.
type App struct {
	Name   string `json:"name"`
	Reason Reason `json:"reason,omitempty"`
}

// Sound é o que está entrando na transmissão e o que ficou de fora.
type Sound struct {
	// OK falso: a captura parou, e a transmissão segue sem som.
	OK  bool  `json:"ok"`
	In  []App `json:"in"`
	Out []App `json:"out"`
}
