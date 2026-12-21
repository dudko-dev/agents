import 'package:sembast/sembast.dart';

import 'legacy_open_stub.dart'
    if (dart.library.io) 'legacy_open_io.dart'
    if (dart.library.js_interop) 'legacy_open_web.dart'
    as platform;

/// Open the old sembast database at [path] for reading only - it is never changed by the move, and
/// stays as it was for three releases. The old database must be there ([legacyExists]): nothing is
/// made.
///
/// On a device [path] is the file `openAgentDatabase` opened (`<app support directory>/<name>`) and
/// it is sembast's `readOnly` mode: nothing is compacted or rewritten on opening, and every write
/// throws.
///
/// In a browser [path] is the name of the IndexedDB database (`openAgentDatabase`'s `name`), and
/// opening it is also the step that **detaches the tabs of the previous release** from it: it asks
/// for a higher IndexedDB version than sembast_web's, which waits until every connection to the
/// database is closed - sembast_web does not close its own when asked - and which sembast_web
/// cannot open afterwards (it asks for the lower one). So it can take as long as another window of
/// the app stays open; [onBlocked] is called once if it has to wait (tell the person to close the
/// other windows of the app). Call it holding the move's lock ([MigrationLock]), so that only one
/// window waits for the others. The connection is read only for real (sembast's read-only mode is
/// not, there: a write is refused after it reached IndexedDB), and it is closed by anyone who asks
/// to change or delete the database. `legacy_idb_web.dart` has the whole story.
///
/// The file's size and time are taken BEFORE it is read, and kept with the database: the
/// migration says of the old database it completed on only what it knows was the file it read
/// (see [statAtOpen]). A browser has no file: the old database is compared by what it holds.
Future<Database> openLegacyDatabase(String path, {void Function()? onBlocked}) async {
  final stat = await legacyStat(path);
  final db = await platform.openReadOnly(path, onBlocked: onBlocked);
  if (stat != null) _atOpen[db] = stat;
  return db;
}

/// Whether the old database is there: its file on a device, the IndexedDB database in a browser
/// (and nothing is made by the question).
Future<bool> legacyExists(String path) => platform.exists(path);

/// The size and time (milliseconds since the epoch) of the old database's file, or null when
/// there is none (or no file system).
Future<({int size, int modified})?> legacyStat(String path) => platform.statOf(path);

final _atOpen = Expando<({int size, int modified})>('the old database file as it was opened');

/// The file of [db] as it was before [openLegacyDatabase] read it: null for a database that was
/// opened some other way (nothing is known of what its file was when it was read).
({int size, int modified})? statAtOpen(Database db) => _atOpen[db];
