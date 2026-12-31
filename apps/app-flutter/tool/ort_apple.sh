#!/bin/bash
# ONNX Runtime (MIT, Microsoft) for search by meaning's model on this device, on iOS and macOS.
#
# From Microsoft's own NuGet package Microsoft.ML.OnnxRuntime 1.31.1 ONLY (api.nuget.org; the same
# version as linux/ and windows/'s GitHub archives and Android's Maven AAR), pinned by size and
# SHA-256 (NuGet's own SHA-512 of it matches too), downloaded once into
# ~/.cache/dudko-agents/onnxruntime (or $DUDKO_ORT_CACHE) and checked before anything is read from
# it; then the one file a platform needs, checked against its own pin:
#
#   ios <iphoneos|iphonesimulator> <out>  the static library of runtimes/ios/native's
#                                         onnxruntime.xcframework (a slice), linked into Runner
#                                         (ios/Flutter/OnnxRuntime.xcconfig)
#   macos <out>                           runtimes/osx-arm64/native/libonnxruntime.dylib, copied
#                                         into the app's Frameworks and signed with the app's
#                                         identity (Apple silicon only: Microsoft ships no x86_64
#                                         macOS library of 1.31.1)
#
# Xcode runs it as a build phase of Runner (ios/ and macos/Runner.xcodeproj, "ONNX Runtime").
# A file that does not match its pin is deleted and the build fails. DUDKO_ORT_OFFLINE=1 refuses
# to download (the tests). Its LICENSE and ThirdPartyNotices.txt are in the app's licences.
set -euo pipefail

ORT_VERSION=1.31.1
NUPKG_URL="https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/${ORT_VERSION}/microsoft.ml.onnxruntime.${ORT_VERSION}.nupkg"
NUPKG_SIZE=159626394
NUPKG_SHA256=6871ccbc97f3d5bdb4095a1dcec33aa78d56f6ed8de5980ef5fa1d9f2e7c679a
XCF_PATH=runtimes/ios/native/onnxruntime.xcframework.zip
XCF_SHA256=d871ff5f3fa0beef014d5baff965ac6ba5c2724d37b2de2d738d8bc78fcca3a4
IOS_DEVICE_PATH=onnxruntime.xcframework/ios-arm64/onnxruntime.framework/onnxruntime
IOS_DEVICE_SHA256=cbf2b79f184d429f0bc628448264be2da2fa3fd92a656681cf522b5c3f1c6ed1
IOS_SIM_PATH=onnxruntime.xcframework/ios-arm64_x86_64-simulator/onnxruntime.framework/onnxruntime
IOS_SIM_SHA256=d51b1dc93d499b1cceac2238739eebf3539a9e6f370d21f4608d115dc48a422e
MACOS_PATH=runtimes/osx-arm64/native/libonnxruntime.dylib
MACOS_SHA256=2685dc296147c47b0dbd8e0615547b12fc0c445d158d1f374cbd0705d9626fdc

fail() {
  echo "error: ONNX Runtime: $*" >&2
  exit 1
}

sha256() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d' ' -f1
  else
    sha256sum "$1" | cut -d' ' -f1
  fi
}

size() { wc -c <"$1" | tr -d ' '; }

cache="${DUDKO_ORT_CACHE:-$HOME/.cache/dudko-agents/onnxruntime}"
nupkg="$cache/microsoft.ml.onnxruntime.${ORT_VERSION}.nupkg"

# The package: kept only when it is its pinned self.
package() {
  mkdir -p "$cache"
  if [ -f "$nupkg" ] && { [ "$(size "$nupkg")" != "$NUPKG_SIZE" ] || [ "$(sha256 "$nupkg")" != "$NUPKG_SHA256" ]; }; then
    echo "ONNX Runtime: $nupkg is not the pinned package; deleted" >&2
    rm -f "$nupkg"
  fi
  if [ ! -f "$nupkg" ]; then
    [ "${DUDKO_ORT_OFFLINE:-}" = 1 ] && fail "the package is not in $cache and downloading is off"
    echo "ONNX Runtime: downloading $NUPKG_URL" >&2
    rm -f "$nupkg.part"
    curl -sSfL --proto '=https' --proto-redir '=https' --tlsv1.2 --retry 3 --retry-all-errors \
      --max-filesize "$NUPKG_SIZE" -o "$nupkg.part" "$NUPKG_URL" || {
      rm -f "$nupkg.part"
      fail "could not download $NUPKG_URL"
    }
    [ "$(size "$nupkg.part")" = "$NUPKG_SIZE" ] || {
      rm -f "$nupkg.part"
      fail "the package is not $NUPKG_SIZE bytes"
    }
    [ "$(sha256 "$nupkg.part")" = "$NUPKG_SHA256" ] || {
      rm -f "$nupkg.part"
      fail "the package's SHA-256 is not the pinned one"
    }
    mv "$nupkg.part" "$nupkg"
  fi
}

# One member of a zip into a file, checked against its pin. $1 zip, $2 member, $3 sha, $4 out.
extract() {
  local tmp="$4.part"
  rm -f "$tmp"
  mkdir -p "$(dirname "$4")"
  unzip -p "$1" "$2" >"$tmp" || {
    rm -f "$tmp"
    fail "$2 is not in $(basename "$1")"
  }
  [ "$(sha256 "$tmp")" = "$3" ] || {
    rm -f "$tmp"
    fail "$2's SHA-256 is not the pinned one"
  }
  mv "$tmp" "$4"
}

# A checked file of the cache ($1 its name, $2 its sha), made by $3... when missing or not itself.
cached() {
  local file="$cache/$ORT_VERSION/$1"
  if [ -f "$file" ] && [ "$(sha256 "$file")" = "$2" ]; then
    echo "$file"
    return
  fi
  rm -f "$file"
  shift 2
  "$@" "$file" >&2
  echo "$file"
}

ios_slice() {
  package
  local work
  work="$(mktemp -d)"
  extract "$nupkg" "$XCF_PATH" "$XCF_SHA256" "$work/xcframework.zip"
  extract "$work/xcframework.zip" "$member" "$sum" "$1"
  rm -rf "$work"
}

macos_dylib() {
  package
  extract "$nupkg" "$MACOS_PATH" "$MACOS_SHA256" "$1"
}

case "${1:-}" in
ios)
  [ $# -eq 3 ] || fail "usage: ort_apple.sh ios <iphoneos|iphonesimulator> <out>"
  case "$2" in
  iphoneos) member=$IOS_DEVICE_PATH sum=$IOS_DEVICE_SHA256 ;;
  iphonesimulator) member=$IOS_SIM_PATH sum=$IOS_SIM_SHA256 ;;
  *) fail "no library for the platform '$2'" ;;
  esac
  if [ -f "$3" ] && [ "$(sha256 "$3")" = "$sum" ]; then exit 0; fi
  from="$(cached "$2-libonnxruntime.a" "$sum" ios_slice)"
  mkdir -p "$(dirname "$3")"
  cp "$from" "$3"
  ;;
macos)
  [ $# -eq 2 ] || fail "usage: ort_apple.sh macos <out>"
  from="$(cached libonnxruntime.dylib "$MACOS_SHA256" macos_dylib)"
  mkdir -p "$(dirname "$2")"
  cp "$from" "$2"
  # Signed in the app with the app's identity (ad hoc where there is none); the cache keeps
  # Microsoft's file as it was checked.
  if [ "${CODE_SIGNING_ALLOWED:-NO}" = YES ]; then
    codesign --force --sign "${EXPANDED_CODE_SIGN_IDENTITY:--}" --timestamp=none "$2"
  fi
  ;;
*)
  fail "usage: ort_apple.sh ios <iphoneos|iphonesimulator> <out> | macos <out>"
  ;;
esac
