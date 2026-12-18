#pragma once

#include "lvgl.h"
#include "protocol.h"

enum { MUTED = 0xaeb9c2, MINT = 0x76f7df, AMBER = 0xffbf68, CORAL = 0xff886a, WHITE = 0xf7f8fa };

const char *session_title(const Session *session, const lv_font_t *font, int width, char *out);

// Render on the display task into a caller-owned MENU_SIZE square of native RGB565 pixels.
void menu_art_target(uint16_t *pixels);
void menu_art_sessions(const Snapshot *snapshot, int page);
void menu_art_settings(bool online, const char *battery, bool tuck, int brightness);
void menu_art_slider(bool tuck, int brightness);
