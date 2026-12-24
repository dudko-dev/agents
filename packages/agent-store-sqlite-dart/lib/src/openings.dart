// The lock over openings of databases, for the whole process.
//
// A POSIX record lock belongs to the process, not to the descriptor that took it: closing ANY
// descriptor of a file drops every lock the process holds on it. SQLite holds its own closes back
// for that; `dart:io` knows nothing of them. So a database file is read beside SQLite only while no
// opening in this process can be holding a lock on it.
//
// Openings run in any isolate, and isolates share no Dart memory: a static is one per isolate, and
// `RandomAccessFile.lock` is the process's own, like the locks it would guard. What they do share
// is SQLite itself: a database of its `memdb` VFS whose name starts with `/` is one per process,
// with SQLite's locks over it. No file is made.
import 'package:sqlite3/sqlite3.dart';

const _name = '/dudko_agent_store_sqlite.openings';

/// Takes the lock: [alone] to read a database file, shared to open one with SQLite. Waits up to
/// [waitMs] (then `SqliteException`, busy) and answers what lets it go. Who holds it must not ask
/// to be alone: they would wait for themselves.
void Function() holdOpenings({required bool alone, required int waitMs}) {
  final gate = sqlite3.open(_name, vfs: 'memdb');
  try {
    gate.execute('PRAGMA busy_timeout = $waitMs');
    if (alone) {
      gate.execute('BEGIN EXCLUSIVE');
    } else {
      // A read takes the shared lock, and the transaction keeps it.
      gate.execute('BEGIN');
      gate.select('SELECT count(*) FROM sqlite_schema');
    }
  } catch (_) {
    gate.close();
    rethrow;
  }
  return gate.close;
}
