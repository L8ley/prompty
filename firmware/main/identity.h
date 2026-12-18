#pragma once

#include "mbedtls/base64.h"
#include "mbedtls/ecdsa.h"
#include "mbedtls/md.h"
#include "protocol.h"

enum { CODE_RANGE = 1000000, NONCE_BYTES = 32, PRIVATE_KEY_BYTES = 32, PUBLIC_KEY_BYTES = 1 + 2 * PRIVATE_KEY_BYTES,
       SIGNATURE_BYTES = MBEDTLS_ECDSA_MAX_SIG_LEN(8 * PRIVATE_KEY_BYTES) };
#define BASE64_LENGTH(bytes) (4 * (((bytes) + 2) / 3))

typedef struct {
    unsigned code;
    unsigned char key[BASE64_LENGTH(PUBLIC_KEY_BYTES) + 1];
    unsigned char signature[BASE64_LENGTH(SIGNATURE_BYTES) + 1];
} BoardProof;

static inline bool decode_probe(cJSON *root, uint8_t *nonce) {
    const char *type = string_field(root, "type");
    const char *encoded = string_field(root, "nonce");
    size_t length;
    return type && !strcmp(type, "probe") && encoded && strlen(encoded) == BASE64_LENGTH(NONCE_BYTES) &&
           !mbedtls_base64_decode(nonce, NONCE_BYTES, &length, (const unsigned char *)encoded, strlen(encoded)) &&
           length == NONCE_BYTES;
}

static inline bool sign_probe(mbedtls_ecdsa_context *key, const uint8_t *nonce, BoardProof *proof,
                              mbedtls_f_rng_t *random_bytes) {
    uint8_t digest[32], challenge[NONCE_BYTES + PUBLIC_KEY_BYTES], signature[SIGNATURE_BYTES];
    memcpy(challenge, nonce, NONCE_BYTES);
    uint8_t *public_key = challenge + NONCE_BYTES;
    size_t written, length;
    const mbedtls_md_info_t *sha256 = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
    if (!sha256 || mbedtls_ecp_write_public_key(key, MBEDTLS_ECP_PF_UNCOMPRESSED, &length,
                                                  public_key, PUBLIC_KEY_BYTES) ||
        length != PUBLIC_KEY_BYTES || mbedtls_md(sha256, challenge, sizeof challenge, digest)) return false;
    uint32_t prefix = (uint32_t)digest[0] << 24 | (uint32_t)digest[1] << 16 | digest[2] << 8 | digest[3];
    proof->code = prefix % CODE_RANGE;
    return !mbedtls_base64_encode(proof->key, sizeof proof->key, &written, public_key, length) &&
           !mbedtls_ecdsa_write_signature(key, MBEDTLS_MD_SHA256, digest, sizeof digest, signature,
                                          sizeof signature, &length, random_bytes, NULL) &&
           !mbedtls_base64_encode(proof->signature, sizeof proof->signature, &written, signature, length);
}

bool board_proof(const uint8_t *nonce, BoardProof *proof);
