#!/bin/bash
set -euo pipefail
site=${1:?Pass a new directory for the public site}
mkdir "$site"
mkdir "$site/assets" "$site/web"
cp docs/{index,guide,using,support,developers}.html docs/{guide,home,manual}.css docs/{guide,manual}.js "$site/"
cp mac/Artwork/{Pip,Tuck}.svg docs/images/{board.webp,mac-window.png,expressions.webp,social.jpg} "$site/assets/"
cp web/{companion,simulator}.js web/style.css web/prompty.png "$site/web/"
sed -E \
  -e 's|href="https://l8ley\.github\.io/prompty/|href="./|g' \
  -e 's@src="mac/Artwork/(Pip|Tuck)\.svg"@src="./assets/\1.svg"@g' \
  simulator.html > "$site/simulator.html"

for feed in docs/updates/{arm64,x86_64}/appcast.xml; do
  if [[ -f "$feed" ]]; then
    mkdir -p "$site/$(dirname "${feed#docs/}")"
    cp "$feed" "$site/${feed#docs/}"
  fi
done
