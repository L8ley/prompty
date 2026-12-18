#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
build="$PWD/mac/build"
output=$build
sign=(codesign --force --options runtime)

case ${1:-} in
  --local) sign+=(--sign -) ;;
  --release)
    : "${DEVELOPER_ID_APPLICATION:?Set the Developer ID Application signing identity}"
    : "${NOTARY_PROFILE:?Set the notarytool keychain profile}"
    : "${PROMPTY_BUILD_NUMBER:?Set an increasing build number}"
    if ! security find-identity -v -p codesigning | awk -F'"' '
      $2 ~ /^Developer ID Application: / && $2 == ENVIRON["DEVELOPER_ID_APPLICATION"] { found=1 }
      END { exit !found }
    '; then
      echo "No matching Developer ID Application identity in the keychain." >&2
      exit 2
    fi
    sign+=(--sign "$DEVELOPER_ID_APPLICATION" --timestamp)
    output="$build/release"
    if [[ -z ${SU_FEED_URL:-} ]]; then
      SU_FEED_URL="$(node -p 'require("./package.json").homepage')updates/$(uname -m)/appcast.xml"
      export SU_FEED_URL
    fi
    ;;
  *) echo "Usage: $0 --local | --release" >&2; exit 2 ;;
esac

number=${PROMPTY_BUILD_NUMBER:-$(plutil -extract CFBundleVersion raw mac/Info.plist)}
if [[ ! $number =~ ^[1-9][0-9]*$ ]]; then
  echo "PROMPTY_BUILD_NUMBER must be a positive integer." >&2
  exit 2
fi

mkdir -p "$output" "$build/runtime" "$build/distribution"
scratch=$(mktemp -d "$build/package.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
app="$scratch/Prompty.app"
helpers="$app/Contents/Helpers"
resources="$app/Contents/Resources"
plist="$app/Contents/Info.plist"
licenses="$resources/Licenses"
mkdir -p "$helpers" "$licenses"

unset SPARKLE_FRAMEWORK
if [[ $1 == --release || -n ${SU_FEED_URL:-} || -n ${SU_PUBLIC_ED_KEY:-} ]]; then
  : "${SU_FEED_URL:?Set the HTTPS URL of the Sparkle appcast}"
  : "${SU_PUBLIC_ED_KEY:?Set the Sparkle Ed25519 public key}"
  node -e '
    const { SU_FEED_URL, SU_PUBLIC_ED_KEY } = process.env
    const feed = new URL(SU_FEED_URL)
    if (feed.protocol !== "https:" || feed.username || feed.password || feed.hash || feed.search)
      throw Error("SU_FEED_URL must be a public HTTPS URL without embedded credentials or query parameters")
    const key = Buffer.from(SU_PUBLIC_ED_KEY, "base64")
    if (key.length !== 32 || key.toString("base64") !== SU_PUBLIC_ED_KEY) throw Error("Invalid SU_PUBLIC_ED_KEY")
  '
  source mac/Distribution/sparkle.sh
  prepare_sparkle "$scratch"
fi

bash mac/build.sh "$app" --distribution
plutil -replace CFBundleVersion -string "$number" "$plist"
if [[ -n ${SPARKLE_FRAMEWORK:-} ]]; then
  plutil -insert SUFeedURL -string "$SU_FEED_URL" "$plist"
  plutil -insert SUPublicEDKey -string "$SU_PUBLIC_ED_KEY" "$plist"
  plutil -insert SURequireSignedFeed -bool true "$plist"
  plutil -insert SURequireFeedBundleIdentifier -bool true "$plist"
  plutil -insert SUVerifyUpdateBeforeExtraction -bool true "$plist"
  framework="$app/Contents/Frameworks/Sparkle.framework"
  ditto "$SPARKLE_FRAMEWORK" "$framework"
  install -m 644 "$SPARKLE_LICENSE" "$licenses/Sparkle-LICENSE"
  sparkle="$framework/Versions/Current"
  "${sign[@]}" "$sparkle/XPCServices/Installer.xpc"
  "${sign[@]}" --preserve-metadata=entitlements "$sparkle/XPCServices/Downloader.xpc"
  "${sign[@]}" "$sparkle/Autoupdate"
  "${sign[@]}" "$sparkle/Updater.app"
  "${sign[@]}" "$framework"
fi

arch=$(uname -m)
node_version=v24.24.0
case $arch in
  arm64) node_arch=arm64; digest=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
  x86_64) node_arch=x64; digest=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  *) echo "Unsupported Mac architecture: $arch" >&2; exit 2 ;;
esac
node_dir="node-$node_version-darwin-$node_arch"
archive="$build/runtime/$node_dir.tar.gz"
if [[ ! -f $archive ]] || ! echo "$digest  $archive" | shasum -a 256 -c -; then
  curl --fail --show-error --location --proto '=https' --retry 3 \
    "https://nodejs.org/dist/$node_version/$node_dir.tar.gz" -o "$scratch/node.tar.gz"
  echo "$digest  $scratch/node.tar.gz" | shasum -a 256 -c -
  mv "$scratch/node.tar.gz" "$archive"
fi
tar -xzf "$archive" -C "$scratch" "$node_dir/bin/node" "$node_dir/LICENSE"
install -m 755 "$scratch/$node_dir/bin/node" "$helpers/node"
install -m 644 "$scratch/$node_dir/LICENSE" "$licenses/node-LICENSE"
"${sign[@]}" --entitlements mac/Distribution/node.entitlements "$helpers/node"
"$helpers/node" --version

speech="$build/runtime/speech-$arch"
minimum=$(plutil -extract LSMinimumSystemVersion raw "$plist")
bash host/speech/setup.sh --worker-only "$speech" "$minimum"
install -m 755 "$speech/build/prompty-speech" "$helpers/prompty-speech"
install -m 644 "$speech/whisper.cpp-LICENSE" "$licenses/whisper.cpp-LICENSE"
if LC_ALL=C grep -aFq "$HOME/" "$helpers/prompty-speech"; then
  echo "The speech worker contains a private build path." >&2
  exit 1
fi
"${sign[@]}" "$helpers/prompty-speech"

source mac/Distribution/firmware.sh
prepare_firmware "$scratch"
ditto "$PROMPTY_FIRMWARE_DIR" "$resources/Firmware"

"${sign[@]}" "$app"
codesign --verify --deep --strict "$app"
xcrun swiftc -import-objc-header firmware/main/motion.h mac/Wordmark.swift mac/Artwork/AppIcon.swift \
  mac/Distribution/{Installer,VolumeIcon}.swift -o "$scratch/artwork"
mkdir "$scratch/Volume.iconset"
"$scratch/artwork" "$resources" "$scratch/background.tiff" "$scratch/Volume.iconset"
iconutil --convert icns "$scratch/Volume.iconset" --output "$scratch/Volume.icns"

python3 -m venv "$scratch/tools"
"$scratch/tools/bin/python" -m pip install --disable-pip-version-check --only-binary=:all: --require-hashes \
  -r mac/Distribution/requirements.txt
dmg="$scratch/Prompty.dmg"
"$scratch/tools/bin/dmgbuild" -s mac/Distribution/dmg.py -D app="$app" \
  -D background="$scratch/background.tiff" -D icon="$scratch/Volume.icns" Prompty "$dmg"
hdiutil verify -quiet "$dmg"
if [[ $1 == --release ]]; then
  codesign --sign "$DEVELOPER_ID_APPLICATION" --timestamp "$dmg"
  codesign --verify --strict "$dmg"
  xcrun notarytool submit "$dmg" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$dmg"
  xcrun stapler validate "$dmg"
  spctl --assess --type open --context context:primary-signature "$dmg"
  generate_feed "$dmg" "$output" "$number"
fi
if [[ -d "$build/distribution/Prompty.app" ]]; then
  mv "$build/distribution/Prompty.app" "$scratch/previous.app"
fi
mv "$app" "$build/distribution/Prompty.app"
mv "$dmg" "$output/Prompty.dmg"
echo "$output/Prompty.dmg"
