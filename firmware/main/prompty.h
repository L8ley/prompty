#pragma once

#include "capture.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "esp_timer.h"

typedef struct {
    Snapshot snapshot;
    bool paired, online, selecting;
    enum { ON_HOME, IN_MENU, ASLEEP, SHOW_HOME } screen;
    char code[7];
    unsigned version;
    enum Voice voice;
    char utterance[17], notice[MESSAGE_SIZE], transcript[MESSAGE_SIZE];
    int64_t notice_until, deadline;
    int level;
} Model;

extern Model model;
extern Capture capture;
extern SemaphoreHandle_t model_lock;
static inline int64_t now_ms(void) { return esp_timer_get_time() / 1000; }
static inline Session *selected(void) {
    return model.snapshot.selected < 0 ? NULL : &model.snapshot.sessions[model.snapshot.selected];
}

void notice(const char *message);
void start_bluetooth(void);
void start_screen(void);
bool can_start_voice(void);
void start_usb(void);
void start_microphone(void);
void select_session(const char *id);
bool send_voice(enum Action action, const int16_t *pcm);
void select_companion(bool tuck);
