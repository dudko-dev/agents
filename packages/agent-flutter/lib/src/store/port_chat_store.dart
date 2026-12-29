// The saved chats on the storage ports (`dudko_agent_store`'s `StorageBackend`): the same
// `ChatHistory` the sembast `ChatStore` is, over the contract every platform's store implements.
//
// A chat is saved with `messages.saveChat`: the view as it is, and a BASE - the `changeSeq` of the
// chat header as this process last read or wrote it (the store's own counter, never a clock), and
// which of the view's messages it knew. The backend then writes only the rows that changed (a
// message that is new, edited, moved or gone; nothing else, and no notice when nothing did), so a
// run that saves after every model call and every message costs what changed, not the whole chat
// again. When something else saved the chat since (`changeSeq` is greater: another window of a
// desktop app, on the same database), the stored chat is the truth and this view's own messages
// are added to it, instead of one window's save overwriting the other's.
//
// A merge puts this view's own messages in under NEW ids (`msg-<n>`) and the view, still showing
// them under their old ones, does not take that until the host shows the saved chat. Until it
// does, the next save must be a merge again, and must know which of the view's messages already
// are in the store: [_Merge] is what is kept for that - see its comment, and `save`.
//
// Every key (a chat's id) goes through the contract's key rule (`keyOf`): the id a backend holds is
// `legacyId` of it, and the key itself is kept as `legacyKey` when they differ.
//
// No secret is ever written here: keys live in the vault.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_store/ports.dart';

import '../state/json.dart';
import 'chat_history.dart';
import 'port_util.dart';

/// What a merging save leaves behind while the view has not taken what it merged in.
///
/// A save that merges adds this view's own messages to the stored chat under new ids, and the
/// answer holds the chat as it is now - another window's turns among them. The view keeps its own
/// ids, so the base of its NEXT save cannot be what the answer says: the answer's `changeSeq` makes
/// the next save look like "nothing saved since", and a save of that kind makes the stored chat
/// the view - the other window's turns, which the view lacks, would be deleted. So, until the view
/// holds every row of the answer (the host showed the saved chat, or read it again):
///
/// - while the view lacks a row of another window ([foreign]), the base is the one the merging
///   save sent ([changeSeq], [contentAt]), which is always older than the store's: it merges;
/// - what the view already sent ([sent], by id) counts as known, besides the rows as read: a
///   message that is the same as it was sent is not added again under another id.
///
/// A message of the view that CHANGED since it was sent (an answer that was streaming) is not the
/// same, and is added once more: a partial answer can be in the chat twice. Never a turn lost.
///
/// A row is held by the view when a message of the same id says exactly what the row says (or what
/// the transcript makes of it: it shows a message that was streaming as finished). The id alone
/// is no proof: two windows number their messages alike (`msg-2` of one is not `msg-2` of the
/// other).
class _Merge {
  _Merge({
    required this.changeSeq,
    required this.contentAt,
    required this.sent,
    required this.rows,
    required this.foreign,
  });

  /// The base of the save that merged: the counter and time it sent.
  final int changeSeq;
  final int contentAt;

  /// The view as that save sent it: by id.
  final Map<String, Json> sent;

  /// Every row of its answer, by id: the view has taken the merge when it holds them all.
  final Map<String, Json> rows;

  /// The rows of another window the view still lacks, by id.
  final Map<String, Json> foreign;
}

/// What this process knows of one chat it read or saved - the base of its next save.
class _Seen {
  _Seen({
    required this.changeSeq,
    required this.contentAt,
    required this.createdAt,
    required this.source,
    required this.byId,
    this.merge,
  });

  /// The header's `changeSeq` as of the read or the save's answer (0 for a chat that is stored
  /// and was never read here: any save of it merges).
  final int changeSeq;
  final int contentAt;
  final int createdAt;
  final String? source;

  /// The messages as read or written, by id: a message of the next view that equals its entry is
  /// one this process already knew.
  final Map<String, Json> byId;

  /// Set after a save that merged and a view that has not taken it yet.
  final _Merge? merge;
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

String? _idOf(Json message) {
  final id = message['id'];
  return id is String ? id : null;
}

/// The same message but for its id (a merge gives the view's own messages new ones).
bool _sameButId(Json a, Json b) => jsonEquals({...a}..remove('id'), {...b}..remove('id'));

// What the transcript makes of a saved message when it shows it: one that was streaming is shown
// finished (the reducer's `load`). Nothing else changes.
Json _shown(Json m) => m['pending'] == true ? {...m, 'pending': false} : m;

/// [message] says what the row [row] says, as it was saved or as the transcript shows it.
bool _says(Json? message, Json row) =>
    message != null && (jsonEquals(message, row) || jsonEquals(message, _shown(row)));

/// The saved chats on the storage ports.
///
/// [backend] is any `StorageBackend` (`SqliteStorage` of `dudko_agent_store_sqlite` on a device).
/// With [sync] (the database's `openSyncScope`), a committed write tells the app's other
/// instances WHICH chat changed (a notice: the kind, the operation, the id - never the data), and
/// [watch] follows what they write.
class PortChatStore implements ChatHistory, ChatPeek {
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
    id: keyBack(h['id'] as String, h['legacyKey']),
    title: (h['title'] as String?) ?? 'New chat',
    createdAt: intOf(h['createdAt']),
    updatedAt: intOf(h['contentAt']),
    totalUsage: answerObject(h['usage']),
    source: h['source'] as String?,
  );

  /// A stored message as the view has it: its key wins when the JSON says another (what the
  /// backend does for a merge).
  static Json _message(Json row) {
    final json = answerObject(row['json']) ?? <String, Object?>{};
    final out = jsonClone(json) as Json;
    out['id'] = keyBack(row['msgId'] as String, row['legacyKey']);
    return out;
  }

  /// Every chat, the most recently changed first - headers: a listing never reads the messages
  /// (`ChatRecord.loaded` is false; [get] reads one chat's).
  @override
  Future<List<ChatRecord>> list() async => [
    for (final h in await readAllPages(backend, 'chats.list')) _header(h),
  ];

  @override
  Future<ChatRecord?> get(String id) => _state.serially(() async {
    final stored = await _load(id);
    if (stored == null) {
      _state.seen.remove(id);
      return null;
    }
    final messages = [for (final r in stored.rows) _message(r)];
    // What was read is what the next save is based on: whatever a merge left undone is done with.
    _state.seen[id] = _seenOf(stored.head, messages);
    return _record(id, stored.head, messages);
  });

  /// The chat as it is stored, for looking only (the search): what this process's next save of it
  /// is based on stays what the last [get] or save left. With [get], the save after a search
  /// would take the rows another window added for seen ones the view dropped, and delete them.
  @override
  Future<ChatRecord?> peek(String id) async {
    final stored = await _load(id);
    if (stored == null) return null;
    return _record(id, stored.head, [for (final r in stored.rows) _message(r)]);
  }

  // The header first, then the messages: a write between the two leaves the base older than what
  // was read, and an older base only ever makes the next save merge - it never deletes.
  Future<({Json head, List<Json> rows})?> _load(String key) async {
    final id = keyOf(key).id;
    final head = answerObject(await backend.call('chats.get', {'id': id}));
    if (head == null) return null;
    return (head: head, rows: await readAllPages(backend, 'messages.list', {'chatId': id}));
  }

  _Seen _seenOf(Json head, List<Json> messages, {_Merge? merge, bool unread = false}) => _Seen(
    changeSeq: unread ? 0 : intOf(head['changeSeq']),
    contentAt: unread ? 0 : intOf(head['contentAt']),
    createdAt: intOf(head['createdAt']),
    source: head['source'] as String?,
    byId: {
      for (final m in messages)
        if (_idOf(m) != null) _idOf(m)!: m,
    },
    merge: merge,
  );

  ChatRecord _record(String key, Json head, List<Json> messages, {bool merged = false}) =>
      ChatRecord(
        id: key,
        title: (head['title'] as String?) ?? 'New chat',
        createdAt: intOf(head['createdAt']),
        updatedAt: intOf(head['contentAt']),
        messages: messages,
        totalUsage: answerObject(head['usage']),
        source: head['source'] as String?,
        merged: merged,
      );

  /// Save [messages] as the view has them (`messages.saveChat`). The chat the answer holds is
  /// what the store has now: when [ChatRecord.merged], it holds rows another window saved that
  /// the view lacks, and the host should show it - until it does, every save of this chat stays a
  /// merge (see [_Merge]).
  ///
  /// A chat that is stored and that this process never read is read first, and saved as a merge
  /// of the view onto it (the base says "nothing seen"): after a reopen, or from a view built
  /// elsewhere, nothing of what is stored is lost.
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
    final key = keyOf(id);
    return _state.serially(() async {
      var seen = _state.seen[id];
      // The counter the header had before this save, to tell whether the save changed anything.
      int? before = seen?.changeSeq;
      if (seen == null) {
        final stored = await _load(id);
        if (stored != null) {
          before = intOf(stored.head['changeSeq']);
          seen = _seenOf(stored.head, [for (final r in stored.rows) _message(r)], unread: true);
        } else if (key.legacyKey != null) {
          // The one way to give a chat its original key is `chats.put`: the header goes first, and
          // `saveChat` keeps what it finds ("a row it rewrites keeps its `legacyKey`").
          final head = answerObject(
            await backend.call('chats.put', {
              'id': key.id,
              'title': chatTitle(view),
              'createdAt': at,
              'contentAt': at,
              'legacyKey': ?key.legacyKey,
            }),
          );
          before = intOf(head?['changeSeq']);
          seen = _seenOf(head ?? {'createdAt': at, 'contentAt': at}, const []);
        }
      }
      final viewById = {
        for (final m in view)
          if (_idOf(m) != null) _idOf(m)!: m,
      };
      bool holds(MapEntry<String, Json> row) => _says(viewById[row.key], row.value);
      // The view has taken a merge when it holds every row of its answer.
      final merge = seen?.merge;
      final open = merge != null && !merge.rows.entries.every(holds) ? merge : null;
      // Another window's rows the view lacks: only then is the old base the right one.
      final lacking = open != null && !open.foreign.entries.every(holds);
      final baseSeq = lacking ? open.changeSeq : seen?.changeSeq ?? 0;
      final baseAt = lacking ? open.contentAt : seen?.contentAt ?? 0;
      // A message is known when the store already holds it as it is: as read or answered, or as an
      // earlier save of this view sent it (and a merge stored it under another id).
      final known = <int>[
        for (var i = 0; i < view.length; i++)
          if (_idOf(view[i]) case final vid?)
            if (_says(view[i], seen?.byId[vid] ?? const {}) ||
                (open?.sent[vid] != null && jsonEquals(open!.sent[vid], view[i])))
              i,
      ];
      final answer = answerObject(
        await backend.call('messages.saveChat', {
          'id': key.id,
          'title': chatTitle(view),
          'createdAt': seen?.createdAt ?? at,
          'contentAt': at,
          'usage': ?(totalUsage == null ? null : jsonClone(totalUsage)),
          'source': source ?? seen?.source,
          'messages': [
            for (final m in view) {'json': m},
          ],
          'base': {'contentAt': baseAt, 'changeSeq': baseSeq, 'known': known},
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
      var foreign = <String, Json>{};
      _Merge? next;
      if (answer['merged'] == true) {
        // The rows of the answer that the view neither knew nor sent: another window's. The
        // view's own messages come back under new ids, found by what they say.
        final knownAt = known.toSet();
        final fresh = [
          for (final m in saved)
            if (!_says(m, seen?.byId[_idOf(m)] ?? const {})) m,
        ];
        for (var i = 0; i < view.length; i++) {
          if (knownAt.contains(i) || view[i]['remote'] == true) continue;
          final own = fresh.indexWhere((m) => _sameButId(m, view[i]));
          if (own >= 0) fresh.removeAt(own);
        }
        foreign = {
          ...?(lacking ? open.foreign : null),
          for (final m in fresh)
            if (_idOf(m) != null) _idOf(m)!: m,
        }..removeWhere((id, row) => holds(MapEntry(id, row)));
        final rows = {
          for (final m in saved)
            if (_idOf(m) != null) _idOf(m)!: m,
        };
        if (!rows.entries.every(holds)) {
          next = _Merge(
            changeSeq: baseSeq,
            contentAt: baseAt,
            sent: viewById,
            rows: rows,
            foreign: foreign,
          );
        }
      }
      _state.seen[id] = _seenOf(head, saved, merge: next);
      if (before == null || intOf(head['changeSeq']) != before) {
        announce(sync, 'chats', 'put', id);
      }
      return _record(id, head, saved, merged: foreign.isNotEmpty);
    });
  }

  @override
  Future<void> rename(String id, String title) => _state.serially(() async {
    try {
      // The rename moves the header's counter and this process's base stays where it was: the next
      // save merges (and adds nothing the view did not already know), so it cannot hide another
      // window's save that came between.
      await backend.call('chats.rename', {'id': keyOf(id).id, 'title': title});
      announce(sync, 'chats', 'put', id);
    } on StorageError catch (e) {
      // A chat that is not there is not renamed, and not an error (as in the sembast store).
      if (e.code != StorageErrorCode.notFound) rethrow;
    }
  });

  @override
  Future<void> delete(String id) => _state.serially(() async {
    final answer = answerObject(await backend.call('chats.delete', {'id': keyOf(id).id}));
    _state.seen.remove(id);
    if (answer?['deleted'] == true) announce(sync, 'chats', 'delete', id);
  });

  /// Every chat is deleted, one call each: **not atomic** - a crash or an error half way leaves
  /// the chats not yet reached, and a window that saves meanwhile is not stopped. (A chat that is
  /// saved again after it was deleted is a new chat: the contract's delete is final.)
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
