// chats.* and messages.*, including `messages.saveChat`: the merge of a window's view with what
// another window saved, written as rows in one transaction.
import 'package:sqlite3/sqlite3.dart';

import '../ports.dart';
import 'core.dart';
import 'merge.dart';

final class ChatOps extends OpGroup {
  ChatOps(super.c);

  @override
  Map<String, ReadOp> get reads => {
    'chats.get': _get,
    'chats.list': _list,
    'messages.get': _messageGet,
    'messages.list': _messageList,
  };

  @override
  Map<String, WriteOp> get writes => {
    'chats.put': _put,
    'chats.rename': _rename,
    'chats.delete': _delete,
    'messages.put': _messagePut,
    'messages.delete': _messageDelete,
    'messages.saveChat': _saveChat,
  };

  Map<String, Object?> header(Row r) => {
    'id': r['id'],
    'title': r['title'],
    'createdAt': r['created_at'],
    'contentAt': r['content_at'],
    'usage': c.dec(r['usage_json']),
    'source': r['source'],
    'legacyKey': r['legacy_key'],
    'changeSeq': r['change_seq'],
    'updatedAt': r['updated_at'],
  };

  Map<String, Object?> messageOut(Row r) => {
    'msgId': r['msg_id'],
    'ord': r['ord'],
    'json': c.dec(r['json']),
    'legacyKey': r['legacy_key'],
    'changeSeq': r['change_seq'],
    'updatedAt': r['updated_at'],
  };

  Row? _chatRow(String owner, String id) =>
      c.one('SELECT * FROM chats WHERE owner_id = ? AND id = ?', [owner, id]);

  bool _live(Row? r) => r != null && r['deleted_at'] == null;

  // ---- chats

  Object? _put(Tx tx, Map<String, Object?> a, String owner) {
    final id = a['id']! as String;
    final prev = _chatRow(owner, id);
    final legacy = c.legacyOf(prev?['legacy_key'], a, id);
    final s = c.stamp(owner);
    tx.tick();
    final usage = a['usage'];
    c.x(
      'INSERT OR REPLACE INTO chats (owner_id, id, title, created_at, content_at, usage_json, '
      'source, legacy_key, change_seq, updated_at, deleted_at) '
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
      [
        owner,
        id,
        a['title'],
        a['createdAt'],
        a['contentAt'],
        usage == null ? null : c.enc(usage),
        a['source'],
        legacy,
        s.seq,
        s.at,
      ],
    );
    tx.notice(StorageNotice('chats', 'put', key: id));
    return header(_chatRow(owner, id)!);
  }

  Object? _get(Map<String, Object?> a, String owner) {
    final r = _chatRow(owner, a['id']! as String);
    return _live(r) ? header(r!) : null;
  }

  Object? _list(Map<String, Object?> a, String owner) => c.page(
    'chats.list',
    a,
    owner,
    types: 'nns',
    keyCols: ['content_at', 'created_at', 'id'],
    desc: [true, true, false],
    select: 'SELECT * FROM chats WHERE owner_id = ? AND deleted_at IS NULL',
    params: [owner],
    item: header,
    keyOf: (r) => [r['content_at']! as Object, r['created_at']! as Object, r['id']! as Object],
  );

  Object? _rename(Tx tx, Map<String, Object?> a, String owner) {
    final id = a['id']! as String;
    if (!_live(_chatRow(owner, id))) {
      throw StorageError(StorageErrorCode.notFound, 'no chat $id');
    }
    final s = c.stamp(owner);
    tx.tick();
    c.x(
      'UPDATE chats SET title = ?, change_seq = ?, updated_at = ? WHERE owner_id = ? AND id = ?',
      [a['title'], s.seq, s.at, owner, id],
    );
    tx.notice(StorageNotice('chats', 'put', key: id));
    return header(_chatRow(owner, id)!);
  }

  Object? _delete(Tx tx, Map<String, Object?> a, String owner) {
    final id = a['id']! as String;
    if (!_live(_chatRow(owner, id))) return {'deleted': false};
    final msgs = [
      for (final m in c.q(
        'SELECT msg_id FROM messages WHERE owner_id = ? AND chat_id = ? AND deleted_at IS NULL '
        'ORDER BY msg_id',
        [owner, id],
      ))
        m['msg_id'] as String,
    ];
    for (final msgId in msgs) {
      c.tombstone(tx, 'messages', 'owner_id = ? AND chat_id = ? AND msg_id = ?', [
        owner,
        id,
        msgId,
      ], owner);
      c.dropRefs(tx, owner, 'message', refId([id, msgId]));
    }
    c.tombstone(tx, 'chats', 'owner_id = ? AND id = ?', [owner, id], owner);
    tx.notice(StorageNotice('chats', 'delete', key: id));
    return {'deleted': true};
  }

  // ---- messages

  Row? _messageRow(String owner, String chatId, String msgId) => c.one(
    'SELECT * FROM messages WHERE owner_id = ? AND chat_id = ? AND msg_id = ?',
    [owner, chatId, msgId],
  );

  Object? _messagePut(Tx tx, Map<String, Object?> a, String owner) {
    final chatId = a['chatId']! as String;
    final msgId = a['msgId']! as String;
    if (!_live(_chatRow(owner, chatId))) {
      throw StorageError(StorageErrorCode.notFound, 'no chat $chatId');
    }
    final want = [for (final s in (a['blobRefs'] as List<Object?>? ?? const [])) s! as String];
    for (final sha in want) {
      c.requireBlob(owner, sha);
    }
    final prev = _messageRow(owner, chatId, msgId);
    final legacy = c.legacyOf(prev?['legacy_key'], a, msgId);
    final s = c.stamp(owner);
    tx.tick();
    c.x(
      'INSERT OR REPLACE INTO messages (owner_id, chat_id, msg_id, ord, json, legacy_key, '
      'change_seq, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)',
      [owner, chatId, msgId, (a['ord']! as num).toDouble(), c.enc(a['json']), legacy, s.seq, s.at],
    );
    c.setRefs(tx, owner, 'message', refId([chatId, msgId]), want);
    c.touchChat(tx, owner, chatId, asInt(a['contentAt']));
    tx.notice(StorageNotice('chats', 'put', key: chatId));
    return {'changeSeq': s.seq, 'updatedAt': s.at};
  }

  Object? _messageGet(Map<String, Object?> a, String owner) {
    final r = _messageRow(owner, a['chatId']! as String, a['msgId']! as String);
    return _live(r) ? messageOut(r!) : null;
  }

  Object? _messageList(Map<String, Object?> a, String owner) {
    final from = a['fromOrd'];
    final to = a['toOrd'];
    return c.page(
      'messages.list',
      a,
      owner,
      types: 'ns',
      keyCols: ['ord', 'msg_id'],
      select:
          'SELECT * FROM messages WHERE owner_id = ? AND chat_id = ? AND deleted_at IS NULL'
          '${from == null ? '' : ' AND ord >= ?'}${to == null ? '' : ' AND ord < ?'}',
      params: [owner, a['chatId'], ?from, ?to],
      item: messageOut,
      keyOf: (r) => [r['ord']! as Object, r['msg_id']! as Object],
    );
  }

  Object? _messageDelete(Tx tx, Map<String, Object?> a, String owner) {
    final chatId = a['chatId']! as String;
    final msgId = a['msgId']! as String;
    if (!_live(_messageRow(owner, chatId, msgId))) return {'deleted': false};
    c.tombstone(tx, 'messages', 'owner_id = ? AND chat_id = ? AND msg_id = ?', [
      owner,
      chatId,
      msgId,
    ], owner);
    c.dropRefs(tx, owner, 'message', refId([chatId, msgId]));
    if (_live(_chatRow(owner, chatId))) {
      c.touchChat(tx, owner, chatId, asInt(a['contentAt']));
    }
    tx.notice(StorageNotice('chats', 'put', key: chatId));
    return {'deleted': true};
  }

  // ---- saving a chat

  // A stored message is known by its row's `msgId`.
  Object? _asMessage(Row r) {
    final json = c.dec(r['json']);
    final id = r['msg_id'];
    if (json is Map<String, Object?>) {
      return json['id'] == id ? json : (Obj.of(json)..['id'] = id);
    }
    return <String, Object?>{'id': id};
  }

  Object? _saveChat(Tx tx, Map<String, Object?> a, String owner) {
    final id = a['id']! as String;
    final given = [for (final m in (a['messages']! as List<Object?>)) m! as Map<String, Object?>];
    final seen = <String>{};
    for (final m in given) {
      final json = m['json'];
      if (json is Map<String, Object?> && json['remote'] == true) continue;
      final mid = json is Map<String, Object?> ? json['id'] : null;
      if (!seen.add(mid as String)) {
        throw StorageError(StorageErrorCode.invalidArgument, 'two messages have the id $mid');
      }
    }
    final baseArg = a['base'] as Map<String, Object?>?;
    final known = [for (final k in (baseArg?['known'] as List<Object?>? ?? const [])) asInt(k)];
    for (final at in known) {
      if (at >= given.length) {
        throw StorageError(StorageErrorCode.invalidArgument, 'base.known: no message at index $at');
      }
    }
    final chatRow = _chatRow(owner, id);
    final storedChat = _live(chatRow) ? chatRow : null;
    final storedRows = storedChat == null
        ? <Row>[]
        : c.q(
            'SELECT * FROM messages WHERE owner_id = ? AND chat_id = ? AND deleted_at IS NULL '
            'ORDER BY ord, msg_id',
            [owner, id],
          ).toList();
    final view = ChatRecord(
      id: id,
      title: a['title']! as String,
      createdAt: asInt(a['createdAt']),
      contentAt: asInt(a['contentAt']),
      usage: a['usage'],
      source: a['source'] as String?,
      messages: [for (final m in given) m['json']],
    );
    final stored = storedChat == null
        ? null
        : StoredChat(
            storedChat['change_seq']! as int,
            ChatRecord(
              id: id,
              title: storedChat['title']! as String,
              createdAt: storedChat['created_at']! as int,
              contentAt: storedChat['content_at']! as int,
              usage: c.dec(storedChat['usage_json']),
              source: storedChat['source'] as String?,
              messages: [for (final r in storedRows) _asMessage(r)],
            ),
          );
    final out = mergeChat(
      view: view,
      stored: stored,
      base: baseArg == null
          ? null
          : MergeBase(asInt(baseArg['contentAt']), asInt(baseArg['changeSeq']), known),
      texts: a['texts'] as Map<String, Object?>?,
    );

    final fin = <({Object? json, String msgId, List<String>? refs})>[];
    for (var i = 0; i < out.record.messages.length; i++) {
      final json = out.record.messages[i];
      final placed = out.placed[i];
      fin.add((
        json: json,
        msgId: (json! as Map<String, Object?>)['id']! as String,
        // The references the window gives: only for a message taken from the view.
        refs: placed.fromView
            ? [
                for (final s in (given[placed.index]['blobRefs'] as List<Object?>? ?? const []))
                  s! as String,
              ]
            : null,
      ));
    }
    for (final f in fin) {
      for (final sha in f.refs ?? const <String>[]) {
        c.requireBlob(owner, sha);
      }
    }

    final liveIds = {for (final r in storedRows) r['msg_id']! as String: r};
    final placed = placeOrds([for (final f in fin) (liveIds[f.msgId]?['ord'] as num?)?.toDouble()]);
    final ords = placed.ords;

    // Removed (stored, not in the result) first, by id; then the rows that are new or changed, in
    // reading order; the header last.
    final keep = {for (final f in fin) f.msgId};
    var wrote = false;
    final dropped = [
      for (final r in storedRows)
        if (!keep.contains(r['msg_id'])) r['msg_id']! as String,
    ]..sort(compareCodePoints);
    for (final msgId in dropped) {
      c.tombstone(tx, 'messages', 'owner_id = ? AND chat_id = ? AND msg_id = ?', [
        owner,
        id,
        msgId,
      ], owner);
      c.dropRefs(tx, owner, 'message', refId([id, msgId]));
      wrote = true;
    }
    for (var i = 0; i < fin.length; i++) {
      final f = fin[i];
      final prev = liveIds[f.msgId];
      final have = [
        for (final r in c.q(
          'SELECT sha256 FROM blob_refs WHERE owner_id = ? AND ref_kind = ? AND ref_id = ?',
          [
            owner,
            'message',
            refId([id, f.msgId]),
          ],
        ))
          r['sha256'] as String,
      ];
      final sameRefs =
          f.refs == null || (f.refs!.length == have.length && f.refs!.every(have.contains));
      if (prev != null &&
          jsonEquals(c.dec(prev['json']), f.json) &&
          (prev['ord'] as num).toDouble() == ords[i] &&
          sameRefs) {
        continue;
      }
      final s = c.stamp(owner);
      tx.tick();
      final old = _messageRow(owner, id, f.msgId);
      c.x(
        'INSERT OR REPLACE INTO messages (owner_id, chat_id, msg_id, ord, json, legacy_key, '
        'change_seq, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)',
        [owner, id, f.msgId, ords[i], c.enc(f.json), old?['legacy_key'], s.seq, s.at],
      );
      if (f.refs != null) {
        c.setRefs(tx, owner, 'message', refId([id, f.msgId]), f.refs!);
      }
      wrote = true;
    }
    final rec = out.record;
    final unchanged =
        storedChat != null &&
        storedChat['title'] == rec.title &&
        storedChat['created_at'] == rec.createdAt &&
        storedChat['content_at'] == rec.contentAt &&
        jsonEquals(c.dec(storedChat['usage_json']), rec.usage) &&
        storedChat['source'] == rec.source;
    if (!unchanged || wrote) {
      final s = c.stamp(owner);
      tx.tick();
      c.x(
        'INSERT OR REPLACE INTO chats (owner_id, id, title, created_at, content_at, usage_json, '
        'source, legacy_key, change_seq, updated_at, deleted_at) '
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
        [
          owner,
          id,
          rec.title,
          rec.createdAt,
          rec.contentAt,
          rec.usage == null ? null : c.enc(rec.usage),
          rec.source,
          chatRow?['legacy_key'],
          s.seq,
          s.at,
        ],
      );
    }
    if (tx.writes > 0) tx.notice(StorageNotice('chats', 'put', key: id));
    return {
      'merged': out.merged,
      'chat': header(_chatRow(owner, id)!),
      'messages': [for (final f in fin) messageOut(_messageRow(owner, id, f.msgId)!)],
    };
  }
}

/// Deep equality of two JSON values (`1` and `1.0` are one number).
bool jsonEquals(Object? a, Object? b) {
  if (a is Map && b is Map) {
    if (a.length != b.length) return false;
    for (final e in a.entries) {
      if (!b.containsKey(e.key) || !jsonEquals(e.value, b[e.key])) return false;
    }
    return true;
  }
  if (a is List && b is List) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (!jsonEquals(a[i], b[i])) return false;
    }
    return true;
  }
  return a == b;
}
