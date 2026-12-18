#pragma once

#include "lvgl.h"

void transcript_init(lv_obj_t *parent);
void transcript_show(const char *text, bool final, int64_t now);
void transcript_tick(int64_t now);
