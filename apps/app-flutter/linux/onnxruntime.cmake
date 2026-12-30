# ONNX Runtime (MIT, Microsoft) for search by meaning's model on this device
# (lib/search/device/engine_native.dart opens <bundle>/lib/libonnxruntime.so through dart:ffi).
#
# From Microsoft's own GitHub release of ONNX Runtime ONLY, pinned by version and SHA-256 - the
# same library as the NuGet package Microsoft.ML.OnnxRuntime 1.31.1's runtimes/linux-*/native
# (byte for byte: a96f132e... for x64). Downloaded once into ~/.cache/dudko-agents/onnxruntime
# (or $DUDKO_ORT_CACHE), checked before it is unpacked; a file that does not match fails the
# build. Nothing else is fetched. Its LICENSE and ThirdPartyNotices.txt are in the app's licences
# (assets/licences/onnxruntime/).
set(ORT_VERSION "1.31.1")
if(FLUTTER_TARGET_PLATFORM STREQUAL "linux-arm64")
  set(ORT_ARCH "aarch64")
  set(ORT_SHA256 "5317505e2da99be65f8e2775ba3c2afd6d2961fd78aba1bd8f56159f48820c78")
else()
  set(ORT_ARCH "x64")
  set(ORT_SHA256 "c849e36a1ef3e22d4ff217b9d1ce4a3cf5b9467b975610913ae959ad5b16bdc9")
endif()
set(ORT_NAME "onnxruntime-linux-${ORT_ARCH}-${ORT_VERSION}")
set(ORT_URL "https://github.com/microsoft/onnxruntime/releases/download/v${ORT_VERSION}/${ORT_NAME}.tgz")
if(DEFINED ENV{DUDKO_ORT_CACHE})
  set(ORT_CACHE "$ENV{DUDKO_ORT_CACHE}")
else()
  set(ORT_CACHE "$ENV{HOME}/.cache/dudko-agents/onnxruntime")
endif()
set(ORT_ARCHIVE "${ORT_CACHE}/${ORT_NAME}.tgz")

if(EXISTS "${ORT_ARCHIVE}")
  file(SHA256 "${ORT_ARCHIVE}" ORT_HAVE)
  if(NOT ORT_HAVE STREQUAL ORT_SHA256)
    file(REMOVE "${ORT_ARCHIVE}")
  endif()
endif()
if(NOT EXISTS "${ORT_ARCHIVE}")
  message(STATUS "Downloading ${ORT_URL}")
  # A connection that breaks is tried again. The hash is checked here and not by EXPECTED_HASH,
  # which fails the build at the first broken connection.
  foreach(ORT_TRY RANGE 1 4)
    file(DOWNLOAD "${ORT_URL}" "${ORT_ARCHIVE}.part" TLS_VERIFY ON STATUS ORT_STATUS)
    list(GET ORT_STATUS 0 ORT_CODE)
    if(ORT_CODE EQUAL 0)
      break()
    endif()
    file(REMOVE "${ORT_ARCHIVE}.part")
    if(ORT_TRY EQUAL 4)
      message(FATAL_ERROR "ONNX Runtime ${ORT_VERSION} could not be downloaded: ${ORT_STATUS}")
    endif()
    message(STATUS "Download attempt ${ORT_TRY} failed (${ORT_STATUS}), trying again")
    math(EXPR ORT_WAIT "${ORT_TRY} * 5")
    execute_process(COMMAND "${CMAKE_COMMAND}" -E sleep ${ORT_WAIT})
  endforeach()
  file(SHA256 "${ORT_ARCHIVE}.part" ORT_HAVE)
  if(NOT ORT_HAVE STREQUAL ORT_SHA256)
    file(REMOVE "${ORT_ARCHIVE}.part")
    message(FATAL_ERROR "ONNX Runtime ${ORT_VERSION}: the file's SHA-256 is ${ORT_HAVE}, not ${ORT_SHA256}")
  endif()
  file(RENAME "${ORT_ARCHIVE}.part" "${ORT_ARCHIVE}")
endif()

set(ORT_DIR "${CMAKE_CURRENT_BINARY_DIR}/onnxruntime")
file(REMOVE_RECURSE "${ORT_DIR}")
file(ARCHIVE_EXTRACT INPUT "${ORT_ARCHIVE}" DESTINATION "${ORT_DIR}"
  PATTERNS "${ORT_NAME}/lib/libonnxruntime.so.${ORT_VERSION}")
set(ORT_LIBRARY "${ORT_DIR}/${ORT_NAME}/lib/libonnxruntime.so.${ORT_VERSION}")
if(NOT EXISTS "${ORT_LIBRARY}")
  message(FATAL_ERROR "${ORT_NAME}.tgz holds no libonnxruntime.so.${ORT_VERSION}")
endif()
install(FILES "${ORT_LIBRARY}" DESTINATION "${INSTALL_BUNDLE_LIB_DIR}"
  RENAME "libonnxruntime.so" COMPONENT Runtime)
