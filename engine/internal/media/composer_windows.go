// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo

package media

import (
	"errors"
	"fmt"
	"log/slog"
	"math"
	"slices"
	"time"

	"github.com/go-gst/go-gst/pkg/gst"

	"github.com/wycktor-dev/ghostseat/engine/internal/media/cardqueue"
)

// composer puts the picture together for pathCompute, in the place of the mixer. It works as Sunshine does: only when there is
// something new to show, with the capture and the encoder on devices of their own, and straight to the colours of the encoder.
type composer struct {
	c     *chain
	queue *cardqueue.Queue
	rings [Tiers]*cardqueue.Ring
	next  [Tiers]time.Time
	card  cardHandle
	stop  chan struct{}
	ended chan struct{}
}

func startComposer(c *chain) (*composer, error) {
	card, ok := cardDevice(c.pipeline)
	if !ok {
		return nil, errors.New("the encoder has no device of the card")
	}
	q, err := cardqueue.Open(card.device)
	if err != nil {
		return nil, fmt.Errorf("queue that computes: %w", err)
	}
	m := &composer{c: c, queue: q, card: card, stop: make(chan struct{}), ended: make(chan struct{})}
	if err := m.ring(Main); err != nil {
		q.Close()
		return nil, err
	}
	if err := m.rings[Main].Check(card.device); err != nil {
		m.rings[Main].Close()
		q.Close()
		return nil, err
	}
	go m.run()
	return m, nil
}

func (m *composer) ring(t Tier) (err error) {
	if m.rings[t] == nil {
		l := m.c.layers[t]
		m.rings[t], err = m.queue.Ring(m.card.gst, m.card.device, l.Width, l.Height)
	}
	return err
}

func (m *composer) fail(err error) {
	select {
	case m.c.broken <- fmt.Errorf("compute: %w", err):
	default:
	}
}

// watch keeps the pictures that go through a pad of the capture, until stop.
func (m *composer) watch(pad gst.Pad) (stop func()) {
	return m.queue.Watch(gst.UnsafePadToGlibNone(pad))
}

// screen captures the monitor of an origin, when that is what it is. Windows go through GStreamer, which also only brings new
// pictures.
func (m *composer) screen(from origin) (*branch, error) {
	d, ok := from.(*desktop)
	if !ok || d.kind != SourceScreen || d.pattern != "" || d.compat {
		return nil, nil
	}
	s, err := m.queue.Screen(d.monitor)
	if err != nil {
		return nil, fmt.Errorf("capture the monitor: %w", err)
	}
	m.c.s.log.Info("priority on the card", "process", raiseProcess(), "device", "raised")
	b := &branch{done: make(chan struct{}), detach: func() {}}
	ended := make(chan struct{})
	b.release = func() { <-ended }
	go func() {
		defer close(ended)
		defer s.Close()
		m.follow(s, b.done)
	}()
	return b, nil
}

// follow brings the pictures of a monitor, never faster than the stream.
func (m *composer) follow(s *cardqueue.Screen, done <-chan struct{}) {
	c := m.c
	each := time.Second / time.Duration(c.layers[Main].FPS)
	w, h := 0, 0
	timer := time.NewTimer(0)
	defer timer.Stop()
	<-timer.C
	for next := time.Now(); ; {
		if wait := time.Until(next); wait > 0 {
			timer.Reset(wait)
			select {
			case <-done:
				return
			case <-timer.C:
			}
		}
		select {
		case <-done:
			return
		default:
		}
		news, err := s.Next(100 * time.Millisecond)
		now := time.Now()
		if err != nil {
			c.s.log.Warn("error in the capture, starting over", "err", err)
			c.s.askRestart(restartTimeout)
			return
		}
		// A still screen brings nothing, and that is not a capture that died.
		c.policy.alive(now)
		if news.Pictures == 0 {
			next = now
			continue
		}
		if news.Width != w || news.Height != h {
			w, h = news.Width, news.Height
			c.onCaps(w, h)
		}
		c.s.frames.Add(1)
		// What the screen showed meanwhile and this did not get to counts as missing, up to the pace of the stream.
		if late := int(now.Sub(next) / each); late > 0 && news.Pictures > 1 {
			c.due.Add(uint64(min(late, news.Pictures-1)))
		}
		c.firstOnce.Do(func() { close(c.firstFrame) })
		if next = next.Add(each); next.Before(now.Add(-each / 2)) {
			next = now.Add(each)
		}
	}
}

func (m *composer) run() {
	defer close(m.ended)
	c := m.c
	each := time.Second / time.Duration(c.layers[Main].FPS)
	clock := c.pipeline.GetPipelineClock()
	base := c.pipeline.GetBaseTime()
	last, dark := time.Time{}, false
	for {
		// A still picture goes out at half the pace, as in Sunshine: the encoder goes on improving it, and whoever arrives does
		// not wait.
		fresh := m.queue.Wait(time.Until(last.Add(2 * each)))
		select {
		case <-m.stop:
			return
		default:
		}
		if err := m.queue.Err(); err != nil {
			m.fail(err)
			return
		}
		if fresh {
			// The capture sets the pace. This only stops two pictures from going together.
			if wait := time.Until(last.Add(each * 3 / 4)); wait > 0 {
				time.Sleep(wait)
				m.queue.Wait(0) // One that came meanwhile goes now, and not again after.
			}
		} else if hidden := c.dark.Load(); hidden == dark && time.Since(last) < 2*each-time.Millisecond {
			continue
		}
		dark = c.dark.Load()
		last = time.Now()
		c.due.Add(1)
		pts := time.Duration(clock.GetTime() - base)
		w, h := int(c.capW.Load()), int(c.capH.Load())
		for i, l := range c.layers {
			t := Tier(i)
			if c.feeds[t] == nil || !c.on[t].Load() || !m.turn(t, last, l.FPS) {
				continue
			}
			if err := m.ring(t); err != nil {
				m.fail(err)
				return
			}
			r, show := Rect{W: l.Width, H: l.Height}, w > 0 && h > 0 && !dark
			if show {
				r = FitRect(w, h, l.Width, l.Height)
			}
			err := m.rings[t].Render(r.X, r.Y, r.W, r.H, show, gst.UnsafeElementToGlibNone(c.feeds[t]), pts, time.Second/time.Duration(l.FPS))
			if err != nil {
				m.fail(err)
				return
			}
		}
	}
}

// turn says if a version gets this picture: the slower ones leave some out, without ever gathering.
func (m *composer) turn(t Tier, now time.Time, fps int) bool {
	if t == Main {
		return true
	}
	each := time.Second / time.Duration(fps)
	if now.Before(m.next[t].Add(-each / 4)) {
		return false
	}
	if m.next[t] = m.next[t].Add(each); m.next[t].Before(now) {
		m.next[t] = now.Add(each)
	}
	return true
}

// close stops the pictures. What the encoder and the capture still hold stays valid until they let go of it.
func (m *composer) close() {
	close(m.stop)
	m.queue.Wake()
	select {
	case <-m.ended:
	case <-time.After(3 * time.Second):
		m.c.s.log.Warn("compute: did not stop in time")
		return
	}
	for _, r := range m.rings {
		if r != nil {
			r.Close()
		}
	}
	m.queue.Close()
}

// diagnose tells the log how the card is when frames go missing: how full its memory is, and how long a tiny piece of
// work waits in the queue the game uses and in the one that computes.
func diagnose(log *slog.Logger, p gst.Pipeline) {
	card, ok := cardDevice(p)
	if !ok {
		return
	}
	if d, err := cardqueue.Describe(card.device); err == nil {
		log.Info("card", "name", d.Name, "memoryMB", d.Memory, "roomForUsMB", d.Budget, "usedByUsMB", d.Usage)
	}
	q, err := cardqueue.Open(card.device)
	if err != nil {
		log.Info("card: no queue that computes", "err", err)
		return
	}
	defer q.Close()
	var draws, computes [2]float64
	for i := range draws {
		draws[i], computes[i] = q.Waits(card.gst, card.device)
	}
	worst := func(v [2]float64) float64 { return math.Round(slices.Max(v[:])*10) / 10 }
	log.Info("card: longest wait in each queue", "drawsMs", worst(draws), "computesMs", worst(computes))
}
