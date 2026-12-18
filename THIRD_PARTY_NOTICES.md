# Third-party notices

Prompty's MIT license covers its original work. Dependencies and their notices retain their own licenses. The Mac installer bundles the following software.

## Mac app

Paths below are relative to `Prompty.app/Contents/Resources`.

| Component | Where to find the terms |
| --- | --- |
| [ws](https://github.com/websockets/ws) | MIT in `PromptyHost/node_modules/ws/LICENSE` |
| [Node.js](https://github.com/nodejs/node/blob/v24.24.0/LICENSE) | MIT and bundled component notices in `Licenses/node-LICENSE` |
| [whisper.cpp and ggml](https://github.com/ggml-org/whisper.cpp/blob/v1.9.6/LICENSE) | MIT in `Licenses/whisper.cpp-LICENSE` and `Licenses/speech.txt` |
| [Sparkle](https://github.com/sparkle-project/Sparkle/blob/2.11.0/LICENSE) | MIT and bundled component notices in `Licenses/Sparkle-LICENSE` in builds with an update feed |

The app downloads [Whisper base.en](https://huggingface.co/ggerganov/whisper.cpp) separately. [OpenAI's MIT license](https://github.com/openai/whisper/blob/main/LICENSE) covers the model weights. See `Licenses/speech.txt`.

## Firmware

Keep `Firmware/Notices` with the firmware images when redistributing them. The repository pins components in `firmware/dependencies.lock`.

- [ESP-IDF](https://github.com/espressif/esp-idf/blob/v5.5.5/LICENSE), the [Waveshare board package](https://github.com/waveshareteam/Waveshare-ESP32-components/blob/fb1948e5d82a6b979b2a410f8680f6600e9e8723/bsp/esp32_s3_touch_amoled_1_75/LICENSE) and [CST9217 driver](https://github.com/waveshareteam/Waveshare-ESP32-components/blob/9daffb7168b3c093a330da700988a22092294eef/display/touch/esp_lcd_touch_cst9217/license.txt) use Apache 2.0. The build uses the Apache 2.0 option for Mbed TLS. See also the separate NimBLE, TinyCrypt, FreeRTOS, Xtensa, TLSF and cJSON notices.
- The toolchain's newlib and math library notices are in `newlib-toolchain.txt`. The GCC runtime libraries use GPL version 3 or later with the [GCC Runtime Library Exception 3.1](https://gcc.gnu.org/onlinedocs/libstdc%2B%2B/manual/license.html). See `GCC-GPL-3.0.txt` and `GCC-Runtime-Library-Exception.txt`.
- The libpng and zlib terms are in `libpng.txt` and `espressif__zlib.txt`.
- [LVGL](https://github.com/lvgl/lvgl/blob/v9.4.0/LICENCE.txt) uses MIT. Its embedded Montserrat and Font Awesome 5 glyphs use the SIL Open Font License 1.1. See `Montserrat.txt` and `FontAwesome5.txt`.
- The installer includes license files for all managed components, even when the linker omits them. The [`esp_new_jpeg` license](https://github.com/espressif/esp-adf-libs/blob/daee964980d14d7fcf9da10821827399ef600577/esp_new_jpeg/LICENSE) limits use to Espressif products.

## USB installer

On the first USB check, Prompty downloads [esptool 5.7.0 directly from Espressif](https://github.com/espressif/esptool/releases/tag/v5.7.0) and verifies it before use. The disk image excludes esptool and its Python runtime.

[esptool](https://github.com/espressif/esptool/blob/v5.7.0/LICENSE) and its [legacy flasher stub](https://github.com/espressif/esptool-legacy-flasher-stub/tree/v1.11.1) use GPL version 2 or later. The [second stub](https://github.com/espressif/esp-flasher-stub/tree/v2.0.0) is available under MIT or Apache 2.0.
