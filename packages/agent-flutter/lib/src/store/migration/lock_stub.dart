// Where there is no file system (the web): no file to lock - the queue of this isolate is all.

import 'lock.dart';

String lockKey(String path) => path;

Future<HeldFile> lockFile(
  String path,
  DateTime? deadline,
  Duration heartbeat,
  Duration staleAfter,
) async => _Nothing();

HeldFile nothing() => _Nothing();

class _Nothing implements HeldFile {
  @override
  Future<void> release() async {}
}
