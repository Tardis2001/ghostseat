// SPDX-License-Identifier: AGPL-3.0-only

#ifndef GHOSTSEAT_CARDQUEUE_H
#define GHOSTSEAT_CARDQUEUE_H

#include <stdint.h>

typedef struct cq cq;
typedef struct cq_ring cq_ring;

typedef struct {
	char name[128];
	uint32_t vendor;
	uint64_t memory, budget, usage; // Bytes of the card's own memory.
} cq_card;

// Everything returns 0 when it went well, or an HRESULT. `where` gets the name of the step that failed.
int32_t cq_describe(void *device11, cq_card *out);

int32_t cq_open(void *device11, cq **out, const char **where);
void cq_close(cq *q);

// cq_wait waits until there is something new to draw, and says if there is. cq_wake makes it return.
int cq_wait(cq *q, uint32_t ms);
void cq_wake(cq *q);

// A monitor, captured on a device of its own: the encoder never waits for it.
typedef struct cq_screen cq_screen;
typedef struct {
	uint32_t pictures;      // How many times the screen changed since the last one. Zero: the picture is the same.
	uint32_t width, height; // As the person sees it.
	int32_t pointer;        // The mouse moved.
	int32_t lost;           // Windows took the capture away for now, and it comes back by itself.
} cq_news;
int32_t cq_screen_open(cq *q, void *monitor, cq_screen **out, const char **where);
void cq_screen_close(cq_screen *s);
// cq_screen_next waits for a change of the screen, up to ms.
int32_t cq_screen_next(cq_screen *s, uint32_t ms, cq_news *news, const char **where);

// cq_watch does the same for every captured picture that goes through a GstPad: a window, or the test picture. cq_broken says
// what went wrong, if something did.
unsigned long cq_watch(cq *q, void *pad);
void cq_unwatch(void *pad, unsigned long id);
int32_t cq_broken(cq *q, const char **where);

// A ring holds the finished pictures, in the colours of the encoder, for one version of the video.
int32_t cq_ring_new(cq *q, void *device11, uint32_t w, uint32_t h, cq_ring **out, const char **where);
void cq_ring_drop(cq_ring *r);

// cq_render draws the newest captured picture in a free place of the ring and waits for it. The place is the caller's
// until cq_ring_free. `texture11` is null when every place is taken.
int32_t cq_render(cq *q, cq_ring *r, float x, float y, float w, float h, int show, void **texture11, uint32_t *place, const char **where);
void cq_ring_free(cq_ring *r, uint32_t place);

// cq_check draws a black picture and reads it back through the device of the encoder: some card may take every step and still
// deliver nothing.
int32_t cq_check(cq *q, cq_ring *r, void *gst_device, void *device11, const char **where);

// cq_break takes the device away, as when the driver of the card starts over. Only for the tests.
int32_t cq_break(cq *q);
// cq_pretend puts a pointer in the picture, with a shape as Windows gives it, on a monitor that may be turned. Only for the tests.
void cq_pretend(cq *q, int type, uint32_t w, uint32_t h, uint32_t pitch, const void *shape, int x, int y, int turned);

// How long, in milliseconds, a tiny piece of work waits in the queue that draws and in the other one.
int32_t cq_waits(cq *q, void *gst_device, void *device11, double *draws, double *computes);

// cq_push hands a finished picture to the encoder, through an appsrc. Its place gets free by itself.
int32_t cq_push(cq_ring *r, uint32_t place, void *texture11, void *gst_device, void *appsrc, uint64_t pts, uint64_t duration);

#endif
