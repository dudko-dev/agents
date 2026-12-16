// guard: ONNX Runtime's telemetry is off for the process before its library is opened
// (ort_ffi.dart's disableOrtTelemetry: ORT_DISABLE_TELEMETRY=1 through the C library).
@TestOn('linux || mac-os')
library;

import 'dart:ffi';

import 'package:dudko_agent_demo/search/device/ort_ffi.dart';
import 'package:ffi/ffi.dart';
import 'package:flutter_test/flutter_test.dart';

final _libc = DynamicLibrary.process();
final _getenv = _libc
    .lookupFunction<Pointer<Utf8> Function(Pointer<Utf8>), Pointer<Utf8> Function(Pointer<Utf8>)>(
      'getenv',
    );
final _unsetenv = _libc.lookupFunction<Int32 Function(Pointer<Utf8>), int Function(Pointer<Utf8>)>(
  'unsetenv',
);

String? _env(String name) => using((arena) {
  final v = _getenv(name.toNativeUtf8(allocator: arena));
  return v == nullptr ? null : v.toDartString();
});

void _unset(String name) => using((arena) {
  _unsetenv(name.toNativeUtf8(allocator: arena));
});

void main() {
  test('guard: the variable is ORT_DISABLE_TELEMETRY', () {
    expect(ortTelemetryVariable, 'ORT_DISABLE_TELEMETRY');
  });

  test('guard: disableOrtTelemetry sets it to 1 in the process', () {
    _unset(ortTelemetryVariable);
    expect(_env(ortTelemetryVariable), isNull);
    disableOrtTelemetry();
    expect(_env(ortTelemetryVariable), '1');
  });

  test('guard: it overrides a value that would leave telemetry on', () {
    using((arena) {
      final setenv = _libc
          .lookupFunction<
            Int32 Function(Pointer<Utf8>, Pointer<Utf8>, Int32),
            int Function(Pointer<Utf8>, Pointer<Utf8>, int)
          >('setenv');
      setenv(
        ortTelemetryVariable.toNativeUtf8(allocator: arena),
        '0'.toNativeUtf8(allocator: arena),
        1,
      );
    });
    expect(_env(ortTelemetryVariable), '0');
    disableOrtTelemetry();
    expect(_env(ortTelemetryVariable), '1');
  });

  test('guard: opening the library sets it first, even when the library is not there', () {
    _unset(ortTelemetryVariable);
    expect(() => OrtLibrary.open('/nonexistent/libonnxruntime.so'), throwsA(anything));
    expect(_env(ortTelemetryVariable), '1');
  });
}
