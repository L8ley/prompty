#pragma once

#include "capture.h"
#include "wire.h"

enum ReadStatus { FRAME_OK, FRAME_LOST, FRAME_TIMEOUT };
enum Voice { READY, STARTING, RECORDING, DRAINING, TRANSCRIBING, SENDING };

typedef struct {
    Snapshot snapshot;
    bool paired, online, selecting;
    enum { ON_HOME, IN_MENU, ASLEEP, SHOW_HOME } screen;
    char code[7];
    unsigned version;
    enum Voice voice;
    char notice[MESSAGE_SIZE], transcript[MESSAGE_SIZE];
    int64_t notice_until;
    int level;
} Model;

extern Model model;
extern Capture capture;
void init_controller(AudioQueue *buffer);
int64_t now_ms(void);

// Call under model_lock. Begin only after the microphone starts for an accepted press.
void notice(const char *message);
bool can_start_voice(void);
void begin_voice(unsigned id_high, unsigned id_low);
void record_frame(Button *button, int16_t *pcm, enum ReadStatus status);
void select_session(const char *id);
void select_companion(bool tuck);
bool queue_proof(const unsigned char *key, const unsigned char *signature);
bool receive_message(cJSON *root);
bool check_deadlines(void);
size_t next_packet(uint8_t *packet);
void offline(void);
