#include <assert.h>
#include <string.h>
#include "menu_art.h"

_Alignas(LV_DRAW_BUF_ALIGN) static uint16_t current[MENU_SIZE * MENU_SIZE];
_Alignas(LV_DRAW_BUF_ALIGN) static uint16_t reference[MENU_SIZE * MENU_SIZE];

static void check_brightness(bool tuck) {
    menu_art_target(current);
    menu_art_settings(true, "78%", tuck, MIN_BRIGHTNESS);
    const int center = (SLIDER_Y + SLIDER_HEIGHT / 2) * MENU_SIZE + SLIDER_X + SLIDER_WIDTH / 2;
    uint16_t track = current[center];
    for (int value = MIN_BRIGHTNESS; value <= MAX_BRIGHTNESS; value++) {
        menu_art_target(current);
        menu_art_slider(tuck, value);
        menu_art_target(reference);
        menu_art_settings(true, "78%", tuck, value);
        assert(!memcmp(current, reference, sizeof current));
    }
    assert(current[center] != track);
    menu_art_target(current);
    menu_art_slider(tuck, MIN_BRIGHTNESS);
    assert(current[center] == track);
}

static void check_attention(void) {
    Snapshot list = {.count = 3, .selected = 1, .sessions = {
        {.agent = "Codex", .pose = WAITING},
        {.agent = "Codex", .pose = WAITING, .approval = true},
        {.agent = "Claude Code", .pose = WAITING},
    }};
    menu_art_target(current);
    menu_art_sessions(&list, 0);
    menu_art_target(reference);
    for (int i = 0; i < list.count; i++) list.sessions[i].pose = IDLE;
    menu_art_sessions(&list, 0);
    for (int i = 0; i < list.count; i++) {
        int start = (ROW_TOP + i * ROW_HEIGHT) * MENU_SIZE;
        assert(memcmp(current + start, reference + start, MENU_SIZE * ROW_HEIGHT * sizeof(uint16_t)));
    }
}

int main(void) {
    lv_init();
    lv_display_create(MENU_SIZE, MENU_SIZE);
    check_brightness(false);
    check_brightness(true);
    check_attention();
    lv_deinit();
    return 0;
}
