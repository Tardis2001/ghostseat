// SPDX-License-Identifier: AGPL-3.0-only

// Package send sends a stream to many people, straight from the computer of whoever streams to each of theirs. The
// video is encoded once per version in use (the main one and, if someone needs it, a light one): here it is
// copied.
package send

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/pion/webrtc/v4"

	"github.com/wycktor-dev/ghostseat/engine/internal/media"
)

// Config is what sending needs to know.
type Config struct {
	ICEServers []webrtc.ICEServer
	// OnEvent gets what whoever controls the engine has to pass on or show.
	OnEvent func(Event)
	Log     *slog.Logger
	// Setting adjusts the network in tests.
	Setting func(*webrtc.SettingEngine)
	// GiveUp is how long to wait for a connection before giving up on it.
	GiveUp time.Duration
	// UploadKbps is the upload limit chosen by the person, everyone added up. Zero: no limit.
	UploadKbps int
}

// Event is a notice about a person who is watching.
type Event struct {
	Kind string
	Peer string
	Call string
	// The SDP of the answer.
	SDP       string
	Candidate *webrtc.ICECandidateInit
	// State: "connected", "lost" (may come back by itself), "failed" or "closed".
	State string
	// After is the time between the request and the connection.
	After time.Duration
	Path  *Path
}

// Kinds of Event.
const (
	KindAnswer    = "answer"
	KindCandidate = "candidate"
	KindState     = "state"
)

// keyframeGap is the shortest time between two forced full frames: many people joining at once cost
// only one.
const keyframeGap = 250 * time.Millisecond

// silenceAfter is how long the sound may be missing before silence takes its place.
const silenceAfter = 60 * time.Millisecond

// opusSilence is an Opus packet with 20 ms of silence.
var opusSilence = []byte{0xf8, 0xff, 0xfe}

// Preview is whoever streams seeing their own screen. It gets the same video, inside the computer: it does not count
// as a viewer or decide the weight of the video.
const Preview = "me"

var allTiers = [...]media.Tier{media.Main, media.Low}

// Hub distributes a stream.
type Hub struct {
	cfg       Config
	stream    media.Stream
	keyframes [len(allTiers)]*media.Keyframes

	mu      sync.Mutex
	peers   map[string]*Peer
	closed  bool
	upload  int
	kbps    [len(allTiers)]int
	active  [len(allTiers)]bool
	frames  int
	counted time.Time

	cancel context.CancelFunc
	wg     sync.WaitGroup
}

// NewHub starts distributing stream. The caller still owns it, and stops it after Close.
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
	h := &Hub{cfg: cfg, stream: stream, peers: map[string]*Peer{}, upload: cfg.UploadKbps, cancel: cancel}
	h.active[media.Main] = true
	for _, t := range allTiers {
		h.kbps[t] = stream.Layer(t).Kbps
		h.keyframes[t] = media.NewKeyframes(keyframeGap, func() {
			if err := stream.RequestKeyframe(t); err != nil {
				cfg.Log.Warn("ask for a full frame", "err", err)
			}
		})
	}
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
			if f.Tier == media.Main {
				h.mu.Lock()
				h.frames++
				h.mu.Unlock()
			}
			for _, p := range h.list() {
				p.pushVideo(f)
			}
		case <-ctx.Done():
			return
		}
	}
}

// pumpAudio sends the sound, and silence while there is none: that way the connection never has to change when a
// program starts or stops playing.
func (h *Hub) pumpAudio(ctx context.Context) {
	defer h.wg.Done()
	in := h.stream.Audio()
	tick := time.NewTicker(20 * time.Millisecond)
	defer tick.Stop()
	last := time.Now().Add(-silenceAfter)
	var clock audioClock
	push := func(f media.EncodedFrame, now time.Time) {
		at, ok := clock.stamp(now, f.PTS)
		if !ok {
			return
		}
		f.PTS = at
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
			last = time.Now()
			push(f, last)
		case now := <-tick.C:
			if now.Sub(last) >= silenceAfter {
				push(media.EncodedFrame{Data: opusSilence, Duration: 20 * time.Millisecond}, now)
			}
		case <-ctx.Done():
			return
		}
	}
}

// controlRate decides, ten times per second, who gets which version and how much each one weighs.
func (h *Hub) controlRate(ctx context.Context) {
	defer h.wg.Done()
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case now := <-tick.C:
			h.balance(now)
		case <-ctx.Done():
			return
		}
	}
}

func (h *Hub) balance(now time.Time) {
	full := [len(allTiers)]media.Layer{}
	for _, t := range allTiers {
		full[t] = h.stream.Layer(t)
	}
	if full[media.Main].Kbps == 0 {
		return // Changing quality.
	}
	want := [len(allTiers)]int{full[media.Main].Kbps, full[media.Low].Kbps}
	used := [len(allTiers)]bool{}
	people := [len(allTiers)]int{}
	for _, p := range h.list() {
		tier, kbps, on := p.step(now, full)
		if !on {
			continue
		}
		used[tier] = true
		used[p.current()] = true // Until the change is done.
		if p.id == Preview {
			continue
		}
		people[tier]++
		if kbps > 0 {
			// One video per version: the person with the least room among those who get that version decides.
			want[tier] = min(want[tier], max(kbps, full[tier].MinKbps))
		}
	}
	h.mu.Lock()
	limit := h.upload
	h.mu.Unlock()
	if n := people[media.Main]*want[media.Main] + people[media.Low]*want[media.Low]; limit > 0 && n > limit {
		// The upload limit is the person's: it shrinks the main one first.
		left := limit - people[media.Low]*want[media.Low]
		if people[media.Main] > 0 {
			want[media.Main] = max(full[media.Main].MinKbps/2, left/people[media.Main])
		}
	}
	// With nobody, the main one stays ready: whoever joins sees the picture at once.
	if !used[media.Low] {
		used[media.Main] = true
	}
	for _, t := range allTiers {
		h.mu.Lock()
		turned, changed := h.active[t] != used[t], h.kbps[t] != want[t] && want[t] > 0
		h.active[t] = used[t]
		if changed {
			h.kbps[t] = want[t]
		}
		h.mu.Unlock()
		if turned {
			h.cfg.Log.Info("version of the video", "which", t, "on", used[t])
			h.stream.SetActive(t, used[t])
			if used[t] {
				h.keyframes[t].Request()
			}
		}
		if changed {
			h.cfg.Log.Debug("weight of the video", "version", t, "kbps", want[t])
			if err := h.stream.SetBitrate(t, want[t]); err != nil {
				h.cfg.Log.Warn("change the weight of the video", "err", err)
			}
		}
	}
}

// Reset starts the sums over after a change of quality.
func (h *Hub) Reset() {
	h.mu.Lock()
	for _, t := range allTiers {
		h.kbps[t] = h.stream.Layer(t).Kbps
	}
	h.mu.Unlock()
	for _, p := range h.list() {
		p.restart()
	}
}

// SetUpload changes the upload limit, in kbps. Zero: no limit.
func (h *Hub) SetUpload(kbps int) {
	h.mu.Lock()
	h.upload = kbps
	h.mu.Unlock()
}

// FPS is how many frames per second the main version delivered since the last question. Negative: it is off, because
// nobody needs it.
func (h *Hub) FPS() float64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	now := time.Now()
	passed := now.Sub(h.counted).Seconds()
	n := float64(h.frames)
	h.frames, h.counted = 0, now
	if !h.active[media.Main] || passed <= 0 || passed > 10 {
		return -1
	}
	return n / passed
}

// Kbps is the current weight of the main version.
func (h *Hub) Kbps() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.kbps[media.Main]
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

// Offer answers someone's request to watch. A new request from the same person replaces the previous one. The answer
// and the addresses come out through OnEvent.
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

// Candidate adds an address that arrived after the request.
func (h *Hub) Candidate(peer, call string, c webrtc.ICECandidateInit) error {
	if p := h.find(peer, call); p != nil {
		return p.pc.AddICECandidate(c)
	}
	return nil
}

// Drop ends the sending to one person.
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

// Stats is a snapshot of each connected person.
func (h *Hub) Stats() []PeerStats {
	var out []PeerStats
	for _, p := range h.list() {
		if p.id != Preview {
			out = append(out, p.stats())
		}
	}
	return out
}

// Close ends every connection.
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
