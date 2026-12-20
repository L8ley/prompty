#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

json="${IDF_PATH:?Activate ESP-IDF 5.5.5 first}/components/json/cJSON"
idf.py build
python -m unittest discover -s tests -v

native_test() {
  local name=$1
  shift
  echo "Testing $name"
  cc -std=c11 -Wall -Wextra -Werror -Imain -I"$json" "tests/${name}_test.c" "$@" -lm -o "build/${name}_test"
  "build/${name}_test"
}

native_test motion main/sprites.c -lz
for name in controls capture protocol wire; do
  native_test "$name" "$json/cJSON.c"
done
native_test controller main/controller.c "$json/cJSON.c"

mb="$IDF_PATH/components/mbedtls/mbedtls"
cmake -S "$mb" -B build/mbedtls-test -DENABLE_TESTING=OFF -DENABLE_PROGRAMS=OFF
cmake --build build/mbedtls-test --target mbedcrypto --parallel 6
native_test identity -I"$mb/include" "$json/cJSON.c" build/mbedtls-test/library/libmbedcrypto.a

lvgl=managed_components/lvgl__lvgl
cmake -S "$lvgl" -B build/lvgl-test -DLV_BUILD_CONF_PATH="$PWD/tests/lv_conf.h" \
  -DCONFIG_LV_BUILD_DEMOS=OFF -DCONFIG_LV_BUILD_EXAMPLES=OFF -DCONFIG_LV_USE_THORVG_INTERNAL=OFF
cmake --build build/lvgl-test --target lvgl --parallel 6
for name in transcript panel menu_art; do
  native_test "$name" -isystem "$lvgl" -DLV_KCONFIG_IGNORE -DLV_CONF_PATH="\"$PWD/tests/lv_conf.h\"" \
    "main/${name}.c" build/lvgl-test/lib/liblvgl.a
done
