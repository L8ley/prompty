#include <stdio.h>
#include "menu_art.h"

enum { HANDLE_COLOR = 0x95a5ad, STATUS_COLOR = 0xc8d5d9, SLEEP_COLOR = 0xd4dadd,
       TRACK_COLOR = 0x161f23, SUN_COLOR = 0x0b1517, CHOICE_COLOR = 0x151b20,
       SELECTED_COLOR = 0x142324, DOT_COLOR = 0x657078, PROJECT_COLOR = 0x9faeb5 };
static lv_obj_t *canvas;
static lv_layer_t layer;
static const lv_font_t *heading = &lv_font_montserrat_26;
static const lv_font_t *body = &lv_font_montserrat_22;
static const lv_font_t *small = &lv_font_montserrat_18;

void menu_art_target(uint16_t *pixels) {
    static lv_draw_buf_t target;
    lv_draw_buf_init(&target, MENU_SIZE, MENU_SIZE, LV_COLOR_FORMAT_RGB565, MENU_SIZE * sizeof(*pixels),
                     pixels, MENU_SIZE * MENU_SIZE * sizeof(*pixels));
    // Replacing the canvas source on each page would wake the physical display's refresh timer.
    if (!canvas) {
        canvas = lv_canvas_create(lv_obj_create(NULL));
        lv_canvas_set_draw_buf(canvas, &target);
    }
}

static void box(int x, int y, int w, int h, int radius, int color) {
    lv_draw_rect_dsc_t rect;
    lv_draw_rect_dsc_init(&rect);
    rect.radius = radius;
    rect.bg_color = lv_color_hex(color);
    lv_area_t area = {x, y, x + w - 1, y + h - 1};
    lv_draw_rect(&layer, &rect, &area);
}

static void line(int x1, int y1, int x2, int y2, int width, int color) {
    lv_draw_line_dsc_t stroke;
    lv_draw_line_dsc_init(&stroke);
    stroke.p1 = (lv_point_precise_t){x1, y1};
    stroke.p2 = (lv_point_precise_t){x2, y2};
    stroke.width = width;
    stroke.round_start = stroke.round_end = true;
    stroke.color = lv_color_hex(color);
    lv_draw_line(&layer, &stroke);
}

static int width(const char *value, const lv_font_t *font) {
    lv_point_t size;
    lv_text_get_size(&size, value, font, 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
    return size.x;
}

static void text(int x, int center_y, const char *value, const lv_font_t *font, int color, bool bold) {
    lv_draw_label_dsc_t label;
    lv_draw_label_dsc_init(&label);
    label.text = value;
    label.text_local = true;
    label.font = font;
    label.color = lv_color_hex(color);
    label.flag = LV_TEXT_FLAG_EXPAND;
    int top = center_y - font->line_height / 2;
    lv_area_t area = {x, top, MENU_SIZE - 1, top + font->line_height - 1};
    lv_draw_label(&layer, &label, &area);
    // Montserrat is only bundled in one weight.
    if (bold) {
        label.opa = LV_OPA_50;
        area.x1++;
        lv_draw_label(&layer, &label, &area);
    }
}

static void handle(bool down) {
    int x = HANDLE_X + HANDLE_WIDTH / 2;
    int y = (down ? PICKER_HANDLE_Y : SETTINGS_HANDLE_Y) + HANDLE_HEIGHT / 2;
    int rise = down ? 6 : -6;
    line(x - 12, y - rise, x, y + rise, 3, HANDLE_COLOR);
    line(x, y + rise, x + 12, y - rise, 3, HANDLE_COLOR);
}

const char *session_title(const Session *session, const lv_font_t *font, int width, char *out) {
    const char *name = session->name;
    const size_t suffix_length = sizeof(" · 000000") - 1;
    if (strlen(name) <= suffix_length) return name;
    const char *suffix = name + strlen(name) - suffix_length;
    if (strncmp(suffix, " · ", strlen(" · "))) return name;
    snprintf(out, sizeof session->name + 1, "%.*s " LV_SYMBOL_BULLET " %s", (int)(suffix - name), name,
             suffix + strlen(" · "));
    lv_point_t size;
    lv_text_get_size(&size, out, font, 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
    if (size.x <= width) return out;
    // Retain the host identifier even when the title needs an ellipsis.
    snprintf(out, sizeof session->name, "%s  %.*s", suffix + strlen(" · "), (int)(suffix - name), name);
    return out;
}

static void ellipsize(char *value, const lv_font_t *font, int available) {
    if (width(value, font) <= available) return;
    int limit = available - width("...", font);
    size_t length = strlen(value);
    while (length) {
        do length--; while ((value[length] & 0xc0) == 0x80);
        value[length] = 0;
        if (width(value, font) <= limit) break;
    }
    strcpy(value + length, "...");
}

static void row(const Session *session, bool chosen, int y, int accent) {
    enum { LEFT = ROW_X + 40, TITLE_WIDTH = ROW_WIDTH - 96, PROJECT_WIDTH = ROW_WIDTH - 74 };
    int color = session->pose == WAITING ? AMBER : session->pose == ERROR ? CORAL : DOT_COLOR;
    box(ROW_X + 17, y - 5, 10, 10, 5, color);
    if (chosen) {
        int check = ROW_X + ROW_WIDTH - 41;
        line(check - 7, y + 1, check - 1, y + 7, 3, accent);
        line(check - 1, y + 7, check + 11, y - 5, 3, accent);
    }
    char title[sizeof session->name + sizeof("...")];
    const char *display = session_title(session, body, TITLE_WIDTH, title);
    if (display != title) strcpy(title, display);
    ellipsize(title, body, TITLE_WIDTH);
    text(LEFT, y - 14, title, body, chosen ? accent : WHITE, true);

    static const char separator[] = " " LV_SYMBOL_BULLET " ";
    char context[sizeof session->project + sizeof session->agent + sizeof separator + 2 * sizeof("...")];
    strcpy(context, session->project);
    int room = PROJECT_WIDTH - width(separator, small) - width(session->agent, small);
    ellipsize(context, small, room);
    strcat(context, separator);
    strcat(context, session->agent);
    ellipsize(context, small, PROJECT_WIDTH);
    text(LEFT, y + 16, context, small, PROJECT_COLOR, false);
}

void menu_art_sessions(const Snapshot *snapshot, int page) {
    lv_canvas_fill_bg(canvas, lv_color_black(), LV_OPA_COVER);
    lv_canvas_init_layer(canvas, &layer);
    text((MENU_SIZE - width("Sessions", heading)) / 2, 92, "Sessions", heading, WHITE, true);
    if (snapshot->count > ROWS) {
        int pages = (snapshot->count + ROWS - 1) / ROWS;
        for (int i = 0; i < pages; i++)
            box((MENU_SIZE - (pages - 1) * 16) / 2 + i * 16 - 3, 54, 6, 6, 3,
                i == page / ROWS ? WHITE : DOT_COLOR);
    }
    for (int i = 0; i < ROWS && page + i < snapshot->count; i++) {
        int y = ROW_TOP + ROW_HEIGHT * i + ROW_HEIGHT / 2;
        row(&snapshot->sessions[page + i], page + i == snapshot->selected, y, snapshot->tuck ? AMBER : MINT);
    }
    handle(true);
    lv_canvas_finish_layer(canvas, &layer);
}

static void pip_icon(int x, int y) {
    enum { ORANGE = 0xff873d };
    line(x + 17, y + 9, x + 24, y + 3, 3, ORANGE);
    line(x + 19, y + 6, x + 22, y + 4, 5, ORANGE);
    box(x + 1, y + 17, 34, 10, 1, ORANGE);
    box(x + 4, y + 9, 28, 22, 10, 0xd4cbb9);
    box(x + 5, y + 10, 26, 20, 9, 0xfff8e9);
    box(x + 7, y + 13, 22, 15, 7, 0x132023);
    box(x + 12, y + 18, 3, 6, 2, MINT);
    box(x + 21, y + 18, 3, 6, 2, MINT);
}

static void tuck_icon(int x, int y) {
    enum { ORANGE = 0xfc8b3f, CREAM = 0xfff2d9, INK = 0x332024 };
    lv_draw_triangle_dsc_t ear;
    lv_draw_triangle_dsc_init(&ear);
    ear.color = lv_color_hex(ORANGE);
    for (int side = -1; side <= 1; side += 2) {
        ear.p[0] = (lv_point_precise_t){x + 18 + side * 15, y + 23};
        ear.p[1] = (lv_point_precise_t){x + 18 + side * 12, y + 3};
        ear.p[2] = (lv_point_precise_t){x + 18 - side * 3, y + 22};
        lv_draw_triangle(&layer, &ear);
        box(x + 16 + side * 11, y + 4, 4, 4, 2, ORANGE);
    }
    box(x + 3, y + 10, 30, 21, 10, ORANGE);
    box(x + 3, y + 20, 13, 10, 5, CREAM);
    box(x + 20, y + 20, 13, 10, 5, CREAM);
    box(x + 5, y + 22, 26, 9, 5, CREAM);
    box(x + 10, y + 15, 3, 5, 2, INK);
    box(x + 23, y + 15, 3, 5, 2, INK);
    box(x + 16, y + 23, 4, 3, 2, INK);
}

static void choice(bool tuck, bool selected) {
    enum { ICON_SPACE = 44 };
    const char *name = tuck ? "Tuck" : "Pip";
    int x = tuck ? TUCK_X : PIP_X;
    int y = CHOICE_Y + CHOICE_HEIGHT / 2;
    int left = x + (CHOICE_WIDTH - ICON_SPACE - width(name, body)) / 2;
    int inset = selected ? 2 : 0;
    if (selected) box(x, CHOICE_Y, CHOICE_WIDTH, CHOICE_HEIGHT, LV_RADIUS_CIRCLE, tuck ? AMBER : MINT);
    box(x + inset, CHOICE_Y + inset, CHOICE_WIDTH - 2 * inset, CHOICE_HEIGHT - 2 * inset,
        LV_RADIUS_CIRCLE, selected ? SELECTED_COLOR : CHOICE_COLOR);
    if (tuck) tuck_icon(left, y - 18);
    else pip_icon(left, y - 18);
    text(left + ICON_SPACE, y, name, body, WHITE, true);
}

static void gauge(int x, int y, int w, int h, int radius, int fill, int color, int track) {
    lv_area_t clip = layer._clip_area;
    if (fill) {
        layer._clip_area.x2 = x + fill - 1;
        box(x, y, w, h, radius, color);
    }
    layer._clip_area = clip;
    if (fill < w) {
        layer._clip_area.x1 = x + fill;
        box(x, y, w, h, radius, track);
    }
    layer._clip_area = clip;
}

static void status(bool online, const char *battery, int accent) {
    enum { Y = 115, BLUETOOTH_SPACE = 33, GAP = 17, ICON = 35, PERCENT_GAP = 9 };
    const char *state = online ? "Connected" : "Offline";
    bool has_percentage = strchr(battery, '%') != NULL;
    int connection_width = BLUETOOTH_SPACE + width(state, body);
    int battery_width = width(battery, body) + (has_percentage ? ICON + PERCENT_GAP : 0);
    int x = (MENU_SIZE - connection_width - GAP - battery_width) / 2;
    int color = online ? accent : MUTED;
    line(x + 2, Y - 7, x + 17, Y + 7, 2, color);
    line(x + 17, Y + 7, x + 10, Y + 13, 2, color);
    line(x + 10, Y + 13, x + 10, Y - 13, 2, color);
    line(x + 10, Y - 13, x + 17, Y - 7, 2, color);
    line(x + 17, Y - 7, x + 2, Y + 7, 2, color);
    text(x + BLUETOOTH_SPACE, Y, state, body, STATUS_COLOR, false);
    x += connection_width + GAP;
    if (has_percentage) {
        box(x, Y - 9, ICON, 18, 5, STATUS_COLOR);
        gauge(x + 1, Y - 8, ICON - 2, 16, 4, (ICON - 2) * atoi(battery) / 100, STATUS_COLOR, 0);
        x += ICON + PERCENT_GAP;
    }
    text(x, Y, battery, body, STATUS_COLOR, false);
}

void menu_art_slider(bool tuck, int brightness) {
    lv_canvas_init_layer(canvas, &layer);
    int accent = tuck ? AMBER : MINT;
    int fill = SLIDER_LEAD + (SLIDER_WIDTH - SLIDER_LEAD) * brightness / MAX_BRIGHTNESS;
    box(SLIDER_X, SLIDER_Y, SLIDER_WIDTH, SLIDER_HEIGHT, 0, 0);
    gauge(SLIDER_X, SLIDER_Y, SLIDER_WIDTH, SLIDER_HEIGHT, LV_RADIUS_CIRCLE, fill, accent, TRACK_COLOR);
    int x = SLIDER_X + 36, y = SLIDER_Y + SLIDER_HEIGHT / 2;
    box(x - 8, y - 8, 16, 16, 8, SUN_COLOR);
    box(x - 6, y - 6, 12, 12, 6, accent);
    for (int i = -1; i <= 1; i += 2) {
        line(x, y + i * 13, x, y + i * 15, 3, SUN_COLOR);
        line(x + i * 13, y, x + i * 15, y, 3, SUN_COLOR);
        line(x + i * 9, y - 9, x + i * 11, y - 11, 3, SUN_COLOR);
        line(x + i * 9, y + 9, x + i * 11, y + 11, 3, SUN_COLOR);
    }
    lv_canvas_finish_layer(canvas, &layer);
}

static void sleep_button(void) {
    enum { ICON_SPACE = 30 };
    int x = SLEEP_X + (SLEEP_WIDTH - width("Sleep", body) - ICON_SPACE) / 2;
    int y = SLEEP_Y + SLEEP_HEIGHT / 2;
    box(x, y - 10, 20, 20, 10, SLEEP_COLOR);
    box(x + 2, y - 8, 16, 16, 8, 0);
    box(x + 6, y - 16, 20, 20, 10, 0);
    lv_draw_arc_dsc_t crescent;
    lv_draw_arc_dsc_init(&crescent);
    crescent.color = lv_color_hex(SLEEP_COLOR);
    crescent.width = 2;
    crescent.center = (lv_point_t){x + 16, y - 6};
    crescent.radius = 10;
    crescent.start_angle = 70;
    crescent.end_angle = 200;
    lv_draw_arc(&layer, &crescent);
    text(x + ICON_SPACE, y, "Sleep", body, SLEEP_COLOR, false);
}

void menu_art_settings(bool online, const char *battery, bool tuck, int brightness) {
    lv_canvas_fill_bg(canvas, lv_color_black(), LV_OPA_COVER);
    lv_canvas_init_layer(canvas, &layer);
    handle(false);
    status(online, battery, tuck ? AMBER : MINT);
    choice(false, !tuck);
    choice(true, tuck);
    sleep_button();
    lv_canvas_finish_layer(canvas, &layer);
    menu_art_slider(tuck, brightness);
}
