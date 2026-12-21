import 'package:sembast/sembast.dart';

import 'legacy_idb_web.dart';

/// The old database in the browser's IndexedDB: opened at a version of its own, which waits for the
/// tabs that still have it open (see `legacy_idb_web.dart`).
Future<Database> openReadOnly(String path, {void Function()? onBlocked}) =>
    openFenced(path, onBlocked: onBlocked);

/// There is no file whose size and time could say that the old database is as it was: it is
/// compared by what it holds.
Future<({int size, int modified})?> statOf(String path) async => null;

Future<bool> exists(String path) => sembastDatabaseExists(path);
