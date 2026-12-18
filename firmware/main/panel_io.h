#pragma once

#include "lvgl.h"

void panel_attach(lv_display_t *display, uint16_t *first, uint16_t *second, size_t strip_bytes);
void panel_write(const lv_area_t *area, const uint16_t *pixels);
void panel_wait(lv_display_t *display);
