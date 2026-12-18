#include <stdatomic.h>
#include "bsp/esp-bsp.h"
#include "driver/i2s_tdm.h"
#include "esp_codec_dev_defaults.h"
#include "esp_log.h"
#include "mbedtls/platform_util.h"
#include "prompty.h"

enum { TALK_KEY = GPIO_NUM_0, POLL_MS = 5, TDM_SLOTS = 4, RECORD_PRIORITY = 7,
       DMA_BUFFERS = 10, READ_TIMEOUT_MS = (DMA_BUFFERS - 1) * FRAME_MS,
       NOISE_FLOOR = 64, SPEECH_LEVEL = 2400, MIC_GAIN_DB = 30 };
static i2s_chan_handle_t receiver;
static atomic_bool overrun;

static bool overflow(i2s_chan_handle_t handle, i2s_event_data_t *event, void *context) {
    atomic_store(&overrun, true);
    return false;
}

static bool init_receiver(void) {
    i2s_chan_config_t channel = I2S_CHANNEL_DEFAULT_CONFIG(CONFIG_BSP_I2S_NUM, I2S_ROLE_MASTER);
    // The driver keeps one buffer for DMA and queues the rest for the recorder.
    channel.dma_desc_num = DMA_BUFFERS;
    channel.dma_frame_num = SAMPLES;
    if (i2s_new_channel(&channel, NULL, &receiver) != ESP_OK) return false;
    // Slot 0 is the front mic. Slot 1 carries the speaker reference.
    i2s_tdm_config_t input = {
        .clk_cfg = I2S_TDM_CLK_DEFAULT_CONFIG(RATE),
        .slot_cfg = I2S_TDM_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO, I2S_TDM_SLOT0),
        .gpio_cfg = {.mclk = BSP_I2S_MCLK, .bclk = BSP_I2S_SCLK, .ws = BSP_I2S_LCLK,
                     .dout = I2S_GPIO_UNUSED, .din = BSP_I2S_DSIN},
    };
    input.slot_cfg.total_slot = TDM_SLOTS;
    i2s_event_callbacks_t callbacks = {.on_recv_q_ovf = overflow};
    if (i2s_channel_init_tdm_mode(receiver, &input) != ESP_OK ||
        i2s_channel_register_event_callback(receiver, &callbacks, NULL) != ESP_OK) return false;

    audio_codec_i2c_cfg_t bus = {
        .port = BSP_I2C_NUM, .addr = ES7210_CODEC_DEFAULT_ADDR, .bus_handle = bsp_i2c_get_handle(),
    };
    es7210_codec_cfg_t config = {
        .ctrl_if = audio_codec_new_i2c_ctrl(&bus),
        .mic_selected = ES7210_SEL_MIC1 | ES7210_SEL_MIC2 | ES7210_SEL_MIC3,
    };
    const audio_codec_if_t *codec = es7210_codec_new(&config);
    esp_codec_dev_sample_info_t format = {.sample_rate = RATE, .bits_per_sample = 16, .channel = TDM_SLOTS};
    return codec && codec->set_fs(codec, &format) == ESP_CODEC_DEV_OK &&
           codec->enable(codec, true) == ESP_CODEC_DEV_OK &&
           codec->set_mic_gain(codec, MIC_GAIN_DB) == ESP_CODEC_DEV_OK;
}

static int meter(int previous, const int16_t *pcm) {
    int energy = 0;
    for (int i = 0; i < SAMPLES; i++) energy += abs(pcm[i]);
    int amplitude = energy / SAMPLES - NOISE_FLOOR;
    int level = amplitude * 100 / SPEECH_LEVEL;
    int decay = previous * 4 / 5;
    if (level < decay) return decay;
    return level > 100 ? 100 : level;
}

static void record(void *arg) {
    Button button = {0};
    int16_t pcm[SAMPLES];
    for (;;) {
        bool active = button.recording;
        size_t bytes = 0;
        esp_err_t result = ESP_OK;
        if (active) {
            result = i2s_channel_read(receiver, pcm, sizeof pcm, &bytes, READ_TIMEOUT_MS);
        } else {
            vTaskDelay(pdMS_TO_TICKS(POLL_MS));
        }
        bool pressed = gpio_get_level(TALK_KEY) == 0;
        xSemaphoreTake(model_lock, portMAX_DELAY);
        bool capturing = model.voice == STARTING || model.voice == RECORDING;
        bool enabled = model.online && !model.picking && !model.selecting && selected() &&
                       selected()->can_talk && (active ? capturing : model.voice == READY);
        if (!active && enabled && pressed && button.armed && !target_visible()) {
            enabled = false;
            notice("Verify session, then hold.");
        }
        enum Action action = button_event(&button, pressed, enabled, model.cancel);
        if (action == FRAME || action == END) {
            bool complete = result == ESP_OK && bytes == sizeof pcm && !atomic_load(&overrun);
            if (complete && action == END) {
                // Only the frame spanning release can be discarded. A backlog could cut off the last words.
                complete = i2s_channel_read(receiver, pcm, sizeof pcm, &bytes, 0) == ESP_ERR_TIMEOUT && !bytes;
            }
            if (!complete) {
                notice(result == ESP_ERR_TIMEOUT ? "Mic timed out. Try again." : "Mic lost audio. Try again.");
            }
            if (!complete || (action == FRAME && !send_voice(FRAME, pcm))) {
                button.recording = false;
                action = CANCEL;
            } else if (action == FRAME) {
                model.level = meter(model.level, pcm);
                model.version++;
            }
        }
        if (action == BEGIN) {
            atomic_store(&overrun, false);
            if (i2s_channel_enable(receiver) != ESP_OK) {
                button.recording = false;
                notice("Microphone unavailable.");
            } else if (!send_voice(BEGIN, NULL)) {
                button.recording = false;
                ESP_ERROR_CHECK(i2s_channel_disable(receiver));
            }
        } else if (action == END || action == CANCEL) {
            ESP_ERROR_CHECK(i2s_channel_disable(receiver));
            if (capturing) send_voice(action, NULL);
            model.level = 0;
            model.version++;
        }
        model.cancel = false;
        xSemaphoreGive(model_lock);
        if (active) mbedtls_platform_zeroize(pcm, sizeof pcm);
    }
}

void start_microphone(void) {
    gpio_config_t button = {
        .pin_bit_mask = 1ULL << TALK_KEY, .mode = GPIO_MODE_INPUT, .pull_up_en = GPIO_PULLUP_ENABLE,
    };
    ESP_ERROR_CHECK(gpio_config(&button));
    bool ready = init_receiver();
    xSemaphoreTake(model_lock, portMAX_DELAY);
    model.mic_ready = ready;
    model.version++;
    xSemaphoreGive(model_lock);
    if (!ready) {
        ESP_LOGE("prompty", "ES7210 input unavailable");
        return;
    }
    ESP_ERROR_CHECK(xTaskCreate(record, "record", 4096, NULL, RECORD_PRIORITY, NULL) == pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
}
