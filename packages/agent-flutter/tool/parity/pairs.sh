#!/bin/sh
# Contact sheets of the look comparison: web | flutter for every state, size and scheme.
#   tool/parity/pairs.sh <dir>     (<dir>/web and <dir>/flutter in, <dir>/pairs out)
# Wide renders are stacked (web over flutter), phone renders stand side by side. ImageMagick.
set -eu
dir="${1:?the directory that holds web/ and flutter/}"
mkdir -p "$dir/pairs"
for web in "$dir"/web/web-*.png; do
  name="$(basename "$web" .png)"
  name="${name#web-}"
  flutter="$dir/flutter/flutter-$name.png"
  [ -f "$flutter" ] || { echo "no flutter render for $name" >&2; continue; }
  case "$name" in
    *-1280-*) join="-append" ;;
    *) join="+append" ;;
  esac
  convert \
    \( "$web" -bordercolor '#d33' -border 2 \) \
    \( "$flutter" -bordercolor '#36c' -border 2 \) \
    $join "$dir/pairs/$name.png"
done
echo "pairs in $dir/pairs (red frame: web, blue frame: flutter)"
