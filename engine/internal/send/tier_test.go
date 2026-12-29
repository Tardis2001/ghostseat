// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"slices"
	"testing"
	"time"

	"github.com/pion/interceptor/pkg/cc"

	"github.com/wycktor-dev/ghostseat/engine/internal/media"
)

// network is a stream of 720p60 to people with imitated connections (link), going through the real balance of the hub.
type network struct {
	t     *testing.T
	hub   *Hub
	now   time.Time
	peers []*Peer
	links []*link
	caps  []float64 // what each connection can take, in kbps
	moves []int
	debt  []float64
}

// gauge hands the estimate of a link to a peer.
type gauge struct {
	cc.BandwidthEstimator
	l *link
}

func (g gauge) GetTargetBitrate() int { return int(g.l.est) }

type fakeScreen struct {
	fakeStream
	layers [len(allTiers)]media.Layer
}

func (f *fakeScreen) Info() media.Info {
	return media.Info{Kbps: f.layers[media.Main].Kbps, Hardware: f.hardware}
}
func (f *fakeScreen) Layer(t media.Tier) media.Layer   { return f.layers[t] }
func (f *fakeScreen) SetActive(media.Tier, bool)       {}
func (f *fakeScreen) SetBitrate(media.Tier, int) error { return nil }
func (f *fakeScreen) RequestKeyframe(media.Tier) error { return nil }
func (f *fakeScreen) Audio() <-chan media.EncodedFrame { return nil }
func (f *fakeScreen) Video() <-chan media.EncodedFrame { return nil }

func newNetwork(t *testing.T, card bool, levels []int, caps ...float64) *network {
	t.Helper()
	main := media.Qualities["720p60"]
	main.Kbps = slices.Max(levels)
	s := &fakeScreen{fakeStream: fakeStream{hardware: card}}
	s.layers[media.Main], s.layers[media.Thin], s.layers[media.Slim], s.layers[media.Low] = main, main, main, media.Qualities["480p30"]
	n := &network{t: t, hub: NewHub(Config{Levels: levels, Adapt: true}, s), now: time.Now(), caps: caps}
	n.hub.cancel() // The clock belongs to the test.
	n.hub.wg.Wait()
	for range caps {
		n.join()
	}
	return n
}

func (n *network) join() {
	start := n.hub.ceiling()
	l := newLink(start)
	p := &Peer{hub: n.hub, id: string(rune('a' + len(n.peers))), connected: true, view: viewBig, estimator: gauge{l: l}, rate: newRate(n.hub.stream.Info().Kbps, start)}
	n.peers, n.links, n.moves, n.debt = append(n.peers, p), append(n.links, l), append(n.moves, 0), append(n.debt, 0)
	n.hub.peers[p.id] = p
}

func (n *network) run(d time.Duration) {
	for range int(d / (100 * time.Millisecond)) {
		n.now = n.now.Add(100 * time.Millisecond)
		n.hub.balance(n.now)
		for i, p := range n.peers {
			if p.sending != p.tier {
				p.sending = p.tier
				n.moves[i]++
			}
			kbps := float64(n.hub.kbps[p.sending])
			p.loss = n.links[i].step(kbps, n.caps[i])
			p.bytes += int(kbps * 100 / 8)
		}
	}
}

func (n *network) want(who int, tier media.Tier, low, high int) {
	n.t.Helper()
	p := n.peers[who]
	if kbps := n.hub.kbps[p.sending]; p.sending != tier || kbps < low || kbps > high {
		n.t.Errorf("person %d gets %v at %d kbps, want %v from %d to %d", who, p.sending, kbps, tier, low, high)
	}
}

var auto = []int{4000, 8000, 15000}

func TestTheFullWeightNeverChanges(t *testing.T) {
	n := newNetwork(t, true, []int{15000}, 60_000, 60_000, 5000)
	n.run(300 * time.Millisecond)
	n.want(0, media.Main, 15_000, 15_000)
	n.run(time.Minute)
	n.want(0, media.Main, 15_000, 15_000)
	n.want(1, media.Main, 15_000, 15_000)
	n.want(2, media.Thin, 2500, 5200)
	// The connection gets better: back with the others in seconds.
	n.caps[2] = 60_000
	n.run(30 * time.Second)
	n.want(2, media.Main, 15_000, 15_000)
	// One that takes almost nothing gets the small one, and leaves it soon after it improves.
	n.caps[2] = 700
	n.run(20 * time.Second)
	n.want(2, media.Low, 200, 1200)
	n.want(0, media.Main, 15_000, 15_000)
	n.caps[2] = 6000
	n.run(40 * time.Second)
	n.want(2, media.Thin, 2500, 6200)
	if n.moves[0]+n.moves[1] > 0 {
		t.Errorf("the good connections changed version: %v", n.moves)
	}
	t.Log("changes of version:", n.moves)
}

// How the app uses it: everyone gets what they picked with the weight of the stream, also over a connection that does not
// take it. Its viewer is told, and the others notice nothing.
func TestNobodyChangesByThemselves(t *testing.T) {
	for _, card := range []bool{true, false} {
		n := newNetwork(t, card, []int{15000}, 60_000, 5000)
		n.hub.cfg.Adapt = false
		n.run(time.Minute)
		n.want(0, media.Main, 15_000, 15_000)
		n.want(1, media.Main, 15_000, 15_000)
		if n.peers[0].behindAt.IsZero() == false || n.peers[1].behindAt.IsZero() {
			t.Errorf("card %v: who falls behind: %v %v", card, n.peers[0].behindAt, n.peers[1].behindAt)
		}
		first := n.peers[1].mayAsk(n.now.Add(time.Hour))
		if again := n.peers[1].mayAsk(n.now.Add(time.Hour + time.Second)); !first || again {
			t.Errorf("full frames for a short connection: %v, %v", first, again)
		}
		n.caps[1] = 60_000
		n.run(40 * time.Second)
		if !n.peers[1].behindAt.IsZero() {
			t.Error("it got better, and still counts as short")
		}
	}
	// The automatic level is of whoever streams, and still follows the best connection.
	n := newNetwork(t, true, auto, 6000)
	n.hub.cfg.Adapt = false
	n.run(time.Minute)
	n.want(0, media.Main, 4000, 8000)
}

func TestAloneOnlyTheWeightGoesDown(t *testing.T) {
	n := newNetwork(t, true, []int{15000}, 6000)
	n.run(time.Minute)
	n.want(0, media.Thin, 3500, 6200)
}

func TestAutomaticLevel(t *testing.T) {
	good := newNetwork(t, true, auto, 60_000)
	good.run(5 * time.Second)
	good.want(0, media.Main, 8000, 8000)
	good.run(30 * time.Second)
	good.want(0, media.Main, 15_000, 15_000)
	good.caps[0] = 5500
	good.run(time.Minute)
	good.want(0, media.Main, 4000, 4000)
	// Around the limit of a connection, the level does not keep going up and down.
	edge := newNetwork(t, true, auto, 11_000)
	changes, was := 0, 0
	for range 600 {
		edge.run(time.Second)
		if c := edge.hub.ceiling(); c != was {
			changes, was = changes+1, c
		}
	}
	t.Logf("in 10 minutes on a connection of 11000: level changed %d times, version %d", changes, edge.moves[0])
	if changes > 16 {
		t.Error("the level keeps going up and down")
	}

	// The upload limit of the person counts for everyone added up.
	n := newNetwork(t, true, auto, 60_000, 60_000)
	n.hub.SetUpload(20_000)
	n.run(time.Minute)
	n.want(0, media.Main, 8000, 8000)
	n.hub.SetUpload(8000)
	n.run(time.Second)
	n.want(0, media.Main, 4000, 4000)
}

func TestTheUploadOfWhoeverStreamsIsShort(t *testing.T) {
	// 20 Mbps for three people who asked for 15 each: everyone gets less weight, and nobody a small picture.
	n := newNetwork(t, true, []int{15000}, 6500, 6500, 6500)
	n.run(time.Minute)
	for i := range n.peers {
		n.want(i, media.Thin, 3500, 6700)
	}
}

func TestWithoutCardThereIsNoVersionApart(t *testing.T) {
	n := newNetwork(t, false, []int{8000}, 60_000, 700)
	n.run(30 * time.Second)
	n.want(1, media.Low, 200, 1200)
	n.want(0, media.Main, 7000, 8000)
	n = newNetwork(t, false, []int{8000}, 4000)
	n.run(30 * time.Second)
	n.want(0, media.Main, 2300, 4200)
}

func TestManyDifferentConnectionsDoNotOscillate(t *testing.T) {
	n := newNetwork(t, true, []int{15000}, 60_000, 11_000, 9000, 3000, 900)
	n.run(5 * time.Minute)
	t.Log("changes of version:", n.moves)
	n.want(0, media.Main, 15_000, 15_000)
	n.want(1, media.Thin, 5000, 9200)
	n.want(3, media.Slim, 1000, 3200)
	for i, m := range n.moves {
		if m > 16 {
			t.Errorf("person %d changed version %d times in 5 minutes", i, m)
		}
	}
}

// A home Wi-Fi that stops for a moment every few seconds, with plenty of speed in between, as on the owner's phone.
func TestShortStopsChangeNothing(t *testing.T) {
	n := newNetwork(t, true, []int{15000}, 60_000)
	n.run(20 * time.Second)
	for s := range 120 {
		for i := range 10 {
			n.caps[0] = 60_000
			if s%7 == 0 && i < 3 {
				n.caps[0] = 1000
			}
			n.run(100 * time.Millisecond)
		}
	}
	n.want(0, media.Main, 15_000, 15_000)
	if n.moves[0] > 0 {
		t.Errorf("changed version %d times", n.moves[0])
	}
}

// TestPreviewIsSmall: whoever streams sees their own screen in a small version, and only with a card to make it.
func TestPreviewIsSmall(t *testing.T) {
	small, _ := media.PickTier("720p30")
	other, _ := media.PickTier("720p60")
	var full [len(allTiers)]media.Layer
	full[media.Main], full[small], full[other] = media.Qualities["1080p60"], media.Qualities["720p30"], media.Qualities["720p60"]
	var nobody, one [len(allTiers)]int
	one[other] = 1
	if got := previewTier(full, nobody, true); got != small {
		t.Errorf("with a card: %v", got)
	}
	if got := previewTier(full, one, true); got != other {
		t.Errorf("with someone on 720p60: %v", got)
	}
	if got := previewTier(full, nobody, false); got != media.Main {
		t.Errorf("without a card: %v", got)
	}
	full[small] = media.Layer{}
	if got := previewTier(full, nobody, true); got != media.Main {
		t.Errorf("of a stream that is already small: %v", got)
	}
}

// TestLadderSteps: the automatic bitrate starts in the middle, goes up in small steps and falls at once to what fits.
func TestLadderSteps(t *testing.T) {
	l := newLadder([]int{12000, 22000, 40000})
	if l.ceiling() != 22000 {
		t.Fatalf("starts at %d", l.ceiling())
	}
	now := time.Now()
	run := func(top int, anyone bool, d time.Duration) {
		for range int(d / (100 * time.Millisecond)) {
			now = now.Add(100 * time.Millisecond)
			l.step(now, min(top, l.ceiling()), anyone, 0)
		}
	}
	run(60000, true, 11*time.Second)
	if c := l.ceiling(); c <= 22000 || c >= 32000 {
		t.Errorf("the first step up is %d", c)
	}
	run(60000, true, 11*time.Second)
	if l.ceiling() != 40000 {
		t.Errorf("after two steps: %d", l.ceiling())
	}
	run(7000, false, 1200*time.Millisecond)
	if l.ceiling() != 12000 {
		t.Errorf("with a connection of 7000 it stays at %d", l.ceiling())
	}
}
