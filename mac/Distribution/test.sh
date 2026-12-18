#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
image=${1:-mac/build/Prompty.dmg}
volume=$(mktemp -d)
trap 'rmdir "$volume"' EXIT
hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$volume" "$image"
trap 'hdiutil detach "$volume" && if [[ -d $volume ]]; then rmdir "$volume"; fi' EXIT

app="$volume/Prompty.app"
helpers="$app/Contents/Helpers"
resources="$app/Contents/Resources"
host="$resources/PromptyHost"
[[ $(readlink "$volume/Applications") == /Applications ]]
test -s "$volume/.DS_Store" || { echo "Missing Finder layout" >&2; exit 1; }
test -s "$volume/.background.tiff" || { echo "Missing installer artwork" >&2; exit 1; }
test -s "$volume/.VolumeIcon.icns" || { echo "Missing volume icon" >&2; exit 1; }
test -s "$resources/$(plutil -extract CFBundleIconFile raw "$app/Contents/Info.plist")"
icon=$(plutil -extract CFBundleIconName raw "$app/Contents/Info.plist")
xcrun assetutil --info "$resources/Assets.car" | node -e '
  const assets = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
  if (!assets.some(asset => asset.AssetType === "IconImageStack" && asset.Name === process.argv[1])) {
    throw Error("Missing layered app icon")
  }
' "$icon"
cmp mac/Artwork/Dial/32.png "$host/web/prompty.png"
codesign --verify --deep --strict "$app"
[[ $(plutil -extract PromptyBundledRuntime raw "$app/Contents/Info.plist") == true ]]
for file in bootloader.bin partition-table.bin prompty.bin; do
  test -s "$resources/Firmware/$file"
done
if [[ -n $(find "$app" -iname 'esptool*' -o -name 'esp-flasher-stub*') ]]; then
  echo "USB setup must download esptool directly from Espressif." >&2
  exit 1
fi
notices="$resources/Firmware/Notices"
for file in "$notices"/{ESP-IDF,firmware,cJSON,newlib,TinyCrypt,NimBLE,NimBLE-NOTICE,newlib-toolchain,GCC-GPL-3.0,GCC-Runtime-Library-Exception,libpng}.txt \
  "$notices"/{lvgl__lvgl,lvgl-printf,Montserrat,FontAwesome5,FreeType}.txt \
  "$notices"/{waveshare__esp32_s3_touch_amoled_1_75,waveshare__esp_lcd_touch_cst9217,espressif__libpng,espressif__zlib}.txt \
  "$resources"/Licenses/{LICENSE,THIRD_PARTY_NOTICES.md,node-LICENSE,whisper.cpp-LICENSE,speech.txt} "$host/node_modules/ws/LICENSE"; do
  [[ -s "$file" ]] || { echo "Missing notice: $file" >&2; exit 1; }
done
if [[ -d "$app/Contents/Frameworks/Sparkle.framework" ]]; then
  test -s "$resources/Licenses/Sparkle-LICENSE"
fi
model=$(plutil -extract filename raw "$host/host/speech/model.json")
[[ -z $(find "$app" -name "$model") ]]
for executable in "$helpers/node" "$helpers/prompty-speech"; do
  otool -L "$executable" | awk 'NR > 1 && $1 !~ /^\/(usr\/lib|System\/Library)\// { print; exit 1 }'
done

export PATH=/usr/bin:/bin
"$helpers/node" "$host/host/main.mjs" --help
sample="$PWD/host/speech/sample.mjs"
(
  cd "$host"
  "$helpers/node" --input-type=module - "$sample" "$helpers/prompty-speech" <<'JS'
import { createSpeech } from './host/speech/index.mjs'
const { sample, checkTranscript } = await import(process.argv[2])
const speech = await createSpeech({ executable: process.argv[3] })
try {
  const sampleRate = 24000
  const recording = speech.begin({ sampleRate })
  recording.push(sample(sampleRate))
  checkTranscript(await recording.finish())
} finally {
  speech.close()
}
JS
)
