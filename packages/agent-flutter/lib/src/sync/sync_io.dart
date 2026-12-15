// The platform's tab on the Dart VM: a file lock and a mailbox beside the database on a desktop
// (several windows of one app), an in-process lock on a phone (one instance of the app).

import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:path_provider/path_provider.dart';

import 'file_sync.dart';

final Map<String, SyncTab> _tabs = {};

/// The platform's tab for the database [dbName] (one per process).
Future<SyncTab> platformSyncTab(String dbName) async {
  final known = _tabs[dbName];
  if (known != null) return known;
  final SyncTab tab;
  if (Platform.isAndroid || Platform.isIOS) {
    // One instance of the app: its runs of a session are kept apart, nothing to relay to.
    tab = singleInstanceSyncTab();
  } else {
    final dir = await getApplicationSupportDirectory();
    tab = fileSyncTab(Directory('${dir.path}/$dbName.sync'));
  }
  return _tabs[dbName] ??= tab;
}
