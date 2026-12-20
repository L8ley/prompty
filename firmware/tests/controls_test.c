#include <assert.h>
#include "controls.h"

static void check_button(void) {
    Button button = {0};
    assert(button_event(&button, true, true, false) == NONE);
    assert(button_event(&button, false, false, false) == NONE);
    assert(button_event(&button, true, true, false) == NONE);
    assert(button_event(&button, false, true, false) == NONE);
    assert(button_event(&button, true, true, false) == BEGIN);
    assert(button_event(&button, true, true, true) == CANCEL);
    assert(button_event(&button, true, true, false) == NONE);
    assert(button_event(&button, false, true, false) == NONE);
    assert(button_event(&button, true, true, false) == BEGIN);
    assert(button_event(&button, false, false, false) == CANCEL);
    assert(button_event(&button, true, false, false) == NONE);
    assert(button_event(&button, true, true, false) == NONE);
    assert(button_event(&button, false, true, false) == NONE);
    assert(button_event(&button, true, true, false) == BEGIN);
    assert(button_event(&button, true, true, false) == FRAME);
    assert(button_event(&button, true, true, false) == FRAME);
    assert(button_event(&button, false, true, false) == END);
}

static void check_power(void) {
    int64_t pressed_at = 0;
    assert(!power_click(&pressed_at, POWER_UP, true, 100));
    assert(!power_click(&pressed_at, POWER_DOWN, true, 200));
    assert(!power_click(&pressed_at, 0, true, 250) && pressed_at == 200);
    assert(power_click(&pressed_at, POWER_UP, true, 300) && !pressed_at);
    assert(!power_click(&pressed_at, POWER_UP, true, 350));
    assert(power_click(&pressed_at, POWER_DOWN | POWER_UP, true, 400));
    assert(!power_click(&pressed_at, POWER_DOWN, true, 500));
    assert(!power_click(&pressed_at, POWER_UP, true, 1300) && !pressed_at);
    assert(!power_click(&pressed_at, POWER_DOWN, false, 1400));
    assert(!power_click(&pressed_at, POWER_UP, true, 1500));
    assert(!power_click(&pressed_at, POWER_DOWN, true, 1600));
    assert(!power_click(&pressed_at, 0, false, 1650) && !pressed_at);
    assert(!power_click(&pressed_at, POWER_UP, true, 1700));
}

static Gesture gesture(int x, int y, int dx, int dy) {
    Gesture g = {.x = x, .y = y};
    update_gesture(&g, x + dx, y + dy);
    return g;
}

static void check_home(void) {
    assert(navigate(HOME, 0, 0, gesture(200, 220, 0, 0)) == TAP);
    assert(navigate(HOME, 0, 4, gesture(200, 220, 1, 2)) == TAP);
    assert(navigate(SETUP, 0, 0, gesture(200, 220, 0, 0)) == HOME);
    assert(navigate(SETUP, 0, 4, gesture(200, 220, 1, 80)) == HOME);
    assert(navigate(HOME, 0, 4, gesture(200, 220, -80, 5)) == HOME);
    assert(navigate(HOME, 0, 0, gesture(200, 220, 80, 5)) == HOME);
    assert(navigate(HOME, 0, 4, gesture(200, 220, -80, -70)) == HOME);
    assert(navigate(HOME, 0, 2, gesture(200, 220, 27, 1)) == HOME);
    assert(navigate(HOME, 0, 0, gesture(200, 220, 0, -80)) == HOME);
    assert(navigate(HOME, 0, 2, gesture(200, 220, 0, -65)) == HOME);
    assert(navigate(HOME, 0, 2, gesture(200, 220, 0, -66)) == PICKER);
    assert(navigate(HOME, 0, 0, gesture(200, 97, 0, 66)) == SETTINGS);
    assert(navigate(HOME, 0, 2, gesture(200, 98, 0, 66)) == HOME);
}

static void check_picker(void) {
    assert(navigate(PICKER, 0, 4, gesture(200, 220, 30, 5)) == PICKER);
    assert(navigate(PICKER, 0, 4, gesture(200, 220, -80, -70)) == PICKER);
    assert(navigate(PICKER, 0, 4, gesture(200, 220, 1, -80)) == MORE);
    assert(navigate(PICKER, 3, 4, gesture(200, 220, 1, -80)) == PICKER);
    assert(navigate(PICKER, 3, 4, gesture(200, 220, 0, 80)) == PREVIOUS);
    assert(navigate(PICKER, 0, 4, gesture(200, 220, 0, 80)) == HOME);
    assert(navigate(PICKER, 0, 4, gesture(200, 220, 1, 2)) == 1);
    assert(navigate(PICKER, 3, 4, gesture(200, 170, 1, 2)) == 3);
    assert(navigate(PICKER, 3, 4, gesture(200, 220, 1, 2)) == PICKER);
    assert(navigate(PICKER, 0, 4, gesture(200, 213, 0, 2)) == PICKER);
    assert(navigate(PICKER, 0, 4, gesture(45, 220, 0, 0)) == PICKER);
    assert(navigate(PICKER, 3, 4, gesture(200, 410, 0, 0)) == HOME);
    assert(navigate(PICKER, 0, 4, gesture(200, 388, 0, 0)) == HOME);
    Gesture back = gesture(200, 220, 1, -80);
    update_gesture(&back, 200, 220);
    assert(navigate(PICKER, 0, 4, back) == PICKER);
    assert(navigate(HOME, 0, 4, back) == HOME);
    update_gesture(&back, 350, 150);
    assert(navigate(PICKER, 0, 4, back) == PICKER);
}

static void check_settings(void) {
    assert(navigate(SETTINGS, 0, 0, gesture(150, 292, 0, 0)) == CHOOSE_PIP);
    assert(navigate(SETTINGS, 0, 0, gesture(300, 292, 0, 1)) == CHOOSE_TUCK);
    assert(navigate(SETTINGS, 0, 0, gesture(233, 292, 0, 0)) == SETTINGS);
    assert(navigate(SETTINGS, 0, 0, gesture(200, 340, 0, 0)) == SETTINGS);
    assert(navigate(SETTINGS, 0, 0, gesture(200, 340, 0, 80)) == SETTINGS);
    assert(navigate(SETTINGS, 0, 0, gesture(200, 45, 0, 0)) == HOME);
    Gesture tap = gesture(233, 212, 0, 0);
    assert(!adjusts_brightness(tap, true));
    assert(adjusts_brightness(tap, false));
    assert(!adjusts_brightness(gesture(210, 247, 0, -5), false));
    assert(brightness_at(0) == 10);
    assert(brightness_at(262) == 50);
    assert(brightness_at(465) == 100);
    Gesture slide = gesture(233, 212, 80, 0);
    assert(adjusts_brightness(slide, true));
    update_gesture(&slide, 240, 85);
    assert(adjusts_brightness(slide, false));
    assert(navigate(SETTINGS, 0, 0, slide) == SETTINGS);
    Gesture dismiss = gesture(233, 212, 2, -80);
    assert(!adjusts_brightness(dismiss, false));
    assert(navigate(SETTINGS, 0, 0, dismiss) == HOME);
}

static void check_motion(void) {
    assert(menu_offset(HOME, 0) == 0);
    assert(menu_offset(SETTINGS, 0) == 466);
    assert(menu_offset(PICKER, 3) == -932);
    Gesture up = gesture(200, 220, 0, -40);
    assert(drag_offset(HOME, 0, 0, up) == 0);
    assert(drag_offset(HOME, 0, 4, up) == -40);
    assert(drag_offset(SETTINGS, 0, 0, up) == 426);
    assert(drag_offset(PICKER, 0, 4, up) == -506);
    assert(drag_offset(PICKER, 3, 4, up) == -932);
    assert(drag_offset(HOME, 0, 0, gesture(200, 20, 0, 90)) == 90);
    assert(drag_offset(HOME, 0, 0, gesture(200, 220, 0, 90)) == 0);
    for (int side = -1; side <= 1; side += 2) {
        int open = side * MENU_SIZE;
        assert(settle_duration_ms(0, open) == 260);
        assert(settle_duration_ms(open, 0) == 230);
        assert(settle_duration_ms(open, open) == 200);
    }
    assert(settle_duration_ms(0, 0) == 200);
    assert(settle_duration_ms(-466, -932) == 230);
    const int durations[] = {260, 230, 200};
    for (int i = 0; i < 3; i++) {
        int duration = durations[i];
        assert(ease_out(-40, 0, 0, duration) == -40);
        assert(ease_out(-40, 0, duration / 2, duration) == -10);
        assert(ease_out(426, 0, duration + 1, duration) == 0);
        int previous = 0;
        for (int ms = 1; ms <= duration; ms++) {
            int offset = ease_out(0, 466, ms, duration);
            assert(offset >= previous && offset <= 466);
            assert((offset == 466) == (ms == duration));
            assert(ease_out(0, -466, ms, duration) == -offset);
            previous = offset;
        }
    }
}

int main(void) {
    check_button();
    check_power();
    check_home();
    check_picker();
    check_settings();
    check_motion();
}
