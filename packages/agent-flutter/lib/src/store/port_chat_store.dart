// The saved chats on the storage ports (`dudko_agent_store_sqlite`'s `StorageBackend`): the same
// `ChatHistory` the sembast `ChatStore` is, over the contract every platform's store implements.
//
// A chat is saved with `messages.saveChat`: the view as it is, and a BASE - the `changeSeq` of the
// chat header as this process last read or wrote it (the store's own counter, never a clock), and
// which of the view's messages it knew. The backend then writes only the rows that changed (a
// message that is new, edited, moved or gone; nothing else, and no notice when nothing did), so a
// run that saves after every model call and every message costs what changed, not the whole chat
// again. When something else saved the chat since (`changeSeq` is greater: another window of a
// desktop app, on the same database), the stored chat is the truth and this view's own messages
// are added to it (`ChatRecord.merged`), instead of one window's save overwriting the other's.
//
// No secret is ever written here: keys live in the vault.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_store_sqlite/ports.dart';

import '../state/json.dart';
import 'chat_history.dart';
import 'port_util.dart';

/// What this process knows of one chat it read or saved - the base of its next save.
class _Seen {
  _Seen({
    required this.changeSeq,
    required this.contentAt,
    required this.createdAt,
    required this.source,
    required this.byId,
  });

  /// The header's `changeSeq` as of the read or the save's answer.
  final int changeSeq;
  final int contentAt;
  final int createdAt;
  final String? source;

  /// The messages as read or written, by id: a message of the next view that equals its entry is
  /// one this process already knew.
  final Map<String, Json> byId;

  _Seen at(int changeSeq) => _Seen(
    changeSeq: changeSeq,
    contentAt: contentAt,
    createdAt: createdAt,
    source: source,
    byId: byId,
  );
}

/// What every [PortChatStore] over one backend shares: the bases, and the queue of reads and writes.
/// A host that writes `history: PortChatStore(backend)` in its build makes a new instance each
/// frame; one with a state of its own would lose its bases at every one.
class _Shared {
  final seen = <String, _Seen>{};
  Future<void> _tail = Future<void>.value();

  /// One at a time, in order: a save looks at the base when its turn comes - the one the save
  /// before it left - never at what it was when the save was asked for. (Two saves in flight with
  /// the same base would be one merge of the second onto the first: every message twice.)
  Future<T> serially<T>(Future<T> Function() task) {
    final run = _tail.then((_) => task());
    _tail = run.then<void>((_) {}, onError: (Object _) {});
    return run;
  }
}

final _shared = Expando<_Shared>('PortChatStore');

int _clock() => DateTime.now().millisecondsSinceEpoch;

/// The saved chats on the storage ports.
///
/// [backend] is any `StorageBackend` (`SqliteStorage` of `dudko_agent_store_sqlite` on a device).
/// With [sync] (the database's `openSyncScope`), a committed write tells the app's other
/// instances WHICH chat changed (a notice: the kind, the operation, the id - never the data), and
/// [watch] follows what they write.
class PortChatStore implements ChatHistory {
  PortChatStore(this.backend, {this.sync}) : _state = (_shared[backend] ??= _Shared());

  final StorageBackend backend;

  /// Where the app's other instances hear of a change (`chats` notices).
  final SyncScope? sync;
  final _Shared _state;

  /// Two stores over the same backend and sync scope are the same history.
  @override
  bool operator ==(Object other) =>
      other is PortChatStore && identical(other.backend, backend) && identical(other.sync, sync);

  @override
  int get hashCode => Object.hash(identityHashCode(backend), identityHashCode(sync));

  static ChatRecord _header(Json h) => ChatRecord.header(
    id: h['id'] as String,
    title: (h['title'] as String?) ?? 'New chat',
    createdAt: intOf(h['createdAt']),
    updatedAt: intOf(h['contentAt']),
    totalUsage: answerObject(h['usage']),
    source: h['source'] as String?,
  );

  /// A stored message as the view has it: its row's id wins when the JSON says another (what the
  /// backend does for a merge).
  static Json _message(Json row) {
    final json = answerObject(row['json']) ?? <String, Object?>{};
    final out = jsonClone(json) as Json;
    out['id'] = row['msgId'];
    return out;
  }

  /// Every chat, the most recently changed first - headers: a listing never reads the messages
  /// (`ChatRecord.loaded` is false; [get] reads one chat's).
  @override
  Future<List<ChatRecord>> list() async => [
    for (final h in await readAllPages(backend, 'chats.list')) _header(h),
  ];

  @override
  Future<ChatRecord?> get(String id) => _state.serially(() => _read(id));

  // The header first, then the messages: a write between the two leaves the base older than what
  // was read, and an older base only ever makes the next save merge - it never deletes.
  Future<ChatRecord?> _read(String id) async {
    final head = answerObject(await backend.call('chats.get', {'id': id}));
    if (head == null) {
      _state.seen.remove(id);
      return null;
    }
    final rows = await readAllPages(backend, 'messages.list', {'chatId': id});
    final messages = [for (final r in rows) _message(r)];
    _remember(id, head, messages);
    return _record(head, messages);
  }

  ChatRecord _record(Json head, List<Json> messages, {bool merged = false}) => ChatRecord(
    id: head['id'] as String,
    title: (head['title'] as String?) ?? 'New chat',
    createdAt: intOf(head['createdAt']),
    updatedAt: intOf(head['contentAt']),
    messages: messages,
    totalUsage: answerObject(head['usage']),
    source: head['source'] as String?,
    merged: merged,
  );

  void _remember(String id, Json head, List<Json> messages) {
    _state.seen[id] = _Seen(
      changeSeq: intOf(head['changeSeq']),
      contentAt: intOf(head['contentAt']),
      createdAt: intOf(head['createdAt']),
      source: head['source'] as String?,
      byId: {
        for (final m in messages)
          if (m['id'] is String) m['id'] as String: m,
      },
    );
  }

  static bool _knows(_Seen? seen, Json message) {
    if (seen == null) return false;
    final id = message['id'];
    final was = id is String ? seen.byId[id] : null;
    return was != null && jsonEquals(was, message);
  }

  /// Save [messages] as the view has them (`messages.saveChat`). The chat the answer holds is
  /// what the store has now: when [ChatRecord.merged], it holds what another window saved since
  /// this process last read the chat, and the view should show it.
  ///
  /// A chat this process never read is read first, so a save of a view the caller built itself
  /// replaces the chat, as the sembast store does.
  @override
  Future<ChatRecord> save(
    String id,
    List<Json> messages, {
    Json? totalUsage,
    String? source,
    int Function()? now,
  }) {
    // A copy, now: the caller's list may change while this waits its turn.
    final view = [for (final m in messages) jsonClone(m) as Json];
    final at = (now ?? _clock)();
    return _state.serially(() async {
      var seen = _state.seen[id];
      if (seen == null) {
        final head = answerObject(await backend.call('chats.get', {'id': id}));
        if (head != null) {
          // Its messages are not read: nothing of the view is "known", and the base is the
          // chat's own counter, so this view replaces what is stored.
          seen = _Seen(
            changeSeq: intOf(head['changeSeq']),
            contentAt: intOf(head['contentAt']),
            createdAt: intOf(head['createdAt']),
            source: head['source'] as String?,
            byId: const {},
          );
        }
      }
      final known = [
        for (var i = 0; i < view.length; i++)
          if (_knows(seen, view[i])) i,
      ];
      final answer = answerObject(
        await backend.call('messages.saveChat', {
          'id': id,
          'title': chatTitle(view),
          'createdAt': seen?.createdAt ?? at,
          'contentAt': at,
          'usage': ?(totalUsage == null ? null : jsonClone(totalUsage)),
          'source': source ?? seen?.source,
          'messages': [
            for (final m in view) {'json': m},
          ],
          'base': {
            'contentAt': seen?.contentAt ?? 0,
            'changeSeq': seen?.changeSeq ?? 0,
            'known': known,
          },
        }),
      );
      final head = answerObject(answer?['chat']);
      if (answer == null || head == null) {
        throw StorageError(StorageErrorCode.invalidArgument, 'messages.saveChat answered no chat');
      }
      final saved = [
        for (final m in (answer['messages'] as List<Object?>? ?? const []))
          if (answerObject(m) case final row?) _message(row),
      ];
      _remember(id, head, saved);
      if (seen == null || intOf(head['changeSeq']) != seen.changeSeq) {
        announce(sync, 'chats', 'put', id);
      }
      return _record(head, saved, merged: answer['merged'] == true);
    });
  }

  @override
  Future<void> rename(String id, String title) => _state.serially(() async {
    final seen = _state.seen[id];
    try {
      // The rename moves the header's counter. This process's base follows it only when nothing
      // else had moved it: a base that jumped over another window's save would hide it.
      final before = seen == null
          ? null
          : intOf(answerObject(await backend.call('chats.get', {'id': id}))?['changeSeq'], -1);
      final head = answerObject(await backend.call('chats.rename', {'id': id, 'title': title}));
      if (seen != null && head != null && before == seen.changeSeq) {
        _state.seen[id] = seen.at(intOf(head['changeSeq']));
      }
      announce(sync, 'chats', 'put', id);
    } on StorageError catch (e) {
      // A chat that is not there is not renamed, and not an error (as in the sembast store).
      if (e.code != StorageErrorCode.notFound) rethrow;
    }
  });

  @override
  Future<void> delete(String id) => _state.serially(() async {
    final answer = answerObject(await backend.call('chats.delete', {'id': id}));
    _state.seen.remove(id);
    if (answer?['deleted'] == true) announce(sync, 'chats', 'delete', id);
  });

  @override
  Future<void> clear() => _state.serially(() async {
    for (final h in await readAllPages(backend, 'chats.list')) {
      await backend.call('chats.delete', {'id': h['id']});
    }
    _state.seen.clear();
    announce(sync, 'chats', 'clear');
  });

  /// The list now, and again whenever a chat is saved, renamed or deleted - here (the backend's
  /// notices) or by another instance of the app (the [sync] scope's).
  @override
  Stream<List<ChatRecord>> watch() {
    late final StreamController<List<ChatRecord>> controller;
    StreamSubscription<StorageNotice>? own;
    void Function()? others;
    var closed = false;
    var running = false;
    var again = false;

    // One read at a time; a change that arrives during it asks for one more after it.
    Future<void> refresh() async {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          try {
            final chats = await list();
            if (!closed) controller.add(chats);
          } catch (e, st) {
            if (!closed) controller.addError(e, st);
          }
        } while (again && !closed);
      } finally {
        running = false;
      }
    }

    controller = StreamController<List<ChatRecord>>(
      onListen: () {
        own = backend.notices.where((n) => n.kind == 'chats').listen((_) => unawaited(refresh()));
        others = onStorageChange(sync, (c) {
          if (c.kind == 'chats') unawaited(refresh());
        });
        unawaited(refresh());
      },
      onCancel: () async {
        closed = true;
        others?.call();
        await own?.cancel();
      },
    );
    return controller.stream;
  }
}
