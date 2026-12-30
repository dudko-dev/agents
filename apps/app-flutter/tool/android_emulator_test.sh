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
"$ANDROID_HOME/emulator/emulator" -avd test -no-window -no-snapshot -no-boot-anim \
  -gpu swiftshader_indirect -no-audio >"$log" 2>&1 &
emulator=$!
trap 'kill "$emulator" 2>/dev/null || true; tail -20 "$log"' EXIT
adb="$ANDROID_HOME/platform-tools/adb"
timeout 300 "$adb" wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'
flutter test "$@" -d emulator-5554
