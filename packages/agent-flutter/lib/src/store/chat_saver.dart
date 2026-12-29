// The one writer of saved chats: agent-web-ui's `chat-saver.ts` for Flutter, for the chat on
// screen and any other. It decides when a chat is written, holds what could not be saved, never
// writes a chat again after [ChatSaver.forget] and nothing after [ChatSaver.freeze]. It draws
// nothing: a view hands it what it shows.
//
// The merge base of each chat is the history's own (`PortChatStore` keeps one per chat). What could
// not be saved is kept by the saver, for as long as its view lives: a history wiped by the app
// after the view is gone gets nothing back.

import 'dart:async';

import '../controller/controller.dart';
import '../state/json.dart';
import 'chat_history.dart';

/// How long after a failed save it is tried once more by itself.
const _retryAfter = Duration(seconds: 5);

/// How long a delete, or a "try again", waits for a write that does not end.
const _wait = Duration(seconds: 4);

/// Drafts: this many times what the last one took apart, up to the most.
const _draftSlowdown = 20;
const _draftMost = Duration(seconds: 30);

/// One write asked of a history: the chat as its view had it.
class _Write {
  const _Write({
    required this.id,
    required this.messages,
    required this.totalUsage,
    required this.source,
    required this.sent,
    required this.seq,
    required this.askedAt,
  });

  final String id;
  final List<Json> messages;
  final Json? totalUsage;
  final String? source;

  /// The view's own transcript (by identity).
  final Object? sent;

  /// The order writes were asked in.
  final int seq;
  final int askedAt;

  _Write again(int seq) => _Write(
    id: id,
    messages: messages,
    totalUsage: totalUsage,
    source: source,
    sent: sent,
    seq: seq,
    askedAt: askedAt,
  );
}

/// A save that failed.
class _Held {
  const _Held(this.write, {required this.stored});
  final _Write write;

  /// The history had a record of this chat: gone now is deleted by someone, and it stays deleted.
  final bool stored;
}

/// What the saver knows of one chat.
class _Chat {
  /// The transcript last handed to a write, or read (by identity).
  Object? saved;

  /// The run under way, as of its last save ([ChatSaver._marksOf]).
  String? marks;

  /// A chat that is not on screen, as it was last handed over.
  AgentSnapshot? view;

  /// The history has a record of it.
  bool stored = false;

  /// Where it ran when it was last on screen.
  (String?,)? source;

  /// The last write of it that landed.
  int landed = 0;

  /// A write of it landed while it was being deleted.
  bool landedInDelete = false;
  Timer? draft;
  Timer? retry;
  final writing = <Future<void>>{};
}

/// The one writer of the chats of a [ChatHistory].
class ChatSaver {
  ChatSaver({
    required this.screen,
    required this.failed,
    ChatHistory? history,
    this.source,
    this.merged,
    this.drafts,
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

  ChatHistory? _history;
  final _chats = <String, _Chat>{};

  /// The writes that failed, per chat.
  final _unsaved = <String, _Held>{};

  /// Chats deleted here, with what their view held when it was first seen after.
  final _deleted = <String, Set<Object?>?>{};

  /// The deletes under way.
  final _deleting = <String>{};

  /// Per deleted chat, the last write asked before its delete ended.
  final _goneAt = <String, int>{};

  /// Chats a write was not made of while frozen, as they then were.
  final _missed = <String, AgentSnapshot>{};
  int _seq = 0;
  int _frozen = 0;
  bool _stopped = false;

  /// How long the last write took.
  Duration _took = Duration.zero;

  /// Another history from now on (or none). What was asked of the one before is left to it.
  void use(ChatHistory? history) {
    if (history == _history) {
      _history = history;
      return;
    }
    _stopTimers();
    _history = history;
    for (final chat in _chats.values) {
      chat.stored = false;
    }
    _unsaved.clear();
    _missed.clear();
    _deleted.clear();
    _goneAt.clear();
  }

  /// Begin again after [stop]: what could not be saved is tried once more.
  void start() {
    _stopped = false;
    for (final id in unsaved) {
      if (id != screen().sessionId) unawaited(retry(id));
    }
  }

  /// The view is gone: no timer is left and none is made. Writes under way end by themselves.
  void stop() {
    _stopped = true;
    _stopTimers();
  }

  void _stopTimers() {
    for (final chat in _chats.values) {
      chat.draft?.cancel();
      chat.draft = null;
      chat.retry?.cancel();
      chat.retry = null;
    }
  }

  /// Nothing is written from now on, nor anything already scheduled: a restore from a backup, a
  /// wipe, a sign-out. A write the history was already asked for is past stopping. What could not
  /// be saved is still reported. Returns what takes it back, for one that did not happen.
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

  _Chat _chat(String id) => _chats.putIfAbsent(id, _Chat.new);

  /// The chat [id] as it is now: the screen's, or what was last handed over of it.
  AgentSnapshot? _viewOf(String id) {
    final shown = screen();
    return shown.sessionId == id ? shown : _chats[id]?.view;
  }

  /// The transcripts a history is known to hold (by identity), across savers: a chat widget built
  /// again around the same controller must not write an unchanged chat when it is left, which
  /// would move its date.
  static final _inHistory = Expando<ChatHistory>('in history');

  void _known(Object? messages, ChatHistory? history) {
    if (messages is List) _inHistory[messages] = history;
  }

  bool _isKnown(Object? messages) =>
      messages is List && _history != null && _inHistory[messages] == _history;

  /// What the view shows was read from the history: there is nothing of it to write. (The screen's,
  /// or one not shown.)
  void read([AgentSnapshot? view]) {
    final v = view ?? screen();
    final id = v.sessionId;
    final chat = _chat(id)
      ..saved = v.json['messages']
      // One shown from what could not be saved may have no record yet.
      ..stored = _unsaved[id]?.stored ?? true
      ..view = null;
    if (!_unsaved.containsKey(id)) _known(v.json['messages'], _history);
    if (id == screen().sessionId) chat.source = (source?.call(),);
    chat.draft?.cancel();
    chat.draft = null;
    _deleted.remove(id);
    // The chats that were left are let go once nothing of them is under way.
    _chats.removeWhere(
      (other, left) =>
          other != id &&
          other != screen().sessionId &&
          left.view == null &&
          left.writing.isEmpty &&
          left.draft == null &&
          left.retry == null,
    );
  }

  /// The view's transcript is the one last handed to a write, or read.
  bool handed(AgentSnapshot view) =>
      identical(view.json['messages'], _chats[view.sessionId]?.saved);

  /// A chat changed: the screen's (no [view]), or one that is not shown - then its host calls this
  /// for every change of it, and [release] once it holds it no more. At once when no run goes;
  /// while one does, after each model call that finishes and each message added, and every
  /// [drafts] - never a write per streamed word.
  void update([AgentSnapshot? view]) {
    final shown = screen();
    final v = view ?? shown;
    final id = v.sessionId;
    final chat = _chat(id)..view = id == shown.sessionId ? null : v;
    if (id == shown.sessionId) chat.source = (source?.call(),);
    final messages = v.json['messages'];
    if (v.restoring || identical(messages, chat.saved)) return;
    if (v.isRunning) {
      final marks = _marksOf(v, messages is List ? messages : const []);
      if (marks == chat.marks) return _draftLater(id, chat);
      chat.marks = marks;
    }
    unawaited(_write(id, v));
  }

  void _draftLater(String id, _Chat chat) {
    final every = drafts;
    if (every == null || chat.draft != null || _stopped || _frozen > 0 || _deleting.contains(id)) {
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
  /// another one. The history is asked before this returns: a new chat has its row before the view
  /// moves. Completes once that write is over.
  Future<void> leave([AgentSnapshot? view]) {
    final v = view ?? screen();
    final id = v.sessionId;
    final chat = _chats[id];
    chat?.draft?.cancel();
    chat?.draft = null;
    final messages = v.json['messages'];
    if (v.restoring || identical(messages, chat?.saved) || _isKnown(messages)) {
      return Future<void>.value();
    }
    return _write(id, v);
  }

  /// The host holds the chat [id] (not on screen) no more.
  void release(String id) {
    final chat = _chats[id];
    if (chat == null || id == screen().sessionId) return;
    chat.view = null;
    chat.draft?.cancel();
    chat.draft = null;
  }

  /// A deleted chat is written again only once the person says something more in it: no late write
  /// of a run it had brings it back.
  bool _blocked(String id, Object? messages) {
    if (_deleting.contains(id)) return true;
    if (!_deleted.containsKey(id)) return false;
    final list = messages is List ? messages : const [];
    final known = _deleted[id] ??= Set<Object?>.identity()..addAll(list);
    final said = list.any((m) {
      final message = asJsonObject(m);
      return message?['role'] == 'user' && message?['remote'] != true && !known.contains(m);
    });
    if (!said) return true;
    _deleted.remove(id);
    return false;
  }

  Future<void> _write(String id, AgentSnapshot view) {
    final messages = view.json['messages'];
    if (_frozen > 0) {
      _missed[id] = view;
      return Future<void>.value();
    }
    if (_blocked(id, messages)) return Future<void>.value();
    final chat = _chat(id);
    chat.draft?.cancel();
    chat.draft = null;
    chat.saved = messages;
    final history = _history;
    if (history == null || id.isEmpty || view.messages.isEmpty) return Future<void>.value();
    final write = _Write(
      id: id,
      messages: [for (final m in view.messages) m.json],
      totalUsage: view.totalUsage.json,
      // A chat that left the screen keeps where it ran.
      source: chat.source == null ? source?.call() : chat.source!.$1,
      sent: messages,
      seq: ++_seq,
      askedAt: DateTime.now().millisecondsSinceEpoch,
    );
    return _send(history, chat, write);
  }

  Future<void> _send(ChatHistory history, _Chat chat, _Write write, {bool retried = false}) {
    final run = _attempt(history, chat, write, retried);
    chat.writing.add(run);
    unawaited(run.whenComplete(() => chat.writing.remove(run)));
    return run;
  }

  /// Whether [write] landed, or failed, after its chat was deleted here.
  bool _overtaken(_Write write) => (_goneAt[write.id] ?? 0) >= write.seq;

  Future<void> _attempt(ChatHistory history, _Chat chat, _Write write, bool retried) async {
    final id = write.id;
    final watch = Stopwatch()..start();
    final ChatRecord saved;
    try {
      saved = await history.save(
        id,
        write.messages,
        totalUsage: write.totalUsage,
        source: write.source,
      );
    } catch (e, st) {
      // A save is best effort: a store that is full or gone must not end the run it follows.
      failed(e, st);
      // Deleted meanwhile, another history now, or a later write of it has landed or failed.
      if (history != _history ||
          _overtaken(write) ||
          chat.landed > write.seq ||
          (_unsaved[id]?.write.seq ?? 0) > write.seq) {
        return;
      }
      _unsaved[id] = _Held(write, stored: chat.stored);
      // Once by itself, after a while: a passing failure heals without the person. Never after
      // that try - the next change of the chat tries again.
      if (retried || _stopped || _frozen > 0) return;
      chat.retry?.cancel();
      chat.retry = Timer(_retryAfter, () {
        chat.retry = null;
        unawaited(retry(id));
      });
      return;
    } finally {
      _took = watch.elapsed;
    }
    // It was on its way when the chat was deleted, and landed after: deleted again.
    if (_overtaken(write)) {
      try {
        await history.delete(id);
      } catch (e, st) {
        failed(e, st);
      }
      return;
    }
    if (_deleting.contains(id)) chat.landedInDelete = true;
    chat.stored = true;
    _known(write.sent, history);
    if (write.seq > chat.landed) chat.landed = write.seq;
    if (history != _history) return;
    final held = _unsaved[id];
    if (held != null && held.write.seq <= write.seq) _drop(id);
    // The history takes writes: the other chats held back are tried now, once each.
    if (!retried && !_stopped) {
      for (final other in unsaved) {
        if (other != id) unawaited(retry(other));
      }
    }
    if (!saved.merged) return;
    try {
      merged?.call(saved, write.sent);
    } catch (e, st) {
      failed(e, st);
    }
  }

  void _drop(String id) {
    _unsaved.remove(id);
    final chat = _chats[id];
    chat?.retry?.cancel();
    chat?.retry = null;
  }

  /// The chats whose latest changes only this app has: their last save failed.
  List<String> get unsaved => [..._unsaved.keys];

  /// The chat [id] as this app has it, while it could not be saved: what to show in place of the
  /// older stored one.
  ChatRecord? held(String id) {
    final write = _unsaved[id]?.write;
    if (write == null) return null;
    return ChatRecord(
      id: id,
      title: chatTitle(write.messages),
      createdAt: write.askedAt,
      updatedAt: write.askedAt,
      messages: write.messages,
      totalUsage: write.totalUsage,
      source: write.source,
    );
  }

  /// Try a held chat once more. A chat in view is saved as it shows now.
  Future<void> retry(String id) async {
    final history = _history;
    final held = _unsaved[id];
    if (history == null || held == null) return;
    final view = _viewOf(id);
    if (_frozen > 0) {
      if (view != null) _missed[id] = view;
      return;
    }
    if (view != null) {
      // A run goes on there: its end saves.
      if (view.restoring || view.isRunning) return;
      final chat = _chats[id];
      if (chat != null && !identical(view.json['messages'], chat.saved)) return _write(id, view);
    }
    if (held.stored) {
      final there = await history.list().then(
        (all) => all.any((c) => c.id == id),
        onError: (Object _) => true,
      );
      // Replaced, saved or deleted while the list was read, or frozen meanwhile.
      if (_unsaved[id] != held || _deleting.contains(id) || _frozen > 0) return;
      if (!there) return _drop(id);
    }
    final chat = _chat(id)..stored = held.stored;
    await _send(history, chat, held.write.again(++_seq), retried: true);
  }

  /// Try every unsaved chat's save again. False while any is still unsaved.
  Future<bool> retryAll() async {
    for (final id in unsaved) {
      await retry(id).timeout(_wait, onTimeout: () {});
    }
    return unsaved.isEmpty;
  }

  /// Save what the screen and the followed chats hold now. The history is asked before this
  /// returns. True when nothing is left unsaved.
  Future<bool> saveNow() {
    final writes = [
      leave(),
      for (final view in [for (final chat in _chats.values) ?chat.view]) leave(view),
    ];
    return () async {
      await Future.wait(writes).timeout(_wait, onTimeout: () => const []);
      final all = await retryAll();
      return all && _frozen == 0;
    }();
  }

  /// Completes when the writes of [id] under way are over, or after a while: one may never end.
  Future<void> waited(String id) async {
    final writing = [...?_chats[id]?.writing];
    if (writing.isEmpty) return;
    await Future.wait(writing).timeout(_wait, onTimeout: () => const []);
  }

  /// Delete a chat of the history. No write asked before brings it back, and what its view still
  /// holds is not written again. The caller stops a run of it. Fails as the history's delete does:
  /// the chat is then saved as before.
  Future<void> forget(String id) async {
    final history = _history;
    if (history == null) return;
    // While it is under way no write of this chat starts.
    _deleting.add(id);
    _chats[id]?.landedInDelete = false;
    try {
      _chats[id]?.draft?.cancel();
      _chats[id]?.draft = null;
      if (_chats[id]?.writing.isNotEmpty ?? false) await waited(id);
      await history.delete(id);
      // A write that was not waited for landed while the delete was under way.
      if (_chats[id]?.landedInDelete ?? false) await history.delete(id);
    } catch (_) {
      _deleting.remove(id);
      // What was not written while it was under way is written now.
      final view = _viewOf(id);
      if (view != null) {
        update(view);
      } else {
        unawaited(retry(id));
      }
      rethrow;
    }
    _deleting.remove(id);
    // Every write asked so far was asked before the delete ended.
    _goneAt[id] = _seq;
    _drop(id);
    _chats.remove(id)?.draft?.cancel();
    _missed.remove(id);
    _deleted[id] = null;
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
