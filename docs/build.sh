#!/bin/bash
set -euo pipefail
site=${1:?Pass a new directory for the public site}
mkdir "$site"
mkdir "$site/assets" "$site/web"
cp docs/index.html docs/guide.html docs/guide.css docs/guide.js "$site/"
cp mac/Artwork/{Pip,Tuck}.svg docs/images/{expressions.webp,social.jpg} "$site/assets/"
cp web/companion.js web/style.css web/prompty.png "$site/web/"
sed 's|href="direction.md"|href="https://github.com/L8ley/prompty/blob/main/direction.md"|' simulator.html > "$site/simulator.html"

for feed in docs/updates/{arm64,x86_64}/appcast.xml; do
  if [[ -f "$feed" ]]; then
    mkdir -p "$site/$(dirname "${feed#docs/}")"
    cp "$feed" "$site/${feed#docs/}"
  fi
done
