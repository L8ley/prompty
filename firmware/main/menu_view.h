#pragma once

#include "lvgl.h"
#include "protocol.h"

void menu_view_init(lv_obj_t *root);
void menu_view_show(int offset, const Snapshot *snapshot, bool online, const char *battery,
                    int brightness, bool refresh);
