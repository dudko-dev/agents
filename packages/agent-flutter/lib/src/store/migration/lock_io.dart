// The lock on a device: an exclusive OS lock on a file beside the old database
// (`<database>.migrate.lock`), tried again every few milliseconds until [deadline]. The file is
// never deleted - deleting it while another process waits would give the next one a different file
// to lock.

import 'dart:async';
import 'dart:io';

import 'lock.dart';

String lockKey(String path) => File(path).absolute.path;

Future<HeldFile> lockFile(String path, DateTime? deadline) async {
  final file = File('$path.migrate.lock');
  await file.parent.create(recursive: true);
  final raf = await file.open(mode: FileMode.append);
  try {
    // A byte to lock: a range of an empty file is not a range on every platform.
    if (await raf.length() == 0) await raf.writeByte(10);
    var wait = 5;
    while (true) {
      try {
        await raf.lock(FileLock.exclusive, 0, 1);
        return _Held(raf);
      } on FileSystemException {
        if (deadline != null && DateTime.now().isAfter(deadline)) {
          throw TimeoutException('another process holds the migration lock', null);
        }
        await Future<void>.delayed(Duration(milliseconds: wait));
        if (wait < 200) wait *= 2;
      }
    }
  } catch (_) {
    await raf.close();
    rethrow;
  }
}

class _Held implements HeldFile {
  _Held(this._raf);
  final RandomAccessFile _raf;

  @override
  Future<void> release() async {
    try {
      await _raf.unlock(0, 1);
    } finally {
      await _raf.close();
    }
  }
}
