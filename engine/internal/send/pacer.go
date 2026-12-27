// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"io"
	"sync"
	"time"

	"github.com/pion/interceptor"
	"github.com/pion/rtp"
)

const (
	// paceStep is the gap between two groups of packets.
	paceStep = 2 * time.Millisecond
	// paceFactor is how much faster than the estimate a frame may leave. A frame is ready all at once, and all at
	// once it does not fit in the queue of a home router.
	paceFactor = 2.5
	// paceMinKbps is the slowest it leaves, so a low estimate does not turn into delay.
	paceMinKbps = 4000
	// paceDelay is the longest a packet may wait here.
	paceDelay = 40 * time.Millisecond
	// smallPacket never waits: it is sound, or the end of a tiny frame.
	smallPacket = 300
)

// pacer spreads each frame over a few milliseconds and lets the sound through first. It also sends again what was
// lost: those packets have a number (SSRC) of their own, which the pacers of pion refuse, and then every loss froze
// the picture until the next full frame.
type pacer struct {
	mu      sync.Mutex
	writers map[uint32]interceptor.RTPWriter
	any     interceptor.RTPWriter
	kbps    float64
	again   []paced // Lost packets go first: the picture is waiting for them.
	queue   []paced
	bytes   int
	wake    chan struct{}
	done    chan struct{}
	once    sync.Once
}

// resend is what the pion responder wants to know about a packet it sent again. The type itself is private to pion.
type resend interface {
	Retain()
	Release(sent bool)
}

type paced struct {
	writer  interceptor.RTPWriter
	header  rtp.Header
	payload []byte
	attrs   interceptor.Attributes
	resend  resend
}

func (p paced) send() {
	_, err := p.writer.Write(&p.header, p.payload, p.attrs)
	if p.resend != nil {
		p.resend.Release(err == nil)
	}
}

func newPacer(kbps int) *pacer {
	p := &pacer{writers: map[uint32]interceptor.RTPWriter{}, kbps: float64(kbps), wake: make(chan struct{}, 1), done: make(chan struct{})}
	go p.run()
	return p
}

// AddStream, SetTargetBitrate, Write and Close are the interface of gcc.Pacer.
func (p *pacer) AddStream(ssrc uint32, w interceptor.RTPWriter) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.writers[ssrc] = w
	if p.any == nil {
		p.any = w // The video is the first one, and the only one that is sent again. All of them end in the same connection.
	}
}

func (p *pacer) SetTargetBitrate(bps int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.kbps = float64(bps) / 1000
}

func (p *pacer) Write(h *rtp.Header, payload []byte, attrs interceptor.Attributes) (int, error) {
	select {
	case <-p.done:
		return 0, io.ErrClosedPipe
	default:
	}
	p.mu.Lock()
	w, known := p.writers[h.SSRC]
	if !known {
		w = p.any
	}
	size := h.MarshalSize() + len(payload)
	if w == nil {
		p.mu.Unlock()
		return 0, io.ErrClosedPipe
	}
	if known && size < smallPacket && len(p.queue) == 0 {
		p.mu.Unlock()
		return w.Write(h, payload, attrs)
	}
	item := paced{writer: w, header: h.Clone(), payload: append([]byte(nil), payload...), attrs: attrs}
	for _, v := range attrs {
		if r, ok := v.(resend); ok && !known {
			r.Retain()
			item.resend = r
		}
	}
	if known {
		p.queue = append(p.queue, item)
	} else {
		p.again = append(p.again, item)
	}
	p.bytes += size
	p.mu.Unlock()
	select {
	case p.wake <- struct{}{}:
	default:
	}
	return size, nil
}

// next takes out what may leave in this step.
func (p *pacer) next(credit float64) (out []paced, left float64, more bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	rate := max(p.kbps*paceFactor, paceMinKbps, float64(p.bytes)*8/float64(paceDelay.Milliseconds()))
	credit = min(credit, 0) + rate/8*float64(paceStep.Microseconds())/1000
	for credit > 0 && len(p.again)+len(p.queue) > 0 {
		from := &p.queue
		if len(p.again) > 0 {
			from = &p.again
		}
		item := (*from)[0]
		(*from)[0] = paced{}
		*from = (*from)[1:]
		size := item.header.MarshalSize() + len(item.payload)
		credit -= float64(size)
		p.bytes -= size
		out = append(out, item)
	}
	return out, credit, len(p.again)+len(p.queue) > 0
}

func (p *pacer) run() {
	tick := time.NewTicker(paceStep)
	defer tick.Stop()
	for {
		select {
		case <-p.wake:
		case <-p.done:
			return
		}
		for credit, more := 0.0, true; more; {
			var out []paced
			out, credit, more = p.next(credit)
			for _, item := range out {
				item.send()
			}
			if !more && credit >= 0 {
				break
			}
			select {
			case <-tick.C:
			case <-p.done:
				return
			}
		}
	}
}

func (p *pacer) Close() error {
	p.once.Do(func() { close(p.done) })
	return nil
}
