// fsync of a directory: what makes a created or renamed file's NAME survive a power loss.
//
// A file's bytes are flushed with the file (`flushSync`), but the directory that names it is a
// separate piece of metadata: on XFS, btrfs, F2FS and APFS a file that was flushed and renamed can
// still be missing after a crash until its directory is flushed too. dart:io has no call for it,
// so this opens the directory with `open(2)`, flushes it with `fsync(2)` and closes it, through
// dart:ffi (`DynamicLibrary.process()`: libc is already in the process on Linux, Android, macOS
// and iOS). Windows has no directory handle to flush and journals the rename itself: nothing to
// do there.
import 'dart:ffi';
import 'dart:io';

import 'package:ffi/ffi.dart';

typedef _OpenC = Int32 Function(Pointer<Utf8> path, Int32 flags);
typedef _OpenDart = int Function(Pointer<Utf8> path, int flags);
typedef _FdC = Int32 Function(Int32 fd);
typedef _FdDart = int Function(int fd);

/// `O_DIRECTORY` of the platform the process runs on. The value is not the same everywhere (Linux
/// has one for ARM and another for the rest, Darwin its own), and a wrong one is a different
/// flag: [directoryFlag] is public so a test can pin it down (a directory flush of a regular file
/// must fail, which it only does with the right bit).
int directoryFlag() {
  if (Platform.isMacOS || Platform.isIOS) return 0x100000;
  final abi = Abi.current();
  if (abi == Abi.linuxArm ||
      abi == Abi.linuxArm64 ||
      abi == Abi.androidArm ||
      abi == Abi.androidArm64) {
    return 16384; // 040000
  }
  return 65536; // 0200000 (x86, x86-64, RISC-V)
}

final class _Libc {
  _Libc._(this.open, this.fsync, this.close);

  factory _Libc() {
    final lib = DynamicLibrary.process();
    return _Libc._(
      lib.lookupFunction<_OpenC, _OpenDart>('open'),
      lib.lookupFunction<_FdC, _FdDart>('fsync'),
      lib.lookupFunction<_FdC, _FdDart>('close'),
    );
  }

  final _OpenDart open;
  final _FdDart fsync;
  final _FdDart close;
}

_Libc? _libc;

/// Flushes the directory at [path] to disk, so the names in it (a file created, renamed or removed)
/// are durable. Throws a [FileSystemException] when the directory cannot be opened or flushed. A
/// no-op on Windows.
void fsyncDirectory(String path) {
  if (Platform.isWindows) return;
  final libc = _libc ??= _Libc();
  final name = path.toNativeUtf8();
  try {
    // O_RDONLY is 0 everywhere.
    final fd = libc.open(name, directoryFlag());
    if (fd < 0) {
      throw FileSystemException('cannot open the directory to flush it', path);
    }
    try {
      if (libc.fsync(fd) != 0) {
        throw FileSystemException('cannot flush the directory to disk', path);
      }
    } finally {
      libc.close(fd);
    }
  } finally {
    malloc.free(name);
  }
}
