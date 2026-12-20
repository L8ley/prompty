#include "esp_log.h"
#include "nvs_flash.h"
#include "prompty.h"

SemaphoreHandle_t model_lock;

int64_t now_ms(void) { return esp_timer_get_time() / 1000; }

void app_main(void) {
    ESP_ERROR_CHECK(nvs_flash_init());
    model_lock = xSemaphoreCreateMutex();
    ESP_ERROR_CHECK(model_lock ? ESP_OK : ESP_ERR_NO_MEM);
    start_screen();
    start_microphone();
    start_bluetooth();
    start_usb();
    ESP_LOGI("prompty", "Ready. Internal heap %u",
             (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL));
}
