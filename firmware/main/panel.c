#include <string.h>
#include "panel.h"
#include "panel_io.h"

static uint16_t *strips[2];
static int strip_pixels;

static void flush(lv_display_t *display, const lv_area_t *area, uint8_t *pixels) {
    lv_draw_sw_rgb565_swap(pixels, lv_area_get_size(area));
    // LVGL waits before calling flush. Direct blits can pack and swap while the other strip is in flight.
    if (!display) panel_wait(NULL);
    panel_write(area, (uint16_t *)pixels);
    if (display && lv_display_flush_is_last(display)) {
        panel_wait(display);
        lv_display_flush_ready(display);
    }
}

static void align_area(lv_area_t *area) {
    area->x1 &= ~1;
    area->y1 &= ~1;
    area->x2 |= 1;
    area->y2 |= 1;
}

static void round_invalidation(lv_event_t *event) {
    align_area(lv_event_get_param(event));
}

void panel_attach(lv_display_t *display, uint16_t *first, uint16_t *second, size_t strip_bytes) {
    strips[0] = first;
    strips[1] = second;
    strip_pixels = strip_bytes / sizeof(*first);
    lv_display_set_color_format(display, LV_COLOR_FORMAT_RGB565);
    lv_display_set_buffers(display, first, second, strip_bytes, LV_DISPLAY_RENDER_MODE_PARTIAL);
    lv_display_set_flush_cb(display, flush);
    lv_display_set_flush_wait_cb(display, panel_wait);
    lv_display_add_event_cb(display, round_invalidation, LV_EVENT_INVALIDATE_AREA, NULL);
}

SpriteRect panel_move(lv_obj_t *canvas, int y, SpriteRect before, SpriteRect after) {
    int offset = lv_obj_get_y(canvas) - y;
    if (offset) {
        lv_display_t *display = lv_obj_get_display(canvas);
        lv_display_enable_invalidation(display, false);
        lv_obj_set_y(canvas, y);
        lv_obj_update_layout(canvas);
        lv_display_enable_invalidation(display, true);
    }
    return (SpriteRect) {
        LV_MIN(before.x1, after.x1), LV_MIN(before.y1 + offset, after.y1),
        LV_MAX(before.x2, after.x2), LV_MAX(before.y2 + offset, after.y2),
    };
}

static void pack_strip(uint16_t *out, const uint16_t *pixels, int canvas_y, const lv_area_t *area) {
    int width = lv_area_get_width(area);
    int left = area->x1 < SPRITE_X;
    int right = area->x2 >= SPRITE_X + WIDTH;
    int col = area->x1 + left - SPRITE_X;
    for (int y = area->y1; y <= area->y2; y++, out += width) {
        int row = y - canvas_y;
        if (row < 0 || row >= HEIGHT) {
            memset(out, 0, width * sizeof(*out));
            continue;
        }
        if (left) out[0] = 0;
        if (right) out[width - 1] = 0;
        memcpy(out + left, pixels + row * WIDTH + col, (width - left - right) * sizeof(*out));
    }
}

static bool overlaps_foreground(lv_obj_t *canvas, const lv_area_t *area) {
    lv_obj_t *overlay;
    for (int i = 1; (overlay = lv_obj_get_sibling(canvas, i)); i++) {
        lv_area_t overlap = *area;
        if (lv_obj_area_is_visible(overlay, &overlap)) return true;
    }
    return false;
}

uint32_t panel_blit(lv_obj_t *canvas, const SpriteDamage *damage) {
    const uint16_t *pixels = lv_canvas_get_buf(canvas);
    int canvas_y = lv_obj_get_y(canvas);
    const SpriteRect full = {SPRITE_X, SPRITE_Y, SPRITE_X + WIDTH - 1, SPRITE_Y + HEIGHT - 1};
    int count = damage->count < 0 ? 1 : damage->count;
    int dy = canvas_y - SPRITE_Y;
    int buffer = 0;
    uint32_t sent = 0;
    for (int i = 0; i < count; i++) {
        SpriteRect rect = damage->count < 0 ? full : damage->rects[i];
        lv_area_t area = {rect.x1, rect.y1 + dy, rect.x2, rect.y2 + dy};
        align_area(&area);
        // Blitting under a label erases it until the next LVGL transfer.
        if (overlaps_foreground(canvas, &area)) {
            lv_obj_invalidate_area(lv_obj_get_parent(canvas), &area);
            continue;
        }
        sent += lv_area_get_size(&area);
        int rows = (strip_pixels / lv_area_get_width(&area)) & ~1;
        for (int y = area.y1; y <= area.y2; y += rows) {
            lv_area_t strip = {area.x1, y, area.x2, LV_MIN(y + rows - 1, area.y2)};
            pack_strip(strips[buffer], pixels, canvas_y, &strip);
            flush(NULL, &strip, (uint8_t *)strips[buffer]);
            buffer ^= 1;
        }
    }
    if (sent) panel_wait(NULL);
    return sent;
}
