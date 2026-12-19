// The storage ports over a SQLite file: a chat, its messages, a blob, and what other windows
// would be told.
//
//   dart run example/example.dart
//
// The first `dart run` fetches the SQLite binary of the `sqlite3` package (or compiles it: see the
// README, "The SQLite library").

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart';

Future<void> main() async {
  final dir = Directory.systemTemp.createTempSync('dudko_store_example');
  // The database runs in an isolate of its own: a write that waits for another process never
  // blocks this one.
  final storage = await SqliteStorage.open('${dir.path}/agent.db');
  storage.notices.listen((n) => stdout.writeln('notice: $n'));
  try {
    final now = DateTime.now().millisecondsSinceEpoch;
    await storage.call('chats.put', {
      'id': 'c1',
      'title': 'Hello',
      'createdAt': now,
      'contentAt': now,
    });
    await storage.call('messages.put', {
      'chatId': 'c1',
      'msgId': 'm1',
      'ord': 1,
      'json': {'role': 'user', 'text': 'What is in the file?'},
      'contentAt': now,
    });

    // Bytes are content-addressed: the answer names the SHA-256.
    final put = await storage.call('blobs.put', {'data': base64.encode(utf8.encode('hello'))});
    stdout.writeln('blob: $put');

    final page = await storage.call('messages.list', {'chatId': 'c1'});
    stdout.writeln('messages: $page');
  } on StorageError catch (e) {
    // One of the contract's codes (`not_found`, `invalid_argument`, ...) and a sentence.
    stdout.writeln('refused: ${e.code}: ${e.message}');
  } finally {
    await storage.close();
    dir.deleteSync(recursive: true);
  }
}
