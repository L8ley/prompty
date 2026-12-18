#pragma once

#include <stdint.h>
#include <stdbool.h>

enum Pose { IDLE, LISTENING, THINKING, WORKING, WAITING, COMPLETED, ERROR, OFFLINE, SLEEP };

// The sprite banks follow the packing order in artwork.mjs.
enum { WIDTH = 400, HEIGHT = 292, POSES = SLEEP + 1, LEVELS = 8, STEPS = 10,
       BLINK_POSES = 6, VOICE_START = POSES + 2 * BLINK_POSES, GESTURE_START = VOICE_START + LEVELS,
       THOUGHT_START = GESTURE_START + 4 * STEPS, THOUGHT_FRAMES = 8, THOUGHT_FRAME_MS = 100,
       THOUGHT_CYCLE_MS = 1280, TYPING_START = THOUGHT_START + THOUGHT_FRAMES,
       TYPING_FRAMES = 32, TYPING_FRAME_MS = 50,
       TYPING_CYCLE_MS = TYPING_FRAMES * TYPING_FRAME_MS, SPRITES = TYPING_START + TYPING_FRAMES };

// The blink sprites have both paws up and three characters typed.
static inline int64_t typing_pause_ms(int64_t due_ms) {
    return due_ms - due_ms % TYPING_CYCLE_MS + 3 * TYPING_CYCLE_MS / 8;
}

static inline int sprite_index(enum Pose pose, int64_t elapsed_ms, int level, int blink) {
    enum { GLANCE_MS = 4300, WAVE_MS = 7400, STEP_MS = 80, FOCUS_MS = 480 };
    static const uint8_t blink_bank[POSES] = {
        [IDLE] = 0, [THINKING] = 1, [WORKING] = 2, [WAITING] = 3, [ERROR] = 4, [OFFLINE] = 5,
    };
    int still = blink ? POSES + 2 * blink_bank[pose] + blink - 1 : pose;
    int gesture = 0;
    int64_t age = elapsed_ms;
    switch (pose) {
        case LISTENING: {
            int step = (level * LEVELS + 50) / 100;
            return step ? VOICE_START + step - 1 : LISTENING;
        }
        case WORKING:
            if (blink) return still;
            return TYPING_START + elapsed_ms / TYPING_FRAME_MS % TYPING_FRAMES;
        case IDLE:
            gesture = elapsed_ms / GLANCE_MS % 2;
            age = elapsed_ms % GLANCE_MS - FOCUS_MS;
            break;
        case THINKING: {
            int step = elapsed_ms % THOUGHT_CYCLE_MS / THOUGHT_FRAME_MS;
            return step < THOUGHT_FRAMES ? THOUGHT_START + step : still;
        }
        case WAITING:
            gesture = 2;
            age %= WAVE_MS;
            break;
        case COMPLETED:
            gesture = 3;
            still = pose;
            break;
        case SLEEP:
            return pose;
        default:
            return still;
    }
    if (age < 0 || age >= STEPS * STEP_MS) return still;
    return GESTURE_START + gesture * STEPS + age / STEP_MS;
}
