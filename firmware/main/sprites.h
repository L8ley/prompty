#pragma once

#include <stddef.h>
#include "motion.h"

enum { SPRITE_X = 33, SPRITE_Y = 60, SPRITE_RECTS = 20 };

typedef struct {
    uint16_t x1, y1, x2, y2;
} SpriteRect;

typedef struct {
    int count;
    SpriteRect rects[SPRITE_RECTS];
} SpriteDamage;

// Returns a validated allocation owned by the caller, or NULL on failure.
uint32_t *sprites_load(const uint8_t *pack, size_t pack_size);
SpriteRect sprite_bounds(const uint32_t *sprites, int frame);

// pixels must contain previous, or pass -1 for a fresh canvas. Rectangles are
// inclusive panel coordinates. A negative count requires a full redraw.
SpriteDamage sprite_draw(const uint32_t *sprites, int previous, int frame, uint16_t *pixels);
