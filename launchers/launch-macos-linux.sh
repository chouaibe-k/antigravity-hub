#!/usr/bin/env bash
set -euo pipefail
APP_URL="https://chouaibe-k.github.io/antigravity-hub/"

if [[ "$OSTYPE" == "darwin"* ]]; then
  if [ -d "/Applications/Google Chrome.app" ]; then
    open -na "Google Chrome" --args --app="$APP_URL" --window-size=1280,820
  elif [ -d "/Applications/Microsoft Edge.app" ]; then
    open -na "Microsoft Edge" --args --app="$APP_URL" --window-size=1280,820
  else
    open "$APP_URL"
  fi
else
  for bin in google-chrome chromium chromium-browser microsoft-edge brave-browser; do
    if command -v "$bin" >/dev/null 2>&1; then
      nohup "$bin" --app="$APP_URL" --window-size=1280,820 >/dev/null 2>&1 &
      exit 0
    fi
  done
  xdg-open "$APP_URL"
fi
