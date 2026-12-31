# Both Flutter suites with analyze, format and the generators' --check, then the web build's size.
# Run from the repository root, `flutter` on PATH, the web packages built:  bash <this file>
set -u
for d in packages/agent-flutter apps/app-flutter; do
  (
    cd "$d" || exit 1
    echo "== $d"
    dirs="lib test"; [ -d integration_test ] && dirs="$dirs integration_test"
    flutter analyze --no-pub --fatal-infos $dirs
    dart format --output=none --set-exit-if-changed lib test tool
    for f in tool/gen_*.mjs; do
      node --experimental-strip-types --disable-warning=ExperimentalWarning "$f" --check >/dev/null 2>&1
      echo "$f: $?"
    done
    flutter test --no-pub --reporter=failures-only
  )
done
(
  cd apps/app-flutter || exit 1
  flutter build web --wasm --release --base-href /app-flutter/ --no-web-resources-cdn --output build/measure
  stat -c 'main.dart.wasm %s' build/measure/main.dart.wasm
)
