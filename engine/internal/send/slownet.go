// SPDX-License-Identifier: AGPL-3.0-only

package send

import (
	"fmt"
	"math/rand/v2"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/pion/transport/v5"
	"github.com/pion/transport/v5/stdnet"
)

// slowNet is a home connection for the tests: an upload with a limit and a router with a small queue, that throws
// away what does not fit in it. It only touches what this computer sends.
type slowNet struct {
	transport.Net
	line *line
}

// line is the way out of the house. All the connections share it.
type line struct {
	kbps, queue, delay int // The queue is in kB, and the delay in ms.
	loss               float64

	mu   sync.Mutex
	free time.Time
}

// newSlowNet reads something like "kbps=20000 queue=64 delay=15 loss=0.5". The loss is a percentage.
func newSlowNet(spec string) (*slowNet, error) {
	l := &line{}
	for _, part := range strings.Fields(spec) {
		var err error
		switch key, value, _ := strings.Cut(part, "="); key {
		case "kbps":
			_, err = fmt.Sscan(value, &l.kbps)
		case "queue":
			_, err = fmt.Sscan(value, &l.queue)
		case "delay":
			_, err = fmt.Sscan(value, &l.delay)
		case "loss":
			_, err = fmt.Sscan(value, &l.loss)
		default:
			err = fmt.Errorf("unknown: %q", key)
		}
		if err != nil {
			return nil, err
		}
	}
	if l.kbps <= 0 || l.queue <= 0 {
		return nil, fmt.Errorf("kbps and queue are needed")
	}
	n, err := stdnet.NewNet()
	return &slowNet{Net: n, line: l}, err
}

// send says when a packet of this size arrives. False: the router threw it away.
func (l *line) send(size int) (time.Duration, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if l.free.Before(now) {
		l.free = now
	}
	waiting := int(l.free.Sub(now).Seconds() * float64(l.kbps) * 125)
	if waiting+size > l.queue*1000 || rand.Float64()*100 < l.loss {
		return 0, false
	}
	l.free = l.free.Add(time.Duration(float64(size) * 8 / float64(l.kbps) * float64(time.Millisecond)))
	return l.free.Sub(now) + time.Duration(l.delay)*time.Millisecond, true
}

func (n *slowNet) ListenUDP(network string, addr *net.UDPAddr) (transport.UDPConn, error) {
	c, err := n.Net.ListenUDP(network, addr)
	if err != nil {
		return nil, err
	}
	s := &slowConn{UDPConn: c, line: n.line, out: make(chan late, 4096), done: make(chan struct{})}
	go s.run()
	return s, nil
}

type late struct {
	at   time.Time
	data []byte
	to   net.Addr
}

type slowConn struct {
	transport.UDPConn
	line *line
	out  chan late
	done chan struct{}
	once sync.Once
}

func (c *slowConn) WriteTo(b []byte, to net.Addr) (int, error) {
	wait, ok := c.line.send(len(b))
	if ok {
		select {
		case c.out <- late{time.Now().Add(wait), append([]byte(nil), b...), to}:
		default:
		}
	}
	return len(b), nil
}

func (c *slowConn) run() {
	for {
		select {
		case p := <-c.out:
			time.Sleep(time.Until(p.at))
			_, _ = c.UDPConn.WriteTo(p.data, p.to)
		case <-c.done:
			return
		}
	}
}

func (c *slowConn) Close() error {
	c.once.Do(func() { close(c.done) })
	return c.UDPConn.Close()
}
