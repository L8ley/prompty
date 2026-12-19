#include "panel.h"
#include "panel_io.h"
#include "prompty.h"
#include "bsp/esp-bsp.h"
#include "bsp/display.h"
#include "bsp/touch.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_ops.h"

enum { STRIP_LINES = 24, STRIP_PIXELS = BSP_LCD_H_RES * STRIP_LINES };
static DMA_ATTR uint16_t strips[2][STRIP_PIXELS];
static esp_lcd_panel_handle_t panel;
static esp_lcd_panel_io_handle_t io;
static lv_indev_t *input;

void panel_wait(lv_display_t *display) {
    (void)display;
    // IDF drains all queued color transfers before a parameter write. -1 omits the command.
    ESP_ERROR_CHECK(esp_lcd_panel_io_tx_param(io, -1, NULL, 0));
}

void panel_write(const lv_area_t *area, const uint16_t *pixels) {
    ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(panel, area->x1, area->y1, area->x2 + 1, area->y2 + 1, pixels));
}

// A short tap can end before the display task gets to read its coordinates.
static void IRAM_ATTR touch_interrupt(esp_lcd_touch_handle_t touch, void *context) {
    cancel_touch(&capture, esp_timer_get_time());
}

lv_display_t *panel_start(void) {
    const esp_lv_adapter_config_t adapter = ESP_LV_ADAPTER_DEFAULT_CONFIG();
    ESP_ERROR_CHECK(esp_lv_adapter_init(&adapter));
    const bsp_display_config_t config = {.max_transfer_sz = sizeof strips[0]};
    ESP_ERROR_CHECK(bsp_display_new(&config, &panel, &io));

    lv_display_t *display = lv_display_create(BSP_LCD_H_RES, BSP_LCD_V_RES);
    ESP_ERROR_CHECK(display ? ESP_OK : ESP_ERR_NO_MEM);
    panel_attach(display, strips[0], strips[1], sizeof strips[0]);

    const bsp_display_cfg_t board = {.touch_flags = {.mirror_x = 1, .mirror_y = 1}};
    esp_lcd_touch_handle_t touch;
    ESP_ERROR_CHECK(bsp_touch_new(&board, &touch));
    esp_lv_adapter_touch_config_t touch_config = ESP_LV_ADAPTER_TOUCH_DEFAULT_CONFIG(display, touch);
    touch_config.callbacks.on_interrupt = touch_interrupt;
    input = esp_lv_adapter_register_touch(&touch_config);
    ESP_ERROR_CHECK(input ? ESP_OK : ESP_FAIL);
    ESP_ERROR_CHECK(bsp_display_brightness_init());
    return display;
}

lv_indev_t *panel_input(void) {
    return input;
}
