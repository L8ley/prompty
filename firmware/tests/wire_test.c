#include <assert.h>
#include "wire.h"

static void writes(void) {
    Inbox inbox = {0};
    const uint8_t probe[] = {1, 0, 0};
    assert(append_write(&inbox, probe, sizeof probe) == INVALID);
    const uint8_t message[] = {1, 4, 0, '"', 0xc3, 0xa9, '"'};
    for (size_t split = 1; split < sizeof message; split++) {
        inbox.used = 0;
        assert(append_write(&inbox, message, split) == FRAGMENT);
        assert(append_write(&inbox, message + split, sizeof message - split) == MESSAGE);
        assert(!strcmp((char *)inbox.bytes + HEADER_SIZE, "\"é\""));
    }
    inbox.used = 0;
    uint8_t longest[HEADER_SIZE + PAYLOAD_LIMIT];
    memset(longest, 'A', sizeof longest);
    write_header(longest, JSON_MESSAGE, PAYLOAD_LIMIT);
    assert(longest[0] == 1 && longest[1] == 0 && longest[2] == 64);
    for (size_t i = 0; i < sizeof longest; i++) {
        assert(append_write(&inbox, longest + i, 1) == (i + 1 == sizeof longest ? MESSAGE : FRAGMENT));
    }
    assert(inbox.bytes[sizeof longest] == 0);
    assert(append_write(&inbox, probe, sizeof probe) == INVALID);
    inbox.used = 0;
    assert(append_write(&inbox, probe, 0) == INVALID);
    assert(append_write(&inbox, (uint8_t[]){2, 0, 0}, 3) == INVALID);
    inbox.used = 0;
    assert(append_write(&inbox, (uint8_t[]){1, 1, 64}, 3) == INVALID);
    inbox.used = 0;
    assert(append_write(&inbox, (uint8_t[]){1, 1, 0, 0}, 4) == INVALID);
    inbox.used = 0;
    assert(append_write(&inbox, (uint8_t[]){1, 1, 0, 'x', 'y'}, 5) == INVALID);
}

static void adpcm(void) {
    AudioFrame audio = {.index = 0x12345678, .pcm = {-2, -1, -4, 32767, -32768}};
    uint8_t packet[AUDIO_PACKET_SIZE];
    assert(sizeof packet == 251);
    encode_audio(&audio, 0, packet);
    uint8_t start[] = {2, 248, 0, 0x78, 0x56, 0x34, 0x12, 254, 255, 0, 0, 0xa1, 0xf7};
    assert(!memcmp(packet, start, sizeof start));
    assert(!(packet[sizeof packet - 1] & 0xf0));

    for (int i = 0; i < SAMPLES; i++) audio.pcm[i] = i % 2 ? INT16_MAX : INT16_MIN;
    uint8_t index = encode_audio(&audio, 0, packet);
    assert(index == 88);
    assert(encode_audio(&audio, index, packet) == 88);
    assert(packet[9] == 88 && packet[11] == 0xf7 && packet[sizeof packet - 1] == 7);

    memset(&audio, 0, sizeof audio);
    assert(encode_audio(&audio, 0, packet) == 0);
    for (size_t i = HEADER_SIZE; i < sizeof packet; i++) assert(packet[i] == 0);
}

int main(void) {
    writes();
    adpcm();
    return 0;
}
