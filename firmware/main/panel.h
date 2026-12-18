#pragma once

#include "lvgl.h"
#include "sprites.h"

lv_display_t *panel_start(void);
lv_indev_t *panel_input(void);

// With no layout pending, replace LVGL's two canvas invalidations with the union of visible pixels.
SpriteRect panel_move(lv_obj_t *canvas, int y, SpriteRect before, SpriteRect after);

// Call between LVGL refreshes on the display task. The canvas must fit on screen.
// Returns the number of pixels sent, including any black padding at the edges.
uint32_t panel_blit(const uint16_t *pixels, int canvas_y, const SpriteDamage *damage);
