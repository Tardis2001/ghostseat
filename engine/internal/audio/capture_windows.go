// SPDX-License-Identifier: AGPL-3.0-only

package audio

import (
	"cmp"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"slices"
	"sync"
	"time"
)

// lookEvery is the time between two readings of the programs. A Discord opened as a child of a captured
// program takes seconds to make a sound: the next reading already takes it out.
const lookEvery = 400 * time.Millisecond

// Capture listens to each approved program on its own and mixes them. Windows can only leave out one program
// per capture, and at least two have to stay out here: Discord and Ghostseat itself.
type Capture struct {
	log      *slog.Logger
	onChange func(Sound)

	pcm, feed *os.File

	mu     sync.Mutex
	rules  Rules
	last   Sound
	voices map[int]*source

	cancel context.CancelFunc
	wg     sync.WaitGroup
	poke   chan struct{}
}

// source is the capture of one program.
type source struct {
	voice
	stop chan struct{}
	name string
	// failed is when the capture failed. It tries again after a while.
	failed time.Time
	ended  bool
}

// StartCapture starts listening to the sounds rules approves. onChange gets every change in the list.
func StartCapture(rules Rules, log *slog.Logger, onChange func(Sound)) (*Capture, error) {
	if err := procActivateAsync.Find(); err != nil {
		return nil, fmt.Errorf("this Windows cannot capture sound per program: %w", err)
	}
	if _, err := sessions(dataFlowRender); err != nil {
		return nil, err
	}
	r, w, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	c := &Capture{log: log, onChange: onChange, rules: rules, pcm: r, feed: w, voices: map[int]*source{}, cancel: cancel, poke: make(chan struct{}, 1)}
	c.wg.Add(2)
	go c.watch(ctx)
	go c.mix(ctx)
	return c, nil
}

// PCM is where the sound comes out.
func (c *Capture) PCM() *os.File { return c.pcm }

// Stop ends the capture.
func (c *Capture) Stop() {
	c.cancel()
	_ = c.pcm.Close()
	c.wg.Wait()
	_ = c.feed.Close()
}

// watch follows the programs that open and close.
func (c *Capture) watch(ctx context.Context) {
	defer c.wg.Done()
	tick := time.NewTicker(lookEvery)
	defer tick.Stop()
	for {
		wanted, sound, err := c.look()
		if err != nil {
			// Without seeing the programs nothing is certain: mute everything.
			c.log.Warn("sound: could not read the programs, going on without sound", "err", err)
			wanted, sound = nil, Sound{}
		}
		c.apply(ctx, wanted)
		c.report(sound)
		select {
		case <-tick.C:
		case <-c.poke:
		case <-ctx.Done():
			c.apply(ctx, nil)
			return
		}
	}
}

// look judges the programs with sound right now. It returns the ones to capture, by process.
func (c *Capture) look() (map[int]string, Sound, error) {
	procs, err := NewSnapshot()
	if err != nil {
		return nil, Sound{}, err
	}
	playing, err := sessions(dataFlowRender)
	if err != nil {
		return nil, Sound{}, err
	}
	// With no microphone on the computer, the list of who is recording is empty, not an error.
	wanted, sound := decide(c.currentRules(procs), nodes(procs, playing, classPlayback))
	return wanted, sound, nil
}

func (c *Capture) currentRules(p Procs) Rules {
	c.mu.Lock()
	defer c.mu.Unlock()
	r := c.rules
	r.Procs = p
	return r
}

func nodes(ps *Snapshot, list []session, class string) []Node {
	byPID := map[int]*Node{}
	var out []*Node
	for _, s := range list {
		if n := byPID[s.pid]; n != nil {
			n.Running = n.Running || s.active
			continue
		}
		name := ""
		if p, ok := ps.Get(s.pid); ok {
			name = p.Exe
		}
		n := &Node{ID: uint32(s.pid), PID: s.pid, Name: name, Binary: name, MediaClass: class, Running: s.active}
		byPID[s.pid] = n
		out = append(out, n)
	}
	flat := make([]Node, len(out))
	for i, n := range out {
		flat[i] = *n
	}
	return flat
}

// decide picks the processes to capture. The capture of a process already brings its children, so the child of
// another chosen one does not go in again: its sound would come out doubled.
func decide(r Rules, playing []Node) (map[int]string, Sound) {
	s := Sound{OK: true, In: []App{}, Out: []App{}}
	var allowed []Node
	for _, n := range playing {
		reason := r.JudgeTree(n)
		if reason == Allowed {
			allowed = append(allowed, n)
		}
		// Programs with an open, silent session do not show in the list for the person.
		if !n.Running {
			continue
		}
		app := App{Name: cmp.Or(n.AppName, n.Binary, "?"), Reason: reason}
		list := &s.Out
		if reason == Allowed {
			list = &s.In
		}
		if !slices.Contains(*list, app) {
			*list = append(*list, app)
		}
	}
	slices.SortFunc(s.In, func(a, b App) int { return cmp.Compare(a.Name, b.Name) })
	slices.SortFunc(s.Out, func(a, b App) int { return cmp.Compare(a.Name, b.Name) })
	wanted := map[int]string{}
	for _, n := range allowed {
		if !slices.ContainsFunc(allowed, func(o Node) bool { return o.PID != n.PID && descends(r.Procs, n.PID, o.PID) }) {
			wanted[n.PID] = n.Binary
		}
	}
	return wanted, s
}

// retryAfter is how long to wait before trying again a program whose capture failed.
const retryAfter = 5 * time.Second

func (c *Capture) apply(ctx context.Context, wanted map[int]string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for pid, s := range c.voices {
		_, keep := wanted[pid]
		if keep && !(s.ended && time.Since(s.failed) > retryAfter) {
			continue
		}
		if !s.ended {
			close(s.stop)
			c.log.Info("sound: out", "program", s.name)
		}
		delete(c.voices, pid)
	}
	if ctx.Err() != nil {
		return
	}
	for pid, name := range wanted {
		if c.voices[pid] != nil {
			continue
		}
		s := &source{stop: make(chan struct{}), name: name}
		c.voices[pid] = s
		c.wg.Add(1)
		go func() {
			defer c.wg.Done()
			err := captureProcess(pid, s.stop, func() { c.log.Info("sound: in", "program", name) }, s.push)
			if err == nil {
				return
			}
			c.log.Warn("sound: the capture of a program failed", "program", name, "err", err)
			c.mu.Lock()
			s.ended, s.failed = true, time.Now()
			c.mu.Unlock()
		}()
	}
}

// mix joins the programs every 10 ms, on the computer's clock. With nobody playing, silence comes out.
func (c *Capture) mix(ctx context.Context) {
	defer c.wg.Done()
	sum := make([]int32, frameLen)
	out := make([]int16, frameLen)
	raw := make([]byte, frameLen*2)
	start := time.Now()
	for n := 0; ; n++ {
		at := time.Duration(n) * 10 * time.Millisecond
		if late := time.Since(start) - at; late > time.Second {
			// The computer slept or froze: go on from now, without chasing the past.
			start = start.Add(late)
		}
		if d := time.Until(start.Add(at)); d > 0 {
			select {
			case <-time.After(d):
			case <-ctx.Done():
				return
			}
		}
		if ctx.Err() != nil {
			return
		}
		clear(sum)
		c.mu.Lock()
		for _, s := range c.voices {
			s.addTo(sum)
		}
		c.mu.Unlock()
		clip(sum, out)
		for i, v := range out {
			binary.LittleEndian.PutUint16(raw[i*2:], uint16(v))
		}
		if _, err := c.feed.Write(raw); err != nil {
			if !errors.Is(err, os.ErrClosed) && ctx.Err() == nil {
				c.log.Warn("sound: the mix stopped", "err", err)
			}
			return
		}
	}
}

func (c *Capture) report(s Sound) {
	c.mu.Lock()
	same := c.last.OK == s.OK && slices.Equal(c.last.In, s.In) && slices.Equal(c.last.Out, s.Out)
	c.last = s
	c.mu.Unlock()
	if !same && c.onChange != nil {
		c.onChange(s)
	}
}
