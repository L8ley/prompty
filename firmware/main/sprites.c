#include "sprites.h"
#include <stdlib.h>
#include <string.h>
#include <zlib.h>
#ifdef ESP_PLATFORM
#include "esp_heap_caps.h"
#endif

enum { FRAMES = 2 * SPRITES, PALETTE_SIZE = 256 };

typedef struct {
    uint16_t count;
    SpriteRect bounds;
    SpriteRect rects[];
} Record;

static bool voice_level(int frame) {
    int index = frame % SPRITES;
    return index >= VOICE_START && index < GESTURE_START;
}

static int keyframe(int frame) {
    int index = frame % SPRITES;
    if (index < GESTURE_START) return frame;
    if (index < TYPING_START) return frame - (index - GESTURE_START) % STEPS;
    if (index < TRANSITION_START) return frame - (index - TYPING_START) % TYPING_HOLD;
    int start = TRANSITION_START;
    for (int pose = LISTENING; pose < POSES && index >= start + transition_steps[pose]; pose++)
        start += transition_steps[pose];
    return frame - index + start;
}

static const Record *record(const uint32_t *offsets, int frame) {
    return (const Record *)((const uint8_t *)offsets + offsets[frame]);
}

static const uint16_t *palette(const Record *sprite) {
    return (const uint16_t *)(sprite->rects + sprite->count);
}

SpriteRect sprite_bounds(const uint32_t *sprites, int frame) {
    while (sprites[frame] == sprites[frame + 1]) frame--;
    return record(sprites, frame)->bounds;
}

static bool inside_canvas(SpriteRect r) {
    return r.x1 <= r.x2 && r.y1 <= r.y2 && r.x1 >= SPRITE_X && r.x2 < SPRITE_X + WIDTH &&
           r.y1 >= SPRITE_Y && r.y2 < SPRITE_Y + HEIGHT;
}

static bool valid_sprites(const uint32_t *offsets, uint32_t size) {
    if (offsets[0] != (FRAMES + 1) * sizeof(uint32_t) || offsets[FRAMES] != size) return false;
    for (int i = 0; i < FRAMES; i++) {
        uint32_t start = offsets[i], end = offsets[i + 1];
        if (end < start || end > size || end % sizeof(uint16_t)) return false;
        bool complete = keyframe(i) == i && !voice_level(i);
        if (keyframe(i) != i && start == end) continue;
        if (end - start < sizeof(Record)) return false;
        const Record *sprite = record(offsets, i);
        if (!inside_canvas(sprite->bounds) || sprite->count > SPRITE_RECTS || end - start < sizeof(Record) +
            sprite->count * sizeof(SpriteRect) + PALETTE_SIZE * sizeof(uint16_t)) return false;
        for (int j = 0; j < sprite->count; j++) {
            SpriteRect r = sprite->rects[j];
            if (!inside_canvas(r) || r.x1 % 2 || r.y1 % 2 || !(r.x2 % 2) || !(r.y2 % 2)) return false;
        }
        const uint16_t *run = palette(sprite) + PALETTE_SIZE;
        const uint16_t *limit = (const uint16_t *)record(offsets, i + 1);
        int pixels = 0;
        while (run < limit) {
            int word = *run++, length = word >> 8;
            if (complete && !length) return false;
            pixels += length ? length : word + 1;
            if (pixels > WIDTH * HEIGHT) return false;
        }
        if (complete && pixels != WIDTH * HEIGHT) return false;
    }
    return true;
}

uint32_t *sprites_load(const uint8_t *pack, size_t pack_size) {
    uint32_t size;
    if (pack_size <= sizeof size) return NULL;
    memcpy(&size, pack, sizeof size);
    if (size < (FRAMES + 1) * sizeof(uint32_t)) return NULL;
#ifdef ESP_PLATFORM
    uint32_t *sprites = heap_caps_malloc(size, MALLOC_CAP_SPIRAM);
#else
    uint32_t *sprites = malloc(size);
#endif
    if (!sprites) return NULL;
    uLongf written = size;
    uLong consumed = pack_size - sizeof size;
    if (uncompress2((Bytef *)sprites, &written, pack + sizeof size, &consumed) != Z_OK ||
        written != size || consumed != pack_size - sizeof size || !valid_sprites(sprites, size)) {
        free(sprites);
        return NULL;
    }
    return sprites;
}

static void apply(const uint32_t *offsets, int frame, uint16_t *pixels) {
    const uint16_t *colors = palette(record(offsets, frame));
    const uint16_t *run = colors + PALETTE_SIZE;
    const uint16_t *end = (const uint16_t *)record(offsets, frame + 1);
    while (run < end) {
        int word = *run++, length = word >> 8;
        if (!length) {
            pixels += word + 1;
            continue;
        }
        uint16_t color = colors[word & 255];
        while (length--) *pixels++ = color;
    }
}

// Merge overlapping transfers when a late tick spans multiple frames.
static void include(SpriteDamage *damage, const Record *sprite) {
    if (!damage->count) {
        damage->count = sprite->count;
        memcpy(damage->rects, sprite->rects, sprite->count * sizeof(SpriteRect));
        return;
    }
    for (int i = 0; i < sprite->count; i++) {
        SpriteRect r = sprite->rects[i];
        for (int j = 0; j < damage->count;) {
            SpriteRect other = damage->rects[j];
            if (other.x2 < r.x1 || other.x1 > r.x2 || other.y2 < r.y1 || other.y1 > r.y2) {
                j++;
                continue;
            }
            if (other.x1 < r.x1) r.x1 = other.x1;
            if (other.y1 < r.y1) r.y1 = other.y1;
            if (other.x2 > r.x2) r.x2 = other.x2;
            if (other.y2 > r.y2) r.y2 = other.y2;
            damage->rects[j] = damage->rects[--damage->count];
            j = 0;
        }
        if (damage->count == SPRITE_RECTS) {
            damage->count = -1;
            return;
        }
        damage->rects[damage->count++] = r;
    }
}

static int group(int index) {
    if (index < POSES) return index;
    if (index < VOICE_START) return blink_poses[(index - POSES) / BLINK_STEPS];
    if (index < GESTURE_START) return LISTENING;
    if (index < TYPING_START) return index - (index - GESTURE_START) % STEPS;
    return TYPING_START;
}

static SpriteDamage changes(const uint32_t *offsets, int previous, int frame) {
    SpriteDamage full = { .count = -1 }, damage = {0};
    int base = frame - frame % SPRITES;
    if (previous < base || previous >= base + SPRITES) return full;
    int from = previous - base, to = frame - base;
    if (from >= TRANSITION_START || to >= TRANSITION_START) {
        if (keyframe(previous) != keyframe(frame)) return full;
        // A reversed transition crosses the same pixel changes in the opposite order.
        int first = previous < frame ? previous : frame;
        int last = previous < frame ? frame : previous;
        for (int i = first + 1; i <= last && damage.count >= 0; i++)
            if (offsets[i] != offsets[i + 1]) include(&damage, record(offsets, i));
        return damage;
    }
    if (from == WORKING || to == WORKING) return full;
    if (group(from) == group(to) && to < GESTURE_START) {
        include(&damage, record(offsets, frame));
        return damage;
    }
    // A working blink replaces the held typing frame, even when a tick misses the pause.
    if (group(from) == WORKING) {
        include(&damage, record(offsets, previous));
        from = TYPING_START + TYPING_HOLD;
    } else if (group(to) == WORKING) {
        include(&damage, record(offsets, frame));
        to = TYPING_START + TYPING_HOLD;
    }
    int start = group(to);
    if (group(from) != start) return full;
    int count = start == TYPING_START ? TYPING_FRAMES : STEPS;
    while (from != to && damage.count >= 0) {
        from = start + (from + 1 - start) % count;
        int i = base + from;
        if (offsets[i] != offsets[i + 1]) include(&damage, record(offsets, i));
    }
    return damage;
}

SpriteDamage sprite_draw(const uint32_t *sprites, int previous, int frame, uint16_t *pixels) {
    // Empty delta records share the end offset of the held frame.
    if (previous >= 0 && sprites[previous + 1] == sprites[frame + 1]) return (SpriteDamage){0};
    if (voice_level(frame)) {
        int base = frame - frame % SPRITES;
        if (previous < base || previous >= base + SPRITES || group(previous - base) != LISTENING)
            apply(sprites, base + LISTENING, pixels);
    }
    int first = keyframe(frame);
    if (previous >= first && previous < frame) first = previous + 1;
    for (int i = first; i <= frame; i++)
        if (sprites[i] != sprites[i + 1]) apply(sprites, i, pixels);
    return changes(sprites, previous, frame);
}
