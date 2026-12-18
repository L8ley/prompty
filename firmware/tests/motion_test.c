#include <assert.h>
#include <stdio.h>
#include "motion.h"

static void typing_motion(void) {
    bool seen[SPRITES] = {0};
    int frames = 0;
    for (int ms = 0; ms < TYPING_CYCLE_MS; ms += 16) {
        int index = sprite_index(WORKING, ms, 0, 0);
        assert(index >= TYPING_START && index < SPRITES);
        assert(index == sprite_index(WORKING, ms + TYPING_CYCLE_MS, 0, 0));
        if (!seen[index]) frames++;
        seen[index] = true;
    }
    assert(frames == TYPING_FRAMES);
}

static void thinking_motion(void) {
    bool seen[SPRITES] = {0};
    int frames = 0;
    for (int ms = 0; ms < THOUGHT_CYCLE_MS; ms += 16) {
        int index = sprite_index(THINKING, ms, 0, 0);
        assert(index == sprite_index(THINKING, ms + THOUGHT_CYCLE_MS, 0, 0));
        if (ms < THOUGHT_FRAMES * THOUGHT_FRAME_MS) {
            assert(index >= THOUGHT_START && index < TYPING_START);
            assert(index == sprite_index(THINKING, ms, 0, 2));
            if (!seen[index]) frames++;
            seen[index] = true;
        } else {
            assert(index == THINKING);
            assert(index != sprite_index(THINKING, ms, 0, 2));
        }
    }
    assert(frames == THOUGHT_FRAMES);
}

static void gestures(void) {
    // These poses return to the center before a blink or the next gesture.
    const enum Pose resting[] = { IDLE, WAITING, COMPLETED };
    for (size_t i = 0; i < sizeof(resting) / sizeof(resting[0]); i++) {
        enum Pose pose = resting[i];
        int rest = sprite_index(pose, 2000, 0, 0);
        bool moved = false;
        for (int ms = 0; ms < 3000; ms += 16) {
            int index = sprite_index(pose, ms, 0, 0);
            assert(index >= 0 && index < SPRITES);
            if (ms >= 1600) assert(index == rest);
            if (index == rest) continue;
            moved = true;
            assert(index == sprite_index(pose, ms, 0, 2));
        }
        assert(moved);
    }
    assert(sprite_index(COMPLETED, 2000, 0, 0) == sprite_index(COMPLETED, 12000, 0, 0));
}

int main(void) {
    typing_motion();
    thinking_motion();
    gestures();
    assert(sprite_index(IDLE, 0, 0, 0) != sprite_index(IDLE, 0, 0, 2));
    assert(sprite_index(LISTENING, 0, 0, 0) != sprite_index(LISTENING, 0, 100, 0));
    assert(sprite_index(WORKING, 100, 0, 0) != sprite_index(WORKING, 350, 0, 0));
    assert(sprite_index(SLEEP, 0, 0, 0) == sprite_index(SLEEP, 90000, 0, 0));
    FILE *file = fopen("main/companions.bin", "rb");
    assert(file);
    uint32_t offsets[2 * SPRITES];
    assert(fread(offsets, sizeof(uint32_t), 2 * SPRITES, file) == 2 * SPRITES);
    for (int character = 0; character < 2; character++) {
        for (int i = 0; i < SPRITES; i++) {
            assert(ftell(file) == offsets[character * SPRITES + i]);
            uint16_t palette[256];
            assert(fread(palette, sizeof(uint16_t), 256, file) == 256);
            int count = 0;
            while (count < WIDTH * HEIGHT) {
                uint16_t run;
                assert(fread(&run, sizeof run, 1, file) == 1);
                assert(run >> 8);
                int end = count + (run >> 8);
                if (palette[run & 255]) {
                    assert(count >= WIDTH && end <= WIDTH * (HEIGHT - 1));
                    assert(count % WIDTH && end % WIDTH && count / WIDTH == end / WIDTH);
                }
                count = end;
            }
            assert(count == WIDTH * HEIGHT);
        }
    }
    assert(fgetc(file) == EOF);
    fclose(file);
}
