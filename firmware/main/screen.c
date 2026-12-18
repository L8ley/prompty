#include <stdio.h>
#include <math.h>
#include <string.h>
#include "bsp/esp-bsp.h"
#include "bsp/display.h"
#include "esp_random.h"
#include "esp_log.h"
#include "motion.h"
#include "prompty.h"
#include "transcript.h"

enum { METER = 25, MUTED = 0xaeb9c2,
       MINT = 0x76f7df, AMBER = 0xffbf68, CORAL = 0xff886a, WHITE = 0xf7f8fa };
static lv_obj_t *canvas, *title, *subtitle, *detail, *status, *indicator, *punctuation, *light;
static lv_obj_t *rows[ROWS], *projects[ROWS], *dots[ROWS], *bars[METER];
static uint16_t *pixels;
static i2c_master_dev_handle_t axp;
static const char *battery = "";
static bool usb, dimmed, blank, short_notice, dirty = true;
static int page, screen = HOME;
static int64_t active, changed;
static enum Pose pose = IDLE;
static Model view;
static char shown_id[HANDLE_SIZE], shown_revision[HANDLE_SIZE];

bool target_visible(void) {
    Session *target = selected();
    return target && !strcmp(shown_id, target->id) && !strcmp(shown_revision, target->revision);
}

// A new target cannot accept a recording until its labels have reached the panel.
static void refreshed(lv_event_t *event) {
    if (!xSemaphoreTake(model_lock, 0)) return;
    if (view.snapshot.selected >= 0 && !dimmed && screen != PICKER && !view.selecting) {
        Session *target = &view.snapshot.sessions[view.snapshot.selected];
        if (!short_notice) {
            memcpy(shown_id, target->id, sizeof shown_id);
            memcpy(shown_revision, target->revision, sizeof shown_revision);
        }
    } else {
        shown_id[0] = 0;
    }
    xSemaphoreGive(model_lock);
}

static void read_battery(void) {
    enum { STATUS = 0x00, GAUGE = 0xa4, PRESENT = 1 << 3, VBUS = 1 << 5 };
    uint8_t reg = STATUS, flags[2], percent;
    battery = "?";
    if (i2c_master_transmit_receive(axp, &reg, 1, flags, 2, 50) != ESP_OK) return;
    usb = flags[0] & VBUS;
    if (!(flags[0] & PRESENT)) {
        battery = "";
        return;
    }
    reg = GAUGE;
    if (i2c_master_transmit_receive(axp, &reg, 1, &percent, 1, 50) != ESP_OK || percent > 100) return;
    const char *levels[] = {LV_SYMBOL_BATTERY_EMPTY, LV_SYMBOL_BATTERY_1, LV_SYMBOL_BATTERY_2,
                            LV_SYMBOL_BATTERY_3, LV_SYMBOL_BATTERY_FULL};
    battery = (flags[1] >> 5) == 1 ? LV_SYMBOL_CHARGE : levels[(percent + 12) / 25];
}

static lv_obj_t *label(int width, const lv_font_t *font, int lines) {
    lv_obj_t *obj = lv_label_create(lv_screen_active());
    lv_obj_set_style_text_font(obj, font, 0);
    lv_obj_set_style_text_align(obj, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_size(obj, width, lines * (font->line_height + 2));
    lv_label_set_long_mode(obj, LV_LABEL_LONG_MODE_DOTS);
    lv_label_set_text(obj, "");
    return obj;
}

static void text(lv_obj_t *obj, int y, const char *value, int color) {
    lv_obj_remove_flag(obj, LV_OBJ_FLAG_HIDDEN);
    lv_label_set_text(obj, value);
    lv_obj_set_style_text_color(obj, lv_color_hex(color), 0);
    lv_obj_align(obj, LV_ALIGN_TOP_MID, 0, y);
}

static lv_obj_t *dot(int width) {
    lv_obj_t *obj = lv_obj_create(lv_screen_active());
    lv_obj_remove_style_all(obj);
    lv_obj_set_style_radius(obj, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_opa(obj, LV_OPA_COVER, 0);
    lv_obj_set_size(obj, width, width);
    lv_obj_add_flag(obj, LV_OBJ_FLAG_HIDDEN);
    return obj;
}

static void illuminate(lv_obj_t *obj, int x, int y, int color) {
    lv_obj_set_style_bg_color(obj, lv_color_hex(color), 0);
    lv_obj_set_pos(obj, x, y);
    lv_obj_remove_flag(obj, LV_OBJ_FLAG_HIDDEN);
}

static void set_page(int next, int index) {
    if (screen == next && page == index) return;
    screen = next;
    page = index;
    model.picking = next == PICKER;
    dirty = true;
}

static void touch(int64_t now) {
    enum { HOLD_MS = 700 };
    static lv_point_t first;
    static int64_t started;
    static bool ignore;
    lv_indev_t *input = bsp_display_get_input_dev();
    bool pressed = lv_indev_get_state(input) == LV_INDEV_STATE_PRESSED;
    if (!pressed && !started) return;
    active = now;
    if (!started) {
        started = now;
        lv_indev_get_point(input, &first);
        ignore = dimmed || model.voice != READY || model.selecting;
        if (model.voice == STARTING || model.voice == RECORDING) model.cancel = true;
        return;
    }
    lv_point_t last;
    lv_indev_get_point(input, &last);
    int dx = last.x - first.x, dy = last.y - first.y;
    if (!ignore && screen == HOME && now - started >= HOLD_MS &&
        abs(dx) < 20 && abs(dy) < 20 && model.voice == READY) {
        if (model.online) select_companion(!view.snapshot.tuck);
        else {
            model.snapshot.tuck = !view.snapshot.tuck;
            model.version++;
        }
        ignore = true;
    }
    if (pressed) return;
    started = 0;
    if (ignore || model.voice != READY || model.selecting) return;
    Snapshot *snapshot = &view.snapshot;
    if (!view.paired && !*view.code && screen == HOME) {
        set_page(DETAIL, 0);
        return;
    }
    int next = navigate(screen, screen == PICKER ? page : snapshot->selected,
                        snapshot->count, dx, dy, last.y);
    if (next == MORE || next == PREVIOUS) {
        set_page(PICKER, page + (next == MORE ? ROWS : -ROWS));
    } else if (next >= 0) {
        if (model.online && model.version == view.version)
            select_session(snapshot->sessions[next].id);
        set_page(HOME, 0);
    } else {
        set_page(next, next == PICKER && screen == PICKER ? page : 0);
    }
}

static void refresh_model(int64_t now) {
    if (!xSemaphoreTake(model_lock, 0)) return;
    touch(now);
    if (view.version != model.version || view.paired != model.paired) {
        bool changed_session = view.snapshot.selected != model.snapshot.selected;
        bool update = changed_session || view.notice_until != model.notice_until ||
                      view.voice != model.voice || view.online != model.online ||
                      view.paired != model.paired || strcmp(view.code, model.code) ||
                      view.selecting != model.selecting || strcmp(view.transcript, model.transcript) ||
                      memcmp(&view.snapshot, &model.snapshot, sizeof(Snapshot));
        if (update) {
            dirty = true;
            active = now;
        }
        view = model;
        if (!view.online || view.voice != READY || page >= view.snapshot.count ||
            (changed_session && screen == DETAIL)) set_page(HOME, 0);
    }
    xSemaphoreGive(model_lock);
    if (view.voice != READY || *view.code) active = now;
}

static void power(int64_t now) {
    enum { SAMPLE_MS = 30000, DIM_USB_MS = 120000, DIM_BATTERY_MS = 20000,
           DARK_USB_MS = 300000, DARK_BATTERY_MS = 35000 };
    static int64_t sample;
    static int brightness = -1;
    if (now >= sample) {
        read_battery();
        sample = now + SAMPLE_MS;
        dirty = true;
    }
    int64_t elapsed = now - active;
    dimmed = elapsed >= (usb ? DIM_USB_MS : DIM_BATTERY_MS);
    blank = elapsed >= (usb ? DARK_USB_MS : DARK_BATTERY_MS);
    int target = blank ? 0 : dimmed ? 8 : 55;
    if (target == brightness) return;
    ESP_ERROR_CHECK(bsp_display_brightness_set(target));
    brightness = target;
    dirty = true;
}

static enum Pose expression(const Session *session) {
    if (dimmed) return SLEEP;
    if (view.voice == STARTING || view.voice == RECORDING) return LISTENING;
    if (view.voice != READY || view.selecting) return THINKING;
    if (view.paired && !view.online) return OFFLINE;
    return session ? session->pose : IDLE;
}

static const char *session_title(const Session *session, const lv_font_t *font, int width, char *out) {
    const char *name = session->name;
    const size_t suffix_length = sizeof(" · 000000") - 1;
    if (strlen(name) <= suffix_length) return name;
    const char *suffix = name + strlen(name) - suffix_length;
    if (strncmp(suffix, " · ", strlen(" · "))) return name;
    lv_point_t size;
    lv_text_get_size(&size, name, font, 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
    if (size.x <= width) return name;
    // Retain the host identifier even when the title needs an ellipsis.
    snprintf(out, sizeof session->name, "%s  %.*s", suffix + strlen(" · "), (int)(suffix - name), name);
    return out;
}

static void picker(int accent) {
    text(title, 67, "Sessions", WHITE);
    char context[80];
    for (int i = 0; i < ROWS && page + i < view.snapshot.count; i++) {
        Session *session = &view.snapshot.sessions[page + i];
        bool chosen = page + i == view.snapshot.selected;
        int y = ROW_TOP + ROW_HEIGHT * i;
        char name[sizeof session->name];
        text(rows[i], y + 12, session_title(session, &lv_font_montserrat_22, 270, name), chosen ? accent : WHITE);
        snprintf(context, sizeof(context), "%s  /  %s", session->project, session->agent);
        text(projects[i], y + 43, context, MUTED);
        int color = session->pose == WAITING ? AMBER : session->pose == ERROR ? CORAL : MUTED;
        illuminate(dots[i], 77, y + 34, chosen ? accent : color);
    }
    snprintf(context, sizeof(context), "%d  /  %d", page / ROWS + 1, (view.snapshot.count + ROWS - 1) / ROWS);
    text(subtitle, 382, view.snapshot.count > ROWS ? context : LV_SYMBOL_DOWN, MUTED);
}

static void captions(const Session *session, int accent, bool has_notice, bool has_transcript) {
    char context[80] = "";
    char name[sizeof session->name];
    if (session) snprintf(context, sizeof(context), "%s  /  %s", session->project, session->agent);
    if (screen == DETAIL) {
        if (!view.paired) {
            text(title, 111, "Pair via Bluetooth", WHITE);
            text(detail, 188, "Open Prompty on your Mac. Enter the code shown here when your Mac asks.", MUTED);
            return;
        }
        if (!session) return;
        text(title, 87, session_title(session, &lv_font_montserrat_26, 326, name), WHITE);
        text(subtitle, 124, context, MUTED);
        text(detail, 167, session->detail, session->approval ? AMBER : WHITE);
        text(indicator, 350, session->approval ? "Review on computer" :
             session->can_talk && view.mic_ready ? "Hold BOOT to reply" : "View only", accent);
        return;
    }
    if (pose == LISTENING) {
        if (!has_transcript) text(subtitle, 396, "Listening", WHITE);
        illuminate(light, has_transcript ? 91 : 163, has_transcript ? 398 : 402, CORAL);
        return;
    }
    int color = pose == ERROR ? CORAL : pose == WAITING ? AMBER : pose == IDLE ? WHITE : accent;
    const char *heading, *caption = context;
    if (view.voice != READY) {
        heading = view.voice == SENDING ? "Sending" : "Transcribing";
    } else if (*view.code) {
        heading = view.code;
        caption = view.paired ? "Compare on your Mac" : "Enter on your Mac";
    } else if (!view.paired) {
        heading = "Pair via Bluetooth";
        caption = "Tap for setup";
    } else if (has_notice) {
        heading = view.notice;
    } else if (!view.online) {
        heading = "Reconnecting";
        caption = "Waiting for your Mac";
    } else if (view.selecting) {
        heading = "Switching";
    } else if (!session) {
        heading = view.snapshot.count ? "Choose a session" : "No sessions";
        caption = view.snapshot.count ? "Swipe up" : view.snapshot.message;
    } else {
        heading = session_title(session, &lv_font_montserrat_26, 326, name);
        if (session->approval) caption = "Review on your Mac";
        if (pose == WAITING || pose == ERROR) {
            text(punctuation, view.snapshot.tuck ? 67 : 104, pose == WAITING ? "?" : "!", color);
            if (!view.snapshot.tuck) lv_obj_set_x(punctuation, -114);
        }
    }
    text(title, 353, heading, color);
    if (!has_transcript) text(subtitle, 391, caption, MUTED);
}

static void layout(const Session *session, int accent, bool has_notice, int64_t now) {
    lv_obj_t *root = lv_screen_active();
    for (uint32_t i = 0; i < lv_obj_get_child_count(root); i++) {
        lv_obj_add_flag(lv_obj_get_child(root, i), LV_OBJ_FLAG_HIDDEN);
    }
    const int short_limit = 19;
    short_notice = has_notice && view.voice == READY && strlen(view.notice) <= short_limit && screen == HOME;
    bool has_transcript = *view.transcript && !dimmed && screen == HOME && (view.voice != READY || short_notice);
    transcript_show(has_transcript ? view.transcript : "", view.voice == SENDING || short_notice, now);
    if (dimmed) {
        lv_obj_remove_flag(canvas, LV_OBJ_FLAG_HIDDEN);
        return;
    }
    char icons[32];
    snprintf(icons, sizeof(icons), "%s     %s", LV_SYMBOL_BLUETOOTH, battery);
    text(status, 32, icons, view.online || !view.paired ? MUTED : AMBER);
    if (screen == PICKER) {
        picker(accent);
        return;
    }
    if (has_notice && view.voice == READY && strlen(view.notice) > short_limit) {
        char name[sizeof session->name];
        if (session) text(title, 110, session_title(session, &lv_font_montserrat_26, 326, name), WHITE);
        text(detail, 180, view.notice, MUTED);
        return;
    }
    if (screen == HOME) {
        lv_obj_remove_flag(canvas, LV_OBJ_FLAG_HIDDEN);
        for (int i = 0; i < view.snapshot.count; i++) {
            if (i != view.snapshot.selected && view.snapshot.sessions[i].pose == WAITING) {
                illuminate(dots[0], 434, 228, AMBER);
                break;
            }
        }
    }
    captions(session, accent, has_notice, has_transcript);
}

static void animate(int64_t now, int accent) {
    static int64_t blink_at = 3000;
    static int last = -1;
    int64_t elapsed = now - changed;
    if (now - blink_at > 180 || (pose == WORKING && elapsed == 0)) {
        blink_at = now + 2300 + esp_random() % 3700;
        if (pose == WORKING) blink_at = changed + typing_pause_ms(blink_at - changed);
    }
    int64_t blink_age = now - blink_at;
    int blink = blink_age < 0 ? 0 : blink_age > 50 && blink_age < 110 ? 2 : 1;
    int frame = sprite_index(pose, elapsed, view.level, blink) + (view.snapshot.tuck ? SPRITES : 0);
    if (last != frame) {
        extern const uint32_t offsets[] asm("_binary_companions_bin_start");
        const uint16_t *palette = (const uint16_t *)((const uint8_t *)offsets + offsets[frame]);
        const uint16_t *run = palette + 256;
        uint16_t *out = pixels;
        while (out < pixels + WIDTH * HEIGHT) {
            int length = *run >> 8;
            uint16_t color = palette[*run++ & 255];
            while (length--) *out++ = color;
        }
        lv_obj_invalidate(canvas);
        last = frame;
    }
    float seconds = elapsed / 1000.f;
    int drift = pose == LISTENING || pose == WORKING ? 0 : pose == SLEEP ? 1 : 3;
    int lift = elapsed < 350 ? roundf(8 * expf(-seconds * 11) * cosf(seconds * 19)) : 0;
    lv_obj_set_y(canvas, 60 + lift + (int)roundf(drift * sinf(seconds * 1.86f)));
    if (pose == LISTENING) {
        for (int i = 0; i < METER; i++) {
            int x = i - METER / 2;
            int amplitude = 2 + view.level * .01f * (15 + 11 * cosf(x * 2 + seconds * 13)) *
                            (1 - abs(x) / 14.f);
            lv_obj_set_height(bars[i], 2 * amplitude);
            illuminate(bars[i], 231 + 8 * x, 365 - amplitude, accent);
        }
    }
}

static void tick(lv_timer_t *timer) {
    int64_t now = now_ms();
    refresh_model(now);
    power(now);
    if (blank) return;
    Session *session = view.snapshot.selected < 0 ? NULL : &view.snapshot.sessions[view.snapshot.selected];
    enum Pose next = expression(session);
    static bool showing_notice;
    bool has_notice = view.notice_until > now;
    if (pose != next) {
        changed = now;
        pose = next;
        dirty = true;
    }
    int accent = view.snapshot.tuck ? AMBER : MINT;
    if (dirty || showing_notice != has_notice) {
        layout(session, accent, has_notice, now);
        showing_notice = has_notice;
        dirty = false;
    }
    transcript_tick(now);
    if (!lv_obj_has_flag(canvas, LV_OBJ_FLAG_HIDDEN)) animate(now, accent);
}

void start_screen(void) {
    lv_display_t *display = bsp_display_start();
    ESP_ERROR_CHECK(display ? ESP_OK : ESP_FAIL);
    ESP_ERROR_CHECK(esp_lv_adapter_lock(-1));
    // The BSP's 50-line PSRAM strips need a 46,600-byte DMA allocation on every flush.
    enum { STRIP_LINES = 12 };
    static DMA_ATTR uint16_t strips[2][BSP_LCD_H_RES * STRIP_LINES];
    lv_display_set_buffers(display, strips[0], strips[1], sizeof strips[0], LV_DISPLAY_RENDER_MODE_PARTIAL);
    i2c_device_config_t config = {
        .device_address = 0x34,
        .dev_addr_length = I2C_ADDR_BIT_LEN_7,
        .scl_speed_hz = CONFIG_BSP_I2C_CLK_SPEED_HZ,
    };
    ESP_ERROR_CHECK(i2c_master_bus_add_device(bsp_i2c_get_handle(), &config, &axp));
    pixels = heap_caps_malloc(WIDTH * HEIGHT * sizeof(*pixels), MALLOC_CAP_SPIRAM);
    ESP_ERROR_CHECK(pixels ? ESP_OK : ESP_ERR_NO_MEM);
    lv_obj_t *root = lv_screen_active();
    lv_obj_set_style_bg_color(root, lv_color_hex(0), 0);
    lv_obj_remove_flag(root, LV_OBJ_FLAG_SCROLLABLE);
    canvas = lv_canvas_create(root);
    lv_canvas_set_buffer(canvas, pixels, WIDTH, HEIGHT, LV_COLOR_FORMAT_RGB565);
    lv_obj_set_pos(canvas, (BSP_LCD_H_RES - WIDTH) / 2, 60);
    status = label(180, &lv_font_montserrat_18, 1);
    title = label(326, &lv_font_montserrat_26, 1);
    subtitle = label(260, &lv_font_montserrat_18, 1);
    transcript_init(root);
    detail = label(356, &lv_font_montserrat_22, 6);
    indicator = label(320, &lv_font_montserrat_22, 1);
    punctuation = label(34, &lv_font_montserrat_26, 1);
    light = dot(12);
    for (int i = 0; i < ROWS; i++) {
        rows[i] = label(270, &lv_font_montserrat_22, 1);
        projects[i] = label(270, &lv_font_montserrat_18, 1);
        dots[i] = dot(10);
    }
    for (int i = 0; i < METER; i++) bars[i] = dot(4);
    active = changed = now_ms();
    view.snapshot.selected = -1;
    lv_display_add_event_cb(display, refreshed, LV_EVENT_REFR_READY, NULL);
    tick(NULL);
    ESP_ERROR_CHECK(lv_timer_create(tick, CONFIG_LV_DEF_REFR_PERIOD, NULL) ? ESP_OK : ESP_ERR_NO_MEM);
    esp_lv_adapter_unlock();
    ESP_LOGI("prompty", "Display ready. Touch %s. Power %s. Battery %s",
             bsp_display_get_input_dev() ? "ready" : "missing",
             usb ? "USB" : "battery", battery);
}
