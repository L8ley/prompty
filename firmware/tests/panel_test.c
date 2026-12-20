#include <assert.h>
#include <string.h>
#include "panel.h"
#include "panel_io.h"

enum { SIDE = 466, STRIP_PIXELS = SIDE * 4 };
_Alignas(LV_DRAW_BUF_ALIGN) static uint16_t strips[2][STRIP_PIXELS];
static uint16_t submitted[STRIP_PIXELS];
static uint16_t pixels[HEIGHT * WIDTH], screen[SIDE][SIDE], direct[SIDE][SIDE];
static const uint16_t *pending;
static lv_area_t transfer;
static uint32_t sent;

// Delay the simulated DMA read until completion so a premature buffer reuse corrupts the transfer.
void panel_write(const lv_area_t *area, const uint16_t *buffer) {
    assert(!pending);
    assert(area->x1 >= 0 && area->x1 <= area->x2 && area->x2 < SIDE);
    assert(area->y1 >= 0 && area->y1 <= area->y2 && area->y2 < SIDE);
    assert(!(area->x1 & 1) && !(area->y1 & 1) && (area->x2 & 1) && (area->y2 & 1));
    uint32_t size = lv_area_get_size(area);
    assert(size <= STRIP_PIXELS);
    sent += size;
    pending = buffer;
    transfer = *area;
    memcpy(submitted, buffer, size * sizeof(*buffer));
}

void panel_wait(lv_display_t *display) {
    (void)display;
    if (!pending) return;
    assert(!memcmp(submitted, pending, lv_area_get_size(&transfer) * sizeof(*pending)));
    const uint8_t *bytes = (const uint8_t *)pending;
    for (int y = transfer.y1; y <= transfer.y2; y++) {
        for (int x = transfer.x1; x <= transfer.x2; x++, bytes += 2)
            screen[y][x] = (bytes[0] << 8) | bytes[1];
    }
    pending = NULL;
}

static void compare_redraw(lv_display_t *display) {
    assert(!pending);
    memcpy(direct, screen, sizeof screen);
    lv_obj_invalidate(lv_screen_active());
    lv_refr_now(display);
    assert(!pending);
    assert(!memcmp(direct, screen, sizeof screen));
}

int main(void) {
    lv_init();
    lv_display_t *display = lv_display_create(SIDE, SIDE);
    panel_attach(display, strips[0], strips[1], sizeof strips[0]);
    lv_obj_t *root = lv_screen_active();
    lv_obj_set_style_bg_color(root, lv_color_hex(0), 0);
    lv_obj_t *canvas = lv_canvas_create(root);
    lv_canvas_set_buffer(canvas, pixels, WIDTH, HEIGHT, LV_COLOR_FORMAT_RGB565);

    const SpriteDamage damage = {.count = 2, .rects = {{34, 60, 131, 143}, {302, 312, 431, 351}}};
    for (int top = SPRITE_Y - 1; top <= SPRITE_Y + 1; top++) {
        lv_obj_set_pos(canvas, SPRITE_X, top);
        lv_refr_now(display);
        assert(!pending);
        for (int i = 0; i < damage.count; i++) {
            SpriteRect rect = damage.rects[i];
            for (int y = rect.y1; y <= rect.y2; y++)
                for (int x = rect.x1; x <= rect.x2; x++)
                    pixels[(y - SPRITE_Y) * WIDTH + x - SPRITE_X] = x * y + top;
        }
        sent = 0;
        assert(!panel_blit(canvas, &(SpriteDamage){0}) && !sent);
        uint32_t partial = panel_blit(canvas, &damage);
        assert(partial == sent && partial > STRIP_PIXELS && partial < WIDTH * HEIGHT);
        assert(screen[top][SPRITE_X + 1] == pixels[1]);
        compare_redraw(display);

        for (int i = 0; i < WIDTH * HEIGHT; i++) pixels[i] = i + top;
        sent = 0;
        uint32_t full = panel_blit(canvas, &(SpriteDamage){.count = -1});
        assert(full == sent && full == (WIDTH + 2) * (HEIGHT + 2 * (top & 1)));
        compare_redraw(display);

        // A caption can already be queued when the pose changes at the same height.
        const lv_area_t caption = {180, 388, 285, 405};
        lv_obj_invalidate_area(root, &caption);
        pixels[WIDTH + 1] ^= 0xffff;
        pixels[(damage.rects[1].y2 - SPRITE_Y) * WIDTH + damage.rects[1].x2 - SPRITE_X] ^= 0xffff;
        SpriteRect bounds = panel_move(canvas, top, damage.rects[0], damage.rects[1]);
        sent = 0;
        panel_blit(canvas, &(SpriteDamage){.count = 1, .rects = {bounds}});
        uint32_t sprite_pixels = sent;
        lv_refr_now(display);
        assert(sent == sprite_pixels + lv_area_get_size(&caption));
        compare_redraw(display);

        const SpriteRect all = {SPRITE_X, SPRITE_Y, SPRITE_X + WIDTH - 1, SPRITE_Y + HEIGHT - 1};
        int next_y = top == SPRITE_Y ? top - 3 : top + 5;
        SpriteDamage move = {.count = 1, .rects = {panel_move(canvas, next_y, all, all)}};
        panel_blit(canvas, &move);
        sent = 0;
        lv_refr_now(display);
        assert(!sent);
        compare_redraw(display);
    }

    lv_obj_t *question = lv_label_create(root);
    lv_label_set_text(question, "?");
    lv_obj_set_pos(question, 110, 104);
    lv_refr_now(display);
    // A direct write followed by a label redraw looks correct only after both transfers.
    memcpy(direct, screen, sizeof screen);
    int top = lv_obj_get_y(canvas);
    pixels[(108 - top) * WIDTH + 100 - SPRITE_X] ^= 0xffff;
    SpriteDamage wave = {.count = 1, .rects = {{90, 90, 149, 149}}};
    panel_blit(canvas, &wave);
    lv_area_t mark;
    lv_obj_get_coords(question, &mark);
    for (int y = mark.y1; y <= mark.y2; y++)
        assert(!memcmp(&direct[y][mark.x1], &screen[y][mark.x1], lv_area_get_width(&mark) * sizeof(uint16_t)));
    lv_refr_now(display);
    compare_redraw(display);
    lv_deinit();
    return 0;
}
