#include <assert.h>
#include "capture.h"

static enum Action press(Capture *capture, Button *button) {
    start_capture(capture);
    return button_event(button, true, true, false);
}

static void release(uint32_t start_us, bool delayed) {
    enum { FULL_FRAMES = 3, TAIL_SAMPLES = 5 * RATE / 1000 };
    Capture capture = {0};
    Button button = {.armed = true};
    assert(press(&capture, &button) == BEGIN);
    button_released(&capture, start_us + 1000);
    for (int i = 1; i <= FULL_FRAMES; i++) frame_received(&capture, start_us + i * FRAME_US, true);
    button_released(&capture, start_us + 65000);
    button_released(&capture, start_us + 66000);
    if (delayed) {
        frame_received(&capture, start_us + 80000, false);
        frame_received(&capture, start_us + 100000, false);
        cancel_touch(&capture, start_us + 100000);
    }
    int16_t pcm[SAMPLES];
    for (int i = 0; i < SAMPLES; i++) pcm[i] = i + 1;
    for (int i = 0; i < FULL_FRAMES; i++) {
        assert(read_frame(&capture, &button, pcm, true) == FRAME);
        assert(pcm[SAMPLES - 1] == SAMPLES);
    }
    if (!delayed) frame_received(&capture, start_us + 80000, false);
    assert(read_frame(&capture, &button, pcm, true) == END);
    for (int i = 0; i < SAMPLES; i++) assert(pcm[i] == (i < TAIL_SAMPLES ? i + 1 : 0));
}

static void cancel_or_gap(void) {
    Capture capture = {0};
    Button button = {.armed = true};
    int16_t pcm[SAMPLES] = {1};
    for (int tap_last = 0; tap_last < 2; tap_last++) {
        assert(press(&capture, &button) == BEGIN);
        if (!tap_last) cancel_touch(&capture, 17000);
        button_released(&capture, 18000);
        frame_received(&capture, 20000, false);
        if (tap_last) cancel_touch(&capture, 21000);
        assert(read_frame(&capture, &button, pcm, true) == CANCEL);
        assert(button_event(&button, false, true, false) == NONE);
    }

    assert(press(&capture, &button) == BEGIN);
    frame_received(&capture, 20000, true);
    atomic_store(&capture.overrun, true);
    button_released(&capture, 25000);
    frame_received(&capture, 40000, false);
    assert(read_frame(&capture, &button, pcm, true) == CANCEL);
    assert(button_event(&button, true, true, false) == NONE);
    assert(button_event(&button, false, true, false) == NONE);

    assert(press(&capture, &button) == BEGIN);
    frame_received(&capture, 20000, true);
    assert(read_frame(&capture, &button, pcm, true) == FRAME);
    cancel_touch(&capture, 27000);
    frame_received(&capture, 40000, true);
    assert(read_frame(&capture, &button, pcm, true) == CANCEL);
    assert(button_event(&button, true, true, false) == NONE);
}

int main(void) {
    release(0, false);
    release(0, true);
    release(UINT32_MAX - 69000, true);
    cancel_or_gap();
}
