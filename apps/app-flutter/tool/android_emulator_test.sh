#!/usr/bin/env bash
# Runs an integration test in an Android emulator on a Linux machine with KVM (CI's runner):
#
#   tool/android_emulator_test.sh integration_test/live_audio_test.dart
set -euo pipefail
image='system-images;android-34;google_apis;x86_64'
log="$(mktemp)"
tools="$ANDROID_HOME/cmdline-tools/latest/bin"
# avdmanager and the emulator look for it in different places by default when XDG_CONFIG_HOME is set.
export ANDROID_AVD_HOME="${ANDROID_AVD_HOME:-$HOME/.android/avd}"
mkdir -p "$ANDROID_AVD_HOME"
sudo chmod 666 /dev/kvm
yes | "$tools/sdkmanager" --install 'platform-tools' 'emulator' "$image" >/dev/null || true
echo no | "$tools/avdmanager" create avd --force --name test --package "$image" --device pixel_6
# A sound device that plays for nobody: with -no-audio the emulator has none that takes samples.
QEMU_AUDIO_DRV=none "$ANDROID_HOME/emulator/emulator" -avd test -no-window -no-snapshot \
  -no-boot-anim -gpu swiftshader_indirect >"$log" 2>&1 &
emulator=$!
trap 'kill "$emulator" 2>/dev/null || true; tail -20 "$log"' EXIT
adb="$ANDROID_HOME/platform-tools/adb"
timeout 300 "$adb" wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'
# The device's log, read while the test runs: an app that hangs or dies before a test reports says
# why only there. And the tool's own account of what it waits for, shown when it fails.
"$adb" logcat -G 16M || true
"$adb" logcat -c || true
device="$(mktemp)"
"$adb" logcat -v time >"$device" 2>&1 &
reader=$!
trap 'kill "$reader" "$emulator" 2>/dev/null || true; tail -20 "$log"' EXIT
said="$(mktemp)"
# A limit of its own, well under the job's.
run() {
  timeout --kill-after=30 480 flutter test --verbose -r expanded --timeout 3m "$@" -d emulator-5554 \
    >"$said" 2>&1
}
told() {
  echo "--- flutter test ended with $1; its last lines:"
  tail -n 120 "$said" | cut -c1-300
  echo '--- the app on the device:'
  timeout 30 "$adb" devices || true
  timeout 30 "$adb" shell pidof dev.dudko.agent || echo 'not running'
  timeout 30 "$adb" shell dumpsys window 2>/dev/null | grep -E 'mCurrentFocus|mFocusedApp' || true
  echo '--- the device log:'
  grep -nE 'flutter|LIVE AUDIO|dudko|AndroidRuntime|FATAL|ANR in|DEBUG +\(|Fatal signal|libc|Vulkan|Impeller' \
    "$device" | tail -n 200 | cut -c1-300 || true
}
status=0
run "$@" || status=$?
# The time limit (124, 137) is the device that stopped answering, in the middle of a test or before
# the first one: no expectation failed. That is tried once more, and said; a test that fails is not.
if [ "$status" = 124 ] || [ "$status" = 137 ]; then
  told "$status"
  echo '--- the device stopped answering: once more'
  timeout 30 "$adb" shell am force-stop dev.dudko.agent || true
  "$adb" logcat -c || true
  status=0
  run "$@" || status=$?
fi
if [ "$status" != 0 ]; then
  told "$status"
  exit "$status"
fi
grep -E '[0-9]{2}:[0-9]{2} [+~-]|LIVE AUDIO|All tests|Some tests' "$said" | cut -c1-300 || true
