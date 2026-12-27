// SPDX-License-Identifier: AGPL-3.0-only

// O motor captura, codifica e envia. Ele não fala com a internet para se organizar: quem
// controla é o aplicativo, com uma mensagem JSON por linha na entrada e na saída padrão.
// Quando a entrada fecha (o aplicativo fechou ou caiu), o motor termina.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"sync"
	"time"

	"github.com/pion/webrtc/v4"

	"github.com/wycktor-dev/ghostseat/motor/internal/audio"
	"github.com/wycktor-dev/ghostseat/motor/internal/media"
	"github.com/wycktor-dev/ghostseat/motor/internal/nat"
	"github.com/wycktor-dev/ghostseat/motor/internal/send"
)

// version é trocada na hora de gerar o instalador.
var version = "dev"

// in é um pedido do aplicativo.
type in struct {
	Op string `json:"op"`
	// start
	Source   string             `json:"source"` // "screen", "window" ou "test"
	Quality  string             `json:"quality"`
	Audio    bool               `json:"audio"`
	Software bool               `json:"software"`
	ICE      []webrtc.ICEServer `json:"ice"`
	// calls: deixar entrar o som do navegador em chamada
	Allow bool `json:"allow"`
	// offer, candidate, drop
	Peer      string                   `json:"peer"`
	Call      string                   `json:"call"`
	SDP       string                   `json:"sdp"`
	Candidate *webrtc.ICECandidateInit `json:"candidate"`
	// nat
	STUN []string `json:"stun"`
}

// out é um aviso para o aplicativo.
type out struct {
	Ev      string      `json:"ev"`
	Version string      `json:"version,omitempty"`
	Info    *media.Info `json:"info,omitempty"`
	Label   string      `json:"label,omitempty"`
	// Preview: dá para mostrar a prévia sem espelho dentro de espelho.
	Preview   bool                     `json:"preview,omitempty"`
	Sound     *audio.Sound             `json:"sound,omitempty"`
	Hidden    *bool                    `json:"hidden,omitempty"`
	Kbps      int                      `json:"kbps,omitempty"`
	Screen    bool                     `json:"screen,omitempty"`
	Peer      string                   `json:"peer,omitempty"`
	Call      string                   `json:"call,omitempty"`
	SDP       string                   `json:"sdp,omitempty"`
	Candidate *webrtc.ICECandidateInit `json:"candidate,omitempty"`
	State     string                   `json:"state,omitempty"`
	AfterMs   int64                    `json:"afterMs,omitempty"`
	Path      *send.Path               `json:"path,omitempty"`
	Peers     []send.PeerStats         `json:"peers,omitempty"`
	NAT       *nat.Report              `json:"nat,omitempty"`
	Error     string                   `json:"error,omitempty"`
}

type engine struct {
	log *slog.Logger

	outMu sync.Mutex
	enc   *json.Encoder

	mu     sync.Mutex
	stream media.Stream
	hub    *send.Hub
	stop   context.CancelFunc
	// opening cancela a janela de escolha do sistema que ainda está aberta.
	opening context.CancelFunc
	turn    int
}

func (e *engine) emit(o out) {
	e.outMu.Lock()
	defer e.outMu.Unlock()
	if err := e.enc.Encode(o); err != nil {
		// Ninguém mais escuta: o aplicativo se foi.
		os.Exit(0)
	}
}

func (e *engine) fail(op string, err error) {
	e.log.Error(op, "err", err)
	e.emit(out{Ev: "error", State: op, Error: err.Error()})
}

func (e *engine) handle(m in) error {
	switch m.Op {
	case "start":
		e.open(m)
		return nil
	case "stop":
		e.halt("")
		return nil
	case "calls":
		e.mu.Lock()
		screen, ok := e.stream.(media.Screen)
		e.mu.Unlock()
		if ok {
			screen.SetAllowCalls(m.Allow)
		}
		return nil
	case "nat":
		go func() {
			r := nat.Check(context.Background(), m.STUN)
			e.emit(out{Ev: "nat", NAT: &r})
		}()
		return nil
	}
	e.mu.Lock()
	hub := e.hub
	e.mu.Unlock()
	if hub == nil {
		return nil // A transmissão acabou enquanto o pedido vinha.
	}
	switch m.Op {
	case "offer":
		return hub.Offer(m.Peer, m.Call, m.SDP)
	case "candidate":
		if m.Candidate == nil {
			return errors.New("sem endereço")
		}
		return hub.Candidate(m.Peer, m.Call, *m.Candidate)
	case "drop":
		hub.Drop(m.Peer, m.Call)
		return nil
	}
	return fmt.Errorf("pedido desconhecido: %q", m.Op)
}

// open começa uma transmissão sem prender a leitura dos pedidos: a pessoa pode levar minutos na
// janela de escolha, ou desistir pelo aplicativo.
func (e *engine) open(m in) {
	e.halt("")
	ctx, cancel := context.WithCancel(context.Background())
	e.mu.Lock()
	e.turn++
	turn := e.turn
	e.opening = cancel
	e.mu.Unlock()
	go func() {
		stream, label, err := e.source(ctx, m)
		e.mu.Lock()
		mine := e.turn == turn && ctx.Err() == nil
		if e.turn == turn {
			e.opening = nil
		}
		e.mu.Unlock()
		if err == nil && !mine {
			_ = stream.Stop()
		}
		if !mine {
			cancel()
			return
		}
		if err != nil {
			cancel()
			e.log.Error("começar", "err", err)
			e.emit(out{Ev: "error", State: "start", Error: code(err)})
			return
		}
		e.live(ctx, cancel, m, stream, label)
	}()
}

func (e *engine) source(ctx context.Context, m in) (media.Stream, string, error) {
	switch m.Source {
	case "test":
		s, err := media.NewClip()
		return s, "", err
	case "screen", "window":
		q, err := media.FindQuality(m.Quality)
		if err != nil {
			return nil, "", err
		}
		s, err := media.StartScreen(ctx, media.ScreenOptions{
			Kind: media.SourceKind(m.Source), Quality: q, Audio: m.Audio, Self: os.Getppid(), Software: m.Software,
			Pattern: os.Getenv("GHOSTSEAT_IMAGEM_DE_TESTE"), Log: e.log,
			OnSound:  func(s audio.Sound) { e.emit(out{Ev: "sound", Sound: &s}) },
			OnHidden: func(on bool) { e.emit(out{Ev: "hidden", Hidden: &on}) },
		})
		if err != nil {
			return nil, "", err
		}
		return s, s.Label(), nil
	}
	return nil, "", fmt.Errorf("fonte desconhecida: %q", m.Source)
}

// code resume o erro para o aplicativo escolher o texto.
func code(err error) string {
	for e, c := range map[error]string{
		media.ErrCancelled: "cancelado", media.ErrEnded: "janela_fechou", media.ErrStalled: "captura_parou",
		media.ErrNoEncoder: "sem_codificador", media.ErrUnavailable: "sem_captura",
	} {
		if errors.Is(err, e) {
			return c
		}
	}
	return "captura"
}

func (e *engine) live(ctx context.Context, cancel context.CancelFunc, m in, stream media.Stream, label string) {
	hub := send.NewHub(send.Config{ICEServers: m.ICE, Log: e.log, OnEvent: func(ev send.Event) {
		e.emit(out{Ev: ev.Kind, Peer: ev.Peer, Call: ev.Call, SDP: ev.SDP, Candidate: ev.Candidate, State: ev.State, AfterMs: ev.After.Milliseconds(), Path: ev.Path})
	}}, stream)
	e.mu.Lock()
	e.stream, e.hub, e.stop = stream, hub, cancel
	e.mu.Unlock()
	info := stream.Info()
	preview := true
	if s, ok := stream.(media.Screen); ok {
		preview = s.SafePreview()
	}
	e.emit(out{Ev: "started", Info: &info, Label: label, Preview: preview})
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		select {
		case <-tick.C:
			if s := hub.Stats(); len(s) > 0 {
				e.emit(out{Ev: "stats", Peers: s, Kbps: hub.Kbps()})
			}
		case err, ok := <-stream.Err():
			if ok && err != nil {
				e.log.Error("a captura terminou", "err", err)
				e.halt(code(err))
			}
			return
		case <-ctx.Done():
			return
		}
	}
}

func (e *engine) halt(why string) {
	e.mu.Lock()
	stream, hub, cancel := e.stream, e.hub, e.stop
	e.stream, e.hub, e.stop = nil, nil, nil
	if e.opening != nil {
		e.opening()
		e.opening = nil
	}
	e.turn++
	e.mu.Unlock()
	if hub == nil {
		return
	}
	cancel()
	hub.Close()
	if err := stream.Stop(); err != nil {
		e.log.Warn("parar a captura", "err", err)
	}
	e.emit(out{Ev: "stopped", Error: why})
}

func main() {
	level := slog.LevelInfo
	if os.Getenv("GHOSTSEAT_DEPURAR") != "" {
		level = slog.LevelDebug
	}
	e := &engine{enc: json.NewEncoder(os.Stdout), log: slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: level}))}
	e.emit(out{Ev: "ready", Version: version, Screen: media.ScreenAvailable})
	r := bufio.NewScanner(os.Stdin)
	r.Buffer(make([]byte, 64<<10), 1<<20)
	for r.Scan() {
		var m in
		if err := json.Unmarshal(r.Bytes(), &m); err != nil {
			e.fail("mensagem", err)
			continue
		}
		if err := e.handle(m); err != nil {
			e.fail(m.Op, err)
		}
	}
	e.halt("")
}
