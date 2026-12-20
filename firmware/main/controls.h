#pragma once

#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>

typedef struct {
    bool armed;
    bool recording;
} Button;

enum Action { NONE, BEGIN, FRAME, CANCEL, END };
enum Screen { HOME = -1, SETUP = -2, PICKER = -3, SETTINGS = -4, MORE = -5, PREVIOUS = -6,
              TAP = -7, CHOOSE_PIP = -8, CHOOSE_TUCK = -9 };
enum { MENU_SIZE = 466, TOUCH_SLOP = 20,
       ROWS = 3, ROW_X = 54, ROW_WIDTH = 358, ROW_HEIGHT = 89, ROW_TOP = 125,
       HANDLE_X = 144, HANDLE_WIDTH = 178, HANDLE_HEIGHT = 51,
       SETTINGS_HANDLE_Y = 23, PICKER_HANDLE_Y = 387,
       SLIDER_X = 70, SLIDER_Y = 180, SLIDER_WIDTH = 326, SLIDER_HEIGHT = 65,
       SLIDER_LEAD = SLIDER_WIDTH * 18 / 100, MIN_BRIGHTNESS = 10, MAX_BRIGHTNESS = 100,
       PIP_X = SLIDER_X, TUCK_X = 238, CHOICE_Y = 263, CHOICE_WIDTH = 158, CHOICE_HEIGHT = 66 };

typedef struct {
    int x, y, dx, dy;
    enum { NO_DRAG, HORIZONTAL_DRAG, VERTICAL_DRAG } moved;
} Gesture;

static inline enum Action button_event(Button *button, bool pressed, bool enabled, bool cancel) {
    bool start = pressed && button->armed && enabled && !cancel;
    button->armed = enabled && !pressed;
    if (button->recording && (!enabled || cancel || !pressed)) {
        button->recording = false;
        return enabled && !cancel ? END : CANCEL;
    }
    if (button->recording) return FRAME;
    if (!start) return NONE;
    button->recording = true;
    return BEGIN;
}

// AXP2101 PWRON is active low. Both edges may arrive in the same sample.
enum { POWER_DOWN = 1 << 1, POWER_UP = 1 << 0 };

static inline bool power_click(int64_t *pressed_at, uint8_t edges, bool enabled, int64_t now) {
    enum { POWER_HOLD_MS = 800 };
    if (!enabled) {
        *pressed_at = 0;
        return false;
    }
    if (edges & POWER_DOWN) *pressed_at = now;
    if (!(edges & POWER_UP)) return false;
    bool click = *pressed_at && now - *pressed_at < POWER_HOLD_MS;
    *pressed_at = 0;
    return click;
}

static inline void update_gesture(Gesture *g, int x, int y) {
    g->dx = x - g->x;
    g->dy = y - g->y;
    if (g->moved) return;
    int dx = abs(g->dx), dy = abs(g->dy);
    if (dx < TOUCH_SLOP && dy < TOUCH_SLOP) return;
    // Keep a slider drag from turning into a dismissal or a tap on release.
    g->moved = dx > dy ? HORIZONTAL_DRAG : VERTICAL_DRAG;
}

static inline bool inside(int x, int y, int left, int top, int width, int height) {
    return x >= left && x < left + width && y >= top && y < top + height;
}

static inline bool is_slider(int x, int y) {
    return inside(x, y, SLIDER_X, SLIDER_Y, SLIDER_WIDTH, SLIDER_HEIGHT);
}

static inline bool adjusts_brightness(Gesture g, bool pressed) {
    if (!is_slider(g.x, g.y)) return false;
    if (g.moved) return g.moved == HORIZONTAL_DRAG;
    return !pressed && is_slider(g.x + g.dx, g.y + g.dy);
}

static inline int brightness_at(int x) {
    const int span = SLIDER_WIDTH - SLIDER_LEAD;
    int percent = ((x - SLIDER_X - SLIDER_LEAD) * MAX_BRIGHTNESS + span / 2) / span;
    if (percent < MIN_BRIGHTNESS) return MIN_BRIGHTNESS;
    return percent > MAX_BRIGHTNESS ? MAX_BRIGHTNESS : percent;
}

static inline int tap_target(int screen, int page, int count, int x, int y) {
    if (screen == HOME) return TAP;
    int handle_y = screen == SETTINGS ? SETTINGS_HANDLE_Y : PICKER_HANDLE_Y;
    if (inside(x, y, HANDLE_X, handle_y, HANDLE_WIDTH, HANDLE_HEIGHT)) return HOME;
    if (screen == SETTINGS) {
        if (inside(x, y, PIP_X, CHOICE_Y, CHOICE_WIDTH, CHOICE_HEIGHT)) return CHOOSE_PIP;
        if (inside(x, y, TUCK_X, CHOICE_Y, CHOICE_WIDTH, CHOICE_HEIGHT)) return CHOOSE_TUCK;
        return SETTINGS;
    }
    if (!inside(x, y, ROW_X, ROW_TOP, ROW_WIDTH, ROW_HEIGHT * ROWS)) return PICKER;
    int index = page + (y - ROW_TOP) / ROW_HEIGHT;
    return index < count ? index : PICKER;
}

static inline int menu_offset(int screen, int page) {
    if (screen == SETTINGS) return MENU_SIZE;
    if (screen == PICKER) return -MENU_SIZE * (1 + page / ROWS);
    return 0;
}

static inline int drag_offset(int screen, int page, int count, Gesture g) {
    enum { TOP_PERCENT = 21 };
    int start = menu_offset(screen, page);
    if (g.moved != VERTICAL_DRAG || abs(g.dx) > abs(g.dy) || screen == SETUP) return start;
    if (screen == HOME && g.dy > 0 && g.y * 100 >= MENU_SIZE * TOP_PERCENT) return start;
    if (screen == HOME && g.dy < 0 && !count) return start;
    if (screen == SETTINGS && g.dy > 0) return start;
    if (screen == PICKER && g.dy < 0 && page + ROWS >= count) return start;
    return start + g.dy;
}

// Only a tap that starts and ends on the same picker row returns a session index.
static inline int navigate(int screen, int page, int count, Gesture g) {
    enum { SWIPE_PERCENT = 14 };
    if (screen == SETUP || (screen == PICKER && !count)) return HOME;
    if (!g.moved) {
        int target = tap_target(screen, page, count, g.x, g.y);
        int end = tap_target(screen, page, count, g.x + g.dx, g.y + g.dy);
        return target == end ? target : screen;
    }
    int delta = drag_offset(screen, page, count, g) - menu_offset(screen, page);
    if (abs(delta) * 100 <= MENU_SIZE * SWIPE_PERCENT) return screen;
    if (screen == HOME) return delta > 0 ? SETTINGS : PICKER;
    if (screen == SETTINGS) return HOME;
    if (delta < 0) return MORE;
    return page > 0 ? PREVIOUS : HOME;
}

static inline int settle_duration_ms(int origin, int target) {
    enum { OPEN_MS = 260, CLOSE_MS = 230, CANCEL_MS = 200 };
    if (origin == target) return CANCEL_MS;
    return origin == 0 ? OPEN_MS : CLOSE_MS;
}

static inline int ease_out(int from, int to, int elapsed_ms, int duration_ms) {
    if (elapsed_ms >= duration_ms) return to;
    float remaining = 1.f - (float)elapsed_ms / duration_ms;
    return from + (int)((to - from) * (1.f - remaining * remaining));
}
