import 'dart:io';

import 'package:sembast/sembast_io.dart';

/// Through a factory of its own, not sembast's shared one (`databaseFactoryIo`): that one keeps one
/// instance per path for the whole process, so a database the app has open for writing would be
/// handed back here (and closing it here would close the app's), and one opened here would be
/// handed to the app as a database it can only read.
Future<Database> openReadOnly(String path) =>
    createDatabaseFactoryIo().openDatabase(path, mode: DatabaseMode.readOnly);

Future<({int size, int modified})?> statOf(String path) async {
  final file = File(path);
  if (!await file.exists()) return null;
  final stat = await file.stat();
  return (size: stat.size, modified: stat.modified.millisecondsSinceEpoch);
}
