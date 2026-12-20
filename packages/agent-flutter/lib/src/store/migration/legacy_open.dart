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
Future<Database> openLegacyDatabase(String path) => platform.openReadOnly(path);

/// The size and time (milliseconds since the epoch) of the old database's file, or null when
/// there is none (or no file system).
Future<({int size, int modified})?> legacyStat(String path) => platform.statOf(path);
