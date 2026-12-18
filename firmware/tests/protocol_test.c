#include <assert.h>
#include "protocol.h"

static bool decode(const char *text, Snapshot *snapshot) {
    cJSON *root = cJSON_ParseWithOpts(text, NULL, true);
    assert(root);
    bool valid = decode_snapshot(root, snapshot);
    cJSON_Delete(root);
    return valid;
}

#define SESSION_FIELDS "{\"id\":\"123456abcdef\",\"revision\":\"123456abcdef\",\"voiceRevision\":\"abcdef345678\"," \
    "\"name\":\"Plan\",\"project\":\"Prompty\",\"agent\":\"Codex\",\"state\":\"approval\",\"detail\":\"Review\","
#define SESSION SESSION_FIELDS "\"canTalk\":false}"
#define SNAPSHOT "{\"type\":\"snapshot\",\"companion\":\"Pip\",\"message\":\"\","
#define START SNAPSHOT "\"recordingLimitMs\":120000,\"sessions\":["
#define FINISH "],\"selected\":\"123456abcdef\"}"

static void delayed_listening(void) {
    AudioQueue queue = {.max_frames = QUEUE_FRAMES};
    AudioFrame frame;
    int16_t pcm[SAMPLES] = {0};
    for (unsigned i = 0; i < CONTROL_TIMEOUT_MS / FRAME_MS; i++) {
        pcm[0] = i;
        assert(queue_audio(&queue, pcm));
        assert(!next_audio(&queue, &frame));
    }
    queue.listening = true;
    for (unsigned i = 0; i < CONTROL_TIMEOUT_MS / FRAME_MS; i++) {
        assert(next_audio(&queue, &frame));
        assert(frame.index == i && frame.pcm[0] == (int)i);
    }
    assert(!next_audio(&queue, &frame));
}

int main(void) {
    delayed_listening();
    Snapshot snapshot;
    assert(!decode(SNAPSHOT "\"recordingLimitMs\":-20,\"sessions\":[" SESSION FINISH, &snapshot));
    assert(!decode(SNAPSHOT "\"recordingLimitMs\":120001,\"sessions\":[" SESSION FINISH, &snapshot));
    assert(!decode(SNAPSHOT "\"recordingLimitMs\":\"30000\",\"sessions\":[" SESSION FINISH, &snapshot));
    assert(decode(START SESSION FINISH, &snapshot));
    assert(snapshot.max_frames == 6000);
    assert(snapshot.count == 1 && snapshot.selected == 0);
    Session *session = &snapshot.sessions[0];
    assert(!strcmp(session->revision, "abcdef345678") && !session->can_talk);
    assert(session->pose == WAITING && session->approval);
    assert(decode(START SESSION_FIELDS "\"canTalk\":true}" FINISH, &snapshot));
    assert(session->approval && session->can_talk);
    assert(valid_handle("0123456789ab"));
    assert(!valid_handle("0123456789a"));
    assert(!valid_handle("0123456789ag"));
    assert(!decode(START SESSION "," SESSION FINISH, &snapshot));
    assert(!decode(START FINISH, &snapshot));
    assert(!decode(START "{}" FINISH, &snapshot));
    assert(!decode(START SESSION "],\"selected\":1}", &snapshot));
    assert(decode(START "],\"selected\":null}", &snapshot));
    assert(snapshot.count == 0 && snapshot.selected == -1);

    AudioQueue queue = {.max_frames = snapshot.max_frames};
    int16_t pcm[SAMPLES] = {-2};
    AudioFrame frame;
    assert(queue_audio(&queue, pcm));
    assert(!next_audio(&queue, &frame));
    queue.listening = true;
    for (unsigned i = 1; i < QUEUE_FRAMES; i++) assert(queue_audio(&queue, pcm));
    assert(!queue_audio(&queue, pcm));
    for (unsigned i = 0; i < QUEUE_FRAMES + 1; i++) {
        assert(next_audio(&queue, &frame));
        assert(frame.index == i && frame.pcm[0] == -2);
        if (!i) assert(queue_audio(&queue, pcm));
    }
    assert(!next_audio(&queue, &frame));
    for (unsigned i = QUEUE_FRAMES + 1; i < queue.max_frames; i++) {
        assert(queue_audio(&queue, pcm));
        assert(next_audio(&queue, &frame));
        assert(frame.index == i);
    }
    assert(!queue_audio(&queue, pcm));
    assert(!next_audio(&queue, &frame));
    return 0;
}
