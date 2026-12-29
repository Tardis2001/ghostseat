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

// otherWays are the ways to try when a game leaves the stream without frames, the best guess first. Only on AMD: it is the
// only card where this was seen.
func otherWays(how attempt) []attempt {
	if how.enc != EncoderAMF && how.enc != EncoderAMFPlain && how.enc != EncoderMF {
		return nil
	}
	encoders := AvailableEncoders()
	if !slices.Contains(encoders, EncoderAMF) {
		return nil
	}
	var out []attempt
	for _, a := range trusted(attempts(encoders, []path{pathCompute, pathD3DShort}, hasElement)) {
		if a.path == pathCompute && a.enc == EncoderAMF || a.path == pathD3DShort && (a.enc == EncoderAMF || a.enc == EncoderMF) {
			out = append(out, a)
		}
	}
	return out
}

// composer puts the picture together for pathCompute, at the pace of the stream, in the place of the mixer.
type composer struct {
	c     *chain
	queue *cardqueue.Queue
	rings [Tiers]*cardqueue.Ring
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

func (m *composer) run() {
	defer close(m.ended)
	top := m.c.layers[Main].FPS
	each := time.Second / time.Duration(top)
	clock := m.c.pipeline.GetPipelineClock()
	base := m.c.pipeline.GetBaseTime()
	begin := time.Now()
	timer := time.NewTimer(0)
	defer timer.Stop()
	for k := int64(0); ; k++ {
		if late := int64(time.Since(begin) / each); late > k {
			k = late // Late frames are left out, never gathered.
		}
		timer.Reset(time.Until(begin.Add(time.Duration(k) * each)))
		select {
		case <-m.stop:
			return
		case <-timer.C:
		}
		if err := m.queue.Err(); err != nil {
			m.fail(err)
			return
		}
		pts := time.Duration(clock.GetTime() - base)
		for i, l := range m.c.layers {
			t := Tier(i)
			if m.c.feeds[t] == nil || !m.c.on[t].Load() || k*int64(l.FPS)/int64(top) == (k-1)*int64(l.FPS)/int64(top) && k > 0 {
				continue
			}
			if err := m.ring(t); err != nil {
				m.fail(err)
				return
			}
			w, h := int(m.c.capW.Load()), int(m.c.capH.Load())
			r, show := Rect{W: l.Width, H: l.Height}, w > 0 && h > 0 && !m.c.dark.Load()
			if show {
				r = FitRect(w, h, l.Width, l.Height)
			}
			err := m.rings[t].Render(r.X, r.Y, r.W, r.H, show, gst.UnsafeElementToGlibNone(m.c.feeds[t]), pts, time.Second/time.Duration(l.FPS))
			if err != nil {
				m.fail(err)
				return
			}
		}
	}
}

// close stops the pictures. What the encoder and the capture still hold stays valid until they let go of it.
func (m *composer) close() {
	close(m.stop)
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
