// SPDX-License-Identifier: AGPL-3.0-only
// O controle de banda e o relógio dos quadros vêm do Openlive, helper/internal/rtc/publisher.go
// (https://github.com/henriquefps/openlive).

package send

import (
	"errors"
	"fmt"
	"io"
	"net/netip"
	"sync"
	"time"

	"github.com/pion/interceptor"
	"github.com/pion/interceptor/pkg/cc"
	"github.com/pion/interceptor/pkg/gcc"
	"github.com/pion/rtcp"
	"github.com/pion/webrtc/v4"
	pionmedia "github.com/pion/webrtc/v4/pkg/media"

	"github.com/wycktor-dev/ghostseat/motor/internal/media"
)

const (
	// videoQueue é quantos quadros podem esperar por pessoa: meio segundo a 60 fps. Passou
	// disso, a fila é jogada fora e o vídeo recomeça num quadro completo, sem acumular atraso.
	videoQueue = 30
	audioQueue = 25
	// answerWait é quanto a resposta espera pelos primeiros endereços, para irem juntos.
	answerWait = 200 * time.Millisecond
	streamID   = "ghostseat"
)

// Path é o caminho que a conexão escolheu. Não leva endereços, só o tipo deles.
type Path struct {
	Local  string `json:"local"`
	Remote string `json:"remote"`
	IPv6   bool   `json:"ipv6"`
	// Direto na mesma rede, sem passar pela internet.
	LAN bool `json:"lan"`
}

// PeerStats é um retrato do envio para uma pessoa.
type PeerStats struct {
	Peer         string  `json:"peer"`
	Connected    bool    `json:"connected"`
	SentKbps     int     `json:"sentKbps"`
	EstimateKbps int     `json:"estimateKbps"`
	Loss         float64 `json:"loss"`
	RTTms        int     `json:"rttMs"`
	Dropped      int     `json:"dropped"`
	// Light: recebe a versão leve, pela internet lenta ou por estar vendo pequeno.
	Light bool  `json:"light"`
	Path  *Path `json:"path,omitempty"`
}

// Peer é a conexão com uma pessoa que assiste.
type Peer struct {
	hub      *Hub
	id, call string
	asked    time.Time
	pc       *webrtc.PeerConnection
	video    *webrtc.TrackLocalStaticSample
	audio    *webrtc.TrackLocalStaticSample
	videoIn  chan media.EncodedFrame
	audioIn  chan media.EncodedFrame

	mu        sync.Mutex
	estimator cc.BandwidthEstimator
	rate      *RateController
	recovery  recovery
	// sentKbps é a média do último segundo; stepBytes e stepAt, onde a conta parou.
	sentKbps  float64
	stepBytes int
	stepAt    time.Time
	connected bool
	everUp    bool
	choice    chooser
	tier      media.Tier
	// view é o que a pessoa está vendo: grande, em miniatura ou nada.
	view string
	// needKey: o próximo quadro enviado tem de ser completo.
	needKey   bool
	dropped   int
	bytes     int
	lastBytes int
	lastStats time.Time
	loss      float64

	done chan struct{}
	once sync.Once
}

func newPeer(h *Hub, id, call string) (*Peer, error) {
	p := &Peer{
		hub: h, id: id, call: call, asked: time.Now(), needKey: true, lastStats: time.Now(),
		videoIn: make(chan media.EncodedFrame, videoQueue),
		audioIn: make(chan media.EncodedFrame, audioQueue),
		done:    make(chan struct{}),
	}
	p.rate = newRate(h.stream.Info().Kbps)
	api, err := p.newAPI()
	if err != nil {
		return nil, err
	}
	if p.pc, err = api.NewPeerConnection(webrtc.Configuration{ICEServers: h.cfg.ICEServers, BundlePolicy: webrtc.BundlePolicyMaxBundle}); err != nil {
		return nil, fmt.Errorf("criar conexão: %w", err)
	}
	if err := p.addTracks(); err != nil {
		_ = p.pc.Close()
		return nil, err
	}
	p.pc.OnDataChannel(func(d *webrtc.DataChannel) {
		d.OnMessage(func(m webrtc.DataChannelMessage) {
			if m.IsString && len(m.Data) < 16 {
				p.onView(string(m.Data))
			}
		})
	})
	p.pc.OnICECandidate(p.onCandidate)
	p.pc.OnConnectionStateChange(p.onState)
	return p, nil
}

// minRate é o piso da conta de banda: abaixo dele nem a versão leve ajuda.
const minRate = 200

func newRate(kbps int) *RateController {
	return NewRateController(RateConfig{MinKbps: minRate, MaxKbps: kbps}, kbps)
}

// restart recomeça a conta depois de uma troca de qualidade.
func (p *Peer) restart() {
	p.mu.Lock()
	p.rate = newRate(p.hub.stream.Info().Kbps)
	p.recovery = recovery{}
	p.needKey = true
	p.mu.Unlock()
}

// O que quem assiste conta sobre o quadro dela, pelo canal de dados.
const (
	viewBig  = "grande"
	viewMini = "mini"
	viewNone = "nada"
)

func (p *Peer) onView(v string) {
	if v != viewBig && v != viewMini && v != viewNone {
		return
	}
	p.mu.Lock()
	back := p.view == viewNone && v != viewNone
	p.view = v
	tier := p.tier
	if back {
		p.needKey = true
	}
	p.mu.Unlock()
	if back {
		p.hub.keyframes[tier].Request()
	}
}

// step escolhe a versão desta pessoa e quanto ela pode pesar. on falso: não recebe vídeo agora.
func (p *Peer) step(now time.Time, full [len(allTiers)]media.Layer) (tier media.Tier, kbps int, on bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.connected || p.view == viewNone {
		return p.tier, 0, false
	}
	hasLow := full[media.Low].Kbps > 0
	loss := p.loss
	if p.estimator != nil {
		if dt := now.Sub(p.stepAt); !p.stepAt.IsZero() && dt > 0 {
			rate := float64(p.bytes-p.stepBytes) * 8 / float64(dt.Milliseconds()+1)
			p.sentKbps += (rate - p.sentKbps) * min(dt.Seconds(), 1)
		}
		p.stepAt, p.stepBytes = now, p.bytes
		estimate := p.estimator.GetTargetBitrate()
		kbps = p.rate.Step(now, estimate, loss).Kbps
		kbps = p.recovery.step(now, estimate, loss, int(p.sentKbps), kbps, p.hub.stream.Info().Kbps)
	}
	switch {
	case !hasLow || p.id == Preview:
		tier = media.Main
	case p.view == viewMini:
		tier = media.Low
	case p.estimator != nil:
		tier = p.choice.step(now, kbps, full[media.Main].MinKbps, full[media.Low].Kbps, loss)
	}
	if tier != p.tier {
		p.tier, p.needKey = tier, true
		p.hub.keyframes[tier].Request()
	}
	return tier, kbps, true
}

func (p *Peer) newAPI() (*webrtc.API, error) {
	m := &webrtc.MediaEngine{}
	if err := m.RegisterDefaultCodecs(); err != nil {
		return nil, err
	}
	ir := &interceptor.Registry{}
	target := p.hub.stream.Info().Kbps * 1000
	controller, err := cc.NewInterceptor(func() (cc.BandwidthEstimator, error) {
		return gcc.NewSendSideBWE(
			// Começa onde a folga já dá o peso inteiro, para não cair e subir logo na entrada.
			gcc.SendSideBWEInitialBitrate(target*100/85),
			gcc.SendSideBWEMinBitrate(200_000),
			// Com folga para a taxa de bits subir no meio da transmissão, até o maior valor das configurações.
			gcc.SendSideBWEMaxBitrate(max(target*2, 30_000_000)),
			// Sem espaçar os pacotes: cada quadro sai assim que fica pronto.
			gcc.SendSideBWEPacer(gcc.NewNoOpPacer()),
		)
	})
	if err != nil {
		return nil, err
	}
	controller.OnNewPeerConnection(func(_ string, e cc.BandwidthEstimator) {
		p.mu.Lock()
		p.estimator = e
		p.mu.Unlock()
	})
	ir.Add(controller)
	if err := webrtc.ConfigureTWCCHeaderExtensionSender(m, ir); err != nil {
		return nil, err
	}
	if err := webrtc.RegisterDefaultInterceptors(m, ir); err != nil {
		return nil, err
	}
	var se webrtc.SettingEngine
	// Uma queda curta não derruba: a conexão volta sozinha se a rede voltar em 20 segundos.
	se.SetICETimeouts(4*time.Second, 20*time.Second, 2*time.Second)
	if p.hub.cfg.Setting != nil {
		p.hub.cfg.Setting(&se)
	}
	return webrtc.NewAPI(webrtc.WithMediaEngine(m), webrtc.WithInterceptorRegistry(ir), webrtc.WithSettingEngine(se)), nil
}

func (p *Peer) addTracks() error {
	add := func(c webrtc.RTPCodecCapability, id string) (*webrtc.TrackLocalStaticSample, *webrtc.RTPSender, error) {
		t, err := webrtc.NewTrackLocalStaticSample(c, id, streamID)
		if err != nil {
			return nil, nil, err
		}
		tr, err := p.pc.AddTransceiverFromTrack(t, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionSendonly})
		if err != nil {
			return nil, nil, err
		}
		return t, tr.Sender(), nil
	}
	v, vs, err := add(webrtc.RTPCodecCapability{
		MimeType: webrtc.MimeTypeH264, ClockRate: 90000,
		SDPFmtpLine: "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
	}, "video")
	if err != nil {
		return fmt.Errorf("trilha de vídeo: %w", err)
	}
	p.video = v
	go p.readRTCP(vs, true)
	if p.hub.stream.Audio() != nil {
		a, as, err := add(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeOpus, ClockRate: 48000, Channels: 2}, "audio")
		if err != nil {
			return fmt.Errorf("trilha de som: %w", err)
		}
		p.audio = a
		go p.readRTCP(as, false)
	}
	return nil
}

func (p *Peer) answer(sdp string) error {
	if err := p.pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: sdp}); err != nil {
		return fmt.Errorf("pedido inválido: %w", err)
	}
	ans, err := p.pc.CreateAnswer(nil)
	if err != nil {
		return fmt.Errorf("resposta: %w", err)
	}
	gathered := webrtc.GatheringCompletePromise(p.pc)
	if err := p.pc.SetLocalDescription(ans); err != nil {
		return fmt.Errorf("resposta: %w", err)
	}
	go p.writeVideo()
	go p.writeAudio()
	go func() {
		select {
		case <-gathered:
		case <-time.After(answerWait):
		case <-p.done:
			return
		}
		// Os endereços achados até aqui vão na resposta. Os outros seguem depois.
		p.emit(Event{Kind: KindAnswer, SDP: p.pc.LocalDescription().SDP})
		select {
		case <-time.After(p.hub.cfg.GiveUp):
			p.mu.Lock()
			up := p.everUp
			p.mu.Unlock()
			if !up {
				p.hub.drop(p, "failed")
			}
		case <-p.done:
		}
	}()
	return nil
}

func (p *Peer) emit(e Event) {
	e.Peer, e.Call = p.id, p.call
	p.hub.cfg.OnEvent(e)
}

func (p *Peer) onCandidate(c *webrtc.ICECandidate) {
	if c == nil {
		return
	}
	init := c.ToJSON()
	p.emit(Event{Kind: KindCandidate, Candidate: &init})
}

func (p *Peer) onState(s webrtc.PeerConnectionState) {
	switch s {
	case webrtc.PeerConnectionStateConnected:
		p.mu.Lock()
		first := !p.everUp
		p.connected, p.everUp, p.needKey = true, true, true
		tier := p.tier
		p.mu.Unlock()
		p.hub.keyframes[tier].Request()
		e := Event{Kind: KindState, State: "connected", Path: p.path()}
		if first {
			e.After = time.Since(p.asked)
		}
		p.emit(e)
	case webrtc.PeerConnectionStateDisconnected:
		p.mu.Lock()
		p.connected = false
		p.mu.Unlock()
		p.emit(Event{Kind: KindState, State: "lost"})
	case webrtc.PeerConnectionStateFailed:
		go p.hub.drop(p, "failed")
	case webrtc.PeerConnectionStateClosed:
		go p.hub.drop(p, "closed")
	}
}

func (p *Peer) close(state string) {
	p.once.Do(func() {
		close(p.done)
		_ = p.pc.Close()
		if state != "" {
			p.emit(Event{Kind: KindState, State: state})
		}
	})
}

// pushVideo nunca espera: quem tem internet lenta não atrasa os outros.
func (p *Peer) pushVideo(f media.EncodedFrame) {
	p.mu.Lock()
	if !p.connected || p.view == viewNone {
		// Os próximos dependem deste, que não foi.
		p.needKey = true
		p.mu.Unlock()
		return
	}
	if f.Tier != p.tier || (p.needKey && !f.Keyframe) {
		p.mu.Unlock()
		return
	}
	select {
	case p.videoIn <- f:
		p.needKey = false
		p.mu.Unlock()
		return
	default:
	}
	// A fila encheu: joga fora o que está velho e recomeça no próximo quadro completo.
	for empty := false; !empty; {
		select {
		case <-p.videoIn:
			p.dropped++
		default:
			empty = true
		}
	}
	p.dropped++
	p.needKey = true
	p.mu.Unlock()
	p.hub.keyframes[f.Tier].Request()
}

func (p *Peer) pushAudio(f media.EncodedFrame) {
	if p.audio == nil {
		return
	}
	select {
	case p.audioIn <- f:
	default:
	}
}

func (p *Peer) writeVideo() {
	var clock media.FrameClock
	for {
		select {
		case f := <-p.videoIn:
			// O carimbo de tempo segue o intervalo real entre os quadros, não 1/fps: senão quem
			// assiste acumula atraso quando a captura pula quadros.
			if gap := clock.Gap(f.PTS, time.Now()); gap > 0 {
				_ = p.video.WriteSample(pionmedia.Sample{Duration: gap})
			}
			if err := p.video.WriteSample(pionmedia.Sample{Data: f.Data}); err != nil && !errors.Is(err, io.ErrClosedPipe) {
				p.hub.cfg.Log.Debug("enviar vídeo", "err", err)
			}
			p.mu.Lock()
			p.bytes += len(f.Data)
			p.mu.Unlock()
		case <-p.done:
			return
		}
	}
}

func (p *Peer) writeAudio() {
	if p.audio == nil {
		return
	}
	var clock audioTrack
	for {
		select {
		case f := <-p.audioIn:
			skip, ok := clock.gap(f.PTS, f.Duration)
			if !ok {
				continue
			}
			if skip > 0 {
				_ = p.audio.WriteSample(pionmedia.Sample{Duration: skip})
			}
			if err := p.audio.WriteSample(pionmedia.Sample{Data: f.Data, Duration: f.Duration}); err != nil && !errors.Is(err, io.ErrClosedPipe) {
				p.hub.cfg.Log.Debug("enviar som", "err", err)
			}
		case <-p.done:
			return
		}
	}
}

// readRTCP lê o que a pessoa responde: pedidos de quadro completo e a perda de pacotes.
func (p *Peer) readRTCP(s *webrtc.RTPSender, video bool) {
	for {
		pkts, _, err := s.ReadRTCP()
		if err != nil {
			return
		}
		if !video {
			continue
		}
		for _, pkt := range pkts {
			switch pkt := pkt.(type) {
			case *rtcp.PictureLossIndication, *rtcp.FullIntraRequest:
				p.mu.Lock()
				tier := p.tier
				p.mu.Unlock()
				p.hub.keyframes[tier].Request()
			case *rtcp.ReceiverReport:
				for _, r := range pkt.Reports {
					p.mu.Lock()
					p.loss = float64(r.FractionLost) / 256
					p.mu.Unlock()
				}
			}
		}
	}
}

func (p *Peer) stats() PeerStats {
	path, rtt := p.path(), 0
	if t := p.iceTransport(); t != nil {
		if s, ok := t.GetSelectedCandidatePairStats(); ok {
			rtt = int(s.CurrentRoundTripTime * 1000)
		}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	out := PeerStats{Peer: p.id, Connected: p.connected, Loss: p.loss, RTTms: rtt, Dropped: p.dropped, Light: p.tier == media.Low, Path: path}
	if ms := now.Sub(p.lastStats).Milliseconds(); ms > 0 {
		out.SentKbps = int(int64(p.bytes-p.lastBytes) * 8 / ms)
	}
	p.lastBytes, p.lastStats = p.bytes, now
	if p.estimator != nil {
		out.EstimateKbps = p.estimator.GetTargetBitrate() / 1000
	}
	return out
}

func (p *Peer) iceTransport() *webrtc.ICETransport {
	for _, s := range p.pc.GetSenders() {
		if t := s.Transport(); t != nil {
			return t.ICETransport()
		}
	}
	return nil
}

func (p *Peer) path() *Path {
	t := p.iceTransport()
	if t == nil {
		return nil
	}
	pair, err := t.GetSelectedCandidatePair()
	if err != nil || pair == nil {
		return nil
	}
	out := &Path{Local: pair.Local.Typ.String(), Remote: pair.Remote.Typ.String()}
	// Dois endereços locais só se alcançam sem passar pela internet. O IPv6 público é exceção: ele
	// também é "host", esteja a pessoa na mesma casa ou longe.
	out.LAN = out.Local == "host" && out.Remote == "host"
	if a, err := netip.ParseAddr(pair.Remote.Address); err == nil {
		out.IPv6 = a.Is6() && !a.Is4In6()
		out.LAN = a.IsPrivate() || a.IsLoopback() || a.IsLinkLocalUnicast() || (out.LAN && !out.IPv6)
	}
	return out
}
