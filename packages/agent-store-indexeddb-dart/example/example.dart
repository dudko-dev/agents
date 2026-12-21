// The storage ports over IndexedDB: a chat, its messages, a blob, what other tabs would be told, and
// a section only one tab may be in.
//
//   dart compile js example/example.dart -o build/example.js
//
// then load build/example.js in a page served over HTTPS (or localhost): IndexedDB, BroadcastChannel
// and Web Locks are the browser's, and the output goes to the console.

import 'dart:convert';
import 'dart:js_interop';

import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';
import 'package:web/web.dart';

void log(String line) => console.log(line.toJS);

Future<void> main() async {
  final storage = await IndexedDbStorage.open('dudko-agent-store-example');
  // What THIS tab committed, and what OTHER tabs told this one (kind, operation, key: never a value).
  storage.notices.listen((n) => log('notice: $n'));
  storage.remoteNotices.listen((n) => log('another tab: ${n.notice}'));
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
    log('blob: $put');

    final page = await storage.call('messages.list', {'chatId': 'c1'});
    log('messages: $page');

    // One tab at a time, whatever the number of tabs (the browser frees a closed tab's lock).
    final ran = await withWebLock<String>(
      'dudko-agent-store-example:section',
      () async => 'this tab holds the lock',
      ifAvailable: true,
    );
    log(ran ?? 'another tab is in the section');
  } on StorageError catch (e) {
    // One of the contract's codes (`not_found`, `invalid_argument`, ...) and a sentence.
    log('refused: ${e.code}: ${e.message}');
  } finally {
    await storage.close();
  }
}
