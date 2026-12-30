// The one writer of saved chats: agent-web-ui's `chat-saver.ts` for Flutter, for the chat on
// screen and any other. It decides when a chat is written, holds what could not be saved, never
// writes a chat again after [ChatSaver.forget] and nothing after [ChatSaver.freeze]. It draws
// nothing: a view hands it what it shows.
//
// One chat's writes go to its history one at a time, in the order they were asked, so that an
// older chat is never written over a newer one. Behind the one under way waits only the latest.
// A history that has not answered after a while has failed the write: that is told, the chat is
// held and its next write goes. It may answer all the same: an older write that lands after a
// newer one was sent is followed by that one again.
//
// The merge base of each chat is the history's own (`PortChatStore` keeps one per chat). What could
// not be saved is kept by the saver, with the history it was for, for as long as its view lives: a
// history wiped by the app after the view is gone gets nothing back.

import 'dart:async';

import 'package:flutter/foundation.dart' show visibleForTesting;

import '../controller/controller.dart';
import '../controller/hidden_chats.dart';
import '../state/json.dart';
import 'chat_history.dart';

/// How long after a failed save it is tried once more by itself.
const _retryAfter = Duration(seconds: 5);

/// How long a write, and a delete, an open or a "try again" behind one, waits for a history.
const _wait = Duration(seconds: 4);

/// Drafts: this many times what the last one took apart, up to the most.
const _draftSlowdown = 20;
const _draftMost = Duration(seconds: 30);

/// A chat of one history: what is held, deleted or under way in one says nothing of the same id
/// in another.
typedef _Key = (ChatHistory, String);

/// Where each transcript was read from or written to, kept on the list a view holds: a view built
/// again (with a saver of its own) does not write it again.
final _savedIn = Expando<_Key>('ChatSaver');

/// One write asked of a history: the chat as its view had it.
class _Write {
  const _Write({
    required this.history,
    required this.view,
    required this.source,
    required this.seq,
    required this.askedAt,
  });

  final ChatHistory history;
  final AgentSnapshot view;
  final String? source;

  /// The order writes were asked in.
  final int seq;
  final int askedAt;

  String get id => view.sessionId;
  _Key get key => (history, id);

  /// The view's own transcript (by identity).
  Object? get sent => view.json['messages'];
  List<Json> get messages => [for (final m in view.messages) m.json];
  Json get totalUsage => view.totalUsage.json;

  _Write again(int seq) =>
      _Write(history: history, view: view, source: source, seq: seq, askedAt: askedAt);
}

/// A save that failed.
class _Held {
  const _Held(this.write, {required this.stored});
  final _Write write;

  /// The history had a record of this chat: gone now is deleted by someone, and it stays deleted.
  final bool stored;
}

/// One chat's writes to one history: one under way at a time (the web's `kept.turn`). Behind it
/// waits at most one - the latest asked, which holds what those before it did - or else a retry.
class _Line {
  _Write? next;
  bool retry = false;
  bool busy = false;

  /// Completes once nothing is left to do.
  Future<void> done = Future<void>.value();
}

/// What the saver keeps of a chat while it is shown, followed or waiting.
class _Chat {
  /// The transcript last handed to a write, or read (by identity).
  Object? saved;

  /// The run under way, as of its last save ([ChatSaver._marksOf]).
  String? marks;

  /// A chat that is not on screen, as it was last handed over.
  AgentSnapshot? view;
  Timer? draft;
  Timer? retry;
}

/// A chat deleted here.
class _Deleted {
  _Deleted(this.had);

  /// The runs whose words its view held when it was deleted: as such a run starts, its message is
  /// built anew, and says nothing new.
  final Set<String> had;

  /// What its view held when it was first seen after - weakly (an [Expando] keeps no key alive):
  /// a deleted chat keeps no message alive.
  Expando<bool>? messages;
}

/// The runs the person's messages among [messages] started.
Set<String> _runsSaid(Iterable<Json> messages) => {
  for (final m in messages)
    if (m['role'] == 'user' && m['runId'] != null) '${m['runId']}',
};

/// The one writer of the chats of a [ChatHistory].
class ChatSaver implements HiddenChatFollower {
  ChatSaver({
    required this.screen,
    required this.failed,
    ChatHistory? history,
    this.source,
    this.merged,
    this.drafts,
    this.changed,
  }) : _history = history;

  /// The chat on screen, as it now is.
  final AgentSnapshot Function() screen;

  /// A save failed: told for every attempt.
  final void Function(Object error, StackTrace stack) failed;

  /// Where a chat runs ([ChatRecord.source]), asked at each write.
  final String? Function()? source;

  /// A save put the view's messages among another window's: the chat as it is saved now, and the
  /// transcript that was saved.
  final void Function(ChatRecord saved, Object? sent)? merged;

  /// Save while the answer is written too, this far apart at least. Null: after each model call
  /// and each message only.
  final Duration? drafts;

  /// The chats that could not be saved ([unsaved], [held]) are others now.
  final void Function()? changed;

  ChatHistory? _history;
  final _chats = <String, _Chat>{};

  /// Where each chat ran when it was last on screen.
  final _sources = <String, (String?,)>{};

  /// The chats a history is known to have a record of.
  final _stored = <_Key>{};

  /// The last write of each chat that landed.
  final _landed = <_Key, int>{};

  /// The writes that failed.
  final _unsaved = <_Key, _Held>{};

  /// The writes under way.
  final _lines = <_Key, _Line>{};

  /// How many writes of each chat are being made: more than one once a turn was given up.
  final _making = <_Key, int>{};

  /// The last write of each chat that its history was asked for.
  final _latest = <_Key, _Write>{};

  final _deleted = <_Key, _Deleted>{};

  /// The deletes under way, and of those the ones their history was asked for: each completes
  /// once its outcome is known.
  final _deleting = <_Key>{};
  final _erasing = <_Key, Future<void>>{};

  /// Writes refused because their chat was being deleted: made after all if the delete fails.
  final _refused = <_Key, AgentSnapshot>{};

  /// Per deleted chat, the last write asked before its delete ended.
  final _goneAt = <_Key, int>{};

  /// Writes that landed while their chat was being deleted, and what each answered.
  final _landedInDelete = <_Key, (_Write, ChatRecord)>{};

  /// Chats a write was not made of while frozen, as they then were.
  final _missed = <String, AgentSnapshot>{};

  // When a missed view was first asked for as a record: its date, the same from then on.
  final _missedAt = Expando<int>();

  /// The chat that was on screen at the last [update].
  String? _shown;
  int _seq = 0;
  int _frozen = 0;
  bool _stopped = false;

  /// How long the last write took.
  Duration _took = Duration.zero;

  /// Another history from now on (or none). A write asked of the one before goes to it still.
  /// What could not be saved there stays with it: nothing of it goes into another history, and it
  /// is tried again when that one is back.
  void use(ChatHistory? history) {
    if (history == _history) {
      _history = history;
      return;
    }
    _stopTimers();
    _history = history;
    // What was not written while frozen was for the one before.
    _missed.clear();
    if (!_stopped) _retryHeld();
  }

  /// Begin again after [stop]: what could not be saved is tried once more.
  void start() {
    _stopped = false;
    _retryHeld();
  }

  void _retryHeld() {
    for (final id in unsaved) {
      if (id != screen().sessionId) unawaited(retry(id));
    }
  }

  /// The view is gone: no timer is left and none is made. Writes under way end by themselves, and
  /// what waits behind one is asked of its history now: what the app asks of a history once its
  /// view is gone (a wipe) has to come after it, and the built-in histories do their calls in
  /// order.
  void stop() {
    _stopped = true;
    _stopTimers();
    for (final line in [..._lines.values]) {
      line.retry = false;
      final write = line.next;
      if (write == null || _frozen > 0) continue;
      line.next = null;
      unawaited(_attempt(write));
    }
  }

  void _stopTimers() {
    for (final chat in _chats.values) {
      chat.draft?.cancel();
      chat.draft = null;
      chat.retry?.cancel();
      chat.retry = null;
    }
  }

  /// Nothing is written from now on, nor anything already scheduled or waiting its turn: a restore
  /// from a backup, a wipe, a sign-out. A write the history was already asked for is past stopping.
  /// What could not be saved is still reported. Returns what takes it back, for one that did not
  /// happen.
  void Function() freeze() {
    _frozen++;
    _stopTimers();
    var over = false;
    return () {
      if (over) return;
      over = true;
      if (--_frozen == 0) _thawed();
    };
  }

  void _thawed() {
    final missed = {..._missed};
    _missed.clear();
    for (final MapEntry(key: id, value: then) in missed.entries) {
      final view = _viewOf(id) ?? then;
      if (!identical(view.json['messages'], _chats[id]?.saved)) {
        unawaited(_write(id, view));
      } else {
        unawaited(retry(id));
      }
    }
  }

  /// The chats the saver keeps something of.
  @visibleForTesting
  Iterable<String> get kept => _chats.keys;

  /// The chats it still orders writes of: none once their histories have answered.
  @visibleForTesting
  Set<String> get ordering => {
    for (final kept in [_making, _latest, _landed, _goneAt, _landedInDelete])
      for (final (_, id) in kept.keys) id,
  };

  _Chat _chat(String id) => _chats.putIfAbsent(id, _Chat.new);

  /// Let go of the chats that were left: saved (or held - [_unsaved] has those), not followed,
  /// nothing of them waiting.
  void _prune() {
    final history = _history;
    final shown = screen().sessionId;
    _chats.removeWhere(
      (id, chat) =>
          id != shown &&
          chat.view == null &&
          chat.draft == null &&
          chat.retry == null &&
          (history == null || !_lines.containsKey((history, id))),
    );
  }

  /// The chat [id] as it is now: the screen's, or what was last handed over of it.
  AgentSnapshot? _viewOf(String id) {
    final shown = screen();
    return shown.sessionId == id ? shown : _chats[id]?.view;
  }

  // (An empty transcript is never written, and may be one constant list for every new chat.)
  void _mark(Object? messages, _Key key) {
    if (messages is List && messages.isNotEmpty) _savedIn[messages] = key;
  }

  // (A deleted chat is saved nowhere: [_blocked] has to see what its view holds, or what the
  // person says next would be taken for that.)
  bool _isSaved(String id, Object? messages) {
    final history = _history;
    return history != null &&
        messages is List &&
        !_deleted.containsKey((history, id)) &&
        _savedIn[messages] == (history, id);
  }

  /// What the view shows was read from the history: there is nothing of it to write. (The screen's,
  /// or one not shown.)
  void read([AgentSnapshot? view]) {
    final v = view ?? screen();
    final id = v.sessionId;
    // Shown from what was not written while frozen ([held]): it still is to be written.
    if (_missed.containsKey(id)) return;
    final messages = v.json['messages'];
    final chat = _chat(id)
      ..saved = messages
      ..view = null;
    final history = _history;
    if (history != null) {
      final key = (history, id);
      // One shown from what could not be saved is not saved, and may have no record.
      final held = _unsaved[key];
      if (held == null) _mark(messages, key);
      if (held == null || held.stored) _stored.add(key);
      _deleted.remove(key);
    }
    if (id == screen().sessionId) _sources[id] = (source?.call(),);
    chat.draft?.cancel();
    chat.draft = null;
    _prune();
  }

  /// The view's transcript is the one last handed to a write, or read.
  bool handed(AgentSnapshot view) =>
      identical(view.json['messages'], _chats[view.sessionId]?.saved);

  /// A chat changed: the screen's (no [view]), or one that is not shown - then its host calls this
  /// for every change of it, and [release] once it holds it no more. At once when no run goes;
  /// while one does, after each model call that finishes and each message added, and every
  /// [drafts] - never a write per streamed word.
  @override
  void update([AgentSnapshot? view]) {
    final shown = screen();
    if (shown.sessionId != _shown) {
      _shown = shown.sessionId;
      _prune();
    }
    final v = view ?? shown;
    final id = v.sessionId;
    final chat = _chat(id)..view = id == shown.sessionId ? null : v;
    if (id == shown.sessionId) _sources[id] = (source?.call(),);
    final messages = v.json['messages'];
    if (v.restoring || identical(messages, chat.saved) || _isSaved(id, messages)) return;
    String? marks;
    if (v.isRunning) {
      marks = _marksOf(v, messages is List ? messages : const []);
      if (marks == chat.marks) return _draftLater(id, chat);
    }
    unawaited(_write(id, v, marks: marks));
  }

  void _draftLater(String id, _Chat chat) {
    final every = drafts;
    final history = _history;
    if (every == null ||
        chat.draft != null ||
        _stopped ||
        _frozen > 0 ||
        (history != null && _deleting.contains((history, id)))) {
      return;
    }
    final slow = _took * _draftSlowdown;
    final gap = slow > _draftMost
        ? _draftMost
        : slow > every
        ? slow
        : every;
    chat.draft = Timer(gap, () {
      chat.draft = null;
      final view = _viewOf(id);
      if (view != null) unawaited(leave(view));
    });
  }

  /// Write what is unwritten of a chat now - the screen's, or [view] -, as before the screen shows
  /// another one. The history is asked before this returns, unless a write of this chat is under
  /// way (then right after it): a new chat has its row, or its row under way, before the view
  /// moves. Completes once that write is over, or given up.
  Future<void> leave([AgentSnapshot? view]) {
    final v = view ?? screen();
    final id = v.sessionId;
    final chat = _chats[id];
    chat?.draft?.cancel();
    chat?.draft = null;
    final messages = v.json['messages'];
    if (v.restoring) return Future<void>.value();
    if (identical(messages, chat?.saved) || _isSaved(id, messages)) {
      final history = _history;
      return (history == null ? null : _lines[(history, id)]?.done) ?? Future<void>.value();
    }
    return _write(id, v);
  }

  /// The host holds the chat [id] (not on screen) no more.
  @override
  void release(String id) {
    final chat = _chats[id];
    if (chat == null) return;
    chat.view = null;
    // (Shown again: what waits of it is the screen's.)
    if (id == screen().sessionId) return;
    chat.draft?.cancel();
    chat.draft = null;
    _prune();
  }

  /// A deleted chat is written again only once the person says something more in it: no late write
  /// of a run it had brings it back.
  bool _blocked(_Key key, Object? messages) {
    if (_deleting.contains(key)) return true;
    final deleted = _deleted[key];
    if (deleted == null) return false;
    final list = messages is List ? messages : const [];
    var known = deleted.messages;
    if (known == null) {
      known = deleted.messages = Expando<bool>();
      for (final m in list) {
        if (m is Map) known[m] = true;
      }
    }
    final said = list.any((m) {
      final message = asJsonObject(m);
      return message?['role'] == 'user' &&
          message?['remote'] != true &&
          known![m as Object] != true &&
          !(message?['runId'] != null && deleted.had.contains('${message?['runId']}'));
    });
    if (!said) return true;
    _deleted.remove(key);
    return false;
  }

  Future<void> _write(String id, AgentSnapshot view, {String? marks}) {
    final messages = view.json['messages'];
    if (_frozen > 0) {
      _missed[id] = view;
      return Future<void>.value();
    }
    final history = _history;
    if (history != null && _blocked((history, id), messages)) {
      if (_deleting.contains((history, id))) _refused[(history, id)] = view;
      return Future<void>.value();
    }
    final chat = _chat(id);
    chat.draft?.cancel();
    chat.draft = null;
    // Only now that the write is made: one that was refused is asked again for the same change.
    chat.saved = messages;
    if (marks != null) chat.marks = marks;
    if (history == null || id.isEmpty || view.messages.isEmpty) return Future<void>.value();
    final line = _line(history, id)
      ..retry = false
      ..next = _Write(
        history: history,
        view: view,
        // A chat that left the screen keeps where it ran.
        source: _sources.containsKey(id) ? _sources[id]!.$1 : source?.call(),
        seq: ++_seq,
        askedAt: DateTime.now().millisecondsSinceEpoch,
      );
    return _run(history, id, line);
  }

  _Line _line(ChatHistory history, String id) => _lines.putIfAbsent((history, id), _Line.new);

  /// Do what waits in [line], one after another. Completes once it has nothing left.
  Future<void> _run(ChatHistory history, String id, _Line line) {
    if (line.busy) return line.done;
    line.busy = true;
    Future<void> drain() async {
      try {
        while (line.next != null || line.retry) {
          final write = line.next;
          if (write != null) {
            line.next = null;
            await _attempt(write);
          } else {
            line.retry = false;
            await _again(history, id, line);
          }
        }
      } finally {
        line.busy = false;
        _lines.remove((history, id));
        _idle((history, id));
        _prune();
      }
    }

    return line.done = drain();
  }

  /// Whether [write] was asked before its chat was deleted here.
  bool _overtaken(_Write write) => (_goneAt[write.key] ?? 0) >= write.seq;

  /// Make [write]: every write of its chat asked before it is over, or given up.
  Future<void> _attempt(_Write write, {bool retried = false}) async {
    final history = write.history;
    final id = write.id;
    final key = write.key;
    _making[key] = (_making[key] ?? 0) + 1;
    var unanswered = false;
    try {
      // A delete the history was asked for: how it ends decides whether this is written.
      final erasing = _erasing[key];
      if (erasing != null) await erasing.timeout(_wait, onTimeout: () {});
      if (_overtaken(write)) return;
      if (_frozen > 0) {
        // Not written: kept for the thaw, and not taken for saved.
        if (history == _history) _missed.putIfAbsent(id, () => write.view);
        final chat = _chats[id];
        if (identical(chat?.saved, write.sent)) chat?.saved = null;
        return;
      }
      final watch = Stopwatch()..start();
      _latest[key] = write;
      final asked = Future.sync(
        () => history.save(id, write.messages, totalUsage: write.totalUsage, source: write.source),
      );
      final (ChatRecord,)? answer;
      try {
        answer = await asked
            .then<(ChatRecord,)?>((saved) => (saved,))
            .timeout(_wait, onTimeout: () => null);
      } catch (e, st) {
        // A save is best effort: a store that is full or gone must not end the run it follows.
        failed(e, st);
        _notSaved(write, retried: retried);
        return;
      } finally {
        _took = watch.elapsed;
      }
      if (answer != null) return await _saved(write, answer.$1, retried: retried);
      // A history that does not answer has failed the write. It may answer all the same.
      failed(TimeoutException('the store did not answer', _wait), StackTrace.current);
      _notSaved(write, retried: retried);
      unanswered = true;
      unawaited(
        asked
            .then<void>(
              (saved) => _landedLate(write, saved, retried: retried),
              // Why it failed says more than that it took long - unless a newer one was sent.
              onError: (Object e, StackTrace st) {
                if (identical(_latest[key], write)) failed(e, st);
              },
            )
            .whenComplete(() => _made(key)),
      );
    } finally {
      if (!unanswered) _made(key);
    }
  }

  /// A write of [key] is over.
  void _made(_Key key) {
    final left = _making[key]! - 1;
    if (left == 0) {
      _making.remove(key);
    } else {
      _making[key] = left;
    }
    _idle(key);
  }

  /// With no write of [key] waiting or being made, what orders them is let go.
  void _idle(_Key key) {
    if (_making.containsKey(key) || _lines.containsKey(key)) return;
    _latest.remove(key);
    _landed.remove(key);
    _goneAt.remove(key);
  }

  /// [write] did not land, or has not yet: its chat is held.
  void _notSaved(_Write write, {required bool retried}) {
    final key = write.key;
    // Deleted meanwhile, or a write asked later has landed or failed.
    if (_overtaken(write) ||
        (_landed[key] ?? 0) > write.seq ||
        (_unsaved[key]?.write.seq ?? 0) > write.seq) {
      return;
    }
    _hold(key, _Held(write, stored: _stored.contains(key)));
    // Once by itself, after a while: a passing failure heals without the person. Never after
    // that try - the next change of the chat tries again.
    if (retried || _stopped || _frozen > 0 || write.history != _history) return;
    final chat = _chat(write.id);
    chat.retry?.cancel();
    chat.retry = Timer(_retryAfter, () {
      chat.retry = null;
      unawaited(retry(write.id));
    });
  }

  /// The history answered [write] with [saved].
  Future<void> _saved(_Write write, ChatRecord saved, {required bool retried}) async {
    // It was on its way when the chat was deleted, and landed after.
    if (_overtaken(write)) return _takeBack(write, saved);
    final key = write.key;
    if (_deleting.contains(key)) _landedInDelete[key] = (write, saved);
    _stored.add(key);
    if (write.seq > (_landed[key] ?? 0)) _landed[key] = write.seq;
    _mark(write.sent, key);
    final held = _unsaved[key];
    if (held != null && held.write.seq <= write.seq) _drop(key);
    if (write.history != _history) return;
    // The history takes writes: the other chats held back are tried now, once each.
    if (!retried && !_stopped) {
      for (final other in unsaved) {
        if (other != write.id) unawaited(retry(other));
      }
    }
    if (!saved.merged) return;
    try {
      merged?.call(saved, write.sent);
    } catch (e, st) {
      failed(e, st);
    }
  }

  /// [write] was given up, and has landed after all. Where one asked after it had landed first,
  /// this older copy is over it (or both are gone, [write] being taken back): the last one sent is
  /// sent again.
  Future<void> _landedLate(_Write write, ChatRecord saved, {required bool retried}) async {
    final key = write.key;
    final latest = _latest[key]!;
    final same = jsonEquals(latest.messages, write.messages);
    // What a later write was to save too is saved with this one.
    await _saved(same ? latest : write, saved, retried: retried);
    if (same || (_landed[key] ?? 0) <= write.seq) return;
    // A newer write that waits its turn goes instead.
    final line = _line(write.history, write.id)..next ??= _latest[key];
    unawaited(_run(write.history, write.id, line));
  }

  /// [write] landed after its chat was deleted, answering [saved], and brought it back: deleted
  /// again - only while the chat is what that write made of it. One that holds more, or was written
  /// since, was made again elsewhere: that is not this write's to delete.
  Future<void> _takeBack(_Write write, ChatRecord saved) async {
    if (saved.merged || (saved.loaded && !jsonEquals(saved.messages, write.messages))) return;
    try {
      // The list, not `get`: a history takes what is read for what its next save builds on.
      final all = await write.history.list().timeout(_wait);
      final there = all.where((c) => c.id == write.id).firstOrNull;
      if (there?.updatedAt == saved.updatedAt) {
        await write.history.delete(write.id).timeout(_wait);
      }
    } catch (e, st) {
      failed(e, st);
    }
  }

  void _hold(_Key key, _Held held) {
    _unsaved[key] = held;
    changed?.call();
  }

  void _drop(_Key key) {
    final was = _unsaved.remove(key) != null;
    if (key.$1 == _history) {
      final chat = _chats[key.$2];
      chat?.retry?.cancel();
      chat?.retry = null;
    }
    if (was) changed?.call();
  }

  /// The chats whose latest changes only this app has: their last save to this history failed.
  List<String> get unsaved => [
    for (final (history, id) in _unsaved.keys)
      if (history == _history) id,
  ];

  /// The chat [id] as this app has it, while it could not be saved (or was not, while frozen):
  /// what to show in place of the older stored one.
  ChatRecord? held(String id) {
    final history = _history;
    if (history == null) return null;
    final missed = _missed[id];
    final write = _unsaved[(history, id)]?.write;
    final view = missed ?? write?.view;
    if (view == null) return null;
    final messages = [for (final m in view.messages) m.json];
    final at = missed == null
        ? write!.askedAt
        : _missedAt[missed] ??= DateTime.now().millisecondsSinceEpoch;
    return ChatRecord(
      id: id,
      title: chatTitle(messages),
      createdAt: at,
      updatedAt: at,
      messages: messages,
      totalUsage: view.totalUsage.json,
      source: missed == null ? write!.source : _sources[id]?.$1,
    );
  }

  /// Try a held chat once more, after the writes of it that were asked before. A chat in view is
  /// saved as it then shows.
  Future<void> retry(String id) {
    final history = _history;
    if (history == null || !_unsaved.containsKey((history, id))) return Future<void>.value();
    final line = _line(history, id);
    // A write that waits saves something newer than what is held.
    if (line.next == null) line.retry = true;
    return _run(history, id, line);
  }

  /// [retry], waiting no longer than a while: a write may never end.
  Future<void> tryAgain(String id) => retry(id).timeout(_wait, onTimeout: () {});

  /// A retry's turn: every write asked before it is over. One asked after it waits behind it and
  /// is newer: then nothing older is sent.
  Future<void> _again(ChatHistory history, String id, _Line line) async {
    final key = (history, id);
    final held = _unsaved[key];
    if (history != _history || held == null) return;
    final view = _viewOf(id);
    if (_frozen > 0) {
      if (view != null) _missed[id] = view;
      return;
    }
    if (view != null) {
      // A run goes on there: its end saves.
      if (view.restoring || view.isRunning) return;
      if (!identical(view.json['messages'], _chats[id]?.saved)) {
        unawaited(_write(id, view));
        return;
      }
    }
    if (held.stored) {
      final bool there;
      try {
        there = await history
            .list()
            .then((all) => all.any((c) => c.id == id), onError: (Object _) => true)
            .timeout(_wait);
      } on TimeoutException catch (e, st) {
        // Not known: nothing is written, and the next change of the chat tries again.
        failed(e, st);
        return;
      }
      // Saved or deleted while the list was read, asked to be written again, or frozen.
      if (_unsaved[key] != held ||
          line.next != null ||
          history != _history ||
          _deleting.contains(key) ||
          _frozen > 0) {
        return;
      }
      if (!there) {
        _stored.remove(key);
        return _drop(key);
      }
      _stored.add(key);
    }
    await _attempt(held.write.again(++_seq), retried: true);
  }

  /// Try every unsaved chat's save again. False while any is still unsaved.
  Future<bool> retryAll() async {
    for (final id in unsaved) {
      await tryAgain(id);
    }
    return unsaved.isEmpty;
  }

  /// Save what the screen and the followed chats hold now. True when nothing is left unsaved, and
  /// no write is still under way.
  Future<bool> saveNow() {
    final writes = [leave(), saveFollowed()];
    return () async {
      await Future.wait(writes).timeout(_wait, onTimeout: () => const []);
      final all = await retryAll();
      final waiting = [..._lines.keys, ..._making.keys].any((key) => key.$1 == _history);
      return all && !waiting && _frozen == 0;
    }();
  }

  /// Write what the followed chats hold now, not the screen's: before their host is left.
  Future<void> saveFollowed() => Future.wait([
    for (final view in [for (final chat in _chats.values) ?chat.view]) leave(view),
  ]);

  /// A write of [id] is under way or waits its turn: what the history has is older.
  bool writing(String id) {
    final history = _history;
    return history != null && _lines.containsKey((history, id));
  }

  /// The screen shows the chat [id] with what its history may not have yet: a run of it goes on,
  /// or what it holds has not landed. Read from the history now, it would go back.
  bool aheadOnScreen(String id) {
    final history = _history;
    final view = screen();
    if (history == null || view.sessionId != id || view.messages.isEmpty) return false;
    // (A deleted chat is not ahead: the history has nothing of it.)
    if (_blocked((history, id), view.json['messages'])) return false;
    return view.isRunning || !_isSaved(id, view.json['messages']);
  }

  /// Completes when the writes of [id] under way are over, or after a while: one may never end.
  Future<void> waited(String id) async {
    final history = _history;
    final line = history == null ? null : _lines[(history, id)];
    if (line != null) await line.done.timeout(_wait, onTimeout: () {});
  }

  /// Delete a chat of the history. No write asked before brings it back, and what its view still
  /// holds is not written again. The caller stops a run of it. Fails as the history's delete does:
  /// the chat is then saved as before.
  Future<void> forget(String id) async {
    final history = _history;
    if (history == null) return;
    final key = (history, id);
    // What was said before this: the run of it under way, say.
    final had = _runsSaid(objs(_viewOf(id)?.json, 'messages'));
    // From now on no write of this chat is asked.
    _deleting.add(key);
    _landedInDelete.remove(key);
    final over = Completer<void>();
    void end() {
      _deleting.remove(key);
      _erasing.remove(key);
      over.complete();
    }

    try {
      _chats[id]?.draft?.cancel();
      _chats[id]?.draft = null;
      if (_lines.containsKey(key)) await waited(id);
      // From here a write that gets its turn waits for how this ends.
      _erasing[key] = over.future;
      await history.delete(id);
      // A write that was not waited for landed while the delete was under way.
      if (_landedInDelete.remove(key) case (final write, final saved)?) {
        await _takeBack(write, saved);
      }
    } catch (_) {
      end();
      _landedInDelete.remove(key);
      // What was not written while it was under way is written now.
      final refused = _refused.remove(key);
      final view = _viewOf(id);
      if (view != null) {
        update(view);
      } else if (refused != null && history == _history) {
        unawaited(_write(id, refused));
      } else {
        unawaited(retry(id));
      }
      rethrow;
    }
    // Every write asked so far was asked before the delete ended.
    _goneAt[key] = _seq;
    end();
    _stored.remove(key);
    _drop(key);
    _chats.remove(id)?.draft?.cancel();
    _refused.remove(key);
    _sources.remove(id);
    _missed.remove(id);
    _deleted[key] = _Deleted(had);
    _idle(key);
  }

  /// What changes when a model call of the run finishes or a message joins the transcript - and
  /// never with a streamed word or a tool's result alone:
  /// - the run's usage (each finished call of the planner, executor, replanner, synthesizer, a
  ///   subagent, a decision, is counted as it ends);
  /// - the tool calls the model asked for (a tool-loop round's answer);
  /// - the steps and graph nodes finished (done, failed, skipped);
  /// - the messages (the person's, sent), those delivered into the running loop (a steering
  ///   message, a queued one), and the consents and questions answered.
  static String _marksOf(AgentSnapshot s, List<Object?> messages) {
    final json = s.json;
    final answer = messages.isEmpty ? null : asJsonObject(messages.last);
    num tokens(Object? usage) {
      final u = asJsonObject(usage);
      return (numOf(u, 'inputTokens') ?? 0) +
          (numOf(u, 'outputTokens') ?? 0) +
          (numOf(u, 'totalTokens') ?? 0);
    }

    bool over(Object? status) => status != null && status != 'running' && status != 'pending';
    var calls = 0;
    var finished = 0;
    for (final step in objs(answer, 'steps')) {
      calls += objs(step, 'toolCalls').length;
      if (over(step['status'])) finished++;
    }
    for (final visit in objs(obj(obj(answer, 'graph'), 'run'), 'visits')) {
      if (over(visit['status'])) finished++;
    }
    final answered = [
      for (final k in const ['approvals', 'questions'])
        objs(json, k).where((x) => over(x['status'])).length,
    ];
    return [
      messages.length,
      tokens(json['usage']),
      tokens(json['totalUsage']),
      calls,
      finished,
      objs(answer, 'notes').length,
      ...answered,
      answer?['id'],
    ].join('|');
  }
}
