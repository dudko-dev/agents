import 'package:sembast/sembast.dart';

import 'legacy_open_stub.dart' if (dart.library.io) 'legacy_open_io.dart' as platform;

/// Open the old sembast database at [path] for reading only: sembast's `readOnly` mode - the file
/// must exist, nothing is compacted or rewritten on opening, and every write throws. The
/// migration reads nothing any other way, and it never changes the old database (it stays as it
/// was for three releases).
///
/// On a device [path] is the file `openAgentDatabase` opened (`<app support directory>/<name>`).
/// There is no SQLite backend in a browser, so there is nothing to migrate to there: this throws
/// an [UnsupportedError] on the web.
///
/// The file's size and time are taken BEFORE it is read, and kept with the database: the
/// migration says of the old database it completed on only what it knows was the file it read
/// (see [statAtOpen]).
Future<Database> openLegacyDatabase(String path) async {
  final stat = await legacyStat(path);
  final db = await platform.openReadOnly(path);
  if (stat != null) _atOpen[db] = stat;
  return db;
}

/// The size and time (milliseconds since the epoch) of the old database's file, or null when
/// there is none (or no file system).
Future<({int size, int modified})?> legacyStat(String path) => platform.statOf(path);

final _atOpen = Expando<({int size, int modified})>('the old database file as it was opened');

/// The file of [db] as it was before [openLegacyDatabase] read it: null for a database that was
/// opened some other way (nothing is known of what its file was when it was read).
({int size, int modified})? statAtOpen(Database db) => _atOpen[db];
