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
	Source string             `json:"source"`
	ICE    []webrtc.ICEServer `json:"ice"`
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
	Ev        string                   `json:"ev"`
	Version   string                   `json:"version,omitempty"`
	Info      *media.Info              `json:"info,omitempty"`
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
		return e.start(m)
	case "stop":
		e.halt("")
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

func (e *engine) start(m in) error {
	e.halt("")
	var stream media.Stream
	var err error
	switch m.Source {
	case "test":
		stream, err = media.NewClip()
	default:
		err = fmt.Errorf("fonte desconhecida: %q", m.Source)
	}
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(context.Background())
	hub := send.NewHub(send.Config{ICEServers: m.ICE, Log: e.log, OnEvent: func(ev send.Event) {
		e.emit(out{Ev: ev.Kind, Peer: ev.Peer, Call: ev.Call, SDP: ev.SDP, Candidate: ev.Candidate, State: ev.State, AfterMs: ev.After.Milliseconds(), Path: ev.Path})
	}}, stream)
	e.mu.Lock()
	e.stream, e.hub, e.stop = stream, hub, cancel
	e.mu.Unlock()
	info := stream.Info()
	e.emit(out{Ev: "started", Info: &info})
	go func() {
		tick := time.NewTicker(time.Second)
		defer tick.Stop()
		for {
			select {
			case <-tick.C:
				if s := hub.Stats(); len(s) > 0 {
					e.emit(out{Ev: "stats", Peers: s})
				}
			case err, ok := <-stream.Err():
				if ok && err != nil {
					e.halt(err.Error())
				}
				return
			case <-ctx.Done():
				return
			}
		}
	}()
	return nil
}

func (e *engine) halt(why string) {
	e.mu.Lock()
	stream, hub, cancel := e.stream, e.hub, e.stop
	e.stream, e.hub, e.stop = nil, nil, nil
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
	e.emit(out{Ev: "ready", Version: version})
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
