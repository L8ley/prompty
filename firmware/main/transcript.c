#include <string.h>
#include "transcript.h"

enum { WINDOW_WIDTH = 242, TOP = 383, LINE_GAP = 2, FADE_WIDTH = 36, SLIDE_MS = 180, MAX_SLIDE = 96 };
static lv_obj_t *window, *words, *fade;
static const lv_font_t *font = &lv_font_montserrat_18;
static int start_x, x, target_x;
static int64_t started;
static bool finalized;

void transcript_init(lv_obj_t *parent) {
    window = lv_obj_create(parent);
    lv_obj_remove_style_all(window);
    lv_obj_remove_flag(window, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_size(window, WINDOW_WIDTH, 2 * font->line_height + LINE_GAP);
    lv_obj_align(window, LV_ALIGN_TOP_MID, 0, TOP);
    lv_obj_add_flag(window, LV_OBJ_FLAG_HIDDEN);

    words = lv_label_create(window);
    lv_label_set_text_static(words, "");
    lv_obj_set_style_text_font(words, font, 0);
    lv_obj_set_style_text_color(words, lv_color_hex(0xf7f8fa), 0);
    lv_obj_set_style_text_line_space(words, LINE_GAP, 0);

    fade = lv_obj_create(window);
    lv_obj_remove_style_all(fade);
    lv_obj_set_size(fade, FADE_WIDTH, 2 * font->line_height + LINE_GAP);
    lv_obj_set_style_bg_color(fade, lv_color_black(), 0);
    lv_obj_set_style_bg_grad_color(fade, lv_color_black(), 0);
    lv_obj_set_style_bg_grad_dir(fade, LV_GRAD_DIR_HOR, 0);
    lv_obj_set_style_bg_main_opa(fade, LV_OPA_COVER, 0);
    lv_obj_set_style_bg_grad_opa(fade, LV_OPA_TRANSP, 0);
}

static void place(int left) {
    x = left;
    lv_obj_set_x(words, x);
    lv_obj_set_style_bg_opa(fade, x < 0 && !finalized ? LV_OPA_COVER : LV_OPA_TRANSP, 0);
}

static int slide_start(const char *previous, const char *text) {
    if (!*previous || finalized) return target_x;
    size_t length = strlen(previous);
    if (!strncmp(previous, text, length)) return LV_MIN(x, target_x + MAX_SLIDE);

    // Once the wire preview fills up, new words displace a prefix. Require enough
    // overlap to distinguish that shift from a correction with a common ending.
    const size_t min_overlap = 16;
    for (size_t shift = 1; shift + min_overlap <= length; shift++) {
        size_t overlap = length - shift;
        if (strncmp(previous + shift, text, overlap)) continue;
        lv_point_t added;
        lv_text_get_size(&added, text + overlap, font, 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
        return target_x + LV_MIN(added.x, MAX_SLIDE);
    }
    return target_x;
}

void transcript_show(const char *text, bool final, int64_t now) {
    const char *previous = lv_label_get_text(words);
    if (!*text) {
        lv_obj_add_flag(window, LV_OBJ_FLAG_HIDDEN);
        if (*previous) lv_label_set_text_static(words, "");
        target_x = x = 0;
        return;
    }
    lv_obj_remove_flag(window, LV_OBJ_FLAG_HIDDEN);
    if (finalized == final && !strcmp(previous, text)) return;

    lv_point_t size;
    lv_text_get_size(&size, text, font, 0, LINE_GAP, final ? WINDOW_WIDTH : LV_COORD_MAX, LV_TEXT_FLAG_NONE);
    int gap = WINDOW_WIDTH - size.x;
    target_x = final ? 0 : gap < 0 ? gap : gap / 2;
    start_x = final ? target_x : slide_start(previous, text);
    finalized = final;
    int height = 2 * font->line_height + LINE_GAP;
    int y = size.y > height ? height - size.y : (height - size.y) / 2;
    lv_label_set_long_mode(words, final ? LV_LABEL_LONG_MODE_WRAP : LV_LABEL_LONG_MODE_CLIP);
    lv_obj_set_style_text_align(words, final ? LV_TEXT_ALIGN_CENTER : LV_TEXT_ALIGN_LEFT, 0);
    lv_obj_set_size(words, final ? WINDOW_WIDTH : size.x, size.y);
    lv_obj_set_y(words, y);
    lv_label_set_text(words, text);

    started = now;
    place(start_x);
}

void transcript_tick(int64_t now) {
    if (x == target_x) return;
    int64_t remaining = SLIDE_MS - (now - started);
    if (remaining <= 0) {
        place(target_x);
        return;
    }
    float t = (float)remaining / SLIDE_MS;
    int next = target_x + (int)((start_x - target_x) * t * t * t + .5f);
    if (next != x) place(next);
}
