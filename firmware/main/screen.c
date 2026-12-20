#include <stdio.h>
#include <math.h>
#include <string.h>
#include "bsp/esp-bsp.h"
#include "bsp/display.h"
#include "esp_random.h"
#include "esp_log.h"
#include "driver/gpio.h"
#include "panel.h"
#include "button_guides.h"
#include "menu_art.h"
#include "menu_view.h"
#include "nvs.h"
#include "prompty.h"
#include "transcript.h"

#if PROMPTY_DISPLAY_PROFILE
#include <inttypes.h>
#include "esp_timer.h"

static struct {
    int64_t started_us, refresh_start_us;
    uint32_t refreshes, strips, pixels, redraws, refresh_us, refresh_max_us;
    uint32_t ticks, skipped, timeouts, over_budget, max_us, direct, direct_pixels;
    uint32_t updates, transition_ticks, transition_updates, listening_ticks, listening_updates, previews;
    bool submitted;
} profile;

static void profile_display(lv_event_t *event) {
    switch (lv_event_get_code(event)) {
        case LV_EVENT_REFR_START:
            profile.refresh_start_us = esp_timer_get_time();
            profile.submitted = false;
            break;
        case LV_EVENT_FLUSH_START: {
            const lv_area_t *area = lv_event_get_param(event);
            profile.pixels += lv_area_get_size(area);
            profile.strips++;
            profile.submitted = true;
            break;
        }
        case LV_EVENT_REFR_READY:
            if (profile.submitted) {
                uint32_t duration_us = esp_timer_get_time() - profile.refresh_start_us;
                profile.refreshes++;
                profile.refresh_us += duration_us;
                if (duration_us > profile.refresh_max_us) profile.refresh_max_us = duration_us;
            }
            break;
        default:
            break;
    }
}

static void profile_report(int64_t now_ms) {
    enum { REPORT_INTERVAL_MS = 5000 };
    int64_t now_us = now_ms * 1000;
    int64_t window_ms = (now_us - profile.started_us) / 1000;
    if (window_ms < REPORT_INTERVAL_MS) return;
    ESP_LOGI("display_profile", "window_ms=%" PRId64 " refreshes=%" PRIu32 " strips=%" PRIu32
             " pixels=%" PRIu32 " sprite_redraws=%" PRIu32 " refresh_mean_us=%" PRIu32
             " refresh_max_us=%" PRIu32 " ticks=%" PRIu32 " skipped=%" PRIu32 " timeouts=%" PRIu32
             " over_budget=%" PRIu32 " max_us=%" PRIu32 " direct=%" PRIu32 " direct_pixels=%" PRIu32
             " updates=%" PRIu32 " transition_ticks=%" PRIu32 " transition_updates=%" PRIu32
             " listening_ticks=%" PRIu32 " listening_updates=%" PRIu32 " previews=%" PRIu32,
             window_ms, profile.refreshes, profile.strips, profile.pixels, profile.redraws,
             profile.refreshes ? profile.refresh_us / profile.refreshes : 0, profile.refresh_max_us,
             profile.ticks, profile.skipped, profile.timeouts, profile.over_budget, profile.max_us,
             profile.direct, profile.direct_pixels, profile.updates, profile.transition_ticks, profile.transition_updates,
             profile.listening_ticks, profile.listening_updates, profile.previews);
    memset(&profile, 0, sizeof profile);
    profile.started_us = now_us;
}
#endif

enum { METER_BARS = 25, METER_PITCH = 8, METER_BAR_WIDTH = 4,
       METER_X = 231 - METER_PITCH * (METER_BARS / 2), METER_Y = 365,
       METER_BASE = 2, METER_SWING = 15, METER_RIPPLE = 11,
       METER_HALF_HEIGHT = METER_BASE + METER_SWING + METER_RIPPLE };
static lv_obj_t *home, *canvas, *meter, *title, *subtitle, *detail, *status, *punctuation, *light, *attention;
static lv_obj_t *power_guide, *voice_guide;
static uint8_t meter_amplitudes[METER_BARS];
static int meter_accent;
static uint16_t *pixels;
static const uint32_t *sprites;
static i2c_master_dev_handle_t axp;
static int64_t power_pressed_at;
static const char *battery = "";
static char battery_text[8] = "?";
static bool usb, dimmed, blank, dirty = true, transcript_dirty;
static int page, screen = HOME;
static int64_t active, pose_ticks, blink_at;
static int64_t tap_tick = -1;
static bool tap_right;
static PoseTransition motion;
static int start_y;
static Model view;

static void read_battery(void) {
    enum { STATUS = 0x00, GAUGE = 0xa4, PRESENT = 1 << 3, VBUS = 1 << 5 };
    uint8_t reg = STATUS, flags[2], percent;
    battery = "?";
    strcpy(battery_text, "?");
    if (i2c_master_transmit_receive(axp, &reg, 1, flags, 2, 50) != ESP_OK) return;
    usb = flags[0] & VBUS;
    if (!(flags[0] & PRESENT)) {
        battery = "";
        strcpy(battery_text, "USB");
        return;
    }
    reg = GAUGE;
    if (i2c_master_transmit_receive(axp, &reg, 1, &percent, 1, 50) != ESP_OK || percent > 100) return;
    snprintf(battery_text, sizeof battery_text, "%u%%", percent);
    const char *levels[] = {LV_SYMBOL_BATTERY_EMPTY, LV_SYMBOL_BATTERY_1, LV_SYMBOL_BATTERY_2,
                            LV_SYMBOL_BATTERY_3, LV_SYMBOL_BATTERY_FULL};
    battery = (flags[1] >> 5) == 1 ? LV_SYMBOL_CHARGE : levels[(percent + 12) / 25];
}

static lv_obj_t *label(int width, const lv_font_t *font, int lines) {
    lv_obj_t *obj = lv_label_create(home);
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
    lv_obj_t *obj = lv_obj_create(home);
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

static void draw_meter(lv_event_t *event) {
    lv_layer_t *layer = lv_event_get_layer(event);
    lv_draw_rect_dsc_t bar;
    lv_draw_rect_dsc_init(&bar);
    bar.radius = LV_RADIUS_CIRCLE;
    bar.bg_color = lv_color_hex(meter_accent);
    bar.bg_opa = LV_OPA_COVER;
    for (int i = 0; i < METER_BARS; i++) {
        int left = METER_X + i * METER_PITCH;
        int amplitude = meter_amplitudes[i];
        lv_area_t area = {left, METER_Y - amplitude, left + METER_BAR_WIDTH - 1, METER_Y + amplitude - 1};
        lv_draw_rect(layer, &bar, &area);
    }
}

static void animate_meter(float seconds, int accent) {
    bool redraw = meter_accent != accent;
    meter_accent = accent;
    for (int i = 0; i < METER_BARS; i++) {
        int x = i - METER_BARS / 2;
        int amplitude = METER_BASE + view.level * .01f *
                        (METER_SWING + METER_RIPPLE * cosf(x * 2 + seconds * 13)) *
                        (1 - abs(x) / 14.f);
        if (meter_amplitudes[i] == amplitude) continue;
        meter_amplitudes[i] = amplitude;
        redraw = true;
    }
    if (redraw) lv_obj_invalidate(meter);
}

static int offset, slide_from, slide_duration_ms;
static int64_t settle_started;
static int64_t sleep_started;
static bool save_brightness;
enum { DEFAULT_BRIGHTNESS = 55 };
static int brightness = DEFAULT_BRIGHTNESS;

static void show_home(void) {
    screen = HOME;
    page = offset = 0;
    settle_started = 0;
    dirty = true;
}

static void choose_companion(bool tuck) {
    if (model.online) select_companion(tuck);
    else {
        model.snapshot.tuck = tuck;
        model.version++;
    }
}

static void settle(int destination, int index, int64_t now) {
    int target = menu_offset(destination, index);
    slide_duration_ms = settle_duration_ms(menu_offset(screen, page), target);
    dirty |= screen == SETUP || destination == SETUP;
    screen = destination;
    page = index;
    slide_from = offset;
    settle_started = offset == target ? 0 : now;
}

static void touch(int64_t now) {
    enum { HOLD_MS = 700 };
    static Gesture gesture;
    static int64_t started;
    static bool ignore;
    static int origin;
    static char row_id[HANDLE_SIZE];
    lv_indev_t *input = panel_input();
    bool pressed = lv_indev_get_state(input) == LV_INDEV_STATE_PRESSED;
    if (!pressed && !started) return;
    active = now;
    lv_point_t point;
    lv_indev_get_point(input, &point);
    Snapshot *snapshot = &view.snapshot;
    if (!started) {
        started = now;
        origin = screen;
        gesture = (Gesture){.x = point.x, .y = point.y};
        ignore = dimmed || settle_started || model.voice != READY || model.selecting || *model.code;
        sleep_started = 0;
        if (screen == PICKER) {
            row_id[0] = 0;
            int row = tap_target(screen, page, snapshot->count, point.x, point.y);
            if (row >= 0) memcpy(row_id, snapshot->sessions[row].id, sizeof row_id);
        }
        return;
    }
    int64_t held = now - started;
    if (!pressed) started = 0;
    if (ignore || screen != origin || model.voice != READY || model.selecting || *model.code) return;
    update_gesture(&gesture, point.x, point.y);
    if (!gesture.moved && screen == HOME && held >= HOLD_MS) {
        choose_companion(!snapshot->tuck);
        ignore = true;
        return;
    }
    if (screen == SETTINGS && adjusts_brightness(gesture, pressed)) {
        brightness = brightness_at(point.x);
        save_brightness = !pressed;
        return;
    }
    int count = view.online ? snapshot->count : 0;
    if (pressed) {
        if (view.paired) offset = drag_offset(screen, page, count, gesture);
        return;
    }

    int next = navigate(screen, page, count, gesture);
    if (next == TAP) {
        if (!view.paired) {
            settle(SETUP, 0, now);
            return;
        }
        tap_right = point.x >= MENU_SIZE / 2;
        tap_tick = pose_ticks;
        if (motion.pose == IDLE) blink_at = 0;
    } else if (next == CHOOSE_PIP || next == CHOOSE_TUCK) {
        choose_companion(next == CHOOSE_TUCK);
    } else if (next == MORE || next == PREVIOUS) {
        settle(PICKER, page + (next == MORE ? ROWS : -ROWS), now);
    } else if (next >= 0) {
        if (model.online && model.version == view.version && !strcmp(row_id, snapshot->sessions[next].id)) {
            select_session(row_id);
            settle(HOME, 0, now);
        }
    } else if (view.paired || screen == SETUP) {
        settle(next, next == PICKER && screen == PICKER ? page : 0, now);
    }
}

enum { AXP_IRQ_ENABLE1 = 0x41, AXP_IRQ_STATUS1 = 0x49, POWER_EDGES = POWER_DOWN | POWER_UP,
       KEY_TIMEOUT_MS = 5 };

static esp_err_t write_key_register(uint8_t reg, uint8_t value) {
    const uint8_t command[] = {reg, value};
    return i2c_master_transmit(axp, command, sizeof command, KEY_TIMEOUT_MS);
}

static uint8_t sample_power_key(int64_t now) {
    enum { SAMPLE_MS = 25, ERROR_DELAY_MS = 1000 };
    static int64_t next_sample;
    static bool ready;
    if (now < next_sample) return 0;
    next_sample = now + SAMPLE_MS;

    uint8_t reg = ready ? AXP_IRQ_STATUS1 : AXP_IRQ_ENABLE1;
    uint8_t value = 0;
    esp_err_t err = i2c_master_transmit_receive(axp, &reg, 1, &value, 1, KEY_TIMEOUT_MS);
    // Preserve other IRQs and clear both stale edges on startup or after a bus fault.
    if (err == ESP_OK && !ready) err = write_key_register(AXP_IRQ_ENABLE1, value | POWER_EDGES);
    uint8_t edges = ready ? value & POWER_EDGES : POWER_EDGES;
    if (err == ESP_OK && edges) err = write_key_register(AXP_IRQ_STATUS1, edges);
    if (err != ESP_OK) {
        ESP_LOGW("prompty", "Power key unavailable: %s", esp_err_to_name(err));
        ready = false;
        next_sample = now + ERROR_DELAY_MS;
        power_pressed_at = 0;
        dirty = true;
        return 0;
    }
    if (ready) return edges;
    ready = true;
    return 0;
}

static void refresh_model(int64_t now) {
    static uint8_t pending_edges;
    if (!pending_edges) pending_edges = sample_power_key(now);
    if (!xSemaphoreTake(model_lock, 0)) return;
    if (settle_started) {
        int target = menu_offset(screen, page);
        offset = ease_out(slide_from, target, now - settle_started, slide_duration_ms);
        if (offset == target) settle_started = 0;
    }
    if (model.screen == SHOW_HOME) show_home();
    touch(now);
    bool held = power_pressed_at != 0;
    if (power_click(&power_pressed_at, pending_edges, model.voice == READY, now)) {
        active = now;
        sleep_started = dimmed ? 0 : now;
        show_home();
    }
    pending_edges = 0;
    dirty |= held != (power_pressed_at != 0);
    if (view.version != model.version || view.paired != model.paired) {
        bool preview_changed = strcmp(view.transcript, model.transcript);
#if PROMPTY_DISPLAY_PROFILE
        if (preview_changed && model.voice == RECORDING && *model.transcript) profile.previews++;
#endif
        bool update = view.notice_until != model.notice_until ||
                      view.voice != model.voice || view.online != model.online ||
                      view.paired != model.paired || strcmp(view.code, model.code) ||
                      view.selecting != model.selecting ||
                      memcmp(&view.snapshot, &model.snapshot, sizeof(Snapshot));
        dirty |= update;
        transcript_dirty |= preview_changed;
        if (update || preview_changed) active = now;
        if (view.snapshot.tuck != model.snapshot.tuck || view.snapshot.selected != model.snapshot.selected)
            tap_tick = -1;
        view = model;
        bool setup_done = screen == SETUP && (view.paired || *view.code);
        bool picker_empty = (offset < 0 || screen == PICKER) && (!view.online || page >= view.snapshot.count);
        bool interrupted = screen != SETUP && (!view.paired || *view.code || view.voice != READY);
        if (setup_done || picker_empty || (interrupted && (screen != HOME || offset))) show_home();
        // A bonded reconnect also exchanges a code, but only enrollment needs the display.
        if (*view.code && !view.paired) sleep_started = 0;
    }
    model.screen = sleep_started ? ASLEEP : offset || screen != HOME ? IN_MENU : ON_HOME;
    xSemaphoreGive(model_lock);
    if (view.voice != READY || *view.code || (power_pressed_at && !dimmed)) active = now;
}

static void load_brightness(void) {
    nvs_handle_t storage;
    esp_err_t result = nvs_open("display", NVS_READONLY, &storage);
    if (result == ESP_OK) {
        uint8_t level;
        result = nvs_get_u8(storage, "brightness", &level);
        nvs_close(storage);
        if (result == ESP_OK && level >= MIN_BRIGHTNESS && level <= MAX_BRIGHTNESS) brightness = level;
    }
    if (result != ESP_OK && result != ESP_ERR_NVS_NOT_FOUND)
        ESP_LOGW("prompty", "Brightness read failed: %s", esp_err_to_name(result));
}

static void store_brightness(void) {
    nvs_handle_t storage;
    esp_err_t result = nvs_open("display", NVS_READWRITE, &storage);
    if (result == ESP_OK) {
        result = nvs_set_u8(storage, "brightness", brightness);
        if (result == ESP_OK) result = nvs_commit(storage);
        nvs_close(storage);
    }
    if (result != ESP_OK) ESP_LOGW("prompty", "Brightness save failed: %s", esp_err_to_name(result));
}

static int sleep_brightness(int64_t now) {
    enum { FADE_MS = 250 };
    int64_t fade = now - sleep_started - transition_ms[SLEEP];
    if (fade <= 0) return brightness;
    if (fade >= FADE_MS) return 0;
    return brightness * (FADE_MS - fade) / FADE_MS;
}

static void power(int64_t now) {
    enum { DIM_BRIGHTNESS = 8, SAMPLE_MS = 30000, DIM_USB_MS = 120000, DIM_BATTERY_MS = 20000,
           DARK_USB_MS = 300000, DARK_BATTERY_MS = 35000 };
    static int64_t sample, wake_started;
    static int applied = -1, wake_from;
    if (save_brightness) {
        save_brightness = false;
        store_brightness();
    }
    if (now >= sample) {
        const char *previous = battery;
        read_battery();
        sample = now + SAMPLE_MS;
        dirty |= strcmp(previous, battery) != 0 || offset > 0;
    }
    int64_t elapsed = now - active;
    bool dim = sleep_started || elapsed >= (usb ? DIM_USB_MS : DIM_BATTERY_MS);
    if (dimmed && !dim) {
        wake_started = now;
        wake_from = applied;
    }
    dirty |= dimmed != dim;
    dimmed = dim;
    bool dark = elapsed >= (usb ? DARK_USB_MS : DARK_BATTERY_MS);
    int target = dark ? 0 : dimmed ? DIM_BRIGHTNESS : brightness;
    if (sleep_started) target = sleep_brightness(now);
    if (wake_started && now - wake_started < transition_ms[IDLE])
        target = ease_out(wake_from, target, now - wake_started, transition_ms[IDLE]);
    if (power_pressed_at && target < DIM_BRIGHTNESS) target = DIM_BRIGHTNESS;
    blank = dimmed && target == 0;
    if (target == applied) return;
    ESP_ERROR_CHECK(bsp_display_brightness_set(target));
    applied = target;
}

static enum Pose expression(const Session *session) {
    if (dimmed) return SLEEP;
    if (view.voice == STARTING || view.voice == RECORDING) return LISTENING;
    if (view.voice != READY || view.selecting) return THINKING;
    if (view.paired && !view.online) return OFFLINE;
    return session ? session->pose : IDLE;
}

static void captions(const Session *session, int accent, bool has_notice, bool has_transcript) {
    enum Pose pose = motion.pose;
    char context[80] = "";
    char name[sizeof session->name + 1];
    if (session && view.voice == READY && !has_notice)
        snprintf(context, sizeof(context), "%s  /  %s", session->project, session->agent);
    if (screen == SETUP) {
        text(title, 111, "Pair via Bluetooth", WHITE);
        text(detail, 188, "Open Prompty on your Mac. Enter the code shown here when your Mac asks.", MUTED);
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
        heading = has_notice ? view.notice : view.voice == SENDING ? "Sending" : "Transcribing";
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
        bool question = pose == WAITING && !session->approval && !strcmp(session->agent, "Codex");
        if (question || pose == ERROR) {
            text(punctuation, view.snapshot.tuck ? 67 : 104, question ? "?" : "!", color);
            if (!view.snapshot.tuck) lv_obj_set_x(punctuation, -114);
        }
    }
    text(title, 353, heading, color);
    if (!has_transcript) text(subtitle, 391, caption, MUTED);
}

enum { SHORT_NOTICE_LIMIT = 19, STATUS_WIDTH = 180 };

static void show_guide(lv_obj_t *image, const ButtonGuide *guide) {
    lv_image_set_src(image, &guide->image);
    lv_obj_set_pos(image, guide->x, guide->y);
    lv_obj_remove_flag(image, LV_OBJ_FLAG_HIDDEN);
}

static void layout(const Session *session, int accent, bool has_notice, bool has_transcript) {
    bool show_notice_detail = has_notice && view.voice == READY && strlen(view.notice) > SHORT_NOTICE_LIMIT;
    bool show_companion = dimmed || (screen != SETUP && !show_notice_detail);
    if (show_companion) lv_obj_remove_flag(canvas, LV_OBJ_FLAG_HIDDEN);
    else lv_obj_add_flag(canvas, LV_OBJ_FLAG_HIDDEN);
    if (show_companion && motion.pose == LISTENING) lv_obj_remove_flag(meter, LV_OBJ_FLAG_HIDDEN);
    else lv_obj_add_flag(meter, LV_OBJ_FLAG_HIDDEN);

    for (uint32_t i = 0; i < lv_obj_get_child_count(home); i++) {
        lv_obj_t *child = lv_obj_get_child(home, i);
        if (child != canvas && child != meter) lv_obj_add_flag(child, LV_OBJ_FLAG_HIDDEN);
    }
    bool show_power = power_pressed_at || sleep_started;
    if (screen == HOME && !offset && !*view.code && view.paired && (!dimmed || show_power)) {
        enum ButtonGuideMode mode = show_power ? GUIDE_POWER :
                                    motion.pose == LISTENING ? GUIDE_RECORDING : GUIDE_REST;
        show_guide(power_guide, &button_guides[mode][0]);
        show_guide(voice_guide, &button_guides[mode][1]);
    }
    if (dimmed) return;
    if (motion.pose == LISTENING) {
        char name[sizeof session->name + 1];
        text(status, 32, session_title(session, &lv_font_montserrat_18, STATUS_WIDTH, name), WHITE);
    } else {
        char icons[32];
        snprintf(icons, sizeof(icons), "%s     %s", LV_SYMBOL_BLUETOOTH, battery);
        text(status, 32, icons, view.online || !view.paired ? MUTED : AMBER);
    }
    if (show_notice_detail) {
        char name[sizeof session->name + 1];
        if (session) text(title, 110, session_title(session, &lv_font_montserrat_26, 326, name), WHITE);
        text(detail, 180, view.notice, MUTED);
        return;
    }
    if (screen != SETUP) {
        for (int i = 0; i < view.snapshot.count; i++) {
            if (i != view.snapshot.selected && view.snapshot.sessions[i].pose == WAITING) {
                illuminate(attention, 434, 228, AMBER);
                break;
            }
        }
    }
    captions(session, accent, has_notice, has_transcript);
}

static void show_frame(int frame, int y) {
    static int last = -1;
    int old_y = lv_obj_get_y(canvas);
    if (last == frame && old_y == y) return;
    SpriteDamage damage = sprite_draw(sprites, last, frame, pixels);
    if (offset || lv_obj_get_y(home)) {
        lv_obj_set_y(canvas, y);
        lv_obj_invalidate(canvas);
        last = frame;
        return;
    }
    if (last >= 0 && (old_y != y || damage.count < 0) &&
        (old_y == y || lv_timer_get_paused(lv_display_get_refr_timer(lv_obj_get_display(canvas))))) {
        damage.count = 1;
        damage.rects[0] = panel_move(canvas, y, sprite_bounds(sprites, last), sprite_bounds(sprites, frame));
    } else if (old_y != y) {
        lv_obj_set_y(canvas, y);
        damage.count = -1;
    }
    last = frame;
    if (!damage.count) return;
#if PROMPTY_DISPLAY_PROFILE
    profile.redraws++;
#endif
    if (damage.count < 0) {
        lv_obj_invalidate(canvas);
        return;
    }
    uint32_t sent = panel_blit(canvas, &damage);
#if PROMPTY_DISPLAY_PROFILE
    if (sent) profile.direct++;
    profile.direct_pixels += sent;
#else
    (void)sent;
#endif
}

static int64_t pose_elapsed_ms(void) {
    // Sample once per panel pulse. Round up so 16.67 ms selects frame 1, not frame 0.
    return (pose_ticks * 1000 + PANEL_HZ - 1) / PANEL_HZ;
}

static void animate(int accent) {
    enum Pose pose = motion.pose;
    int64_t elapsed = pose_elapsed_ms();
    int64_t age = elapsed - motion.duration_ms;
    if (age >= 0 && (!blink_at || age >= blink_at + BLINK_MS)) {
        blink_at = age + 2300 + esp_random() % 3700;
        if (pose == WORKING) blink_at = typing_pause_ms(blink_at);
    }
    int blink = blink_phase(age - blink_at);
    int64_t tap_ms = tap_tick < 0 ? -1 : (pose_ticks - tap_tick) * 1000 / PANEL_HZ;
    int frame = pose == IDLE && tap_ms >= 0 && age >= 0 ? idle_after_tap(tap_ms, tap_right, view.snapshot.tuck, blink)
                                                        : pose_frame(motion, elapsed, view.level, blink);
    int drift = pose == LISTENING || pose == WORKING ? 0 : pose == SLEEP ? 1 : 3;
    int y = SPRITE_Y + (int)roundf(age < 0 ? start_y * (float)-age / motion.duration_ms
                                          : drift * sinf(age / 1000.f * 1.86f));
    if (tap_ms >= 0 && tap_ms < 400) {
        float t = tap_ms / 1000.f;
        y += roundf((pose == IDLE ? 12 : 6) * sinf(27 * t) * expf(-9 * t));
    }
    show_frame(frame + (view.snapshot.tuck ? SPRITES : 0), y);
    if (pose == LISTENING) animate_meter(elapsed / 1000.f, accent);
}

static void invalidate_home_content(void) {
    for (uint32_t i = 0; i < lv_obj_get_child_count(home); i++)
        lv_obj_invalidate(lv_obj_get_child(home, i));
}

static void move_home(int y) {
    int previous = lv_obj_get_y(home);
    if (previous == y) return;
    if (!previous || !y) dirty = true;
    // Moving the transparent parent would repaint every pixel, including the empty margins.
    lv_display_t *display = lv_obj_get_display(home);
    invalidate_home_content();
    lv_display_enable_invalidation(display, false);
    lv_obj_set_y(home, y);
    lv_obj_update_layout(home);
    lv_display_enable_invalidation(display, true);
    invalidate_home_content();
}

static void tick(uint32_t pulses) {
    int64_t now = now_ms();
    refresh_model(now);
    power(now);
    if (blank && motion.pose == SLEEP && pose_elapsed_ms() >= motion.duration_ms) return;
    Session *session = view.snapshot.selected < 0 ? NULL : &view.snapshot.sessions[view.snapshot.selected];
    enum Pose next = expression(session);
    static bool showing_notice, showing_transcript;
    bool has_notice = view.notice_until > now;
    if (motion.pose != next || blank) {
        motion = blank ? pose_still(SLEEP) : pose_change(motion, next, pose_elapsed_ms());
        start_y = lv_obj_get_y(canvas) - SPRITE_Y;
        pose_ticks = 0;
        tap_tick = -1;
        blink_at = 0;
        dirty = true;
    } else {
        pose_ticks += pulses;
    }
    int accent = view.snapshot.tuck ? AMBER : MINT;
    int translation = dimmed ? 0 : offset;
    bool revealing = abs(lv_obj_get_y(home)) >= MENU_SIZE;
    move_home(translation);
    menu_view_show(translation, &view.snapshot, view.online, battery_text, brightness, dirty);
    if (abs(translation) >= MENU_SIZE) {
        dirty = false;
        return;
    }
    bool short_notice = has_notice && view.voice == READY && strlen(view.notice) <= SHORT_NOTICE_LIMIT && screen == HOME;
    bool has_transcript = *view.transcript && !dimmed && screen == HOME && (view.voice != READY || short_notice);
    if (dirty || revealing || showing_notice != has_notice || showing_transcript != has_transcript) {
        layout(session, accent, has_notice, has_transcript);
        showing_notice = has_notice;
        showing_transcript = has_transcript;
        dirty = false;
        transcript_dirty = true;
    }
    if (transcript_dirty) {
        transcript_show(has_transcript ? view.transcript : "", view.voice == SENDING || short_notice, now);
        transcript_dirty = false;
    }
    transcript_tick(now);
    if (!lv_obj_has_flag(canvas, LV_OBJ_FLAG_HIDDEN)) animate(accent);
}

static void IRAM_ATTR panel_pulse(void *task) {
    BaseType_t wake = pdFALSE;
    vTaskNotifyGiveFromISR(task, &wake);
    if (wake) portYIELD_FROM_ISR();
}

static void display_loop(void *arg) {
    lv_display_t *display = arg;
    // Keep touch and power management alive if the panel stops signalling.
    enum { MAX_PULSES = 2, PULSE_WAIT_MS = MAX_PULSES * 1000 / PANEL_HZ };
    for (;;) {
        uint32_t pulses = ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(PULSE_WAIT_MS));
#if PROMPTY_DISPLAY_PROFILE
        int64_t started = esp_timer_get_time();
        uint32_t before = profile.refreshes + profile.direct;
#endif
        lv_timer_handler();
        tick(pulses ? pulses : MAX_PULSES);
        if (!lv_timer_get_paused(lv_display_get_refr_timer(display))) lv_refr_now(display);
#if PROMPTY_DISPLAY_PROFILE
        uint32_t duration = esp_timer_get_time() - started;
        // A sprite blit and an LVGL overlay can complete in the same panel interval.
        bool updated = profile.refreshes + profile.direct != before;
        profile.updates += updated;
        if (pose_elapsed_ms() < motion.duration_ms) {
            profile.transition_ticks++;
            profile.transition_updates += updated;
        } else if (motion.pose == LISTENING) {
            profile.listening_ticks++;
            profile.listening_updates += updated;
        }
        profile.ticks++;
        profile.skipped += pulses > 1 ? pulses - 1 : 0;
        profile.timeouts += pulses == 0;
        profile.over_budget += duration > 1000000 / PANEL_HZ;
        if (duration > profile.max_us) profile.max_us = duration;
        profile_report(now_ms());
#endif
    }
}

void start_screen(void) {
    extern const uint8_t start[] asm("_binary_companions_bin_start");
    extern const uint8_t end[] asm("_binary_companions_bin_end");
    sprites = sprites_load(start, (uintptr_t)end - (uintptr_t)start);
    ESP_ERROR_CHECK(sprites ? ESP_OK : ESP_FAIL);
    lv_display_t *display = panel_start();
    lv_timer_set_period(lv_indev_get_read_timer(panel_input()), 1);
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
    home = lv_obj_create(root);
    lv_obj_remove_style_all(home);
    lv_obj_set_size(home, MENU_SIZE, MENU_SIZE);
    lv_obj_remove_flag(home, LV_OBJ_FLAG_SCROLLABLE);
    canvas = lv_canvas_create(home);
    lv_canvas_set_buffer(canvas, pixels, WIDTH, HEIGHT, LV_COLOR_FORMAT_RGB565);
    lv_obj_set_pos(canvas, SPRITE_X, SPRITE_Y);
    status = label(STATUS_WIDTH, &lv_font_montserrat_18, 1);
    title = label(326, &lv_font_montserrat_26, 1);
    subtitle = label(260, &lv_font_montserrat_18, 1);
    transcript_init(home);
    detail = label(356, &lv_font_montserrat_22, 6);
    punctuation = label(34, &lv_font_montserrat_26, 1);
    light = dot(12);
    attention = dot(10);
    meter = lv_obj_create(home);
    lv_obj_remove_style_all(meter);
    lv_obj_remove_flag(meter, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_pos(meter, METER_X, METER_Y - METER_HALF_HEIGHT);
    lv_obj_set_size(meter, METER_PITCH * (METER_BARS - 1) + METER_BAR_WIDTH, 2 * METER_HALF_HEIGHT);
    lv_obj_add_event_cb(meter, draw_meter, LV_EVENT_DRAW_MAIN, NULL);
    power_guide = lv_image_create(home);
    voice_guide = lv_image_create(home);
    menu_view_init(root);
    load_brightness();
    active = now_ms();
    view.snapshot.selected = -1;
#if PROMPTY_DISPLAY_PROFILE
    profile.started_us = active * 1000;
    lv_display_add_event_cb(display, profile_display, LV_EVENT_REFR_START, NULL);
    lv_display_add_event_cb(display, profile_display, LV_EVENT_FLUSH_START, NULL);
    lv_display_add_event_cb(display, profile_display, LV_EVENT_REFR_READY, NULL);
#endif
    tick(0);
    lv_refr_now(display);
    enum { PANEL_TE = GPIO_NUM_13 };
    gpio_config_t te = {
        .pin_bit_mask = 1ULL << PANEL_TE, .mode = GPIO_MODE_INPUT, .intr_type = GPIO_INTR_POSEDGE,
    };
    ESP_ERROR_CHECK(gpio_config(&te));
    TaskHandle_t task;
    ESP_ERROR_CHECK(xTaskCreatePinnedToCore(display_loop, "display", ESP_LV_ADAPTER_DEFAULT_STACK_SIZE,
                    display, ESP_LV_ADAPTER_DEFAULT_TASK_PRIORITY, &task, 1) == pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
    // The touch controller has already installed the shared GPIO interrupt service.
    ESP_ERROR_CHECK(gpio_isr_handler_add(PANEL_TE, panel_pulse, task));
    ESP_LOGI("prompty", "Display ready. Touch %s. Power %s. Battery %s",
             panel_input() ? "ready" : "missing",
             usb ? "USB" : "battery", battery);
}
