#!/usr/bin/env bash
# Builds one of the Flutter apps for the web. Used by Render's static sites (render.yaml),
# which have no Flutter installed: the first build downloads the stable SDK.
#   scripts/build-flutter-web.sh customer_flutter|driver_flutter
# API_URL (the hosted API) is baked into the build.
set -euo pipefail

app="$1"
: "${API_URL:?Set API_URL to the API address}"
flutter_dir="${FLUTTER_DIR:-$HOME/flutter}"

if [ ! -x "$flutter_dir/bin/flutter" ]; then
  git clone --depth 1 --branch stable https://github.com/flutter/flutter.git "$flutter_dir"
fi
export PATH="$flutter_dir/bin:$PATH"
flutter --disable-analytics >/dev/null 2>&1 || true

cd "$(dirname "$0")/../apps/$app"
flutter pub get
flutter build web --release --dart-define=API_URL="$API_URL"
