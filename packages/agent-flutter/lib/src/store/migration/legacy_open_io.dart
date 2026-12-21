import 'dart:io';

import 'package:sembast/sembast_io.dart';

/// Through a factory of its own, not sembast's shared one (`databaseFactoryIo`): that one keeps one
/// instance per path for the whole process, so a database the app has open for writing would be
/// handed back here (and closing it here would close the app's), and one opened here would be
/// handed to the app as a database it can only read.
///
/// [onBlocked] is for the web, where opening may wait for other windows: a file has no such wait.
Future<Database> openReadOnly(String path, {void Function()? onBlocked}) =>
    createDatabaseFactoryIo().openDatabase(path, mode: DatabaseMode.readOnly);

Future<bool> exists(String path) => File(path).exists();

Future<({int size, int modified})?> statOf(String path) async {
  final file = File(path);
  if (!await file.exists()) return null;
  final stat = await file.stat();
  return (size: stat.size, modified: stat.modified.millisecondsSinceEpoch);
}

/// A look at the old file (its size and time) needs no lock.
const bool lookNeedsLock = false;

/// The app's own database factory: the one a launch that runs on the old database writes through.
Future<Database> openWritable(String path, {void Function()? onBlocked}) =>
    databaseFactoryIo.openDatabase(path, mode: DatabaseMode.existing);

Future<void> delete(String path) => databaseFactoryIo.deleteDatabase(path);
