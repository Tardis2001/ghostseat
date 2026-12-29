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

// cq_watch keeps every captured picture that goes through a GstPad, in a place the other queue can read. It never waits for
// the card: with it too busy, the picture is left out. cq_broken says what went wrong, if something did.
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

// How long, in milliseconds, a tiny piece of work waits in the queue that draws and in the other one.
int32_t cq_waits(cq *q, void *gst_device, void *device11, double *draws, double *computes);

// cq_push hands a finished picture to the encoder, through an appsrc. Its place gets free by itself.
int32_t cq_push(cq_ring *r, uint32_t place, void *texture11, void *gst_device, void *appsrc, uint64_t pts, uint64_t duration);

#endif
