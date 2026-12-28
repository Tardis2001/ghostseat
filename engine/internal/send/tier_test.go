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
	s.layers[media.Main], s.layers[media.Thin], s.layers[media.Low] = main, main, media.Qualities["480p30"]
	n := &network{t: t, hub: NewHub(Config{Levels: levels}, s), now: time.Now(), caps: caps}
	n.hub.cancel() // The clock belongs to the test.
	n.hub.wg.Wait()
	for range caps {
		n.join()
	}
	return n
}

func (n *network) join() {
	start := startKbps(n.hub.ceiling())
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

func TestWorstConnectionDoesNotLimitTheOthers(t *testing.T) {
	n := newNetwork(t, true, []int{15000}, 60_000, 60_000, 5000)
	n.run(time.Minute)
	n.want(0, media.Main, 13_000, 15_000)
	n.want(1, media.Main, 13_000, 15_000)
	n.want(2, media.Thin, 2500, 5200)
	// The connection gets better: back with the others in seconds.
	n.caps[2] = 60_000
	n.run(30 * time.Second)
	n.want(2, media.Main, 13_000, 15_000)
	// And one that takes almost nothing gets the small one, and leaves it soon after it improves.
	n.caps[2] = 700
	n.run(20 * time.Second)
	n.want(2, media.Low, 200, 1200)
	n.want(0, media.Main, 13_000, 15_000)
	n.caps[2] = 6000
	n.run(40 * time.Second)
	n.want(2, media.Thin, 2500, 6200)
	t.Log("changes of version:", n.moves)
}

func TestAloneOnlyTheBitrateGoesDown(t *testing.T) {
	n := newNetwork(t, true, []int{15000}, 6000)
	n.run(time.Minute)
	n.want(0, media.Main, 3500, 6200)
	if n.moves[0] != 0 {
		t.Errorf("the size changed %d times", n.moves[0])
	}
}

func TestAStreamClimbsInSeconds(t *testing.T) {
	n := newNetwork(t, true, []int{15000}, 60_000)
	n.run(300 * time.Millisecond)
	n.want(0, media.Main, 7000, 8000)
	n.run(8 * time.Second)
	n.want(0, media.Main, 14_000, 15_000)
}

func TestAutomaticLevel(t *testing.T) {
	good := newNetwork(t, true, auto, 60_000)
	good.run(5 * time.Second)
	good.want(0, media.Main, 7000, 8000)
	good.run(30 * time.Second)
	good.want(0, media.Main, 14_000, 15_000)
	good.caps[0] = 5000
	good.run(30 * time.Second)
	if c := good.hub.ceiling(); c != 4000 && c != 8000 {
		t.Errorf("level of %d on a connection of 5000", c)
	}
	good.want(0, media.Main, 2500, 5200)

	// The upload limit of the person counts for everyone added up.
	n := newNetwork(t, true, auto, 60_000, 60_000)
	n.hub.SetUpload(20_000)
	n.run(time.Minute)
	n.want(0, media.Main, 7000, 8000)
}

func TestWithoutCardThereIsNoVersionApart(t *testing.T) {
	n := newNetwork(t, false, []int{8000}, 60_000, 700)
	n.run(30 * time.Second)
	n.want(1, media.Low, 200, 1200)
	n.want(0, media.Main, 7000, 8000)
}

func TestManyDifferentConnectionsDoNotOscillate(t *testing.T) {
	n := newNetwork(t, true, []int{15000}, 60_000, 11_000, 7000, 3000, 900)
	n.run(5 * time.Minute)
	t.Log("changes of version:", n.moves)
	n.want(0, media.Main, 9000, 15_000)
	for i, m := range n.moves {
		if m > 24 {
			t.Errorf("person %d changed version %d times in 5 minutes", i, m)
		}
	}
}
