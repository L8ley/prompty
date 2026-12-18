#pragma once

#include <stdbool.h>
#include <stdlib.h>

typedef struct {
    bool armed;
    bool recording;
} Button;

enum Action { NONE, BEGIN, FRAME, CANCEL, END };
enum Screen { HOME = -1, DETAIL = -2, PICKER = -3, MORE = -4, PREVIOUS = -5 };
enum { ROWS = 3, ROW_HEIGHT = 84, ROW_TOP = 108 };

static inline enum Action button_event(Button *button, bool pressed, bool enabled, bool cancel) {
    bool start = pressed && button->armed && enabled && !cancel;
    button->armed = !pressed;
    if (button->recording && (!enabled || cancel || !pressed)) {
        button->recording = false;
        return enabled && !cancel ? END : CANCEL;
    }
    if (button->recording) return FRAME;
    if (!start) return NONE;
    button->recording = true;
    return BEGIN;
}

// Nonnegative results select a session. On the picker, index is the first visible row.
static inline int navigate(int screen, int index, int count, int dx, int dy, int y) {
    const int swipe = 44;
    if (count == 0 || screen == DETAIL) return HOME;
    if (screen == PICKER) {
        if (dy >= swipe) return index > 0 ? PREVIOUS : HOME;
        if (dy <= -swipe) return index + ROWS < count ? MORE : PICKER;
        if (abs(dx) >= swipe || y < ROW_TOP) return PICKER;
        int row = (y - ROW_TOP) / ROW_HEIGHT;
        if (row >= ROWS) return HOME;
        return index + row < count ? index + row : PICKER;
    }
    if (index < 0 || dy <= -swipe) return PICKER;
    if (dx >= swipe) return (index + count - 1) % count;
    if (dx <= -swipe) return (index + 1) % count;
    return dy >= swipe ? HOME : DETAIL;
}
