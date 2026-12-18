#pragma once

#include <stdint.h>
#include <stdbool.h>

enum Pose { IDLE, LISTENING, THINKING, WORKING, WAITING, COMPLETED, ERROR, OFFLINE, SLEEP };

// The sprite banks follow the packing order in artwork.mjs.
enum { WIDTH = 400, HEIGHT = 292, POSES = SLEEP + 1, LEVELS = 8,
       BLINK_POSES = 6, BLINK_STEPS = 4, BLINK_MS = 180,
       VOICE_START = POSES + BLINK_STEPS * BLINK_POSES, GESTURE_START = VOICE_START + LEVELS,
       GLANCE_MS = 4300, FOCUS_MS = 480, GESTURE_FPS = 30, GESTURE_MS = 800, STEPS = GESTURE_MS * GESTURE_FPS / 1000,
       THOUGHT_START = GESTURE_START + 4 * STEPS, THOUGHT_CYCLE_MS = 1280,
       TYPING_START = THOUGHT_START + STEPS,
       PANEL_HZ = 60, TYPING_FPS = PANEL_HZ, TYPING_CYCLE_MS = 1600, TYPING_FRAMES = TYPING_CYCLE_MS * TYPING_FPS / 1000,
       TYPING_PAUSE_MS = 3 * TYPING_CYCLE_MS / 8, SPRITES = TYPING_START + TYPING_FRAMES };

static const enum Pose blink_poses[BLINK_POSES] = { IDLE, THINKING, WORKING, WAITING, ERROR, OFFLINE };

static inline int blink_phase(int64_t age_ms) {
    enum { CLOSE_MS = 50, OPEN_MS = 110 };
    if (age_ms < 0 || age_ms >= BLINK_MS) return 0;
    if (age_ms < CLOSE_MS) return 1 + age_ms * (BLINK_STEPS - 1) / CLOSE_MS;
    if (age_ms < OPEN_MS) return BLINK_STEPS;
    return BLINK_STEPS - 1 - (age_ms - OPEN_MS) * (BLINK_STEPS - 1) / (BLINK_MS - OPEN_MS);
}

// The blink sprites have both paws up and three characters typed.
static inline int64_t typing_pause_ms(int64_t due_ms) {
    return due_ms - due_ms % TYPING_CYCLE_MS + TYPING_PAUSE_MS;
}

static inline int sprite_index(enum Pose pose, int64_t elapsed_ms, int level, int blink) {
    enum { WAVE_MS = 7400 };
    int still = pose;
    if (blink) {
        for (int i = 0; i < BLINK_POSES; i++)
            if (blink_poses[i] == pose) still = POSES + BLINK_STEPS * i + blink - 1;
    }
    int gesture;
    int64_t age = elapsed_ms;
    switch (pose) {
        case LISTENING: {
            int step = (level * LEVELS + 50) / 100;
            return step ? VOICE_START + step - 1 : LISTENING;
        }
        case WORKING:
            if (blink) return still;
            return TYPING_START + elapsed_ms % TYPING_CYCLE_MS * TYPING_FPS / 1000;
        case IDLE:
            gesture = elapsed_ms / GLANCE_MS % 2;
            age = elapsed_ms % GLANCE_MS - FOCUS_MS;
            break;
        case THINKING:
            gesture = 4;
            age %= THOUGHT_CYCLE_MS;
            break;
        case WAITING:
            gesture = 2;
            age %= WAVE_MS;
            break;
        case COMPLETED:
            gesture = 3;
            break;
        default:
            return still;
    }
    if (age < 0 || age >= GESTURE_MS) return still;
    return GESTURE_START + gesture * STEPS + age * GESTURE_FPS / 1000;
}

static inline int idle_after_tap(int64_t age_ms, bool right, bool tuck, int blink) {
    if (!tuck) {
        if (age_ms < BLINK_MS) return sprite_index(IDLE, 0, 0, blink_phase(age_ms));
        age_ms -= BLINK_MS;
    }
    // Rejoin the idle cycle at the glance toward the finger.
    return sprite_index(IDLE, age_ms + FOCUS_MS + (right ? GLANCE_MS : 0), 0, blink);
}
