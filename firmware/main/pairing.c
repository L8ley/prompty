#include <string.h>
#include "driver/usb_serial_jtag.h"
#include "esp_random.h"
#include "esp_system.h"
#include "host/ble_hs.h"
#include "mbedtls/platform_util.h"
#include "nimble/nimble_port.h"
#include "nvs_flash.h"
#include "identity.h"
#include "prompty.h"

static const char storage_name[] = "prompty", signing_key[] = "signing_key";

static int random_bytes(void *ctx, unsigned char *out, size_t length) {
    esp_fill_random(out, length);
    return 0;
}

bool board_proof(const uint8_t *nonce, BoardProof *proof) {
    nvs_handle_t storage;
    if (nvs_open(storage_name, NVS_READWRITE, &storage) != ESP_OK) return false;
    uint8_t secret[PRIVATE_KEY_BYTES];
    size_t length = sizeof secret;
    mbedtls_ecdsa_context key;
    mbedtls_ecdsa_init(&key);
    esp_err_t err = nvs_get_blob(storage, signing_key, secret, &length);
    bool ready;
    if (err == ESP_ERR_NVS_NOT_FOUND) {
        ready = !mbedtls_ecdsa_genkey(&key, MBEDTLS_ECP_DP_SECP256R1, random_bytes, NULL) &&
                !mbedtls_ecp_write_key_ext(&key, &length, secret, sizeof secret) && length == sizeof secret &&
                nvs_set_blob(storage, signing_key, secret, length) == ESP_OK && nvs_commit(storage) == ESP_OK;
    } else {
        ready = err == ESP_OK && length == sizeof secret &&
                !mbedtls_ecp_read_key(MBEDTLS_ECP_DP_SECP256R1, &key, secret, length) &&
                !mbedtls_ecp_keypair_calc_public(&key, random_bytes, NULL);
    }
    mbedtls_platform_zeroize(secret, sizeof secret);
    nvs_close(storage);
    bool signed_nonce = ready && sign_probe(&key, nonce, proof, random_bytes);
    mbedtls_ecdsa_free(&key);
    return signed_nonce;
}

static bool erase_key(nvs_handle_t storage, const char *name) {
    esp_err_t err = nvs_erase_key(storage, name);
    return err == ESP_OK || err == ESP_ERR_NVS_NOT_FOUND;
}

static bool forget(void) {
    if (nimble_port_stop() || ble_store_clear()) return false;
    // Remove the legacy Wi-Fi credentials only on an explicit USB reset.
    nvs_handle_t storage;
    if (nvs_open(storage_name, NVS_READWRITE, &storage) != ESP_OK) return false;
    bool removed = erase_key(storage, signing_key) && erase_key(storage, "pair") &&
                   nvs_commit(storage) == ESP_OK;
    nvs_close(storage);
    return removed;
}

static void reply(const char *text) {
    enum { TIMEOUT_MS = 500 };
    usb_serial_jtag_write_bytes(text, strlen(text), pdMS_TO_TICKS(TIMEOUT_MS));
    usb_serial_jtag_wait_tx_done(pdMS_TO_TICKS(TIMEOUT_MS));
}

static void usb_pair(void *arg) {
    char packet[sizeof "PROMPTY?"];
    size_t used = 0;
    bool ready = false;
    for (;;) {
        char ch;
        if (usb_serial_jtag_read_bytes(&ch, 1, portMAX_DELAY) != 1) continue;
        if (ch != '\n') {
            if (used < sizeof packet) packet[used++] = ch;
            continue;
        }
        if (!used) continue;
        bool valid = used < sizeof packet && !memchr(packet, 0, used);
        if (valid) packet[used] = 0;
        bool hello = valid && !strcmp(packet, "PROMPTY?");
        if (ready && valid && !strcmp(packet, "FORGET")) {
            reply(forget() ? "PROMPTY OK\n" : "PROMPTY ERROR\n");
            esp_restart();
        }
        reply(hello ? "PROMPTY/2\n" : "PROMPTY ERROR\n");
        ready = hello;
        used = 0;
    }
}

void start_usb(void) {
    usb_serial_jtag_driver_config_t usb = USB_SERIAL_JTAG_DRIVER_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(usb_serial_jtag_driver_install(&usb));
    ESP_ERROR_CHECK(xTaskCreate(usb_pair, "pair", 6144, NULL, 3, NULL) == pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
}
