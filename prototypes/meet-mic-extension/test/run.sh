#!/bin/sh
# Runs the tests on a display of their own, and always takes the display down again.
# flock -o: Xvfb and Chromium must not inherit the lock (a leftover one would block everybody).
# Usage: NODE_PATH=<where playwright is> test/run.sh [filter]
here=$(dirname "$(readlink -f "$0")")
[ "$1" = --locked ] || exec flock -o /tmp/agents-heavy.lock "$0" --locked "$@"
shift
display=:$((200 + $$ % 700))
Xvfb "$display" -screen 0 1280x900x24 -nolisten tcp >/dev/null 2>&1 &
xvfb=$!
trap 'kill $xvfb 2>/dev/null; wait $xvfb 2>/dev/null' EXIT INT TERM
sleep 1
DISPLAY=$display timeout 400 node "$here/run.mjs" "$@"
