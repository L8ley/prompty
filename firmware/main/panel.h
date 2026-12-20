#pragma once

#include "lvgl.h"
#include "sprites.h"

lv_display_t *panel_start(void);
lv_indev_t *panel_input(void);

// Moving the canvas requires a settled layout. At the same y, pending caption redraws are safe.
SpriteRect panel_move(lv_obj_t *canvas, int y, SpriteRect before, SpriteRect after);

// Call between LVGL refreshes on the display task. The canvas must fit on screen.
// Returns pixels sent directly. LVGL paints regions shared with overlays at the next refresh.
uint32_t panel_blit(lv_obj_t *canvas, const SpriteDamage *damage);
