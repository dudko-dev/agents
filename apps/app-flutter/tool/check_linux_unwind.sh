#!/usr/bin/env bash
# A Linux bundle's program must load libgcc_s before Flutter's engine, or C++ exceptions end the
# app (linux/runner/CMakeLists.txt says why).
#
#   tool/check_linux_unwind.sh <bundle folder>
set -euo pipefail
program="$1/ai_agent"
needed="$(readelf -d "$program" | sed -n 's/.*(NEEDED).*\[\(.*\)\]/\1/p')"
first="$(grep -m1 -E '^(libgcc_s\.so|libflutter_linux_gtk\.so)' <<< "$needed" || true)"
if [[ "$first" != libgcc_s.so* ]]; then
  echo "::error::$program loads ${first:-neither library} first: a caught C++ exception would end the app"
  exit 1
fi
echo "$program loads $first before the engine"
