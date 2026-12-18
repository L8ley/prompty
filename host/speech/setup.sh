#!/bin/bash
set -euo pipefail
umask 077
project="$(cd "$(dirname "$0")" && pwd)"
options=(-DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_OPENMP=OFF -DWHISPER_BUILD_IS_DEV=OFF)
if [[ $(uname) == Darwin ]]; then
  cache="$HOME/Library/Caches/Prompty/speech"
  verify=(shasum -a 256 -c -)
else
  cache="$HOME/.cache/prompty/speech"
  verify=(sha256sum -c -)
fi
if [[ $# -ne 0 ]]; then
  if [[ ${1:-} != --worker-only || $# -ne 3 ]]; then
    echo "Usage: $0 [--worker-only build-directory minimum-macos-version]" >&2
    exit 2
  fi
  cache=$2
  options+=(-DCMAKE_OSX_DEPLOYMENT_TARGET="$3" -DGGML_NATIVE=OFF -DGGML_METAL_EMBED_LIBRARY=ON)
fi
version=1.9.6
mkdir -p "$cache"
cd "$cache"

fetch_verified() {
  local file=$1 digest=$2 url=$3
  if [[ -f $file ]] && echo "$digest  $file" | "${verify[@]}"; then
    return
  fi
  curl --fail --show-error --location --proto '=https' --retry 3 "$url" -o "$file.part"
  echo "$digest  $file.part" | "${verify[@]}"
  mv "$file.part" "$file"
}

fetch_verified whisper.tar.gz 7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445 \
  "https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v$version"
tar -xzf whisper.tar.gz
cmake -S "$project" -B build -DWHISPER_SOURCE="$PWD/whisper.cpp-$version" "${options[@]}"
cmake --build build --target prompty-speech --parallel 4
if [[ ${1:-} == --worker-only ]]; then
  cp "whisper.cpp-$version/LICENSE" whisper.cpp-LICENSE
  exit
fi

model=$(node -p 'const { filename, sha256, url } = require(process.argv[1]); [filename, sha256, url].join(" ")' "$project/model.json")
read -r filename sha256 url <<< "$model"
fetch_verified "$filename" "$sha256" "$url"
cp build/prompty-speech prompty-speech.next
./prompty-speech.next "$filename" </dev/null
mv prompty-speech.next prompty-speech
cp "whisper.cpp-$version/samples/jfk.wav" sample.wav
