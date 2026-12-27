// SPDX-License-Identifier: AGPL-3.0-only

package media

import (
	"context"
	"errors"
	"log/slog"

	"github.com/wycktor-dev/ghostseat/motor/internal/audio"
)

// SourceKind é o que a pessoa escolheu transmitir.
type SourceKind string

const (
	SourceScreen SourceKind = "screen"
	SourceWindow SourceKind = "window"
)

// ScreenOptions configuram uma captura.
type ScreenOptions struct {
	Kind    SourceKind
	Quality Layer
	Audio   bool
	// AllowCalls já começa com o som do navegador em chamada. A pessoa marcou isso ao transmitir.
	AllowCalls bool
	// Self é o processo do aplicativo: o som dele nunca entra.
	Self int
	// Software força o codificador do processador.
	Software bool
	// Window e Monitor vêm da lista do aplicativo no Windows. No Linux quem pergunta é o sistema.
	Window  uint64
	Monitor Rect
	// Title é o nome do que foi escolhido nessa lista.
	Title string
	// Pattern troca a tela por uma imagem de teste (testes e medições).
	Pattern string
	// Tone troca o som dos programas por um bipe por segundo (testes com uma pessoa de verdade no mesmo PC).
	Tone bool
	Log  *slog.Logger
	// OnSound recebe o que entra e o que fica de fora do som.
	OnSound func(audio.Sound)
	// OnHidden avisa quando a janela transmitida é minimizada e quando volta.
	OnHidden func(bool)
}

// Choice é uma escolha nova no meio da transmissão.
type Choice struct {
	Kind       SourceKind
	Audio      bool
	AllowCalls bool
	Window     uint64
	Monitor    Rect
	Title      string
}

// Screen é uma captura de tela ou janela.
type Screen interface {
	Stream
	// Label é o nome do que está sendo transmitido.
	Label() string
	// SetAllowCalls deixa ou não entrar o som do navegador que está em chamada.
	SetAllowCalls(bool)
	// SetQuality muda a qualidade no meio da transmissão, sem reconectar ninguém.
	SetQuality(Layer) error
	// SetSource troca a tela ou janela sem reconectar ninguém. A atual segue no ar enquanto a pessoa
	// escolhe, e continua se ela desistir (ErrCancelled).
	SetSource(context.Context, Choice) error
	// SafePreview diz se quem transmite pode ver a prévia sem o efeito de espelho dentro de espelho:
	// é uma janela, ou a janela do aplicativo não aparece na captura.
	SafePreview() bool
	// Captured conta os quadros que chegaram da tela.
	Captured() uint64
}

var (
	// ErrCancelled: a pessoa fechou a janela de escolha.
	ErrCancelled = errors.New("cancelado")
	// ErrEnded: a janela transmitida fechou, ou a pessoa parou pelo sistema.
	ErrEnded = errors.New("a janela transmitida fechou")
	// ErrStalled: a tela parou de mandar imagem, mesmo depois de recomeçar.
	ErrStalled = errors.New("a captura parou de responder")
	// ErrUnavailable: este motor não captura a tela neste sistema.
	ErrUnavailable = errors.New("captura indisponível neste sistema")
)

// StartScreen abre a escolha de tela ou janela do sistema e começa a capturar.
func StartScreen(ctx context.Context, o ScreenOptions) (Screen, error) {
	if o.Log == nil {
		o.Log = slog.New(slog.DiscardHandler)
	}
	return startScreen(ctx, o)
}
