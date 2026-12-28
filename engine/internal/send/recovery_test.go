// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"testing"
	"time"
)

// link imitates the network and pion's GCC (gcc/rate_controller.go), every 100 ms.
type link struct {
	est, received float64 // bits per second
	average       float64
	queue         float64 // bits waiting in the queue
	overuses      int
}

func newLink(kbps int) *link { return &link{est: float64(kbps) * 1000 * 100 / 85} }

// step sends `send` kbps over a network of `capacity` kbps and returns the loss.
func (l *link) step(send, capacity float64) (loss float64) {
	const dt = 0.1
	before := l.queue
	l.queue += (send - capacity) * 1000 * dt
	l.queue = max(l.queue, 0)
	l.received = min(send*1000+before/dt, capacity*1000)
	if limit := capacity * 1000 * 0.6; l.queue > limit {
		loss = (l.queue - limit) / (send * 1000 * dt)
		l.queue = limit
	}
	delay := l.queue / (capacity * 1000)
	switch {
	case delay > 0.06 && l.queue > before:
		l.overuses++
		l.est = 0.85 * l.received
		l.average = l.received
	case l.average > 0 && l.received > l.average*0.9 && l.received < l.average*1.1:
		l.est = max(l.est, min(l.est+max(1000, 4000), 1.5*l.received))
	default:
		l.est = max(l.est, min(l.est*1.0077, 1.5*l.received))
	}
	l.est = max(l.est, 200_000)
	return min(loss, 1)
}

// drive runs the whole conversation. demand is what the picture asks for, capacity what the network can take.
func drive(t *testing.T, seconds int, demand, capacity func(s float64) float64, with bool) (rates []int, l *link) {
	t.Helper()
	const top = 4000
	l = newLink(top)
	var rec recovery
	rate := newRate(top, top)
	now := time.Now()
	kbps, sent := top, 0.0
	for i := range seconds * 10 {
		s := float64(i) / 10
		send := min(float64(kbps), demand(s))
		loss := l.step(send, capacity(s))
		sent += (send - sent) * 0.1
		now = now.Add(100 * time.Millisecond)
		kbps = rate.Step(now, int(l.est), loss).Kbps
		if with {
			kbps = rec.step(now, int(l.est), loss, int(sent), kbps, top)
		}
		rates = append(rates, kbps)
	}
	return rates, l
}

func steady(v float64) func(float64) float64 { return func(float64) float64 { return v } }

// since counts how many seconds, starting at `from`, until the weight reaches want.
func since(rates []int, from, want int) float64 {
	for i := from * 10; i < len(rates); i++ {
		if rates[i] >= want {
			return float64(i)/10 - float64(from)
		}
	}
	return 1e9
}

func hiccup(at float64, usual float64) func(float64) float64 {
	return func(s float64) float64 {
		if s >= at && s < at+0.6 {
			return 150
		}
		return usual
	}
}

func TestComesBackQuicklyAfterAStutter(t *testing.T) {
	before, _ := drive(t, 120, steady(5000), hiccup(20, 50_000), false)
	after, _ := drive(t, 120, steady(5000), hiccup(20, 50_000), true)
	old, now := since(before, 21, 3200), since(after, 21, 3200)
	t.Logf("to get back to 80%%: before %.1f s, now %.1f s", old, now)
	if old < 15 {
		t.Fatal("the imitation of GCC does not show the problem")
	}
	if now > 6 {
		t.Fatalf("took %.1f s to come back", now)
	}
}

func TestStillScreenDoesNotHoldTheQuality(t *testing.T) {
	// Little moving, a hiccup, and at 40 s a game starts.
	demand := func(s float64) float64 {
		if s < 40 {
			return 200
		}
		return 5000
	}
	rates, _ := drive(t, 60, demand, hiccup(20, 50_000), true)
	if got := since(rates, 40, 3200); got > 1 {
		t.Fatalf("the game started and the quality took %.1f s", got)
	}
}

func TestReallySlowNetworkDoesNotOscillate(t *testing.T) {
	rates, l := drive(t, 300, steady(5000), steady(2000), true)
	_, plain := drive(t, 300, steady(5000), steady(2000), false)
	sum := 0
	for _, r := range rates[600:] {
		sum += r
	}
	mean := sum / len(rates[600:])
	t.Logf("average %d kbps on a network of 2000. Overshoots: %d, and %d without the fast recovery", mean, l.overuses, plain.overuses)
	if mean < 1200 || mean > 2050 {
		t.Fatalf("average of %d kbps on a network of 2000", mean)
	}
	if l.overuses > plain.overuses*2+10 {
		t.Fatalf("filled the network %d times in 5 minutes, against %d", l.overuses, plain.overuses)
	}
}

func TestAnEstimateWithRoomToSpareChangesNothing(t *testing.T) {
	var r recovery
	now := time.Now()
	for i, mbps := range []int{70, 100, 62, 90, 20, 100, 70, 19, 95} {
		for range 5 {
			now = now.Add(100 * time.Millisecond)
			if got := r.step(now, mbps*1_000_000, 0, 15_000, 15_000, 15_000); got != 15_000 {
				t.Fatalf("step %d, estimate of %d Mbps: %d", i, mbps, got)
			}
		}
	}
	// Losing packets still counts.
	if r.step(now.Add(time.Second), 70_000_000, 0.2, 15_000, 6000, 15_000) >= 15_000 || r.why != whyLoss {
		t.Fatal("ignored the loss")
	}
}
