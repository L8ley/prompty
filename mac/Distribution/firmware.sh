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
  local stage="$1/firmware" release=v5.7.0 arch digest
  case "$(uname -m)" in
    arm64) arch=arm64; digest=91ed98320f1f591ba9c2895bf3b85bdda1a64542447fc314547dbd67cd43623c ;;
    x86_64) arch=amd64; digest=a4774eb68d458e8159e3035fd0c4a18542b7fca5bd06482cf258b33f587a77a9 ;;
    *) echo "Unsupported esptool architecture" >&2; return 1 ;;
  esac

  local payload="$stage/Firmware" tool="$stage/esptool-macos-$arch"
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

  (
    cd "$stage"
    curl -fsSL --proto "=https" --retry 3 -o tools.tar.gz \
      "https://github.com/espressif/esptool/releases/download/$release/esptool-$release-macos-$arch.tar.gz"
    echo "$digest  tools.tar.gz" | shasum -a 256 -c -
    tar -xzf tools.tar.gz
    codesign --verify --strict -R='anchor apple generic and certificate leaf[subject.OU] = "QWXF6GB4AV"' "$tool/esptool"
    cp "$tool/LICENSE" Firmware/Notices/esptool.txt
    cp "$tool/README.md" Firmware/Notices/esptool.md
    local source="Firmware/Notices/esptool-$release.tar.gz"
    curl -fsSL --proto "=https" --retry 3 -o "$source" "https://codeload.github.com/espressif/esptool/tar.gz/refs/tags/$release"
    echo "b7899f454d844a22d40488a6f91d6c862d471db2841502c818fb0ed59f6a217e  $source" | shasum -a 256 -c -
    tar -xOzf "$source" "esptool-${release#v}/esptool/targets/stub_flasher/2/LICENSE-MIT" > Firmware/Notices/esp-flasher-stub.txt

    # esptool ships the legacy stub as a binary inside JSON. Its GPL source has a separate release.
    local legacy=v1.11.1
    tar -xOzf "$source" "esptool-${release#v}/esptool/targets/stub_flasher/1/README.md" | \
      grep -F "esptool-legacy-flasher-stub/releases/tag/$legacy " >/dev/null
    source="Firmware/Notices/esptool-legacy-flasher-stub-$legacy.tar.gz"
    curl -fsSL --proto "=https" --retry 3 -o "$source" \
      "https://codeload.github.com/espressif/esptool-legacy-flasher-stub/tar.gz/refs/tags/$legacy"
    echo "f056a3f717178c6ec6f66a4560e32b23d180c67119dbb9d1da774845b49c2bfc  $source" | shasum -a 256 -c -
  )
  export PROMPTY_ESPTOOL="$tool/esptool" PROMPTY_FIRMWARE_DIR="$payload"
}
