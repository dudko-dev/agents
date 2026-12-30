#!/bin/sh
# Chrome for `flutter test --platform chrome`, with sound: a page nobody has touched may not play,
# and Flutter passes no flag of ours on. CHROME_EXECUTABLE is this script, CHROME_REAL the browser
# (default: the one on PATH).
real="$CHROME_REAL"
for name in google-chrome google-chrome-stable chromium chromium-browser; do
  [ -n "$real" ] && break
  real=$(command -v "$name")
done
mac="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[ -z "$real" ] && [ -x "$mac" ] && real="$mac"
[ -n "$real" ] || { echo "chrome_sound.sh: no Chrome; set CHROME_EXECUTABLE" >&2; exit 1; }
exec "$real" --autoplay-policy=no-user-gesture-required "$@"
