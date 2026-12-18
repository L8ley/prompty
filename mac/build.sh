#!/bin/bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
app=${1:-"$root/mac/build/Prompty.app"}
if [[ "$app" != /* ]]; then app="$PWD/$app"; fi
resources="$app/Contents/Resources"
bundle="$resources/PromptyHost"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir -p "$app/Contents/MacOS" "$resources" "$scratch/Prompty.iconset"
cd "$root"

minimum=$(plutil -extract LSMinimumSystemVersion raw mac/Info.plist)
flags=(-swift-version 5 -O -target "$(uname -m)-apple-macos$minimum" -import-objc-header firmware/main/motion.h)
xcrun swiftc "${flags[@]}" mac/Artwork/*.swift -o "$scratch/artwork"
"$scratch/artwork" firmware/main/companions.bin "$resources" "$scratch/Prompty.iconset"
iconutil --convert icns "$scratch/Prompty.iconset" --output "$resources/Prompty.icns"

if [[ ${2:-} == --distribution && -n ${SPARKLE_FRAMEWORK:-} ]]; then
  flags+=(-F "$(dirname "$SPARKLE_FRAMEWORK")" -framework Sparkle -Xlinker -rpath -Xlinker @executable_path/../Frameworks)
fi
xcrun swiftc "${flags[@]}" mac/*.swift mac/Bluetooth/*.swift -o "$app/Contents/MacOS/Prompty"
mkdir -p "$resources/Licenses"
cp LICENSE THIRD_PARTY_NOTICES.md mac/Distribution/Notices/speech.txt "$resources/Licenses/"
cp mac/Artwork/*.svg "$resources/"
cp mac/Info.plist "$app/Contents/"
version=$(plutil -extract version raw package.json)
plutil -replace CFBundleShortVersionString -string "$version" "$app/Contents/Info.plist"
mkdir -p "$bundle"/{host/{agents,speech},web,node_modules/ws/lib}
cp package.json simulator.html studies.png direction.md "$bundle/"
cp host/speech/model.json "$bundle/host/speech/"
for dir in host host/agents host/speech; do
  for file in "$dir"/*.mjs; do
    case "$file" in *.test.mjs|*.live.mjs|*/benchmark.mjs|*/sample.mjs) continue ;; esac
    cp "$file" "$bundle/$dir/"
  done
done
cp web/*.{html,css,js} web/prompty.png "$bundle/web/"
cp node_modules/ws/{LICENSE,package.json,*.js,*.mjs} "$bundle/node_modules/ws/"
cp node_modules/ws/lib/*.js "$bundle/node_modules/ws/lib/"
if [[ ${2:-} == --distribution ]]; then
  plutil -insert PromptyBundledRuntime -bool true "$app/Contents/Info.plist"
  exit
fi
codesign --force --sign - "$app"
codesign --verify --strict "$app"
echo "$app"
