// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"maps"
	"net"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pion/webrtc/v4"

	"github.com/wycktor-dev/ghostseat/engine/internal/media"
)

func loopback(se *webrtc.SettingEngine) {
	se.SetIncludeLoopbackCandidate(true)
	se.SetNetworkTypes([]webrtc.NetworkType{webrtc.NetworkTypeUDP4})
	se.SetIPFilter(func(ip net.IP) bool { return ip.IsLoopback() })
}

// viewer is who watches, in the place of the browser.
type viewer struct {
	pc           *webrtc.PeerConnection
	video, audio atomic.Int64
	pli          atomic.Int64
}

func newViewer(t *testing.T) (*viewer, string) {
	t.Helper()
	m := &webrtc.MediaEngine{}
	if err := m.RegisterDefaultCodecs(); err != nil {
		t.Fatal(err)
	}
	var se webrtc.SettingEngine
	loopback(&se)
	pc, err := webrtc.NewAPI(webrtc.WithMediaEngine(m), webrtc.WithSettingEngine(se)).NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pc.Close() })
	v := &viewer{pc: pc}
	pc.OnTrack(func(tr *webrtc.TrackRemote, _ *webrtc.RTPReceiver) {
		n := &v.audio
		if tr.Kind() == webrtc.RTPCodecTypeVideo {
			n = &v.video
		}
		for {
			if _, _, err := tr.ReadRTP(); err != nil {
				return
			}
			n.Add(1)
		}
	})
	for _, k := range []webrtc.RTPCodecType{webrtc.RTPCodecTypeVideo, webrtc.RTPCodecTypeAudio} {
		if _, err := pc.AddTransceiverFromKind(k, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionRecvonly}); err != nil {
			t.Fatal(err)
		}
	}
	offer, err := pc.CreateOffer(nil)
	if err != nil {
		t.Fatal(err)
	}
	done := webrtc.GatheringCompletePromise(pc)
	if err := pc.SetLocalDescription(offer); err != nil {
		t.Fatal(err)
	}
	<-done
	return v, pc.LocalDescription().SDP
}

func TestOneVideoForManyPeople(t *testing.T) {
	clip, err := media.NewClip()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = clip.Stop() }()

	var mu sync.Mutex
	viewers := map[string]*viewer{}
	states := map[string][]string{}
	hub := NewHub(Config{Setting: loopback, OnEvent: func(e Event) {
		mu.Lock()
		defer mu.Unlock()
		v := viewers[e.Peer]
		switch e.Kind {
		case KindAnswer:
			if err := v.pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeAnswer, SDP: e.SDP}); err != nil {
				t.Error(err)
			}
		case KindCandidate:
			if v.pc.RemoteDescription() != nil {
				_ = v.pc.AddICECandidate(*e.Candidate)
			}
		case KindState:
			states[e.Peer] = append(states[e.Peer], e.State)
			if e.State == "connected" && (e.Path == nil || !e.Path.LAN) {
				t.Errorf("path: %+v", e.Path)
			}
		}
	}}, clip)
	defer hub.Close()

	for _, id := range []string{"ana", "bia", "caio"} {
		v, sdp := newViewer(t)
		mu.Lock()
		viewers[id] = v
		mu.Unlock()
		if err := hub.Offer(id, "1", sdp); err != nil {
			t.Fatal(err)
		}
	}
	time.Sleep(3 * time.Second)
	for id, v := range viewers {
		// 4 Mbps in packets of 1200 bytes: close to 400 per second.
		if v.video.Load() < 500 || v.audio.Load() < 80 {
			t.Errorf("%s got %d video packets and %d sound ones", id, v.video.Load(), v.audio.Load())
		}
	}
	for _, s := range hub.Stats() {
		if !s.Connected || s.SentKbps < 2000 {
			t.Errorf("%+v", s)
		}
	}

	// One person leaving does not disturb the others.
	hub.Drop("bia", "1")
	before := viewers["ana"].video.Load()
	gone := viewers["bia"].video.Load()
	time.Sleep(700 * time.Millisecond)
	if viewers["ana"].video.Load() <= before {
		t.Error("ana stopped receiving")
	}
	if n := viewers["bia"].video.Load() - gone; n > 60 {
		t.Errorf("bia still got %d packets", n)
	}
	mu.Lock()
	defer mu.Unlock()
	if got := states["bia"]; len(got) != 2 || got[0] != "connected" || got[1] != "closed" {
		t.Errorf("states of bia: %v", got)
	}
}

func TestNewRequestReplacesPrevious(t *testing.T) {
	clip, err := media.NewClip()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = clip.Stop() }()
	hub := NewHub(Config{Setting: loopback}, clip)
	defer hub.Close()
	_, a := newViewer(t)
	_, b := newViewer(t)
	if err := hub.Offer("ana", "1", a); err != nil {
		t.Fatal(err)
	}
	if err := hub.Offer("ana", "2", b); err != nil {
		t.Fatal(err)
	}
	// A late "leave" from the old request does not bring down the new one.
	hub.Drop("ana", "1")
	if n := len(hub.Stats()); n != 1 {
		t.Fatalf("%d connections", n)
	}
	if err := hub.Offer("bad", "1", "garbage"); err == nil {
		t.Fatal("accepted an invalid request")
	}
	if n := len(hub.Stats()); n != 1 {
		t.Fatalf("%d connections after the invalid request", n)
	}
}

// quietStream is a stream that only sends what the test asks for.
type quietStream struct {
	video chan media.EncodedFrame
	keys  atomic.Int64
}

func (s *quietStream) Info() media.Info                 { return media.Info{Kbps: 1000} }
func (s *quietStream) Video() <-chan media.EncodedFrame { return s.video }
func (s *quietStream) Audio() <-chan media.EncodedFrame { return nil }
func (s *quietStream) Layer(media.Tier) media.Layer     { return media.Layer{Kbps: 1000, MinKbps: 300} }
func (s *quietStream) SetActive(media.Tier, bool)       {}
func (s *quietStream) SetBitrate(media.Tier, int) error { return nil }
func (s *quietStream) RequestKeyframe(media.Tier) error { s.keys.Add(1); return nil }
func (s *quietStream) Err() <-chan error                { return nil }
func (s *quietStream) Stop() error                      { return nil }

func TestFullQueueStartsOverAtFullFrame(t *testing.T) {
	s := &quietStream{video: make(chan media.EncodedFrame)}
	hub := NewHub(Config{Setting: loopback}, s)
	defer hub.Close()
	p, err := newPeer(hub, "slow", "1")
	if err != nil {
		t.Fatal(err)
	}
	defer p.close("")
	p.connected = true
	p.pushVideo(media.EncodedFrame{Data: []byte{1}})
	if len(p.videoIn) != 0 {
		t.Fatal("started with an incomplete frame")
	}
	p.pushVideo(media.EncodedFrame{Data: []byte{1}, Keyframe: true})
	for range videoQueue {
		p.pushVideo(media.EncodedFrame{Data: []byte{1}})
	}
	if len(p.videoIn) != 0 || !p.needKey || p.dropped != videoQueue+1 {
		t.Fatalf("queue %d, needKey %v, dropped %d", len(p.videoIn), p.needKey, p.dropped)
	}
	if s.keys.Load() == 0 {
		t.Fatal("did not ask for a full frame")
	}
}

// With the window hidden, the person gets no video. On the way back they cannot get a frame that depends on the ones
// they missed: the picture would come out in blocks, with nobody noticing the gap.
func TestWatchingAgainStartsAtFullFrame(t *testing.T) {
	s := &quietStream{video: make(chan media.EncodedFrame)}
	hub := NewHub(Config{Setting: loopback}, s)
	defer hub.Close()
	p, err := newPeer(hub, "hidden", "1")
	if err != nil {
		t.Fatal(err)
	}
	defer p.close("")
	p.connected = true
	delta, key := media.EncodedFrame{Data: []byte{1}}, media.EncodedFrame{Data: []byte{1}, Keyframe: true}
	p.pushVideo(key)
	p.pushVideo(delta)
	<-p.videoIn
	<-p.videoIn
	p.onView(viewNone)
	p.pushVideo(delta)
	asked := s.keys.Load()
	p.onView(viewBig)
	p.pushVideo(delta)
	if len(p.videoIn) != 0 {
		t.Fatal("came back with a frame that depends on others that were not sent")
	}
	if s.keys.Load() == asked {
		t.Fatal("did not ask for a full frame when coming back")
	}
	p.pushVideo(key)
	p.pushVideo(delta)
	if len(p.videoIn) != 2 {
		t.Fatalf("after the full frame, %d frames went out", len(p.videoIn))
	}
}

// TestChangingVersionsNeverStopsThePicture: the light encoder may take seconds to deliver the first frame.
func TestChangingVersionsNeverStopsThePicture(t *testing.T) {
	p := &Peer{connected: true, videoIn: make(chan media.EncodedFrame, 10)}
	push := func(tier media.Tier, key bool) bool {
		p.pushVideo(media.EncodedFrame{Tier: tier, Keyframe: key})
		select {
		case f := <-p.videoIn:
			return f.Tier == tier
		default:
			return false
		}
	}
	p.needKey = true
	if push(media.Main, false) || !push(media.Main, true) || !push(media.Main, false) {
		t.Fatal("the first frame has to be a full one")
	}
	p.tier = media.Low
	if !push(media.Main, false) || push(media.Low, false) || !push(media.Main, false) {
		t.Fatal("the normal version stopped before the light one was ready")
	}
	if !push(media.Low, true) || push(media.Main, true) || !push(media.Low, false) {
		t.Fatal("did not change at the first full frame of the light one")
	}
}

type fakeStream struct {
	media.Stream
	hardware bool
}

func (f fakeStream) Info() media.Info { return media.Info{Hardware: f.hardware} }

func TestViewersChooseTheirQuality(t *testing.T) {
	full := [len(allTiers)]media.Layer{}
	full[media.Main], full[media.Low] = media.Qualities["1080p60"], media.Qualities["480p30"]
	for i, name := range media.PickNames {
		if name != "480p30" {
			full[int(media.Picks)+i] = media.Qualities[name]
		}
	}
	tier := func(name string) media.Tier { t, _ := media.PickTier(name); return t }
	peers := func(names ...string) (out []*Peer) {
		for _, n := range names {
			out = append(out, &Peer{connected: true, view: viewBig, pick: n})
		}
		return out
	}
	h := &Hub{stream: fakeStream{hardware: true}}
	got, denied := h.choosePicks(peers("720p30", "720p30", "360p30", "480p30", "1080p60"), full)
	want := map[string]media.Tier{"720p30": tier("720p30"), "360p30": tier("360p30"), "480p30": media.Low, "1080p60": media.Main}
	if !maps.Equal(got, want) || denied["720p30"] || denied["480p30"] || denied["1080p60"] {
		t.Errorf("%v %v, want %v", got, denied, want)
	}
	// A third extra version is too much for whoever streams: the most wanted ones win.
	got, denied = h.choosePicks(peers("720p30", "720p30", "720p60", "720p60", "1080p30"), full)
	if got["1080p30"] != media.Main || !denied["1080p30"] || got["720p30"] != tier("720p30") || got["720p60"] != tier("720p60") {
		t.Errorf("%v %v", got, denied)
	}
	// Whoever already gets theirs keeps it.
	h.active[tier("360p30")], h.active[tier("720p30")] = true, true
	got, denied = h.choosePicks(peers("360p30", "720p30", "1080p30", "1080p30"), full)
	if !denied["1080p30"] || got["360p30"] != tier("360p30") || got["720p30"] != tier("720p30") {
		t.Errorf("%v %v", got, denied)
	}
	// Without a graphics card there is only what was already made.
	h.stream = fakeStream{}
	got, denied = h.choosePicks(peers("720p30", "360p30"), full)
	if got["720p30"] != media.Main || got["360p30"] != media.Low || !denied["720p30"] || !denied["360p30"] {
		t.Errorf("%v %v", got, denied)
	}
}
