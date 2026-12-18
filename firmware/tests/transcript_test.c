#include <assert.h>
#include <string.h>
#include "transcript.h"

enum { SIDE = 466, EDGE = 112, TAIL = 64 };
static uint16_t pixels[SIDE][SIDE], previous[SIDE][SIDE], buffer[12][SIDE];
static lv_display_t *display;

static void capture(lv_display_t *out, const lv_area_t *a, uint8_t *bytes) {
    size_t stride = (a->x2 - a->x1 + 1) * sizeof(uint16_t);
    for (int y = a->y1; y <= a->y2; y++, bytes += stride) memcpy(&pixels[y][a->x1], bytes, stride);
    lv_display_flush_ready(out);
}

static void frame(int64_t ms) {
    transcript_tick(ms);
    lv_refr_now(display);
}

static int ink(int left, int right, int top, int bottom) {
    int count = 0;
    for (int y = top; y < bottom; y++)
        for (int x = left; x < right; x++)
            if (pixels[y][x]) count++;
    return count;
}

static bool same_tail(void) {
    int left = SIDE - EDGE - TAIL;
    for (int y = 0; y < SIDE; y++)
        if (memcmp(&previous[y][left], &pixels[y][left], TAIL * sizeof(uint16_t))) return false;
    return true;
}

int main(void) {
    lv_init();
    display = lv_display_create(SIDE, SIDE);
    lv_display_set_color_format(display, LV_COLOR_FORMAT_RGB565);
    lv_display_set_buffers(display, buffer, NULL, sizeof buffer, LV_DISPLAY_RENDER_MODE_PARTIAL);
    lv_display_set_flush_cb(display, capture);
    lv_obj_set_style_bg_color(lv_screen_active(), lv_color_hex(0), 0);
    transcript_init(lv_screen_active());

    transcript_show("Hello", false, 0);
    frame(0);
    assert(ink(200, 266, 382, 429) > 0);
    assert(!ink(0, 200, 0, SIDE) && !ink(266, SIDE, 0, SIDE));

    const char *message = "Hello can you review the last changes in the branch";
    transcript_show(message, false, 900);
    frame(950);
    memcpy(previous, pixels, sizeof previous);
    frame(1200);
    assert(!same_tail());
    memcpy(previous, pixels, sizeof previous);
    transcript_show("Revise the earlier wording but keep the branch", false, 1800);
    frame(1800);
    assert(same_tail());
    frame(2200);
    assert(same_tail());
    assert(ink(SIDE - EDGE - TAIL, SIDE - EDGE, 382, 429));
    assert(!ink(0, EDGE, 0, SIDE) && !ink(SIDE - EDGE, SIDE, 0, SIDE));

    transcript_show("Revise the earlier wording but keep the tests", false, 2210);
    frame(2220);
    assert(!same_tail());
    char long_word[513] = {0};
    memset(long_word, 'W', sizeof long_word - 1);
    transcript_show(long_word, false, 2230);
    frame(2240);
    uint16_t brightest = 0;
    for (int y = 382; y < 429; y++)
        for (int x = EDGE; x < EDGE + 16; x++)
            if (pixels[y][x] > brightest) brightest = pixels[y][x];
    assert(brightest && brightest < 0x8000);

    memcpy(previous, pixels, sizeof previous);
    memcpy(long_word + sizeof long_word - sizeof " next", " next", sizeof " next");
    transcript_show(long_word, false, 2250);
    frame(2250);
    assert(same_tail());
    frame(2450);
    assert(!same_tail());

    const char *final = "Review the changes in the branch and run the checks.";
    transcript_show(final, true, 2500);
    frame(2500);
    assert(ink(EDGE, SIDE - EDGE, 383, 398));
    assert(ink(EDGE, SIDE - EDGE, 411, 429));
    memcpy(previous, pixels, sizeof previous);
    frame(3200);
    assert(!memcmp(previous, pixels, sizeof previous));
    transcript_show("", false, 5800);
    frame(5800);
    assert(!ink(0, SIDE, 0, SIDE));
    lv_deinit();
    return 0;
}
