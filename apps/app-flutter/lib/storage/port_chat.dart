// A chat of a backup written to the storage ports as it was: its title and its times kept (a
// listing's order and a restore's "newer" depend on them), its messages exactly these, in this
// order. `PortChatStore.save` is for a view that goes on: it takes the title from the first message
// and stamps the time of the save, and it merges what another window saved - none of which is
// what a restore of a record should do.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show ChatRecord, StorageBackend, keyOf;

/// The most items a page of a listing holds (the contract's).
const _pageMax = 500;

Future<void> putChatRecord(StorageBackend backend, ChatRecord record) async {
  final chat = keyOf(record.id);
  // Each message's row: the id it has (or `msg-<place>`), by the key rule; one a chat already
  // used is made different (`id~2`), as a migration of an old chat does.
  final taken = <String>{};
  final rows = <({String id, String? legacyKey, Map<String, Object?> json})>[];
  for (var i = 0; i < record.messages.length; i++) {
    final m = record.messages[i];
    final given = m['id'];
    final key = keyOf(given is String && given.isNotEmpty ? given : 'msg-$i');
    var id = key.id;
    String? legacyKey = key.legacyKey;
    for (var n = 2; !taken.add(id); n++) {
      id = '${key.id}~$n';
      legacyKey = null;
    }
    rows.add((id: id, legacyKey: legacyKey, json: {...m, 'id': id}));
  }
  await backend.call('chats.put', {
    'id': chat.id,
    'title': record.title,
    'createdAt': record.createdAt,
    'contentAt': record.updatedAt,
    'usage': ?record.totalUsage,
    'source': record.source,
    'legacyKey': ?chat.legacyKey,
  });
  // What the chat held that the record does not (an earlier version of it).
  final want = {for (final r in rows) r.id};
  final stray = <Object?>[];
  String? cursor;
  do {
    final page = await backend.call('messages.list', {
      'chatId': chat.id,
      'limit': _pageMax,
      'cursor': ?cursor,
    });
    if (page is! Map) break;
    for (final x in (page['items'] as List<Object?>? ?? const [])) {
      if (x is Map && !want.contains(x['msgId'])) stray.add(x['msgId']);
    }
    final next = page['next'];
    cursor = next is String ? next : null;
  } while (cursor != null);
  for (final msgId in stray) {
    await backend.call('messages.delete', {
      'chatId': chat.id,
      'msgId': msgId,
      'contentAt': record.updatedAt,
    });
  }
  for (var n = 0; n < rows.length; n++) {
    await backend.call('messages.put', {
      'chatId': chat.id,
      'msgId': rows[n].id,
      'ord': n + 1,
      'json': rows[n].json,
      'contentAt': record.updatedAt,
      'legacyKey': ?rows[n].legacyKey,
    });
  }
}
