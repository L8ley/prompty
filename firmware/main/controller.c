#include <stdio.h>
#include "controller.h"

// A session scan can wait four seconds for Codex before the Mac relays the selection.
enum { SELECTION_TIMEOUT_MS = 5000, REPLY_TIMEOUT_MS = 35000, NOTICE_MS = 3500,
       NOISE_FLOOR = 64, SPEECH_LEVEL = 2400 };

Model model = {.snapshot.selected = -1};
Capture capture;
static AudioQueue *audio;
static char command[AUDIO_PACKET_SIZE - HEADER_SIZE];
static char pending_id[HANDLE_SIZE], utterance[17];
static int64_t deadline;

void init_controller(AudioQueue *buffer) {
    audio = buffer;
    memset(audio, 0, sizeof *audio);
}

void notice(const char *message) {
    snprintf(model.notice, sizeof model.notice, "%s", message);
    model.notice_until = now_ms() + NOTICE_MS;
    model.version++;
}

static Session *selected(void) {
    return model.snapshot.selected < 0 ? NULL : &model.snapshot.sessions[model.snapshot.selected];
}

static void ready(void) {
    memset(audio, 0, sizeof *audio);
    model.voice = READY;
    model.level = 0;
    deadline = 0;
    utterance[0] = 0;
    model.version++;
}

void offline(void) {
    if (model.voice == SENDING || model.voice == TRANSCRIBING) notice("Check delivery on computer.");
    else if (model.voice != READY) notice("Disconnected. Nothing sent.");
    model.online = false;
    model.selecting = false;
    memset(&model.snapshot, 0, sizeof model.snapshot);
    model.snapshot.selected = -1;
    memset(model.transcript, 0, sizeof model.transcript);
    command[0] = 0;
    memset(model.code, 0, sizeof model.code);
    ready();
}

bool queue_proof(const unsigned char *key, const unsigned char *signature) {
    int length = snprintf(command, sizeof command, "{\"type\":\"ready\",\"key\":\"%s\",\"signature\":\"%s\"}",
                          key, signature);
    return length >= 0 && (size_t)length < sizeof command;
}

static const char *request_blocker(void) {
    if (model.voice != READY) return "Wait for delivery";
    if (!model.online) return "Connect your Mac to talk.";
    if (model.selecting) return "Switching sessions. Hold again.";
    if (command[0]) return "Busy. Release and hold again.";
    return NULL;
}

bool can_start_voice(void) {
    if (model.screen == ASLEEP) return false;
    if (model.screen == IN_MENU) model.screen = SHOW_HOME;
    const char *blocker = request_blocker();
    if (blocker) notice(blocker);
    else if (!selected()) notice(*model.snapshot.message ? model.snapshot.message : "Choose a session first.");
    else if (!selected()->can_talk) notice("Voice unavailable. Check your Mac.");
    else return true;
    return false;
}

void select_session(const char *id) {
    if (request_blocker() || !valid_handle(id) || (selected() && !strcmp(id, selected()->id))) return;
    snprintf(command, sizeof command, "{\"type\":\"select\",\"id\":\"%s\"}", id);
    memcpy(pending_id, id, sizeof pending_id);
    model.selecting = true;
    deadline = now_ms() + SELECTION_TIMEOUT_MS;
    model.version++;
}

void select_companion(bool tuck) {
    if (request_blocker() || tuck == model.snapshot.tuck) return;
    snprintf(command, sizeof command, "{\"type\":\"companion\",\"name\":\"%s\"}", tuck ? "Tuck" : "Pip");
}

void begin_voice(unsigned id_high, unsigned id_low) {
    audio->max_frames = model.snapshot.max_frames;
    snprintf(utterance, sizeof utterance, "%08x%08x", id_high, id_low);
    snprintf(command, sizeof command,
             "{\"type\":\"begin\",\"id\":\"%s\",\"revision\":\"%s\",\"utterance\":\"%s\",\"sampleRate\":%d}",
             selected()->id, selected()->revision, utterance, RATE);
    model.voice = STARTING;
    deadline = now_ms() + CONTROL_TIMEOUT_MS;
    model.notice_until = 0;
    memset(model.transcript, 0, sizeof model.transcript);
    model.version++;
}

static void cancel_voice(void) {
    if (command[0]) command[0] = 0;
    else snprintf(command, sizeof command, "{\"type\":\"cancel\",\"utterance\":\"%s\"}", utterance);
    ready();
    memset(model.transcript, 0, sizeof model.transcript);
    if (!model.notice_until) notice("Nothing sent.");
}

static int meter(int previous, const int16_t *pcm) {
    int energy = 0;
    for (int i = 0; i < SAMPLES; i++) energy += abs(pcm[i]);
    int amplitude = energy / SAMPLES - NOISE_FLOOR;
    int level = amplitude * 100 / SPEECH_LEVEL;
    int decay = previous * 4 / 5;
    if (level < decay) return decay;
    return level > 100 ? 100 : level;
}

static bool capturing(void) {
    return model.voice == STARTING || model.voice == RECORDING;
}

void record_frame(Button *button, int16_t *pcm, enum ReadStatus status) {
    bool active = capturing();
    enum Action action = read_frame(&capture, button, pcm, active && status == FRAME_OK);
    if (!active) return;
    if (action == CANCEL) {
        if (status != FRAME_OK || atomic_load(&capture.overrun))
            notice(status == FRAME_TIMEOUT ? "Mic timed out. Try again." : "Mic lost audio. Try again.");
        cancel_voice();
        return;
    }
    if ((action == FRAME || capture.tail_samples) && !queue_audio(audio, pcm)) {
        notice(audio->recorded == audio->max_frames ? "Try a shorter prompt." : "Connection too slow. Try again.");
        button->recording = false;
        cancel_voice();
        return;
    }
    if (action == FRAME) {
        model.level = meter(model.level, pcm);
    } else if (audio->recorded) {
        model.level = 0;
        model.voice = DRAINING;
        deadline = now_ms() + CONTROL_TIMEOUT_MS;
    } else {
        cancel_voice();
        return;
    }
    model.version++;
}

static bool voice_update(cJSON *root) {
    const char *id = string_field(root, "utterance");
    const char *state = string_field(root, "state");
    const char *text = string_field(root, "text");
    if (!id || !state || !text || strlen(text) >= MESSAGE_SIZE) return false;
    if (model.voice == READY || strcmp(id, utterance)) return true;
    if (!strcmp(state, "listening")) {
        audio->listening = true;
        if (model.voice == STARTING) model.voice = RECORDING;
    } else if (!strcmp(state, "partial")) {
        strcpy(model.transcript, text);
    } else if (!strcmp(state, "transcribing")) {
        model.voice = TRANSCRIBING;
    } else if (!strcmp(state, "sending")) {
        model.voice = SENDING;
        deadline = now_ms() + REPLY_TIMEOUT_MS;
        strcpy(model.transcript, text);
    } else {
        if (!strcmp(state, "sent")) notice("Sent");
        else if (!strcmp(state, "forwarded")) notice("Forwarded");
        else if (!strcmp(state, "error") || !strcmp(state, "canceled")) {
            memset(model.transcript, 0, sizeof model.transcript);
            notice(text);
        } else return false;
        ready();
    }
    model.version++;
    return true;
}

bool receive_message(cJSON *root) {
    const char *type = string_field(root, "type");
    if (!type) return false;
    if (!strcmp(type, "voice")) return voice_update(root);
    if (!strcmp(type, "error")) {
        const char *message = string_field(root, "message");
        if (!message || strlen(message) >= MESSAGE_SIZE) return false;
        model.selecting = false;
        notice(message);
        return true;
    }
    if (strcmp(type, "snapshot")) return false;
    static Snapshot snapshot;
    if (!decode_snapshot(root, &snapshot)) return false;
    Session *before = selected();
    Session *after = snapshot.selected < 0 ? NULL : &snapshot.sessions[snapshot.selected];
    bool changed = !before || !after || strcmp(before->id, after->id) || strcmp(before->revision, after->revision);
    if (changed) memset(model.transcript, 0, sizeof model.transcript);
    if ((capturing() || model.voice == DRAINING) && (changed || !after->can_talk)) {
        notice("Conversation changed. Nothing sent.");
        cancel_voice();
    }
    if (model.selecting && after && !strcmp(after->id, pending_id)) model.selecting = false;
    model.snapshot = snapshot;
    model.online = true;
    memset(model.code, 0, sizeof model.code);
    model.version++;
    memset(&snapshot, 0, sizeof snapshot);
    return true;
}

bool check_deadlines(void) {
    int64_t now = now_ms();
    // Frame count limits capture. A release within the limit gets its own transport deadline.
    if ((model.selecting || (model.voice != READY && model.voice != RECORDING)) && now >= deadline) {
        if (model.selecting) {
            model.selecting = false;
            notice("Selection timed out.");
        } else if (model.voice == SENDING || model.voice == TRANSCRIBING) {
            return false;
        } else {
            notice("Recording timed out.");
            cancel_voice();
        }
    }
    if (model.voice == READY && model.notice_until && now >= model.notice_until) {
        memset(model.transcript, 0, sizeof model.transcript);
        model.notice_until = 0;
        model.version++;
    }
    return true;
}

size_t next_packet(uint8_t *packet) {
    static uint8_t step_index;
    if (model.voice == DRAINING && atomic_load(&capture.cancel)) cancel_voice();
    if (!command[0]) {
        AudioFrame *frame = next_audio(audio);
        if (frame) {
            step_index = encode_audio(frame, frame->index ? step_index : 0, packet);
            memset(frame, 0, sizeof *frame);
            return AUDIO_PACKET_SIZE;
        }
        if (model.voice != DRAINING || !audio->listening) return 0;
        snprintf(command, sizeof command, "{\"type\":\"end\",\"utterance\":\"%s\",\"frames\":%u}",
                 utterance, audio->sent);
        model.voice = TRANSCRIBING;
        deadline = now_ms() + REPLY_TIMEOUT_MS;
        model.version++;
    }
    size_t length = strlen(command);
    write_header(packet, JSON_MESSAGE, length);
    memcpy(packet + HEADER_SIZE, command, length);
    command[0] = 0;
    return HEADER_SIZE + length;
}
