// chats.* and messages.*, including `messages.saveChat`: the merge of a tab's view with what
// another tab saved, written as rows in one transaction (the transaction IS the lock: two tabs
// saving one chat run one after the other, the second merging with what the first wrote).
import 'package:dudko_agent_store/json.dart';
import 'package:dudko_agent_store/merge.dart';
import 'package:dudko_agent_store/ports.dart';

import 'core.dart';
import 'keys.dart';
import 'tables.dart';

final class ChatOps extends OpGroup {
  ChatOps(super.c);

  // A write of a message touches the chat's header and the references to blobs (and so the blobs).
  static const List<String> _all = ['chats', 'messages', 'blob_refs', 'blobs', 'blob_parts'];

  @override
  Map<String, Op> get ops => {
    'chats.get': Op.read(['chats'], _get),
    'chats.list': Op.read(['chats'], _list),
    'messages.get': Op.read(['messages'], _messageGet),
    'messages.list': Op.read(['messages'], _messageList),
    'chats.put': Op.write(['chats'], _put),
    'chats.rename': Op.write(['chats'], _rename),
    'chats.delete': Op.delete([..._all, 'session_messages'], _delete),
    'messages.put': Op.write(_all, _messagePut),
    'messages.delete': Op.delete(_all, _messageDelete),
    'messages.saveChat': Op.write(_all, _saveChat),
  };

  static final TableDef _chats = table('chats');
  static final TableDef _messages = table('messages');
  static final TableDef _session = table('session_messages');

  Map<String, Object?> header(Row r) => {
    'id': r['id'],
    'title': r['title'],
    'createdAt': r['created_at'],
    'contentAt': r['content_at'],
    'usage': StoreCore.dec(r['usage_json']),
    'source': r['source'],
    'legacyKey': r['legacy_key'],
    'changeSeq': r['change_seq'],
    'updatedAt': r['updated_at'],
  };

  Map<String, Object?> messageOut(Row r) => {
    'msgId': r['msg_id'],
    'ord': r['ord'],
    'json': StoreCore.dec(r['json']),
    'legacyKey': r['legacy_key'],
    'changeSeq': r['change_seq'],
    'updatedAt': r['updated_at'],
  };

  Future<Row?> _chatRow(Tx tx, String owner, String id) => tx.get(_chats, [owner, id]);

  bool _live(Row? r) => r != null && r['deleted_at'] == null;

  Row _chatOf(
    String owner,
    String id, {
    required Object? title,
    required Object? createdAt,
    required Object? contentAt,
    required Object? usage,
    required Object? source,
    required Object? legacy,
    required int seq,
    required int at,
  }) => {
    'owner_id': owner,
    'id': id,
    'title': title,
    'created_at': asInt(createdAt),
    'content_at': asInt(contentAt),
    'usage_json': usage == null ? null : StoreCore.enc(usage),
    'source': source,
    'legacy_key': legacy,
    'change_seq': seq,
    'updated_at': at,
    'deleted_at': null,
  };

  // ---- chats

  Future<Object?> _put(Tx tx, Map<String, Object?> a, String owner) async {
    final id = a['id']! as String;
    final prev = await _chatRow(tx, owner, id);
    final legacy = c.legacyOf(prev?['legacy_key'], a, id);
    final s = await c.stamp(tx, owner);
    tx.tick();
    final row = _chatOf(
      owner,
      id,
      title: a['title'],
      createdAt: a['createdAt'],
      contentAt: a['contentAt'],
      usage: a['usage'],
      source: a['source'],
      legacy: legacy,
      seq: s.seq,
      at: s.at,
    );
    await tx.put(_chats, row);
    tx.notice(StorageNotice('chats', 'put', key: id));
    return header(row);
  }

  Future<Object?> _get(Tx tx, Map<String, Object?> a, String owner) async {
    final r = await _chatRow(tx, owner, a['id']! as String);
    return _live(r) ? header(r!) : null;
  }

  Future<Object?> _list(Tx tx, Map<String, Object?> a, String owner) => c.page(
    tx,
    'chats.list',
    a,
    owner,
    types: 'nns',
    t: _chats,
    index: 'recent',
    lower: [owner],
    upper: [owner, top],
    // The index holds the two times negated: newest first, read forward.
    seek: (after) => [owner, 0 - (after[0] as num), 0 - (after[1] as num), after[2]],
    item: header,
    keyOf: (r) => [r['content_at']!, r['created_at']!, r['id']!],
  );

  Future<Object?> _rename(Tx tx, Map<String, Object?> a, String owner) async {
    final id = a['id']! as String;
    final row = await _chatRow(tx, owner, id);
    if (!_live(row)) {
      throw StorageError(StorageErrorCode.notFound, 'no chat $id');
    }
    final s = await c.stamp(tx, owner);
    tx.tick();
    row!['title'] = a['title'];
    row['change_seq'] = s.seq;
    row['updated_at'] = s.at;
    await tx.put(_chats, row);
    tx.notice(StorageNotice('chats', 'put', key: id));
    return header(row);
  }

  Future<Object?> _delete(Tx tx, Map<String, Object?> a, String owner) async {
    final id = a['id']! as String;
    if (!_live(await _chatRow(tx, owner, id))) return {'deleted': false};
    // By message id: the order the contract numbers the tombstones in.
    for (final m in await tx.prefixRows(_messages, [owner, id], where: _live)) {
      final msgId = m['msg_id']! as String;
      final writtenAt = m['updated_at']! as int;
      await c.tombstone(tx, 'messages', [owner, id, msgId], owner);
      await c.dropRefs(tx, owner, 'message', refId([id, msgId]), writtenAt: writtenAt);
    }
    await c.tombstone(tx, 'chats', [owner, id], owner);
    // The session of the same id goes with the chat: derived rows, which keep no tombstone.
    tx.tick(await tx.count(_session, lower: [owner, id], upper: [owner, id, top]));
    await tx.delPrefix(_session, [owner, id]);
    tx.notice(StorageNotice('chats', 'delete', key: id));
    return {'deleted': true};
  }

  // ---- messages

  Future<Row?> _messageRow(Tx tx, String owner, String chatId, String msgId) =>
      tx.get(_messages, [owner, chatId, msgId]);

  Row _messageOf(
    String owner,
    String chatId,
    String msgId, {
    required Object? ord,
    required Object? json,
    required Object? legacy,
    required int seq,
    required int at,
  }) => {
    'owner_id': owner,
    'chat_id': chatId,
    'msg_id': msgId,
    'ord': (ord! as num).toDouble(),
    'json': StoreCore.enc(json),
    'legacy_key': legacy,
    'change_seq': seq,
    'updated_at': at,
    'deleted_at': null,
  };

  Future<Object?> _messagePut(Tx tx, Map<String, Object?> a, String owner) async {
    final chatId = a['chatId']! as String;
    final msgId = a['msgId']! as String;
    if (!_live(await _chatRow(tx, owner, chatId))) {
      throw StorageError(StorageErrorCode.notFound, 'no chat $chatId');
    }
    final want = [for (final s in (a['blobRefs'] as List<Object?>? ?? const [])) s! as String];
    for (final sha in want) {
      await c.requireBlob(tx, owner, sha);
    }
    final prev = await _messageRow(tx, owner, chatId, msgId);
    final legacy = c.legacyOf(prev?['legacy_key'], a, msgId);
    final s = await c.stamp(tx, owner);
    tx.tick();
    await tx.put(
      _messages,
      _messageOf(
        owner,
        chatId,
        msgId,
        ord: a['ord'],
        json: a['json'],
        legacy: legacy,
        seq: s.seq,
        at: s.at,
      ),
    );
    await c.setRefs(tx, owner, 'message', refId([chatId, msgId]), want);
    await c.touchChat(tx, owner, chatId, asInt(a['contentAt']));
    tx.notice(StorageNotice('chats', 'put', key: chatId));
    return {'changeSeq': s.seq, 'updatedAt': s.at};
  }

  Future<Object?> _messageGet(Tx tx, Map<String, Object?> a, String owner) async {
    final r = await _messageRow(tx, owner, a['chatId']! as String, a['msgId']! as String);
    return _live(r) ? messageOut(r!) : null;
  }

  Future<Object?> _messageList(Tx tx, Map<String, Object?> a, String owner) {
    final chatId = a['chatId']! as String;
    final from = a['fromOrd'];
    final to = a['toOrd'];
    return c.page(
      tx,
      'messages.list',
      a,
      owner,
      types: 'ns',
      t: _messages,
      index: 'order',
      // `ord >= fromOrd AND ord < toOrd`: a key with that ord is above `[o, chat, ord]`.
      lower: [owner, chatId, if (from != null) from as num],
      upper: [owner, chatId, to == null ? top : to as num],
      seek: (after) => [owner, chatId, after[0], after[1]],
      item: messageOut,
      keyOf: (r) => [r['ord']!, r['msg_id']!],
    );
  }

  Future<Object?> _messageDelete(Tx tx, Map<String, Object?> a, String owner) async {
    final chatId = a['chatId']! as String;
    final msgId = a['msgId']! as String;
    final message = await _messageRow(tx, owner, chatId, msgId);
    if (!_live(message)) return {'deleted': false};
    final writtenAt = message!['updated_at']! as int;
    await c.tombstone(tx, 'messages', [owner, chatId, msgId], owner);
    await c.dropRefs(tx, owner, 'message', refId([chatId, msgId]), writtenAt: writtenAt);
    if (_live(await _chatRow(tx, owner, chatId))) {
      await c.touchChat(tx, owner, chatId, asInt(a['contentAt']));
    }
    tx.notice(StorageNotice('chats', 'put', key: chatId));
    return {'deleted': true};
  }

  // ---- saving a chat

  // A stored message is known by its row's `msgId`.
  Object? _asMessage(Row r) {
    final json = StoreCore.dec(r['json']);
    final id = r['msg_id'];
    if (json is Map<String, Object?>) {
      return json['id'] == id ? json : (Obj.of(json)..['id'] = id);
    }
    return <String, Object?>{'id': id};
  }

  Future<Object?> _saveChat(Tx tx, Map<String, Object?> a, String owner) async {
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
    final chatRow = await _chatRow(tx, owner, id);
    final storedChat = _live(chatRow) ? chatRow : null;
    // The index holds the live messages, in reading order (ord, then id).
    final storedRows = storedChat == null
        ? <Row>[]
        : await tx.prefixRows(_messages, [owner, id], index: 'order');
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
              usage: StoreCore.dec(storedChat['usage_json']),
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
        await c.requireBlob(tx, owner, sha);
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
      await c.tombstone(tx, 'messages', [owner, id, msgId], owner);
      await c.dropRefs(tx, owner, 'message', refId([id, msgId]));
      wrote = true;
    }
    for (var i = 0; i < fin.length; i++) {
      final f = fin[i];
      final prev = liveIds[f.msgId];
      final have = await c.holderRefs(tx, owner, 'message', refId([id, f.msgId]));
      final sameRefs =
          f.refs == null || (f.refs!.length == have.length && f.refs!.every(have.contains));
      if (prev != null &&
          jsonEquals(StoreCore.dec(prev['json']), f.json) &&
          (prev['ord'] as num).toDouble() == ords[i] &&
          sameRefs) {
        continue;
      }
      final s = await c.stamp(tx, owner);
      tx.tick();
      final old = await _messageRow(tx, owner, id, f.msgId);
      await tx.put(
        _messages,
        _messageOf(
          owner,
          id,
          f.msgId,
          ord: ords[i],
          json: f.json,
          legacy: old?['legacy_key'],
          seq: s.seq,
          at: s.at,
        ),
      );
      if (f.refs != null) {
        await c.setRefs(tx, owner, 'message', refId([id, f.msgId]), f.refs!);
      }
      wrote = true;
    }
    final rec = out.record;
    final unchanged =
        storedChat != null &&
        storedChat['title'] == rec.title &&
        storedChat['created_at'] == rec.createdAt &&
        storedChat['content_at'] == rec.contentAt &&
        jsonEquals(StoreCore.dec(storedChat['usage_json']), rec.usage) &&
        storedChat['source'] == rec.source;
    if (!unchanged || wrote) {
      final s = await c.stamp(tx, owner);
      tx.tick();
      await tx.put(
        _chats,
        _chatOf(
          owner,
          id,
          title: rec.title,
          createdAt: rec.createdAt,
          contentAt: rec.contentAt,
          usage: rec.usage,
          source: rec.source,
          legacy: chatRow?['legacy_key'],
          seq: s.seq,
          at: s.at,
        ),
      );
    }
    if (tx.writes > 0) tx.notice(StorageNotice('chats', 'put', key: id));
    final header0 = await _chatRow(tx, owner, id);
    final outMessages = <Map<String, Object?>>[];
    for (final f in fin) {
      outMessages.add(messageOut((await _messageRow(tx, owner, id, f.msgId))!));
    }
    return {'merged': out.merged, 'chat': header(header0!), 'messages': outMessages};
  }
}
