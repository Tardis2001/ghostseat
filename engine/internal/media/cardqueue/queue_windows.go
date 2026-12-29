// SPDX-License-Identifier: AGPL-3.0-only

//go:build cgo

// Package cardqueue prepares the picture for the encoder in the queue of the card that computes, away from the one a game
// fills. It is only for Windows (queue_windows.c explains how).
package cardqueue

// #cgo pkg-config: gstreamer-1.0 gstreamer-app-1.0
// #include "queue_windows.h"
import "C"

import (
	"errors"
	"fmt"
	"time"
	"unsafe"
)

// Card is what Windows says about the graphics card. The memory is in MB.
type Card struct {
	Name                  string
	Vendor                uint32
	Memory, Budget, Usage int
}

// Describe tells which card a D3D11 device belongs to.
func Describe(device unsafe.Pointer) (Card, error) {
	var c C.cq_card
	if hr := C.cq_describe(device, &c); hr != 0 {
		return Card{}, fmt.Errorf("describe the card (%#x)", uint32(hr))
	}
	const mb = 1 << 20
	return Card{C.GoString(&c.name[0]), uint32(c.vendor), int(c.memory / mb), int(c.budget / mb), int(c.usage / mb)}, nil
}

// failed turns the answer of the C side into an error.
func failed(hr C.int32_t, where *C.char) error {
	if hr >= 0 {
		return nil
	}
	return fmt.Errorf("%s (%#x)", C.GoString(where), uint32(hr))
}

// ErrRefused: the encoder did not take the picture.
var ErrRefused = errors.New("the encoder did not take the picture")

// Queue is one of these queues.
type Queue struct{ q *C.cq }

// Open makes a queue in the card of a D3D11 device.
func Open(device unsafe.Pointer) (*Queue, error) {
	var q *C.cq
	var where *C.char
	if err := failed(C.cq_open(device, &q, &where), where); err != nil {
		return nil, err
	}
	return &Queue{q}, nil
}

// Close lets go of the queue. It really closes when the last pad stops being watched.
func (q *Queue) Close() { C.cq_close(q.q) }

// Wait waits until there is something new to draw, up to d, and says if there is.
func (q *Queue) Wait(d time.Duration) bool {
	return C.cq_wait(q.q, C.uint32_t(max(d.Milliseconds(), 0))) != 0
}

// Wake makes Wait return.
func (q *Queue) Wake() { C.cq_wake(q.q) }

// News is what changed on the screen.
type News struct {
	Pictures      int // How many times it changed. Zero: only the mouse, or nothing.
	Width, Height int // As the person sees it.
	Pointer, Lost bool
}

// Screen captures a monitor on a device of its own, so the encoder never waits for it. All of it runs in one goroutine.
type Screen struct{ s *C.cq_screen }

// Screen opens the capture of a monitor.
func (q *Queue) Screen(monitor uintptr) (*Screen, error) {
	var s *C.cq_screen
	var where *C.char
	if err := failed(C.cq_screen_open(q.q, *(*unsafe.Pointer)(unsafe.Pointer(&monitor)), &s, &where), where); err != nil {
		return nil, err
	}
	return &Screen{s}, nil
}

// Next waits for a change, up to d. The picture stays in the queue.
func (s *Screen) Next(d time.Duration) (News, error) {
	var n C.cq_news
	var where *C.char
	if err := failed(C.cq_screen_next(s.s, C.uint32_t(max(d.Milliseconds(), 0)), &n, &where), where); err != nil {
		return News{}, err
	}
	return News{int(n.pictures), int(n.width), int(n.height), n.pointer != 0, n.lost != 0}, nil
}

// Close ends the capture.
func (s *Screen) Close() { C.cq_screen_close(s.s) }

// Watch keeps the newest picture that goes through a GstPad, until the function it returns is called.
func (q *Queue) Watch(pad unsafe.Pointer) (stop func()) {
	id := C.cq_watch(q.q, pad)
	return func() { C.cq_unwatch(pad, id) }
}

// Break takes the card away, as when its driver starts over. Only for the tests.
func (q *Queue) Break() { C.cq_break(q.q) }

// The kinds of pointer of Windows.
const (
	PointerMono   = 1
	PointerColour = 2
	PointerMasked = 4
)

// Pretend puts a pointer in the picture, on a monitor turned by so many quarters. Only for the tests.
func (q *Queue) Pretend(kind, w, h, pitch int, shape []byte, x, y, quarters int) {
	C.cq_pretend(q.q, C.int(kind), C.uint32_t(w), C.uint32_t(h), C.uint32_t(pitch), unsafe.Pointer(&shape[0]), C.int(x), C.int(y), C.int(quarters))
}

// Err is what went wrong while keeping the pictures.
func (q *Queue) Err() error {
	var where *C.char
	hr := C.cq_broken(q.q, &where)
	return failed(hr, where)
}

// Waits says for how many milliseconds a tiny piece of work waits in the queue that draws and in this one. Below zero:
// unknown. `gst` is the GstD3D11Device of the first.
func (q *Queue) Waits(gst, device unsafe.Pointer) (draws, computes float64) {
	var d, c C.double
	C.cq_waits(q.q, gst, device, &d, &c)
	return float64(d), float64(c)
}

// Ring holds the finished pictures of one version of the video.
type Ring struct {
	q   *Queue
	r   *C.cq_ring
	gst unsafe.Pointer
}

// Ring makes one for an encoder that works with this D3D11 device. `gst` is the GstD3D11Device around it.
func (q *Queue) Ring(gst, device unsafe.Pointer, w, h int) (*Ring, error) {
	var r *C.cq_ring
	var where *C.char
	if err := failed(C.cq_ring_new(q.q, device, C.uint32_t(w), C.uint32_t(h), &r, &where), where); err != nil {
		return nil, err
	}
	return &Ring{q, r, gst}, nil
}

// Check draws a black picture and reads it back as the encoder would.
func (r *Ring) Check(device unsafe.Pointer) error {
	var where *C.char
	return failed(C.cq_check(r.q.q, r.r, r.gst, device, &where), where)
}

// Close lets go of the ring. The pictures the encoder still has stay valid.
func (r *Ring) Close() { C.cq_ring_drop(r.r) }

// Render draws the newest picture inside a black frame and hands it to an appsrc. With the encoder still holding every
// picture, this one is left out.
func (r *Ring) Render(x, y, w, h int, show bool, appsrc unsafe.Pointer, pts, duration time.Duration) error {
	var texture unsafe.Pointer
	var place C.uint32_t
	var where *C.char
	on := C.int(0)
	if show {
		on = 1
	}
	hr := C.cq_render(r.q.q, r.r, C.float(x), C.float(y), C.float(w), C.float(h), on, &texture, &place, &where)
	if err := failed(hr, where); err != nil || texture == nil {
		return err
	}
	if C.cq_push(r.r, place, texture, r.gst, appsrc, C.uint64_t(pts), C.uint64_t(duration)) != 0 {
		return ErrRefused
	}
	return nil
}
