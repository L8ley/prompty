#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "mbedtls/sha256.h"
#include "identity.h"

static int random_bytes(void *ctx, unsigned char *out, size_t length) {
    (void)ctx;
    FILE *file = fopen("/dev/urandom", "rb");
    assert(file);
    assert(fread(out, 1, length, file) == length);
    assert(fclose(file) == 0);
    return 0;
}

static bool probe(const char *text, uint8_t *nonce) {
    cJSON *json = cJSON_ParseWithOpts(text, NULL, true);
    assert(json);
    bool valid = decode_probe(json, nonce);
    cJSON_Delete(json);
    return valid;
}

int main(void) {
    uint8_t nonce[NONCE_BYTES];
    assert(!probe("{}", nonce));
    assert(!probe("{\"type\":\"probe\",\"nonce\":1}", nonce));
    assert(!probe("{\"type\":\"probe\",\"nonce\":\"AA==\"}", nonce));
    assert(!probe("{\"type\":\"probe\",\"nonce\":\"!AECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=\"}", nonce));
    assert(!probe("{\"type\":\"probe\",\"nonce\":\"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8A\"}", nonce));
    assert(!probe("{\"type\":\"voice\",\"nonce\":\"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=\"}", nonce));
    assert(probe("{\"type\":\"probe\",\"nonce\":\"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=\"}", nonce));
    for (size_t i = 0; i < sizeof nonce; i++) assert(nonce[i] == i);

    mbedtls_ecdsa_context key;
    mbedtls_ecdsa_init(&key);
    assert(mbedtls_ecdsa_genkey(&key, MBEDTLS_ECP_DP_SECP256R1, random_bytes, NULL) == 0);
    BoardProof proof;
    assert(sign_probe(&key, nonce, &proof, random_bytes));
    uint8_t signature[MBEDTLS_ECDSA_MAX_SIG_LEN(256)], public_key[65], digest[32];
    size_t signature_size, size;
    assert(!mbedtls_base64_decode(signature, sizeof signature, &signature_size,
                                  proof.signature, strlen((char *)proof.signature)));
    assert(!mbedtls_base64_decode(public_key, sizeof public_key, &size, proof.key, strlen((char *)proof.key)));
    assert(size == sizeof public_key && public_key[0] == 4);
    uint8_t challenge[NONCE_BYTES + PUBLIC_KEY_BYTES];
    memcpy(challenge, nonce, NONCE_BYTES);
    memcpy(challenge + NONCE_BYTES, public_key, PUBLIC_KEY_BYTES);
    assert(!mbedtls_sha256(challenge, sizeof challenge, digest, 0));
    uint32_t checksum = 0;
    for (int i = 0; i < 4; i++) checksum = (checksum << 8) | digest[i];
    assert(proof.code == checksum % 1000000);
    assert(!mbedtls_ecdsa_read_signature(&key, digest, sizeof digest, signature, signature_size));

    uint8_t saved[32];
    assert(!mbedtls_ecp_write_key_ext(&key, &size, saved, sizeof saved));
    assert(size == sizeof saved);
    mbedtls_ecdsa_free(&key);
    mbedtls_ecdsa_init(&key);
    assert(!mbedtls_ecp_read_key(MBEDTLS_ECP_DP_SECP256R1, &key, saved, sizeof saved));
    assert(!mbedtls_ecp_keypair_calc_public(&key, random_bytes, NULL));
    BoardProof next;
    nonce[0] ^= 1;
    assert(sign_probe(&key, nonce, &next, random_bytes));
    assert(!strcmp((char *)proof.key, (char *)next.key));
    memcpy(challenge, nonce, NONCE_BYTES);
    assert(!mbedtls_sha256(challenge, sizeof challenge, digest, 0));
    assert(mbedtls_ecdsa_read_signature(&key, digest, sizeof digest, signature, signature_size) != 0);
    mbedtls_ecdsa_free(&key);
    return 0;
}
