#!/bin/bash
set -euo pipefail

prepare_sparkle() {
  local version=2.11.0
  local digest=34940e60a4f8a0b1c3bcbb8a6ecc15a0708b55d0b667e9a3bfc732df354bb89e
  local archive="$1/Sparkle.tar.xz" unpacked="$1/sparkle"
  curl --fail --silent --show-error --location --proto '=https' --retry 3 \
    "https://github.com/sparkle-project/Sparkle/releases/download/$version/Sparkle-$version.tar.xz" -o "$archive"
  echo "$digest  $archive" | shasum -a 256 -c -
  mkdir -p "$unpacked"
  tar -xJf "$archive" -C "$unpacked"
  export SPARKLE_FRAMEWORK="$unpacked/Sparkle.framework"
  export SPARKLE_LICENSE="$unpacked/LICENSE"
  export SPARKLE_BIN="$unpacked/bin"
}

generate_feed() {
  local image=$1 output=$2 number=$3
  local stage="$(dirname "$image")/feed"
  local name="Prompty-$number-$(uname -m).dmg"
  local prefix
  prefix=$(node -p 'const { repository, version } = require("./package.json"); repository + "/releases/download/v" + version + "/"')
  mkdir "$stage"
  cp "$image" "$stage/$name"
  local key=(--account com.l8ley.Prompty)
  if [[ -n ${SPARKLE_KEY_FILE:-} ]]; then key=(--ed-key-file "$SPARKLE_KEY_FILE"); fi
  "$SPARKLE_BIN/generate_appcast" "${key[@]}" --maximum-deltas 0 --download-url-prefix "$prefix" "$stage"
  "$SPARKLE_BIN/sign_update" "${key[@]}" --verify "$stage/appcast.xml"
  local signature
  signature=$(xmllint --xpath 'string(/rss/channel/item/enclosure/@*[local-name()="edSignature"])' "$stage/appcast.xml")
  node - "$image" "$signature" <<'JS'
const { verify } = require("node:crypto")
const { readFileSync } = require("node:fs")
const key = { kty: "OKP", crv: "Ed25519", x: Buffer.from(process.env.SU_PUBLIC_ED_KEY, "base64").toString("base64url") }
if (!verify(null, readFileSync(process.argv[2]), {key, format: "jwk"}, Buffer.from(process.argv[3], "base64"))) {
  throw Error("Update signature does not match the app's public key")
}
JS
  mv "$stage/$name" "$output/$name"
  mv "$stage/appcast.xml" "$output/appcast.xml"
}
