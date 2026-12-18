#pragma once

#include <stdint.h>
#include <string.h>
#include "cJSON.h"
#include "controls.h"
#include "motion.h"

enum Voice { READY, STARTING, RECORDING, DRAINING, TRANSCRIBING, SENDING };
enum { RATE = 24000, FRAME_MS = 20, SAMPLES = RATE * FRAME_MS / 1000,
       MAX_SESSIONS = 12, HANDLE_SIZE = 13, MESSAGE_SIZE = 513 };

typedef struct {
    char id[HANDLE_SIZE], revision[HANDLE_SIZE];
    char name[73], project[49], agent[21], detail[161];
    enum Pose pose;
    bool approval, can_talk;
} Session;

typedef struct {
    Session sessions[MAX_SESSIONS];
    int count, selected;
    unsigned max_frames;
    bool tuck;
    char message[MESSAGE_SIZE];
} Snapshot;

static inline char *string_field(cJSON *object, const char *name) {
    return cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(object, name));
}

static inline bool copy_field(cJSON *object, const char *name, char *dest, size_t capacity) {
    const char *value = string_field(object, name);
    if (!value || strlen(value) >= capacity) return false;
    memcpy(dest, value, strlen(value) + 1);
    return true;
}

static inline bool valid_handle(const char *id) {
    return strlen(id) == HANDLE_SIZE - 1 && strspn(id, "0123456789abcdef") == HANDLE_SIZE - 1;
}

static inline bool decode_session(cJSON *row, Session *s) {
    cJSON *talk = cJSON_GetObjectItemCaseSensitive(row, "canTalk");
    const char *state = string_field(row, "state");
    if (!state || !cJSON_IsBool(talk) ||
        !copy_field(row, "id", s->id, sizeof s->id) || !valid_handle(s->id) ||
        !copy_field(row, "voiceRevision", s->revision, sizeof s->revision) || !valid_handle(s->revision) ||
        !copy_field(row, "name", s->name, sizeof s->name) ||
        !copy_field(row, "project", s->project, sizeof s->project) ||
        !copy_field(row, "agent", s->agent, sizeof s->agent) ||
        !copy_field(row, "detail", s->detail, sizeof s->detail)) return false;
    s->approval = !strcmp(state, "approval");
    if (s->approval || !strcmp(state, "waiting")) s->pose = WAITING;
    else if (!strcmp(state, "idle")) s->pose = IDLE;
    else if (!strcmp(state, "thinking")) s->pose = THINKING;
    else if (!strcmp(state, "working")) s->pose = WORKING;
    else if (!strcmp(state, "completed")) s->pose = COMPLETED;
    else if (!strcmp(state, "error")) s->pose = ERROR;
    else if (!strcmp(state, "disconnected")) s->pose = OFFLINE;
    else return false;
    s->can_talk = cJSON_IsTrue(talk) && s->pose != OFFLINE;
    return true;
}

static inline bool decode_snapshot(cJSON *root, Snapshot *snapshot) {
    cJSON *rows = cJSON_GetObjectItemCaseSensitive(root, "sessions");
    cJSON *limit = cJSON_GetObjectItemCaseSensitive(root, "recordingLimitMs");
    cJSON *selection = cJSON_GetObjectItemCaseSensitive(root, "selected");
    const char *id = cJSON_GetStringValue(selection);
    const char *name = string_field(root, "companion");
    memset(snapshot, 0, sizeof *snapshot);
    if (!cJSON_IsNumber(limit) || limit->valueint != limit->valuedouble ||
        limit->valueint < 0 || limit->valueint % FRAME_MS ||
        !cJSON_IsArray(rows) || (!id && !cJSON_IsNull(selection)) ||
        !name || (strcmp(name, "Pip") && strcmp(name, "Tuck")) ||
        !copy_field(root, "message", snapshot->message, sizeof snapshot->message)) return false;
    snapshot->selected = -1;
    snapshot->max_frames = limit->valueint / FRAME_MS;
    snapshot->tuck = !strcmp(name, "Tuck");
    cJSON *row;
    cJSON_ArrayForEach(row, rows) {
        if (snapshot->count >= MAX_SESSIONS) return false;
        Session *session = &snapshot->sessions[snapshot->count];
        if (!decode_session(row, session)) return false;
        if (session->can_talk && !snapshot->max_frames) return false;
        for (int i = 0; i < snapshot->count; i++)
            if (!strcmp(session->id, snapshot->sessions[i].id)) return false;
        if (id && !strcmp(session->id, id)) snapshot->selected = snapshot->count;
        snapshot->count++;
    }
    return !id || snapshot->selected >= 0;
}

enum { CONTROL_TIMEOUT_MS = 3000, QUEUE_FRAMES = CONTROL_TIMEOUT_MS / FRAME_MS };
typedef struct {
    uint32_t index;
    int16_t pcm[SAMPLES];
} AudioFrame;

typedef struct {
    AudioFrame frames[QUEUE_FRAMES];
    unsigned recorded, sent, max_frames;
    bool listening;
} AudioQueue;

static inline bool queue_audio(AudioQueue *queue, const int16_t *pcm) {
    if (queue->recorded - queue->sent == QUEUE_FRAMES || queue->recorded == queue->max_frames) return false;
    AudioFrame *frame = &queue->frames[queue->recorded % QUEUE_FRAMES];
    frame->index = queue->recorded++;
    memcpy(frame->pcm, pcm, sizeof frame->pcm);
    return true;
}

static inline bool next_audio(AudioQueue *queue, AudioFrame *frame) {
    if (!queue->listening || queue->sent == queue->recorded) return false;
    AudioFrame *first = &queue->frames[queue->sent++ % QUEUE_FRAMES];
    *frame = *first;
    memset(first, 0, sizeof *first);
    return true;
}
