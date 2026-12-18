#include "esp_heap_caps.h"
#include "esp_err.h"
#include "menu_art.h"
#include "menu_view.h"

// The black margins never change. Keep them outside the image LVGL moves and flushes.
enum { INSET_X = 64, INSET_Y = 32, ART_WIDTH = MENU_SIZE - INSET_X * 2,
       ART_HEIGHT = MENU_SIZE - INSET_Y * 2 };

typedef struct {
    lv_draw_buf_t art;
    lv_obj_t *canvas;
    uint16_t *pixels;
    int position;
    int brightness;
} Layer;

// Only adjacent pages can share the display during a drag.
static Layer layers[2];

void menu_view_init(lv_obj_t *root) {
    for (int i = 0; i < 2; i++) {
        Layer *layer = &layers[i];
        layer->pixels = heap_caps_malloc(MENU_SIZE * MENU_SIZE * sizeof(uint16_t), MALLOC_CAP_SPIRAM);
        ESP_ERROR_CHECK(layer->pixels ? ESP_OK : ESP_ERR_NO_MEM);
        layer->canvas = lv_canvas_create(root);
        uint16_t *origin = layer->pixels + INSET_Y * MENU_SIZE + INSET_X;
        lv_draw_buf_init(&layer->art, ART_WIDTH, ART_HEIGHT, LV_COLOR_FORMAT_RGB565,
                         MENU_SIZE * sizeof(*origin), origin, MENU_SIZE * ART_HEIGHT * sizeof(*origin));
        lv_canvas_set_draw_buf(layer->canvas, &layer->art);
        lv_obj_set_x(layer->canvas, INSET_X);
        lv_obj_add_flag(layer->canvas, LV_OBJ_FLAG_HIDDEN);
    }
}

void menu_view_show(int offset, const Snapshot *snapshot, bool online, const char *battery,
                    int brightness, bool refresh) {
    int first = abs(offset) / MENU_SIZE;
    for (int index = first; index <= first + 1; index++) {
        Layer *layer = &layers[index % 2];
        int position = offset > 0 ? index : -index;
        int y = offset - position * MENU_SIZE;
        if (!index || abs(y) >= MENU_SIZE) {
            lv_obj_add_flag(layer->canvas, LV_OBJ_FLAG_HIDDEN);
            layer->position = 0;
            continue;
        }
        if (refresh || position != layer->position) {
            menu_art_target(layer->pixels);
            if (position > 0) menu_art_settings(online, battery, snapshot->tuck, brightness);
            else menu_art_sessions(snapshot, (index - 1) * ROWS);
            layer->position = position;
            layer->brightness = brightness;
            lv_obj_invalidate(layer->canvas);
        } else if (position > 0 && brightness != layer->brightness) {
            menu_art_target(layer->pixels);
            menu_art_slider(snapshot->tuck, brightness);
            layer->brightness = brightness;
            lv_area_t slider = {SLIDER_X, SLIDER_Y, SLIDER_X + SLIDER_WIDTH - 1, SLIDER_Y + SLIDER_HEIGHT - 1};
            lv_obj_invalidate_area(layer->canvas, &slider);
        }
        lv_obj_set_y(layer->canvas, y + INSET_Y);
        lv_obj_remove_flag(layer->canvas, LV_OBJ_FLAG_HIDDEN);
    }
}
