// The device's total memory, off the web, for the picker of models on the device
// (`device_models.dart`: `DeviceMemory`, the rule of what fits). No plugin in the tree gives it,
// so it is read from the system itself, each platform its own way:
//   - Linux and Android: `MemTotal` in `/proc/meminfo`;
//   - macOS and iOS: `sysctlbyname("hw.memsize")` from the C library (dart:ffi);
//   - Windows: `GlobalMemoryStatusEx` from kernel32 (dart:ffi).
// Anything that fails gives null, and the rule falls back to its conservative guess for the kind
// of device. Nothing here asks for a permission or reaches the network.

import 'dart:ffi';
import 'dart:io';

import 'package:ffi/ffi.dart';

import '../device_models.dart';

/// This device's memory as the picker reads it: its kind, and its total when the system said.
DeviceMemory nativeDeviceMemory() => DeviceMemory(
  kind: Platform.isAndroid || Platform.isIOS ? DeviceKind.phone : DeviceKind.computer,
  totalBytes: _total(),
);

int? _total() {
  try {
    final int? bytes;
    if (Platform.isLinux || Platform.isAndroid) {
      bytes = memTotalFromMeminfo(File('/proc/meminfo').readAsStringSync());
    } else if (Platform.isMacOS || Platform.isIOS) {
      bytes = _sysctlMemsize();
    } else if (Platform.isWindows) {
      bytes = _windowsTotalPhys();
    } else {
      bytes = null;
    }
    return bytes != null && bytes > 0 ? bytes : null;
  } catch (_) {
    return null;
  }
}

/// `MemTotal` of a `/proc/meminfo` text, in bytes (null: not there).
int? memTotalFromMeminfo(String text) {
  final match = RegExp(r'^MemTotal:\s+(\d+)\s+kB', multiLine: true).firstMatch(text);
  final kb = match == null ? null : int.tryParse(match.group(1)!);
  return kb == null ? null : kb * 1024;
}

typedef _SysctlC = Int32 Function(Pointer<Utf8>, Pointer<Void>, Pointer<Size>, Pointer<Void>, Size);
typedef _SysctlDart = int Function(Pointer<Utf8>, Pointer<Void>, Pointer<Size>, Pointer<Void>, int);

int? _sysctlMemsize() {
  final sysctl = DynamicLibrary.process().lookupFunction<_SysctlC, _SysctlDart>('sysctlbyname');
  final name = 'hw.memsize'.toNativeUtf8();
  final value = calloc<Uint64>();
  final size = calloc<Size>()..value = sizeOf<Uint64>();
  try {
    if (sysctl(name, value.cast(), size, nullptr, 0) != 0) return null;
    return value.value;
  } finally {
    calloc
      ..free(name)
      ..free(value)
      ..free(size);
  }
}

typedef _StatusC = Int32 Function(Pointer<Uint8>);
typedef _StatusDart = int Function(Pointer<Uint8>);

int? _windowsTotalPhys() {
  final status = DynamicLibrary.open(
    'kernel32.dll',
  ).lookupFunction<_StatusC, _StatusDart>('GlobalMemoryStatusEx');
  // MEMORYSTATUSEX: dwLength (4), dwMemoryLoad (4), ullTotalPhys (8), six more 8-byte fields.
  const length = 64;
  final buffer = calloc<Uint8>(length);
  try {
    buffer.cast<Uint32>().value = length;
    if (status(buffer) == 0) return null;
    return (buffer + 8).cast<Uint64>().value;
  } finally {
    calloc.free(buffer);
  }
}
