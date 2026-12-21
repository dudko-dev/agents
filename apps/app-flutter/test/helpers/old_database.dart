// The old database as the releases before the storage ports wrote it: a sembast file written
// through the stores of the time (`old_content.dart`).

import 'package:sembast/sembast_io.dart';

import 'old_content.dart';

/// Write the old database at [path] (a chat `chat-1`, `maxIterations` 9, the model `own-server`,
/// the consent of Google, a note, a transcript, a lesson).
Future<void> writeOldDatabase(String path) async {
  final db = await databaseFactoryIo.openDatabase(path);
  await writeOldContent(db);
  await db.close();
}

/// Write one more chat into the old database at [path], as a launch that stayed on it would.
Future<void> addChatToOldDatabase(String path, String id) async {
  final db = await databaseFactoryIo.openDatabase(path);
  await writeOldChat(db, id);
  await db.close();
}
