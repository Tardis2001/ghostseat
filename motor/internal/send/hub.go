// SPDX-License-Identifier: AGPL-3.0-only

// Package send manda uma transmissão para várias pessoas, direto do computador de quem
// transmite para o de cada uma. O vídeo é codificado uma vez só: aqui ele é copiado.
package send

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/pion/webrtc/v4"

	"github.com/wycktor-dev/ghostseat/motor/internal/media"
)

// Config é o que o envio precisa saber.
type Config struct {
	ICEServers []webrtc.ICEServer
	// OnEvent recebe o que quem controla o motor precisa repassar ou mostrar.
	OnEvent func(Event)
	Log     *slog.Logger
	// Setting ajusta a rede nos testes.
	Setting func(*webrtc.SettingEngine)
	// GiveUp é quanto esperar por uma conexão antes de desistir dela.
	GiveUp time.Duration
}

// Event é um aviso sobre uma pessoa que assiste.
type Event struct {
	Kind string
	Peer string
	Call string
	// SDP da resposta.
	SDP       string
	Candidate *webrtc.ICECandidateInit
	// State: "connected", "lost" (pode voltar sozinha), "failed" ou "closed".
	State string
	// After é o tempo entre o pedido e a conexão.
	After time.Duration
	Path  *Path
}

// Tipos de Event.
const (
	KindAnswer    = "answer"
	KindCandidate = "candidate"
	KindState     = "state"
)

// keyframeGap é o menor intervalo entre dois quadros completos forçados: várias pessoas entrando
// juntas custam um só.
const keyframeGap = 250 * time.Millisecond

// silenceAfter é quanto o som pode faltar antes de o silêncio entrar no lugar.
const silenceAfter = 60 * time.Millisecond

// opusSilence é um pacote Opus de 20 ms de silêncio.
var opusSilence = []byte{0xf8, 0xff, 0xfe}

// Preview é quem transmite vendo a própria tela. Recebe o mesmo vídeo, dentro do computador: não
// conta como pessoa assistindo nem decide o peso do vídeo.
const Preview = "eu"

// Hub distribui uma transmissão.
type Hub struct {
	cfg       Config
	stream    media.Stream
	keyframes *media.Keyframes

	mu     sync.Mutex
	peers  map[string]*Peer
	closed bool
	kbps   int

	cancel context.CancelFunc
	wg     sync.WaitGroup
}

// NewHub começa a distribuir stream. Quem chama continua dono dela, e a para depois de Close.
func NewHub(cfg Config, stream media.Stream) *Hub {
	if cfg.Log == nil {
		cfg.Log = slog.New(slog.DiscardHandler)
	}
	if cfg.OnEvent == nil {
		cfg.OnEvent = func(Event) {}
	}
	if cfg.GiveUp == 0 {
		cfg.GiveUp = 30 * time.Second
	}
	ctx, cancel := context.WithCancel(context.Background())
	h := &Hub{cfg: cfg, stream: stream, peers: map[string]*Peer{}, kbps: stream.Info().Kbps, cancel: cancel}
	h.keyframes = media.NewKeyframes(keyframeGap, func() {
		if err := stream.RequestKeyframe(); err != nil {
			cfg.Log.Warn("pedir quadro completo", "err", err)
		}
	})
	h.wg.Add(2)
	go h.pumpVideo(ctx)
	go h.controlRate(ctx)
	if stream.Audio() != nil {
		h.wg.Add(1)
		go h.pumpAudio(ctx)
	}
	return h
}

func (h *Hub) pumpVideo(ctx context.Context) {
	defer h.wg.Done()
	for {
		select {
		case f, ok := <-h.stream.Video():
			if !ok {
				return
			}
			for _, p := range h.list() {
				p.pushVideo(f)
			}
		case <-ctx.Done():
			return
		}
	}
}

// pumpAudio manda o som, e silêncio enquanto não há som: assim a conexão nunca precisa mudar
// quando um programa começa ou para de tocar.
func (h *Hub) pumpAudio(ctx context.Context) {
	defer h.wg.Done()
	in := h.stream.Audio()
	tick := time.NewTicker(20 * time.Millisecond)
	defer tick.Stop()
	last := time.Now().Add(-silenceAfter)
	push := func(f media.EncodedFrame) {
		for _, p := range h.list() {
			p.pushAudio(f)
		}
	}
	for {
		select {
		case f, ok := <-in:
			if !ok {
				in = nil
				continue
			}
			push(f)
			last = time.Now()
		case now := <-tick.C:
			if now.Sub(last) >= silenceAfter {
				push(media.EncodedFrame{Data: opusSilence, Duration: 20 * time.Millisecond})
			}
		case <-ctx.Done():
			return
		}
	}
}

// controlRate ajusta o peso do vídeo ao que a internet aguenta. Há um vídeo só para todos, então
// vale a pessoa com menos folga.
func (h *Hub) controlRate(ctx context.Context) {
	defer h.wg.Done()
	full := h.stream.Info().Kbps
	current := full
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case now := <-tick.C:
			want := full
			for _, p := range h.list() {
				if p.id == Preview {
					continue
				}
				if kbps, ok := p.stepRate(now); ok {
					want = min(want, kbps)
				}
			}
			if want == current {
				continue
			}
			h.cfg.Log.Info("peso do vídeo", "de", current, "para", want)
			current = want
			h.mu.Lock()
			h.kbps = want
			h.mu.Unlock()
			if err := h.stream.SetBitrate(want); err != nil {
				h.cfg.Log.Warn("mudar o peso do vídeo", "err", err)
			}
		case <-ctx.Done():
			return
		}
	}
}

// Kbps é o peso atual do vídeo.
func (h *Hub) Kbps() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.kbps
}

func (h *Hub) list() []*Peer {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := make([]*Peer, 0, len(h.peers))
	for _, p := range h.peers {
		out = append(out, p)
	}
	return out
}

// Offer atende o pedido de alguém para assistir. Um pedido novo da mesma pessoa substitui o
// anterior. A resposta e os endereços saem por OnEvent.
func (h *Hub) Offer(peer, call, sdp string) error {
	p, err := newPeer(h, peer, call)
	if err != nil {
		return err
	}
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		p.close("")
		return nil
	}
	old := h.peers[peer]
	h.peers[peer] = p
	h.mu.Unlock()
	if old != nil {
		old.close("")
	}
	if err := p.answer(sdp); err != nil {
		h.drop(p, "failed")
		return err
	}
	return nil
}

// Candidate acrescenta um endereço que chegou depois do pedido.
func (h *Hub) Candidate(peer, call string, c webrtc.ICECandidateInit) error {
	if p := h.find(peer, call); p != nil {
		return p.pc.AddICECandidate(c)
	}
	return nil
}

// Drop encerra o envio para uma pessoa.
func (h *Hub) Drop(peer, call string) {
	if p := h.find(peer, call); p != nil {
		h.drop(p, "closed")
	}
}

func (h *Hub) find(peer, call string) *Peer {
	h.mu.Lock()
	defer h.mu.Unlock()
	if p := h.peers[peer]; p != nil && (call == "" || p.call == call) {
		return p
	}
	return nil
}

func (h *Hub) drop(p *Peer, state string) {
	h.mu.Lock()
	if h.peers[p.id] == p {
		delete(h.peers, p.id)
	}
	h.mu.Unlock()
	p.close(state)
}

// Stats é um retrato de cada pessoa conectada.
func (h *Hub) Stats() []PeerStats {
	var out []PeerStats
	for _, p := range h.list() {
		if p.id != Preview {
			out = append(out, p.stats())
		}
	}
	return out
}

// Close encerra todas as conexões.
func (h *Hub) Close() {
	h.mu.Lock()
	h.closed = true
	h.mu.Unlock()
	h.cancel()
	h.wg.Wait()
	for _, p := range h.list() {
		h.drop(p, "closed")
	}
}
