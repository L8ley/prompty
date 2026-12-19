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
  cc -std=c11 -Wall -Wextra -Werror -Imain tests/motion_test.c main/sprites.c -lz -o build/motion_test
  build/motion_test
  for name in controls capture protocol wire; do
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

The firmware and the Mac preview share the RGB565 sprite pack and C decoder. The native motion test needs the system zlib headers and library. After editing [the shared art or transition timing](../web/companion.js), set `CHROME` to the path of a Chromium executable and run `node artwork.mjs` in this directory. Keep the generated `main/companions.bin` and `main/transitions.h` together. Rerun the native motion test and rebuild.

Each pose has an entrance that plays in reverse on the way back to idle. A new state can interrupt either direction. The motion uses part of the new state's transition time to finish a keystroke or settle a gesture. Audio capture and the recording meter start independently of the pose.

At boot, Prompty expands the pack into PSRAM. The display task follows the panel's refresh signal on GPIO 13. Typing uses 96 samples over 1.6 seconds and gestures use 24 over 800 ms. Intentional pauses reuse the last image. The decoder updates the canvas and sends changed regions through the same two DMA buffers as LVGL.

For display profiling, build with `idf.py -DPROMPTY_DISPLAY_PROFILE=ON build`. The USB monitor reports five-second totals. Divide `updates` by `window_ms / 1000` for screen updates per second. The counter measures completed transfers to the panel. A tick that sends both a sprite and an LVGL overlay counts once. A held frame with no transfers counts only toward `ticks`.

Compare `transition_updates` with `transition_ticks` during pose changes and `listening_updates` with `listening_ticks` after the listening pose settles. `previews` counts changed, nonempty transcripts during recording. The profiler logs no words. `skipped` counts missed panel pulses, `timeouts` counts waits without a signal and `over_budget` counts ticks taking more than 16.67 ms through DMA completion. Rebuild with `-DPROMPTY_DISPLAY_PROFILE=OFF` to disable profiling.

To check panel transfers and the transcript on a virtual 466 × 466 RGB565 display, run these commands inside `firmware` after the first firmware build. They compare partial updates with full redraws and check the transcript during movement, corrections and confirmation.

```sh
lvgl=managed_components/lvgl__lvgl
cmake -S "$lvgl" -B build/lvgl-test -DLV_BUILD_CONF_PATH="$PWD/tests/lv_conf.h" \
  -DCONFIG_LV_BUILD_DEMOS=OFF -DCONFIG_LV_BUILD_EXAMPLES=OFF -DCONFIG_LV_USE_THORVG_INTERNAL=OFF
cmake --build build/lvgl-test --target lvgl --parallel 6
for name in transcript panel menu_art; do
  cc -std=c11 -Wall -Wextra -Werror -Imain -I"$IDF_PATH/components/json/cJSON" -isystem "$lvgl" -DLV_KCONFIG_IGNORE \
    -DLV_CONF_PATH="\"$PWD/tests/lv_conf.h\"" "tests/${name}_test.c" "main/${name}.c" \
    build/lvgl-test/lib/liblvgl.a -lm -o "build/${name}_test" && "build/${name}_test" || exit 1
done
```

## Recover a USB installation

In the packaged Mac app, open Settings and choose **Install or update firmware via USB**. Reconnect the same board. If it stays in download mode after a check, release BOOT and press RESET. Keep the first backup from before the interruption. Later checks create separate backups of the current state.

Run **Check & Back Up** again with the same installer. If only the bundled bootloader was written to an empty board, Prompty can complete the partition table and app. If the complete bootloader and table are present, Prompty can write the app partition again. Verify that the device reconnects over Bluetooth after it restarts.

An installer with the 8 MiB layout can expand an intact 4 MiB Prompty installation. It keeps the bootloader, pairing and settings in place. If the extra space contains data, the installer asks for separate confirmation because a larger app could overwrite it. Keep the full backup even after a successful upgrade. Older installers reject the expanded layout.

If the table write was interrupted, check the table sector at `0x8000` against the original backup for this exact board. If only that sector is damaged and the original 4 MiB app is still intact, restore the original 4096-byte table sector at `0x8000` before retrying. If the 8 MiB table is intact, retry the app installation with the matching installer. For a damaged bootloader or unfamiliar layout, stop and follow the manufacturer's recovery instructions for that board revision. Never use another board's backup or erase the device to bypass validation.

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

Save the 16,777,216-byte backup somewhere durable. The commands below assume a bootloader configured for 16 MiB, an unencrypted development board with secure boot disabled and a partition table matching [partitions.csv](partitions.csv). The factory app must start at 0x10000 and have 8 MiB available. Stop if the layout differs. Use the Mac installer that offers expansion for a 4 MiB installation. Do not run a full flash over an existing installation.

```sh
python -m esptool --chip esp32s3 --port "$PORT" write_flash 0x10000 build/prompty.bin
idf.py -p "$PORT" monitor
```

Look for `Display ready. Touch ready.` and `Bluetooth advertising`. Exit the monitor with Ctrl+].

To restore an app on the same board with the same layout, extract the app partition with `dd if="$backup/flash.bin" of="$backup/app.bin" bs=65536 skip=1 count=128` for 8 MiB. Use `count=64` only when both the backup and the board have the older 4 MiB partition. Write that file at 0x10000 instead. This replaces the entire app partition and preserves current NVS contents.

## Pair and use

Follow the [Mac pairing instructions](https://l8ley.github.io/prompty/guide.html#pairing). The board accepts one owner. On the first connection, macOS asks for the six digits on the display. Prompty asks you to compare a second code before sharing conversations. Subsequent connections use the saved Bluetooth bond and a fresh signed challenge. When monitoring a development build, look for `Authenticated Bluetooth link` and `Bluetooth session ready`.

- Tap the companion to say hello. Hold a finger on the home screen to switch between Pip and Tuck. A local choice before pairing lasts until reboot or a host snapshot.
- Swipe down from the top edge to see Bluetooth and battery status, adjust brightness or choose a companion. Swipe up to dismiss. Sleep keeps the display dark until you tap to wake it. The board saves brightness on release and restores it at startup.
- Swipe up and tap a session to select it. Swipe vertically to page through groups of three. Swipe down on the first page or tap the bottom chevron to leave. An amber point indicates another session needs attention.
- Hold BOOT to speak to the selected conversation. Its name appears at the top while you record. Release to submit or tap while holding to discard. Leave BOOT released during reset. Approvals stay on the computer.
- After automatic dimming, tap to wake the display or hold BOOT to wake it and start recording in one press. The display dims after 20 seconds on battery or two minutes on USB and goes dark after 35 seconds or five minutes respectively. The processor stays awake for updates. The battery icon uses the AXP2101 gauge. Prompty leaves charger settings untouched.

While you speak, the newest words slide into view. The left edge fades when the line fills up. A correction to earlier words keeps the end in place. After release, the display briefly shows up to the last two lines of the final transcript. The agent receives the full prompt. Long questions are clipped and glyph coverage is limited to the bundled Montserrat fonts.

## Reset pairing

Only reset when changing the paired Mac or recovering a broken bond. Choose **Forget Device** in Prompty and forget Prompty in the Mac's Bluetooth settings. Connect the board by native USB, close serial monitors and run the following at the repository root with the ESP-IDF Python environment available.

```sh
npm run unpair -- --usb "$PORT"
```

This removes the Bluetooth bond, board signing key and any saved legacy Wi-Fi pairing on the board. An ordinary firmware update preserves those records. Resetting doesn't securely erase old flash sectors. Protect physical access to the board and any backups. Pair again in the Mac app.
