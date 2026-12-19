#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <zlib.h>
#include "sprites.h"

static void timing(void) {
    assert(TYPING_CYCLE_MS == 1600 && TYPING_FRAMES == 96);
    assert(typing_pause_ms(0) == 600 && typing_pause_ms(1900) == 2200);
    for (int ms = 0; ms < 3200; ms++)
        assert(sprite_index(WORKING, ms, 0, 0) == TYPING_START + ms * 60 / 1000 % 96);

    const enum Pose poses[] = { IDLE, IDLE, WAITING, COMPLETED, THINKING };
    const int starts[] = { 480, 4780, 0, 0, 0 };
    for (size_t i = 0; i < sizeof poses / sizeof poses[0]; i++) {
        for (int ms = 0; ms < 800; ms++) {
            int frame = GESTURE_START + i * 24 + ms * 30 / 1000;
            assert(sprite_index(poses[i], starts[i] + ms, 0, 0) == frame);
            assert(sprite_index(poses[i], starts[i] + ms, 0, BLINK_STEPS) == frame);
        }
        assert(sprite_index(poses[i], starts[i] + 800, 0, 0) == (int)poses[i]);
    }
    for (int side = 0; side < 2; side++) {
        int start = GESTURE_START + side * STEPS;
        assert(idle_after_tap(80, side, false, 0) == sprite_index(IDLE, 0, 0, BLINK_STEPS));
        for (int ms = 0; ms < GESTURE_MS; ms++) {
            int frame = start + ms * GESTURE_FPS / 1000;
            assert(idle_after_tap(ms, side, true, 0) == frame);
            assert(idle_after_tap(ms + BLINK_MS, side, false, 0) == frame);
        }
        assert(idle_after_tap(GESTURE_MS, side, true, 0) == IDLE);
        assert(idle_after_tap(GESTURE_MS + BLINK_MS, side, false, 0) == IDLE);
    }
    assert(sprite_index(IDLE, 479, 0, 0) == IDLE);
    assert(sprite_index(WAITING, 7400, 0, 0) == sprite_index(WAITING, 0, 0, 0));
    assert(sprite_index(COMPLETED, 12000, 0, 0) == COMPLETED);
    assert(sprite_index(SLEEP, 90000, 0, BLINK_STEPS) == SLEEP);
    for (int ms = 0; ms < 1280; ms++) {
        int frame = sprite_index(THINKING, ms, 0, 0);
        assert(sprite_index(THINKING, ms + 1280, 0, 0) == frame);
        if (ms >= 800) {
            assert(frame == THINKING);
            assert(sprite_index(THINKING, ms, 0, 1) != frame);
        }
    }
    assert(blink_phase(-1) == 0 && blink_phase(180) == 0);
    const int phases[] = { 1, 2, 3, 4, 4, 4, 4, 3, 2, 2, 1 };
    for (size_t i = 0; i < sizeof phases / sizeof phases[0]; i++)
        assert(blink_phase((i * 1000 + 59) / 60) == phases[i]);
    assert(sprite_index(LISTENING, 0, 0, 0) == LISTENING);
    assert(sprite_index(LISTENING, 0, 100, 0) == VOICE_START + LEVELS - 1);
}

static void transitions(void) {
    const enum Pose path[] = { IDLE, LISTENING, THINKING, WORKING, WAITING, WORKING, COMPLETED, IDLE, SLEEP };
    const int durations[] = { 0, 100, 200, 250, 200, 250, 300, 200, 600 };
    for (size_t i = 1; i < sizeof path / sizeof *path; i++) {
        PoseTransition motion = pose_change(pose_still(path[i - 1]), path[i], 0);
        assert(motion.pose == path[i] && motion.duration_ms == durations[i]);
        for (int ms = 0; ms < durations[i]; ms++) {
            int frame = pose_frame(motion, ms, 100, BLINK_STEPS);
            assert(frame == IDLE || (frame >= TRANSITION_START && frame < SPRITES));
        }
        for (int ms = 0; ms <= GESTURE_MS; ms++) {
            int level = ms ? 100 : 0;
            assert(pose_frame(motion, durations[i] + ms, level, 0) == sprite_index(path[i], ms, level, 0));
        }
    }

    PoseTransition typing = pose_change(pose_still(IDLE), WORKING, 0);
    int laptop = pose_frame(typing, 140, 0, 0);
    PoseTransition waiting = pose_change(typing, WAITING, 140);
    assert(pose_frame(waiting, 0, 0, 0) == laptop);
    int lowering = pose_frame(waiting, 40, 0, 0);
    assert(lowering >= transition_start(WORKING) && lowering < laptop);

    PoseTransition resume = pose_change(waiting, WORKING, 40);
    assert(pose_frame(resume, 0, 0, 0) == lowering);
    assert(pose_frame(resume, 60, 0, 0) > lowering);
    assert(resume.duration_ms < typing.duration_ms);
    assert(pose_frame(resume, resume.duration_ms, 0, 0) == TYPING_START);

    PoseTransition listening = pose_change(waiting, LISTENING, 40);
    assert(pose_frame(listening, 0, 0, 0) == lowering);
    assert(pose_frame(listening, 100, 100, 0) == VOICE_START + LEVELS - 1);
    PoseTransition released = pose_change(listening, THINKING, 80);
    assert(pose_frame(released, 0, 0, 0) == pose_frame(listening, 80, 0, 0));
    assert(pose_frame(released, 200, 0, 0) == THOUGHT_START);

    PoseTransition sleep = pose_change(pose_still(IDLE), SLEEP, 0);
    PoseTransition wake = pose_change(sleep, IDLE, 250);
    assert(pose_frame(wake, 0, 0, 0) == pose_frame(sleep, 250, 0, 0));
    assert(pose_frame(wake, wake.duration_ms - 1, 0, 0) == transition_start(SLEEP));
    assert(pose_frame(wake, wake.duration_ms, 0, 0) == IDLE);

    PoseTransition happy = pose_change(pose_still(WORKING), COMPLETED, 0);
    int peak = pose_frame(happy, 650, 0, 0);
    listening = pose_change(happy, LISTENING, 650);
    assert(pose_frame(listening, 0, 0, 0) == peak);
    int settling = pose_frame(listening, 17, 0, 0);
    assert(settling != peak && settling >= GESTURE_START + 3 * STEPS && settling < THOUGHT_START);
    released = pose_change(listening, THINKING, 17);
    assert(pose_frame(released, 0, 0, 0) == settling);
    assert(pose_frame(listening, 100, 100, 0) == VOICE_START + LEVELS - 1);

    PoseTransition done = pose_change(pose_still(WORKING), COMPLETED, 100);
    int contact = sprite_index(WORKING, 100, 0, 0);
    assert(pose_frame(done, 0, 0, 0) == contact);
    assert(pose_frame(done, 34, 0, 0) > contact);
    assert(pose_frame(done, 300, 0, 0) == sprite_index(COMPLETED, 0, 0, 0));

    PoseTransition glance = pose_change(pose_still(IDLE), THINKING, FOCUS_MS + 250);
    PoseTransition back = pose_change(glance, IDLE, 20);
    assert(pose_frame(back, 0, 0, 0) == pose_frame(glance, 20, 0, 0));
    assert(pose_frame(back, back.duration_ms, 0, 0) == IDLE);
}

static uint16_t pixels[WIDTH * HEIGHT], panel[WIDTH * HEIGHT], reference[WIDTH * HEIGHT];

static int draw(const uint32_t *sprites, int previous, int frame) {
    SpriteDamage damage = sprite_draw(sprites, previous, frame, pixels);
    assert(damage.count <= SPRITE_RECTS);
    if (damage.count < 0) memcpy(panel, pixels, sizeof panel);
    if (damage.count > 0 && frame % SPRITES >= TYPING_START && frame == previous + 1)
        assert(memcmp(panel, pixels, sizeof panel));
    for (int i = 0; i < damage.count; i++) {
        SpriteRect r = damage.rects[i];
        assert(r.x1 >= SPRITE_X && r.x1 < r.x2 && r.x2 < SPRITE_X + WIDTH);
        assert(r.y1 >= SPRITE_Y && r.y1 < r.y2 && r.y2 < SPRITE_Y + HEIGHT);
        assert(!(r.x1 % 2) && !(r.y1 % 2) && r.x2 % 2 && r.y2 % 2);
        for (int j = 0; j < i; j++) {
            SpriteRect earlier = damage.rects[j];
            assert(r.x1 > earlier.x2 || r.x2 < earlier.x1 || r.y1 > earlier.y2 || r.y2 < earlier.y1);
        }
        for (int y = r.y1; y <= r.y2; y++) {
            int offset = (y - SPRITE_Y) * WIDTH + r.x1 - SPRITE_X;
            memcpy(panel + offset, pixels + offset, (r.x2 - r.x1 + 1) * sizeof(*pixels));
        }
    }
    memset(reference, 0xff, sizeof reference);
    assert(sprite_draw(sprites, -1, frame, reference).count < 0);
    assert(!memcmp(reference, pixels, sizeof pixels));
    assert(!memcmp(reference, panel, sizeof panel));
    return damage.count;
}

static void animation(const uint32_t *sprites, int start, int length) {
    int previous = start + length - 1;
    draw(sprites, -1, previous);
    for (int i = 0; i < length; i++) {
        int count = draw(sprites, previous, start + i);
        assert(count >= 0);
        if (length == TYPING_FRAMES) assert((count == 0) == (i > 36 && i <= 48));
        previous = start + i;
    }
    for (int i = 0; i < length; i++) {
        int next = start + i * 5 % length;
        draw(sprites, previous, next);
        previous = next;
    }
}

static void interruptions(const uint32_t *sprites, int base) {
    const int blink_at[POSES] = { [IDLE] = 2000, [THINKING] = 900, [WORKING] = 600, [WAITING] = 2000,
                                  [ERROR] = 2000, [OFFLINE] = 2000 };
    for (int i = 0; i < BLINK_POSES; i++) {
        enum Pose pose = blink_poses[i];
        int ms = blink_at[pose];
        int previous = base + sprite_index(pose, ms - 17, 0, 0);
        draw(sprites, -1, previous);
        for (int age = 0; age <= BLINK_MS; age += 18) {
            int frame = base + sprite_index(pose, ms + age, 0, blink_phase(age));
            int count = draw(sprites, previous, frame);
            assert(frame == previous ? count == 0 : count > 0);
            previous = frame;
        }
    }
    int previous = base + LISTENING;
    draw(sprites, -1, previous);
    const int levels[] = { 100, 20, 80, 60, 50, 0 };
    for (size_t i = 0; i < sizeof levels / sizeof levels[0]; i++) {
        int frame = base + sprite_index(LISTENING, 0, levels[i], 0);
        assert(draw(sprites, previous, frame) > 0);
        previous = frame;
    }
    int held = base + sprite_index(WORKING, 600, 0, 0);
    int end = base + sprite_index(WORKING, 800, 0, 0);
    draw(sprites, -1, end);
    assert(draw(sprites, end, held) == 0);
}

static void transition_artwork(const uint32_t *sprites, int base) {
    int previous = base + IDLE;
    draw(sprites, -1, previous);
    int first = TRANSITION_START;
    PoseTransition motion = pose_still(IDLE);
    for (enum Pose pose = LISTENING; pose <= SLEEP; pose++) {
        for (int reverse = 0; reverse < 2; reverse++) {
            motion = pose_change(motion, reverse ? IDLE : pose, motion.duration_ms);
            int steps = 0;
            for (int tick = 0; tick * 1000 < motion.duration_ms * PANEL_HZ; tick++) {
                int ms = (tick * 1000 + PANEL_HZ - 1) / PANEL_HZ;
                int frame = base + pose_frame(motion, ms, 0, 0);
                if (frame == previous) continue;
                int i = reverse ? transition_steps[pose] - steps - 1 : steps;
                assert(frame == base + first + i);
                int count = draw(sprites, previous, frame);
                if (steps) assert(count >= 0);
                previous = frame;
                steps++;
            }
            assert(steps == transition_steps[pose]);
            int settled = base + pose_frame(motion, motion.duration_ms, 0, 0);
            draw(sprites, previous, settled);
            previous = settled;
        }
        first += transition_steps[pose];
    }
    assert(first == SPRITES);

    PoseTransition working = pose_change(pose_still(IDLE), WORKING, 0);
    previous = base + pose_frame(working, 180, 0, 0);
    draw(sprites, -1, previous);
    PoseTransition listening = pose_change(working, LISTENING, 180);
    for (int ms = 0; ms <= 100; ms += 25) {
        int frame = base + pose_frame(listening, ms, 100, 0);
        draw(sprites, previous, frame);
        previous = frame;
    }
}

static void steady_laptop(const uint32_t *sprites, int base) {
    // The lid stays still through keystrokes and blinks, including the shaded sticker edges.
    enum { LEFT = 98, RIGHT = 292, TOP = 236, BOTTOM = 279 };
    int first = base + TYPING_START;
    draw(sprites, -1, first);
    uint16_t lid[BOTTOM - TOP][RIGHT - LEFT];
    for (int y = TOP; y < BOTTOM; y++)
        memcpy(lid[y - TOP], pixels + y * WIDTH + LEFT, sizeof lid[0]);
    for (int i = 1; i < TYPING_FRAMES + BLINK_STEPS; i++) {
        int frame = i < TYPING_FRAMES ? first + i : base + sprite_index(WORKING, 0, 0, i - TYPING_FRAMES + 1);
        draw(sprites, -1, frame);
        for (int y = TOP; y < BOTTOM; y++)
            assert(!memcmp(lid[y - TOP], pixels + y * WIDTH + LEFT, sizeof lid[0]));
    }
}

static void artwork(const uint32_t *sprites) {
    for (int i = 0; i < 2 * SPRITES; i++) {
        draw(sprites, i - 1, i);
        SpriteRect bounds = sprite_bounds(sprites, i);
        for (int j = 0; j < WIDTH * HEIGHT; j++) {
            if (!pixels[j]) continue;
            int x = SPRITE_X + j % WIDTH, y = SPRITE_Y + j / WIDTH;
            assert(x >= bounds.x1 && y >= bounds.y1 && x <= bounds.x2 && y <= bounds.y2);
        }
        for (int x = 0; x < WIDTH; x++) {
            assert(!pixels[x] && !pixels[WIDTH * (HEIGHT - 1) + x]);
        }
        for (int y = 0; y < HEIGHT; y++) {
            assert(!pixels[y * WIDTH] && !pixels[(y + 1) * WIDTH - 1]);
        }
    }
    for (int base = 0; base < 2 * SPRITES; base += SPRITES) {
        for (int start = GESTURE_START; start < TYPING_START; start += STEPS)
            animation(sprites, base + start, STEPS);
        animation(sprites, base + TYPING_START, TYPING_FRAMES);
        interruptions(sprites, base);
        transition_artwork(sprites, base);
        steady_laptop(sprites, base);
    }
    draw(sprites, -1, TYPING_START + 29);
    assert(draw(sprites, TYPING_START + 29, SPRITES + TYPING_START + 31) < 0);
}

static void rejects_invalid_records(const uint32_t *sprites) {
    uint32_t size = sprites[2 * SPRITES];
    uLongf capacity = compressBound(size);
    uint8_t *pack = malloc(sizeof size + capacity);
    assert(pack);
    memcpy(pack, &size, sizeof size);
    assert(compress2(pack + sizeof size, &capacity, (uint8_t *)sprites, size, Z_BEST_SPEED) == Z_OK);
    assert(!sprites_load(pack, sizeof size + capacity));
    free(pack);
}

int main(void) {
    timing();
    transitions();
    FILE *file = fopen("main/companions.bin", "rb");
    assert(file && !fseek(file, 0, SEEK_END));
    size_t size = ftell(file);
    rewind(file);
    uint8_t *pack = malloc(size);
    assert(pack && fread(pack, 1, size, file) == size);
    fclose(file);
    uint32_t *sprites = sprites_load(pack, size);
    assert(sprites);
    assert(!sprites_load(pack, 1));
    assert(!sprites_load(pack, size - 1));
    pack[size - 1] ^= 1;
    assert(!sprites_load(pack, size));
    free(pack);
    artwork(sprites);
    uint16_t *first = (uint16_t *)((uint8_t *)sprites + sprites[0]);
    uint16_t x1 = first[1];
    first[1] = 0;
    rejects_invalid_records(sprites);
    first[1] = x1;
    sprites[1] = sprites[2 * SPRITES] + 1;
    rejects_invalid_records(sprites);
    free(sprites);
}
