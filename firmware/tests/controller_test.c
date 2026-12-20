#include <assert.h>
#include "controller.h"

#define ID "123456abcdef"
#define VOICE "abcdef345678"
#define TAKE "123456789abcdef0"
#define SNAPSHOT(state, revision) "{\"type\":\"snapshot\",\"companion\":\"Pip\",\"message\":\"\"," \
    "\"recordingLimitMs\":120000,\"selected\":\"" ID "\",\"sessions\":[{\"id\":\"" ID "\"," \
    "\"voiceRevision\":\"" revision "\",\"name\":\"Plan\",\"project\":\"Prompty\",\"agent\":\"Codex\"," \
    "\"state\":\"" state "\",\"canTalk\":true}]}"
#define VOICE_UPDATE(state, text) "{\"type\":\"voice\",\"utterance\":\"" TAKE "\",\"state\":\"" state "\",\"text\":\"" text "\"}"
#define CANCEL_TAKE "{\"type\":\"cancel\",\"utterance\":\"" TAKE "\"}"

static AudioQueue storage;
static Button button;
static uint8_t packet[AUDIO_PACKET_SIZE];
static int64_t clock_ms;
int64_t now_ms(void) { return clock_ms; }

static void receive(const char *json) {
    cJSON *root = cJSON_ParseWithOpts(json, NULL, true);
    assert(root && receive_message(root));
    cJSON_Delete(root);
}

static void expect_command(const char *json) {
    size_t length = next_packet(packet);
    assert(length > HEADER_SIZE && packet[0] == JSON_MESSAGE);
    assert(length == HEADER_SIZE + (size_t)(packet[1] | packet[2] << 8));
    cJSON *message = cJSON_ParseWithLength((char *)packet + HEADER_SIZE, length - HEADER_SIZE);
    cJSON *expected = cJSON_Parse(json);
    assert(cJSON_Compare(message, expected, true));
    cJSON_Delete(message);
    cJSON_Delete(expected);
}

static void press(void) {
    receive(SNAPSHOT("working", VOICE));
    assert(button_event(&button, false, true, false) == NONE);
    start_capture(&capture);
    assert(button_event(&button, true, true, false) == BEGIN && can_start_voice());
    begin_voice(0x12345678, 0x9abcdef0);
    expect_command("{\"type\":\"begin\",\"id\":\"" ID "\",\"revision\":\"" VOICE "\","
                   "\"utterance\":\"" TAKE "\",\"sampleRate\":24000}");
}

static void frame(unsigned number, bool held) {
    int16_t pcm[SAMPLES] = {number};
    frame_received(&capture, number * FRAME_US, held);
    record_frame(&button, pcm, FRAME_OK);
}

static void early_release(const char *receipt, const char *notice) {
    press();
    frame(1, true);
    button_released(&capture, FRAME_US + 5000);
    frame(2, false);
    assert(!button.recording && !next_packet(packet));
    receive(VOICE_UPDATE("listening", ""));
    receive(SNAPSHOT("approval", VOICE));
    for (unsigned i = 0; i < 2; i++) {
        assert(next_packet(packet) == AUDIO_PACKET_SIZE && packet[0] == IMA_AUDIO);
        assert(packet[HEADER_SIZE] == i && packet[HEADER_SIZE + 4] == i + 1);
    }
    expect_command("{\"type\":\"end\",\"utterance\":\"" TAKE "\",\"frames\":2}");
    assert(!next_packet(packet) && !can_start_voice());
    receive(VOICE_UPDATE("sending", "final"));
    receive(receipt);
    assert(!strcmp(model.notice, notice) && !strcmp(model.transcript, "final"));
    clock_ms = model.notice_until;
    assert(check_deadlines() && !*model.transcript && can_start_voice());
}

static void interruptions(void) {
    press();
    receive(VOICE_UPDATE("listening", ""));
    button_released(&capture, 15000);
    frame(1, false);
    cancel_touch(&capture, 21000);
    expect_command(CANCEL_TAKE);
    assert(!next_packet(packet) && can_start_voice());

    press();
    receive(VOICE_UPDATE("listening", ""));
    frame(1, true);
    assert(next_packet(packet) == AUDIO_PACKET_SIZE && packet[0] == IMA_AUDIO);
    receive(VOICE_UPDATE("partial", "private"));
    receive(SNAPSHOT("approval", VOICE));
    assert(!strcmp(model.transcript, "private"));
    frame(2, true);
    receive(SNAPSHOT("working", "abcdef345679"));
    frame(3, true);
    expect_command(CANCEL_TAKE);
    assert(!button.recording && !*model.transcript && !next_packet(packet));

    press();
    frame(1, true);
    offline();
    frame(2, true);
    assert(!button.recording && !can_start_voice() && !next_packet(packet));

    press();
    frame(1, true);
    clock_ms += CONTROL_TIMEOUT_MS;
    assert(check_deadlines());
    frame(2, true);
    expect_command(CANCEL_TAKE);
    assert(!button.recording && !next_packet(packet));
}

int main(void) {
    init_controller(&storage);
    early_release(VOICE_UPDATE("sent", ""), "Sent");
    early_release(VOICE_UPDATE("forwarded", ""), "Forwarded");
    interruptions();
}
