# Prompty on the Waveshare 1.75

This build targets the [standard ESP32-S3-Touch-AMOLED-1.75](https://docs.waveshare.com/ESP32-S3-Touch-AMOLED-1.75) with a CO5300 panel, CST9217 touch, 16 MB flash and 8 MB octal PSRAM. Check the PCB marking. The 1.75C is unsupported.

## Build and check

Use ESP-IDF 5.5.5 with the ESP32-S3 tools. Run these commands at the repository root in a shell with ESP-IDF activated. The first build downloads the locked components. The native tests require a C11 compiler. If you built the earlier Wi-Fi version, save `firmware/sdkconfig` outside this directory and move the original aside before the first build. ESP-IDF will generate a fresh configuration with NimBLE enabled. Reapply any local overrides after checking them against `sdkconfig.defaults`.

```sh
cd firmware
idf.py build
python -m unittest discover -s tests -v
(
  set -e
  json="$IDF_PATH/components/json/cJSON"
  for name in controls motion protocol wire; do
    cc -std=c11 -Wall -Wextra -Werror -Imain -I"$json" "tests/${name}_test.c" "$json/cJSON.c" -lm -o "build/${name}_test"
    "build/${name}_test"
  done
  mb="$IDF_PATH/components/mbedtls/mbedtls"
  cmake -S "$mb" -B build/mbedtls-test -DENABLE_TESTING=OFF -DENABLE_PROGRAMS=OFF
  cmake --build build/mbedtls-test --target mbedcrypto --parallel 6
  cc -std=c11 -Wall -Wextra -Werror -Imain -I"$json" -I"$mb/include" tests/identity_test.c "$json/cJSON.c" \
    build/mbedtls-test/library/libmbedcrypto.a -lm -o build/identity_test
  build/identity_test
)
```

The build embeds the checked-in RGB565 sprite pack. To regenerate it after editing [the shared art](../web/companion.js), set `CHROME` to the path of a Chromium executable and run `node artwork.mjs` in this directory. Rerun the native motion test and rebuild.

To check the transcript on a virtual 466 × 466 RGB565 display, run these commands inside `firmware` after the first firmware build. They compile the same LVGL version for the host and check the rendered pixels during movement, corrections and confirmation.

```sh
lvgl=managed_components/lvgl__lvgl
cmake -S "$lvgl" -B build/lvgl-test -DLV_BUILD_CONF_PATH="$PWD/tests/lv_conf.h" \
  -DCONFIG_LV_BUILD_DEMOS=OFF -DCONFIG_LV_BUILD_EXAMPLES=OFF -DCONFIG_LV_USE_THORVG_INTERNAL=OFF
cmake --build build/lvgl-test --target lvgl --parallel 6
cc -std=c11 -Wall -Wextra -Werror -Imain -isystem "$lvgl" -DLV_KCONFIG_IGNORE \
  -DLV_CONF_PATH="\"$PWD/tests/lv_conf.h\"" tests/transcript_test.c main/transcript.c \
  build/lvgl-test/lib/liblvgl.a -lm -o build/transcript_test
build/transcript_test
```

## Recover a USB installation

In the packaged Mac app, open Settings and choose **Install or update firmware via USB**. Reconnect the same board. If it stays in download mode after a check, release BOOT and press RESET. Keep the first backup from before the interruption. Later checks create separate backups of the current state.

Run **Check & Back Up** again with the same installer. If only the bundled bootloader was written to an empty board, Prompty can complete the partition table and app. If the complete bootloader and table are present, Prompty can write the app partition again. Verify that the device reconnects over Bluetooth after it restarts.

A partially written bootloader, damaged partition table or unfamiliar layout requires manual recovery. Stop and preserve the backup. Use the checks below to inspect the layout against the original backup for this exact board. If the original layout is different, use the manufacturer's recovery instructions for that board revision. Do not write a backup from a different board or erase the device to bypass validation.

## Replace an existing app

Use the native USB data connection. Close any serial monitor first. Set `PORT` to the board's serial port. Verify the chip, flash size and MAC address before proceeding. Keep the backup private. It can contain credentials.

```sh
python -m serial.tools.list_ports -v
python -m esptool --chip esp32s3 --port "$PORT" flash_id
umask 077
backup=$(mktemp -d)
echo "$backup"
python -m esptool --chip esp32s3 --port "$PORT" read_flash 0 0x1000000 "$backup/flash.bin"
dd if="$backup/flash.bin" of="$backup/table.bin" bs=4096 skip=8 count=1
python "$IDF_PATH/components/partition_table/gen_esp32part.py" "$backup/table.bin"
```

Save the 16,777,216-byte backup somewhere durable. The commands below assume a compatible ESP-IDF bootloader, an unencrypted development board with secure boot disabled and a partition table matching [partitions.csv](partitions.csv). The factory app must start at 0x10000 and have 4 MiB available. Stop if the layout differs. Do not run a full flash over an existing installation.

```sh
python -m esptool --chip esp32s3 --port "$PORT" write_flash 0x10000 build/prompty.bin
idf.py -p "$PORT" monitor
```

Look for `Display ready. Touch ready.` and `Bluetooth advertising`. Exit the monitor with Ctrl+]. To restore the previous app on the same board, extract the original app partition with `dd if="$backup/flash.bin" of="$backup/app.bin" bs=65536 skip=1 count=64` and write that file at 0x10000 instead. This preserves current NVS contents.

## Pair and use

Follow the [Mac pairing instructions](https://l8ley.github.io/prompty/guide.html#pairing). The board accepts one owner. On the first connection, macOS asks for the six digits on the display. Prompty asks you to compare a second code before sharing conversations. Subsequent connections use the saved Bluetooth bond and a fresh signed challenge. When monitoring a development build, look for `Authenticated Bluetooth link` and `Bluetooth session ready`.

- Hold a finger on the home screen to switch between Pip and Tuck. A local choice before pairing lasts until reboot or a host snapshot.
- Swipe up for sessions. Swipe vertically to page through groups of three. Swipe down on the first page to leave. Swipe sideways on the home screen to change sessions. Tap for details. An amber point indicates another session needs attention.
- Hold BOOT to speak after the target appears. Release to submit. Tap while holding to discard. Leave BOOT released during reset. Approvals stay on the computer.
- Tap to wake a dim or dark screen. The display dims after 20 seconds on battery or two minutes on USB and goes dark after 35 seconds or five minutes respectively. The processor stays awake for updates. The battery icon uses the AXP2101 gauge. Prompty leaves charger settings untouched.

While you speak, the newest words slide into view. The left edge fades when the line fills up. A correction to earlier words keeps the end in place. After release, the display briefly shows up to the last two lines of the final transcript. The agent receives the full prompt. Long questions are clipped and glyph coverage is limited to the bundled Montserrat fonts.

## Reset pairing

Only reset when changing the paired Mac or recovering a broken bond. Choose **Forget Device** in Prompty and forget Prompty in the Mac's Bluetooth settings. Connect the board by native USB, close serial monitors and run the following at the repository root with the ESP-IDF Python environment available.

```sh
npm run unpair -- --usb "$PORT"
```

This removes the Bluetooth bond, board signing key and any saved legacy Wi-Fi pairing on the board. An ordinary firmware update preserves those records. Resetting doesn't securely erase old flash sectors. Protect physical access to the board and any backups. Pair again in the Mac app.
