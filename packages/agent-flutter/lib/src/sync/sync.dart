// Several instances of the app on one database (`sessionLock`, `watchSession`, the storage
// notices): the platform's own tab.
//
// - Web: Web Locks + BroadcastChannel (the browser core's names and messages).
// - macOS / Linux / Windows: a file lock (`RandomAccessFile.lock`) + a mailbox directory beside
//   the database (`file_sync.dart`).
// - Android / iOS: one instance of the app - an in-process lock, nothing relayed.

import 'package:dudko_agent/dudko_agent.dart';

import 'sync_platform.dart' as platform;

/// The scope the stores of the database [dbName] share with the app's other instances: pass it
/// as the stores' `sync` (`PortContextStore(storage, sync: scope)`: a run of a session is then
/// locked, and writes are announced), to `watchSession` and to `onStorageChange`.
Future<SyncScope> openSyncScope({String dbName = 'dudko-agent.db'}) async =>
    SyncScope(await platform.platformSyncTab(dbName), dbName);
