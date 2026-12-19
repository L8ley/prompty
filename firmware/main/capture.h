#pragma once

#include <stdatomic.h>
#include "protocol.h"

enum { FRAME_US = FRAME_MS * 1000 };

typedef struct {
    atomic_bool cancel, overrun;
    atomic_uint released_us, last_frame;
    unsigned received, consumed, tail_samples;
} Capture;

static inline void start_capture(Capture *capture) {
    atomic_store(&capture->cancel, false);
    atomic_store(&capture->overrun, false);
    atomic_store(&capture->released_us, 0);
    atomic_store(&capture->last_frame, 0);
    capture->received = capture->consumed = 0;
}

static inline void button_released(Capture *capture, uint32_t now_us) {
    // Keep the first edge through switch bounce. Zero is reserved for a held key.
    unsigned held = 0;
    atomic_compare_exchange_strong(&capture->released_us, &held, now_us ? now_us : UINT32_MAX);
}

static inline void cancel_touch(Capture *capture, uint32_t now_us) {
    // A tap and release in the same audio frame may interrupt in either order.
    uint32_t released = atomic_load(&capture->released_us);
    if (!released || now_us - released < FRAME_US) atomic_store(&capture->cancel, true);
}

static inline void frame_received(Capture *capture, uint32_t now_us, bool pressed) {
    capture->received++;
    uint32_t released = atomic_load(&capture->released_us);
    if (!released || atomic_load(&capture->last_frame)) return;
    if (pressed) {
        atomic_store(&capture->released_us, 0);
        return;
    }
    int32_t tail_us = now_us - released;
    if (tail_us < 0) return;
    // DMA publishes frames in order. Only the first one crossing release needs trimming.
    capture->tail_samples = tail_us >= FRAME_US ? 0 : (FRAME_US - tail_us) * SAMPLES / FRAME_US;
    atomic_store(&capture->last_frame, capture->received);
}

static inline enum Action read_frame(Capture *capture, Button *button, int16_t *pcm, bool enabled) {
    bool last = ++capture->consumed == atomic_load(&capture->last_frame);
    bool cancel = atomic_load(&capture->cancel) || atomic_load(&capture->overrun);
    if (last) {
        unsigned keep = capture->tail_samples;
        memset(pcm + keep, 0, (SAMPLES - keep) * sizeof *pcm);
    }
    return button_event(button, !last, enabled, cancel);
}
