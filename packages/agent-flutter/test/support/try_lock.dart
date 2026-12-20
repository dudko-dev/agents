// Whether the OS lock beside an old database is held, asked as another process would
// (`dart run test/support/try_lock.dart <old database>`): prints `busy` or `free`.

import 'dart:io';

Future<void> main(List<String> a) async {
  final raf = await File('${a[0]}.migrate.lock').open(mode: FileMode.append);
  try {
    await raf.lock(FileLock.exclusive, 0, 1);
    stdout.writeln('free');
    await raf.unlock(0, 1);
  } on FileSystemException {
    stdout.writeln('busy');
  } finally {
    await raf.close();
  }
}
