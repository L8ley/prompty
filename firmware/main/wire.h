#pragma once

#include "protocol.h"

enum { JSON_MESSAGE = 1, IMA_AUDIO = 2, HEADER_SIZE = 3, PAYLOAD_LIMIT = 16 * 1024,
       AUDIO_PREFIX_SIZE = 8, AUDIO_PACKET_SIZE = HEADER_SIZE + AUDIO_PREFIX_SIZE + SAMPLES / 2 };
enum WriteResult { INVALID, FRAGMENT, MESSAGE };

typedef struct {
    uint8_t bytes[HEADER_SIZE + PAYLOAD_LIMIT + 1];
    size_t used;
} Inbox;

static inline enum WriteResult append_write(Inbox *inbox, const uint8_t *bytes, size_t length) {
    if (!length || length > sizeof inbox->bytes - 1 - inbox->used) return INVALID;
    memcpy(inbox->bytes + inbox->used, bytes, length);
    inbox->used += length;
    if (inbox->used < HEADER_SIZE) return FRAGMENT;
    size_t size = inbox->bytes[1] | inbox->bytes[2] << 8;
    if (inbox->bytes[0] != JSON_MESSAGE || !size || size > PAYLOAD_LIMIT ||
        inbox->used > HEADER_SIZE + size) return INVALID;
    if (inbox->used < HEADER_SIZE + size) return FRAGMENT;
    if (memchr(inbox->bytes + HEADER_SIZE, 0, size)) return INVALID;
    inbox->bytes[inbox->used] = 0;
    return MESSAGE;
}

static inline void write_header(uint8_t *packet, uint8_t type, uint16_t length) {
    packet[0] = type;
    packet[1] = length & 0xff;
    packet[2] = length >> 8;
}

// Each mono IMA block carries its own predictor and step index so decoding never needs a prior block.
static inline uint8_t encode_audio(const AudioFrame *frame, int index, uint8_t *packet) {
    static const int changes[] = {-1, -1, -1, -1, 2, 4, 6, 8};
    static const uint16_t steps[] = {
        7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31,
        34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
        157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544,
        598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878,
        2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894,
        6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818,
        18500, 20350, 22385, 24623, 27086, 29794, 32767
    };
    enum { LAST_STEP = sizeof steps / sizeof *steps - 1 };
    _Static_assert(__BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__, "Wire audio is little endian");
    write_header(packet, IMA_AUDIO, AUDIO_PACKET_SIZE - HEADER_SIZE);
    uint8_t *block = packet + HEADER_SIZE;
    memcpy(block, &frame->index, sizeof frame->index);
    memcpy(block + 4, frame->pcm, sizeof frame->pcm[0]);
    block[6] = index;
    block[7] = 0;
    uint8_t *out = block + AUDIO_PREFIX_SIZE;
    int predictor = frame->pcm[0];
    for (int i = 1; i < SAMPLES; i++) {
        int delta = frame->pcm[i] - predictor;
        int remaining = abs(delta);
        int nibble = delta < 0 ? 8 : 0;
        int step = steps[index];
        int change = step >> 3;
        for (int bit = 4; bit; bit >>= 1, step >>= 1) {
            if (remaining < step) continue;
            nibble |= bit;
            remaining -= step;
            change += step;
        }
        predictor += delta < 0 ? -change : change;
        if (predictor < INT16_MIN) predictor = INT16_MIN;
        if (predictor > INT16_MAX) predictor = INT16_MAX;
        index += changes[nibble & 7];
        if (index < 0) index = 0;
        if (index > LAST_STEP) index = LAST_STEP;
        if (i & 1) *out = nibble;
        else *out++ |= nibble << 4;
    }
    return index;
}
