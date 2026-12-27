// SPDX-License-Identifier: AGPL-3.0-only

// Package floating põe a janela do aplicativo por cima das outras, no canto superior direito da janela do
// Discord. Só usa a posição da janela dele no sistema: não fala com o Discord nem lê o conteúdo.
package floating

import "errors"

// ErrUnsupported: neste sistema um programa não pode mudar as janelas de lugar.
var ErrUnsupported = errors.New("este sistema não deixa mudar a janela de lugar")

// Rect é um lugar na área de trabalho.
type Rect struct {
	X int `json:"x"`
	Y int `json:"y"`
	W int `json:"w"`
	H int `json:"h"`
}

// Request é o pedido do aplicativo.
type Request struct {
	On bool `json:"on"`
	// W e H são o tamanho da janelinha, e DX e DY a distância dela até o canto superior direito.
	W  int `json:"w"`
	H  int `json:"h"`
	DX int `json:"dx"`
	DY int `json:"dy"`
	// Back é o lugar de antes, para devolver ao desligar.
	Back *Rect `json:"back,omitempty"`
}

// Result é o que aconteceu.
type Result struct {
	// Done: o motor já pôs a janela no lugar. Falso: quem move é o aplicativo, a partir de Anchor.
	Done bool `json:"done"`
	// Anchor é a janela do Discord, ou a área livre da tela se ele não estiver visível.
	Anchor *Rect `json:"anchor,omitempty"`
	// Found diz se Anchor é mesmo o Discord.
	Found bool `json:"found"`
	// Was é onde a janela do aplicativo estava antes deste pedido.
	Was *Rect `json:"was,omitempty"`
}
