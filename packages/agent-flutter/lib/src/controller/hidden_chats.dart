// What the controller says of a chat that goes on answering while another is shown: its mark in a
// list of chats, and - to whoever saves chats - its view. A port of agent-web-ui's
// `hidden-chats.ts`.

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';

import '../state/json.dart';
import '../state/reducer.dart';
import 'controller.dart';

/// A chat that is not shown: [working] (being answered), [waiting] (for the person: a consent or a
/// question), [unseen] (its run is over, not looked at since), [failed] (its run failed).
enum ChatActivity { working, waiting, unseen, failed }

/// Who is told of the chats answering unseen, to save them: a `ChatSaver` is one.
abstract interface class HiddenChatFollower {
  /// The chat as it now is: told when it is left, when a turn or a request for consent begins,
  /// when its answer is in and when its run is over, and every few seconds while it is answered.
  void update(AgentSnapshot view);

  /// It is not hidden any more: shown again, over, or deleted. A run that ended while nobody
  /// followed is told to the next follower, [update] and then this.
  void release(String id);
}

/// The person is waited for in the chat of [state].
bool waitsForPerson(Json state) =>
    pendingApprovalsOf(state).isNotEmpty ||
    objs(state, 'questions').any((q) => q['status'] == 'pending' && q['remote'] != true) ||
    objs(state, 'elicitations').any((e) => e['status'] == 'pending' && e['remote'] != true);

/// How far apart a hidden chat that is being answered is told at least (as drafts are saved).
const _every = 3000;

bool _same(AgentSnapshot a, AgentSnapshot b) =>
    identical(a.json['messages'], b.json['messages']) &&
    identical(a.json['totalUsage'], b.json['totalUsage']) &&
    a.isRunning == b.isRunning &&
    a.json['sessionBusy'] == b.json['sessionBusy'] &&
    a.json['runMessageId'] == b.json['runMessageId'];

/// A change of this is told at once: the saver writes it at once too.
String _turnOf(AgentSnapshot view) {
  final turn = objs(
    view.json,
    'messages',
  ).where((m) => m['pending'] == true && m['remote'] != true).firstOrNull;
  if (turn == null) return '${view.json['sessionBusy']}';
  return '${turn['id']} ${turn['runId']} ${list(turn, 'queued').length + list(turn, 'notes').length} '
      '${list(turn, 'approvals').length} ${view.json['sessionBusy']}';
}

// A follower that throws must not break the run, nor keep the others from hearing.
void _guarded(void Function() call) {
  try {
    call();
  } catch (e, st) {
    FlutterError.reportError(
      FlutterErrorDetails(
        exception: e,
        stack: st,
        library: 'dudko_agent_flutter',
        context: ErrorDescription('while telling of a chat that is not shown'),
      ),
    );
  }
}

class _Told {
  _Told(this.view);

  /// The chat as it last was.
  AgentSnapshot view;

  /// What the followers were given, and when.
  AgentSnapshot? given;
  int at = 0;
  Timer? timer;
}

/// The followers of a controller, and what each hidden chat still has to tell them.
class HiddenFeed {
  HiddenFeed(this._now);

  final int Function() _now;
  final _followers = <HiddenChatFollower>{};
  final _told = <String, _Told>{};
  // Over while nobody followed: kept until a follower has been given them.
  final _ended = <String, AgentSnapshot>{};

  /// Someone listens: a hidden chat's view is worth making.
  bool get followed => _followers.isNotEmpty;

  void _give(_Told entry) {
    entry.timer?.cancel();
    entry.timer = null;
    entry.given = entry.view;
    entry.at = _now();
    for (final follower in [..._followers]) {
      _guarded(() => follower.update(entry.view));
    }
  }

  void _forget() {
    for (final entry in _told.values) {
      entry.timer?.cancel();
    }
    _told.clear();
  }

  /// A hidden chat is now [view].
  void tell(AgentSnapshot view) {
    if (_followers.isEmpty) return;
    final entry = _told.putIfAbsent(view.sessionId, () => _Told(view))..view = view;
    final given = entry.given;
    if (given != null && _same(given, view)) return;
    final soon = given == null || !view.isRunning || _turnOf(given) != _turnOf(view);
    // (At most the whole wait, also when the clock was set back.)
    final wait = soon ? 0 : math.min(_every, entry.at + _every - _now());
    if (wait <= 0) {
      _give(entry);
    } else {
      entry.timer ??= Timer(Duration(milliseconds: wait), () => _give(entry));
    }
  }

  /// What still waits for its time is told now: before the app may be put away.
  void flush() {
    for (final entry in [..._told.values]) {
      if (entry.timer != null) _give(entry);
    }
  }

  /// The chat [id] is not hidden any more; what was waiting to be told of it is not.
  void release(String id) {
    final entry = _told.remove(id);
    if (entry == null) return;
    entry.timer?.cancel();
    for (final follower in [..._followers]) {
      _guarded(() => follower.release(id));
    }
  }

  /// The run of the chat [view] is over and nobody is there to hear it.
  void keep(AgentSnapshot view) => _ended[view.sessionId] = view;

  /// The chat [id] was cleared or deleted: nothing of it is told from here on.
  void forget(String id) {
    _ended.remove(id);
    release(id);
  }

  /// [hidden]: the chats answering unseen now, which the new follower is told at once, after those
  /// that ended while nobody followed. Returns what ends it.
  void Function() follow(HiddenChatFollower follower, List<AgentSnapshot> hidden) {
    _followers.add(follower);
    final ended = [..._ended.values];
    _ended.clear();
    for (final view in ended) {
      _guarded(() => follower.update(view));
      _guarded(() => follower.release(view.sessionId));
    }
    for (final view in hidden) {
      // (One another follower hears of keeps its timer: two would tell it an old view late.)
      final entry = _told[view.sessionId];
      if (entry != null) {
        entry.view = view;
      } else {
        _told[view.sessionId] = _Told(view)
          ..given = view
          ..at = _now();
      }
      _guarded(() => follower.update(view));
    }
    return () {
      _followers.remove(follower);
      if (_followers.isEmpty) _forget();
    };
  }

  /// The last of each chat is told now, and nothing after.
  void close() {
    flush();
    _forget();
    _followers.clear();
  }
}
