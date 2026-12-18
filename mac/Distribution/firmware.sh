#!/bin/bash

copy_firmware_notices() {
  local notices=$1 components="$IDF_PATH/components"
  local nimble="$components/bt/host/nimble/nimble"
  cp "$IDF_PATH/LICENSE" "$notices/ESP-IDF.txt"
  cp "$components/bt/common/tinycrypt/LICENSE" "$notices/TinyCrypt.txt"
  cp "$nimble/LICENSE" "$notices/NimBLE.txt"
  cp "$nimble/NOTICE" "$notices/NimBLE-NOTICE.txt"
  cp "$components/json/cJSON/LICENSE" "$notices/cJSON.txt"
  cp "$components/newlib/COPYING.NEWLIB" "$notices/newlib.txt"
  local compiler toolchain_licenses
  compiler=$(command -v xtensa-esp-elf-gcc)
  toolchain_licenses="$(dirname "$compiler")/../share/licenses"
  cp "$toolchain_licenses/newlib/COPYING.NEWLIB" "$notices/newlib-toolchain.txt"
  cp "$toolchain_licenses/gcc/COPYING3" "$notices/GCC-GPL-3.0.txt"
  cp "$toolchain_licenses/gcc/COPYING.RUNTIME" "$notices/GCC-Runtime-Library-Exception.txt"
  cp firmware/managed_components/espressif__libpng/libpng/LICENSE "$notices/libpng.txt"
  cp mac/Distribution/Notices/firmware.txt "$notices/"

  local license lvgl=firmware/managed_components/lvgl__lvgl
  for license in firmware/managed_components/*/{LICENSE,license.txt,LICENCE.txt}; do
    if [[ -f "$license" ]]; then cp "$license" "$notices/$(basename "$(dirname "$license")").txt"; fi
  done
  cp "$lvgl/COPYRIGHTS.md" "$notices/lvgl-copyrights.md"
  cp "$lvgl/scripts/built_in_font/font_license/Montserrat/OFL.txt" "$notices/Montserrat.txt"
  cp "$lvgl/scripts/built_in_font/font_license/FontAwesome5/LICENSE.txt" "$notices/FontAwesome5.txt"
  cp "$lvgl/src/stdlib/builtin/LICENSE_SPRINTF.txt" "$notices/lvgl-printf.txt"
  cp firmware/managed_components/espressif__freetype/freetype/docs/FTL.TXT "$notices/FreeType.txt"
}

prepare_firmware() {
  local payload="$1/firmware/Firmware"
  local firmware_build="$PWD/mac/build/distribution/firmware"
  local version build_number
  version=$(node -p 'require("./package.json").version')
  build_number=${PROMPTY_BUILD_NUMBER:-$(plutil -extract CFBundleVersion raw mac/Info.plist)}
  mkdir -p "$payload/Notices" "$firmware_build"
  (
    set +u
    source "${IDF_PATH:-$HOME/esp/esp-idf}/export.sh"
    [[ "$(idf.py --version)" == "ESP-IDF v5.5.5" ]] || { echo "Use ESP-IDF 5.5.5" >&2; exit 1; }
    idf.py -C firmware -B "$firmware_build" -DSDKCONFIG="$firmware_build/sdkconfig" \
      -DPROJECT_VER="$version+$build_number" build
    copy_firmware_notices "$payload/Notices"
  )
  local setting
  for setting in BT_NIMBLE_ENABLED ESP_CONSOLE_USB_SERIAL_JTAG SPIRAM_MODE_OCT ESPTOOLPY_FLASHSIZE_16MB; do
    grep -qx "CONFIG_${setting}=y" "$firmware_build/sdkconfig" || { echo "Missing firmware setting: $setting" >&2; return 1; }
  done
  cp "$firmware_build"/{bootloader/bootloader.bin,partition_table/partition-table.bin,prompty.bin} "$payload/"
  export PROMPTY_FIRMWARE_DIR="$payload"
}
