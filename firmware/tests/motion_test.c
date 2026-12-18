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
