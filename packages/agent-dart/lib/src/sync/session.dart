// One session, one runner - and a run that other instances can watch and steer
// (`sync/session.ts`).
//
// A run of a session whose memory the app's instances share (a `memory` with a [SyncScope]) holds
// a lock named after the database and the session for its whole duration: a second run of the
// same session - in another instance, or in this one - waits for it (`sessionLock: 'wait'`), or
// fails at once (`'fail'`). The platform releases a lock when its holder dies.
//
// The instance that holds the lock RELAYS the run on a channel named the same way: its events
// (clipped, see [slimEvent]), its state (running / idle), and a replay of what happened so far
// for an instance that joins late. It answers two requests from the others: a message for the
// run (through the run's `RunControl`) and stop. Nothing else crosses: a tool approval is
// answered only where the tool runs. [watchSession] is the other instances' end.
//
// Every message is untrusted input - anything that shares the channel can post on it: the shape
// is checked, sizes are capped, an unknown type is ignored.

import 'dart:async';
import 'dart:math';
import 'dart:typed_data';

import '../abort.dart';
import '../agent/control.dart';
import '../events.dart';
import '../json.dart';
import 'tab.dart';

/// `sessionLock`: 'wait' (default) | 'fail' | 'off'.
const sessionLockModes = <String>['wait', 'fail', 'off'];

/// Who holds a session's lock: another instance of the app ('another-tab'), or another run in
/// this one ('this-tab').
typedef SessionHolder = String;

/// `sessionLock: 'fail'`: the session is already running. Nothing of the run happened.
class SessionBusyError implements Exception {
  SessionBusyError(this.sessionId, this.heldBy);
  final String sessionId;
  final SessionHolder heldBy;
  String get name => 'SessionBusyError';
  String get message =>
      'session "$sessionId" is already running ${heldBy == 'this-tab' ? 'in this tab' : 'in another tab'}; with sessionLock \'fail\' a run does not wait for it';
  @override
  String toString() => message;
}

/// The lock (and the relay's channel) of one session of one database.
String sessionLockName(String dbName, String sessionId) =>
    '@dudko.dev/agent-web/session:${scopeOf(dbName)}:${Uri.encodeComponent(sessionId)}';

// ── limits on what crosses ──────────────────────────────────────────────────────────────────────
/// A string of a relayed event longer than this is clipped.
const relayMaxString = 8000;

/// An array of a relayed event keeps this many items.
const relayMaxArray = 200;

/// An object of a relayed event keeps this many keys.
const relayMaxKeys = 100;

/// Deeper than this a relayed event is cut.
const relayMaxDepth = 8;

/// A replay holds at most this many events (deltas are joined first)...
const relayMaxReplayEvents = 2000;

/// ...and about this many characters; the oldest go first (never `run.start`).
const relayMaxReplayChars = 2000000;

/// A message sent from another instance is refused above this length.
const relayMaxSendChars = 32000;

/// At most this many messages from other instances per run.
const relayMaxSends = 50;

/// Full replays answered per second; past that a watcher gets an empty one and follows from now.
const relayMaxReplaysPerSecond = 8;

/// A watcher re-asks (`hello`) at most this often when its events have a gap.
const _watchResyncMs = 1000;

/// How often a watcher asks the lock manager whether the run's instance still holds the session.
const _watchHolderPollMs = 1000;

/// A watcher keeps at most this many events while it waits for its replay.
const _watchMaxPending = 500;

/// How long a watcher waits for the running instance to confirm a STOP (a message has no bound).
const _stopAckTimeoutMs = 3000;

/// Once the lock is free, the holder's last messages get this long before the run is `gone`.
const _goneGraceMs = 300;

final _runIdRe = RegExp(r'^[A-Za-z0-9_-]{1,128}$');
final _eventTypeRe = RegExp(r'^[a-z][a-z0-9.-]{0,63}$');
const _unsafeKeys = {'__proto__', 'constructor', 'prototype'};

int _now() => DateTime.now().millisecondsSinceEpoch;

String _clipText(String s) =>
    s.length > relayMaxString ? '${s.substring(0, relayMaxString - 1)}…' : s;

/// A copy of a value that may cross a channel: strings clipped, lists and maps capped, depth
/// bounded, bytes and functions left out, an error by its message. Idempotent.
Object? slimEvent(Object? value, [int depth = 0]) {
  if (value is String) return _clipText(value);
  if (value == null || value is num || value is bool) return value;
  if (value is BigInt) return value.toString();
  if (value is Function) return null;
  if (value is Exception || value is Error) return _clipText(errorMessage(value));
  if (value is TypedData) return '[${value.lengthInBytes} bytes]';
  if (value is ByteBuffer) return '[${value.lengthInBytes} bytes]';
  if (value is! Map && value is! Iterable) return slimEvent(toJsonValue(value), depth);
  if (depth >= relayMaxDepth) return '[…]';
  if (value is Iterable) {
    final list = value.toList();
    final out = <Object?>[for (final v in list.take(relayMaxArray)) slimEvent(v, depth + 1)];
    if (list.length > relayMaxArray) out.add('[… ${list.length - relayMaxArray} more]');
    return out;
  }
  final out = <String, Object?>{};
  var keys = 0;
  for (final e in (value as Map).entries) {
    final k = '${e.key}';
    // A key that would reach a JavaScript object's prototype never crosses.
    if (_unsafeKeys.contains(k)) continue;
    if (keys >= relayMaxKeys) break;
    keys += 1;
    final s = slimEvent(e.value, depth + 1);
    if (s != null || e.value == null) out[k] = s;
  }
  return out;
}

/// About how many characters a slimmed value holds (for the replay's budget).
int _charsOf(Object? value) {
  if (value is String) return value.length;
  if (value is List) return value.fold(2, (n, v) => n + _charsOf(v));
  if (value is Map) {
    var n = 2;
    for (final e in value.entries) {
      n += '${e.key}'.length + _charsOf(e.value);
    }
    return n;
  }
  return 4;
}

/// A relayed event as a watcher accepts it: a map with a plausible `type`, slimmed.
Map<String, Object?>? relayedEventOf(Object? value) {
  if (value is! Map) return null;
  final type = value['type'];
  if (type is! String || !_eventTypeRe.hasMatch(type)) return null;
  return slimEvent(value) as Map<String, Object?>;
}

/// The event a watcher's handler gets for a relayed one.
AgentEvent _eventOf(Map<String, Object?> json) {
  final e = JsonAgentEvent(json);
  final seq = json['seq'];
  final attempt = json['attempt'];
  if (seq is num) e.seq = seq.toInt();
  if (attempt is num) e.attempt = attempt.toInt();
  return e;
}

bool _idOk(Object? value) => value is String && syncIdRe.hasMatch(value);

bool _countOk(Object? value, int min) =>
    value is num &&
    value.isFinite &&
    value == value.truncateToDouble() &&
    value.abs() <= 9007199254740991 &&
    value >= min;

/// What another instance asks the running one (`hello` | `send` | `stop`).
class WatcherMessage {
  const WatcherMessage(this.t, this.id, [this.text]);
  final String t;
  final String id;
  final String? text;
}

WatcherMessage? watcherMessageOf(Object? data) {
  if (data is! Map || data['v'] != syncVersion || !_idOk(data['from']) || !_idOk(data['id'])) {
    return null;
  }
  final id = data['id'] as String;
  final t = data['t'];
  if (t == 'hello' || t == 'stop') return WatcherMessage(t as String, id);
  final text = data['text'];
  if (t == 'send' && text is String) return WatcherMessage('send', id, text);
  return null;
}

/// What the running instance tells the others; [from] is the tab id it says it posts under.
class HolderMessage {
  HolderMessage({
    required this.from,
    required this.t,
    this.runId = '',
    this.state,
    this.stopped = false,
    this.n = 0,
    this.event,
    this.to,
    this.ns = const [],
    this.events = const [],
    this.truncated = false,
    this.id,
    this.ok = false,
  });
  final String from;

  /// 'run' | 'event' | 'replay' | 'ack'
  final String t;
  final String runId;
  final String? state;
  final bool stopped;
  final int n;
  final Map<String, Object?>? event;
  final String? to;
  final List<int> ns;
  final List<Map<String, Object?>> events;
  final bool truncated;
  final String? id;
  final bool ok;
}

HolderMessage? holderMessageOf(Object? data) {
  if (data is! Map || data['v'] != syncVersion || !_idOk(data['from'])) return null;
  final from = data['from'] as String;
  if (data['t'] == 'ack') {
    final ok = data['ok'];
    return _idOk(data['id']) && ok is bool
        ? HolderMessage(from: from, t: 'ack', id: data['id'] as String, ok: ok)
        : null;
  }
  final runId = data['runId'];
  if (runId is! String || !_runIdRe.hasMatch(runId)) return null;
  switch (data['t']) {
    case 'run':
      final state = data['state'];
      return state == 'running' || state == 'idle'
          ? HolderMessage(
              from: from,
              t: 'run',
              runId: runId,
              state: state as String,
              stopped: data['stopped'] == true,
            )
          : null;
    case 'event':
      final event = relayedEventOf(data['event']);
      return _countOk(data['n'], 1) && event != null
          ? HolderMessage(
              from: from,
              t: 'event',
              runId: runId,
              n: (data['n'] as num).toInt(),
              event: event,
            )
          : null;
    case 'replay':
      final raw = data['events'];
      if (!_idOk(data['to']) || !_countOk(data['n'], 0) || raw is! List) return null;
      if (raw.length > relayMaxReplayEvents) return null;
      // Each entry's place in the run: rising, none past the replay's own `n`.
      final ns = data['ns'];
      final top = (data['n'] as num).toInt();
      if (ns is! List || ns.length != raw.length) return null;
      final places = <int>[];
      for (var i = 0; i < ns.length; i += 1) {
        final x = ns[i];
        if (!_countOk(x, 1) || (x as num) > top || (i > 0 && x <= places[i - 1])) return null;
        places.add(x.toInt());
      }
      final events = <Map<String, Object?>>[];
      for (final r in raw) {
        final event = relayedEventOf(r);
        if (event == null) return null;
        events.add(event);
      }
      return HolderMessage(
        from: from,
        t: 'replay',
        to: data['to'] as String,
        runId: runId,
        n: top,
        ns: places,
        events: events,
        truncated: data['truncated'] == true,
      );
    default:
      return null;
  }
}

// ── the lock ────────────────────────────────────────────────────────────────────────────────────

/// What [acquireSessionLock] got: the hold, how long it waited for a run (when it did), or why
/// the platform would not lock at all.
typedef SessionLockOutcome = ({SessionHold? hold, int? waitedMs, Object? unavailable});

/// Take a session's lock: at once when it is free; otherwise `'fail'` throws [SessionBusyError],
/// `'wait'` calls [onBusy] and waits until it is free or [signal] aborts (an [AbortError]).
Future<SessionLockOutcome> acquireSessionLock({
  required SessionLock locks,
  required SyncTab tab,
  required String name,
  required String sessionId,
  required String mode,
  AbortSignal? signal,
  required void Function(SessionHolder heldBy) onBusy,
}) async {
  SessionHold held(SessionHold inner) {
    tab.held.add(name);
    return _TabHold(tab, inner);
  }

  if (signal?.aborted == true) {
    throw AbortError('The run was stopped while it waited for the session');
  }
  SessionHold? now;
  try {
    now = await locks.tryAcquire(name);
  } catch (err) {
    // The platform refuses the lock altogether: as if there were none - the caller runs unlocked
    // and says so once.
    return (hold: null, waitedMs: null, unavailable: err);
  }
  if (now != null) return (hold: held(now), waitedMs: null, unavailable: null);
  // Not free this instant. Only an EXCLUSIVE holder is a run of the session; a request ahead of
  // us in the queue or a shared hold (someone looking) is not a reason to say busy - or to fail.
  final exclusive = await heldExclusively(locks, name);
  final busy = exclusive != false;
  if (busy) {
    final heldBy = tab.held.contains(name) ? 'this-tab' : 'another-tab';
    if (mode == 'fail') throw SessionBusyError(sessionId, heldBy);
    onBusy(heldBy);
  }
  final started = _now();
  try {
    final hold = await locks.acquire(name, signal: signal);
    return (hold: held(hold), waitedMs: busy ? _now() - started : null, unavailable: null);
  } catch (err) {
    if (signal?.aborted == true) {
      throw AbortError('The run was stopped while it waited for the session');
    }
    return (hold: null, waitedMs: null, unavailable: err);
  }
}

class _TabHold implements SessionHold {
  _TabHold(this._tab, this._inner);
  final SyncTab _tab;
  final SessionHold _inner;
  Future<void>? _released;
  @override
  String get name => _inner.name;
  @override
  Future<void> release() => _released ??= () async {
    _tab.held.remove(name);
    try {
      await _inner.release();
    } catch (_) {
      // Given back whatever the platform says.
    }
  }();
}

// The locks a run's caller holds, handed to a subagent's run (never an option: not API). A run
// never waits for a lock its own caller holds - that caller waits for it.
final Object _inheritedLocks = Object();

/// Internal: run [body] under the session locks [names] (a subagent of a run holding them).
Future<T> withSessionLocks<T>(List<String> names, Future<T> Function() body) =>
    names.isEmpty ? body() : runZoned(body, zoneValues: {_inheritedLocks: List.of(names)});

/// Internal: the session locks a run was handed by its caller.
List<String> sessionLocksOf() =>
    (Zone.current[_inheritedLocks] as List<String>?) ?? const <String>[];

// ── the running instance's side ─────────────────────────────────────────────────────────────────

const _deltas = {
  'plan.thought-delta',
  'step.text-delta',
  'step.reasoning-delta',
  'final.text-delta',
  'final.reasoning-delta',
};

String _deltaKey(Map<String, Object?> e) {
  final step = e['step'];
  final stepId = step is Map ? step['id'] : null;
  return '${e['type']}\u0000${stepId ?? ''}\u0000${e['nodeId'] ?? ''}\u0000${e['visit'] ?? ''}';
}

/// The running instance's end of the relay.
abstract interface class SessionRelay {
  /// The run's signal: the host's, and a stop asked by another instance.
  AbortSignal get signal;

  /// Relay one event of the run (it is slimmed here).
  void event(AgentEvent event);

  /// The run is over: say so, stop answering.
  void end(bool stopped);
}

class _Buffered {
  _Buffered(this.n, this.event, this.key);
  int n;
  Map<String, Object?> event;
  final String? key;
}

/// Start relaying a run whose session lock this instance holds. Null without channels. Nothing
/// of the run is posted until a watcher asks (`hello`): the run says only that it runs and when
/// it ends. [control] (a message, a stop from another instance) is answered only when given.
SessionRelay? startSessionRelay({
  required SyncTab tab,
  required String dbName,
  required String sessionId,
  required String runId,
  RunControl? control,
  required bool remoteControl,
  AbortSignal? signal,
}) {
  final hub = tab.hubOf(sessionLockName(dbName, sessionId));
  if (hub == null) return null;
  final stopper = AbortController();
  final runSignal = signal == null ? stopper.signal : AbortSignal.any([signal, stopper.signal]);
  final from = tab.id;
  final buffer = <_Buffered>[];
  var chars = 0;
  var truncated = false;
  var n = 0;
  var sends = 0;
  var ended = false;
  // Someone asked: from then on the run's events are posted as they happen.
  var watched = false;
  // Each watcher's ask is answered once (bounded: a flood of new ids empties it, nothing more).
  final replayed = <String>{};
  final recentReplays = <int>[];
  final port = remoteControl ? control : null;
  void post(Map<String, Object?> message) =>
      hub.post({'v': syncVersion, 'from': from, 'runId': runId, ...message});
  void ack(String id, bool ok) =>
      hub.post({'v': syncVersion, 'from': from, 't': 'ack', 'id': id, 'ok': ok});

  void keep(Map<String, Object?> event) {
    final last = buffer.isEmpty ? null : buffer.last;
    final key = _deltas.contains('${event['type']}') ? _deltaKey(event) : null;
    if (key != null && last?.key == key) {
      final delta = '${event['delta'] ?? ''}';
      final joined = '${last!.event['delta'] ?? ''}$delta';
      // Joined while the result still crosses whole; past that, a new entry.
      if (joined.length <= relayMaxString) {
        chars += delta.length;
        last.event = {
          ...last.event,
          'delta': joined,
          if (event['seq'] != null) 'seq': event['seq'],
        };
        last.n = n;
        return;
      }
    }
    buffer.add(_Buffered(n, event, key));
    chars += _charsOf(event);
    // The oldest go first, never the run's start: a late instance still opens the run.
    while (buffer.length > 1 &&
        (buffer.length > relayMaxReplayEvents || chars > relayMaxReplayChars)) {
      final dropped = buffer.removeAt(1);
      chars -= _charsOf(dropped.event);
      truncated = true;
    }
  }

  final unlisten = hub.listen((data) {
    if (ended) return;
    final m = watcherMessageOf(data);
    if (m == null) return;
    if (m.t == 'hello') {
      if (replayed.contains(m.id)) return;
      if (replayed.length >= 4096) replayed.clear();
      replayed.add(m.id);
      watched = true;
      final now = _now();
      while (recentReplays.isNotEmpty && now - recentReplays.first >= 1000) {
        recentReplays.removeAt(0);
      }
      // Over the rate: the watcher still follows the run - from now, without what came before.
      final full = recentReplays.length < relayMaxReplaysPerSecond;
      if (full) recentReplays.add(now);
      post({
        't': 'replay',
        'to': m.id,
        'n': n,
        'events': full ? [for (final b in buffer) b.event] : const <Object?>[],
        'ns': full ? [for (final b in buffer) b.n] : const <Object?>[],
        if (truncated || !full) 'truncated': true,
      });
      return;
    }
    // No control for other instances (`sessionRelay: SessionRelayConfig(control: false)`).
    if (!remoteControl) {
      ack(m.id, false);
      return;
    }
    if (m.t == 'stop') {
      stopper.abort();
      ack(m.id, true);
      return;
    }
    // A message needs the run's control (a run without one never planned for messages).
    final text = m.text!.trim();
    if (port == null || text.isEmpty || text.length > relayMaxSendChars || sends >= relayMaxSends) {
      ack(m.id, false);
      return;
    }
    sends += 1;
    ack(m.id, port.sendFrom(text, 'another-tab'));
  });
  post({'t': 'run', 'state': 'running'});

  return _Relay(
    runSignal,
    onEvent: (event) {
      if (ended) return;
      final slim = slimEvent(event.toJson()) as Map<String, Object?>;
      n += 1;
      if (watched) post({'t': 'event', 'n': n, 'event': slim});
      keep(slim);
    },
    onEnd: (stopped) {
      if (ended) return;
      ended = true;
      post({'t': 'run', 'state': 'idle', if (stopped) 'stopped': true});
      unlisten();
      // The host's signal keeps no listener for a run that is over.
      runSignal.dispose();
    },
  );
}

class _Relay implements SessionRelay {
  _Relay(this.signal, {required this.onEvent, required this.onEnd});
  @override
  final AbortSignal signal;
  final void Function(AgentEvent event) onEvent;
  final void Function(bool stopped) onEnd;
  @override
  void event(AgentEvent event) => onEvent(event);
  @override
  void end(bool stopped) => onEnd(stopped);
}

// ── the other instances' side ───────────────────────────────────────────────────────────────────

/// A session as another instance sees it (`SessionRunState`).
class SessionRunState {
  const SessionRunState({this.running = false, this.runId, this.ended, this.truncated = false});

  /// A run of the session is going in another instance.
  final bool running;

  /// The run being watched (or the last one seen).
  final String? runId;

  /// How the last run seen ended: 'done', 'stopped', or 'gone' - its instance closed or crashed
  /// before it said it was over (the platform freed the session's lock).
  final String? ended;

  /// The replay this instance joined with left out older events (a long run).
  final bool truncated;

  Map<String, Object?> toJson() => {
    'running': running,
    if (runId != null) 'runId': runId,
    if (ended != null) 'ended': ended,
    if (truncated) 'truncated': true,
  };

  @override
  String toString() => 'SessionRunState(${toJson()})';
}

/// Watching a session that may run in another instance (`SessionWatch`).
abstract interface class SessionWatch {
  SessionRunState get state;

  /// Say something to the run in the other instance: it reaches the model at the run's next
  /// boundary, as `RunControl.send` does there. The answer is THAT instance's: true when it took
  /// the message, false when it refused it or the run ENDED without taking it (said by it, or
  /// nobody holds the session any more: 'gone'). No time limit while the run's instance holds the
  /// session (a frozen instance answers late, not never). False at once when nothing runs, the
  /// text is empty or over [relayMaxSendChars], and on [close].
  Future<bool> send(String text);

  /// Stop the run in the other instance: true when it took the request, false when it refused or
  /// no answer came in 3 s (a stop is idempotent).
  Future<bool> stop();

  /// Stop watching. A message still waiting for its answer resolves false.
  void close();
}

class _Ask {
  _Ask(this.kind, this.runId, this.from, this.settle);
  final String kind;
  final String runId;
  final String from;
  final void Function(bool ok) settle;
}

class _InertWatch implements SessionWatch {
  @override
  SessionRunState get state => const SessionRunState();
  @override
  Future<bool> send(String text) async => false;
  @override
  Future<bool> stop() async => false;
  @override
  void close() {}
}

/// Watch a session that may be running in ANOTHER instance of the app sharing [scope]: its run's
/// events and state, and a way to send it a message or stop it. A run in this instance is not
/// seen here - its own `onEvent` has it. Without channels the state stays idle and `send` /
/// `stop` resolve false; an instance that closes mid-run is noticed through the session's lock.
SessionWatch watchSession(
  SyncScope? scope, {
  required String sessionId,
  void Function(AgentEvent event)? onEvent,
  void Function(SessionRunState state)? onState,
}) {
  if (scope == null || sessionId.isEmpty) return _InertWatch();
  final tab = scope.tab;
  final name = sessionLockName(scope.dbName, sessionId);
  final hub = tab.hubOf(name);
  if (hub == null) return _InertWatch();
  return _Watch(tab, hub, name, onEvent, onState);
}

class _Watch implements SessionWatch {
  _Watch(this.tab, this.hub, this.name, this.onEvent, this.onState) {
    _unlisten = hub.listen(_onMessage);
    // Who runs this session? The running instance answers with what happened so far.
    _hello();
  }

  final SyncTab tab;
  final SyncHub hub;
  final String name;
  final void Function(AgentEvent event)? onEvent;
  final void Function(SessionRunState state)? onState;
  late final void Function() _unlisten;

  SessionRunState _state = const SessionRunState();
  // The id of this watcher's latest `hello`: a replay is for it, and only for it.
  String _id = newSyncId();
  bool _closed = false;
  // The run this watcher follows event by event (its `n` is `_lastN`), once a replay came.
  String? _following;
  int _lastN = 0;
  List<({String runId, int n, Map<String, Object?> event})> _pending = [];
  int _lastHello = 0;
  // One more for every run seen start: the `gone` check belongs to the run it was armed for.
  int _epoch = 0;
  // The tab id the run in view was announced under: its answers and its end decide.
  String? _runFrom;
  final Map<String, _Ask> _asks = {};
  Timer? _holderPoll;

  @override
  SessionRunState get state => _state;

  void _setState(SessionRunState next) {
    _state = next;
    try {
      onState?.call(next);
    } catch (_) {
      // A bad handler must not stop the watch.
    }
  }

  void _deliver(Map<String, Object?> event) {
    try {
      onEvent?.call(_eventOf(event));
    } catch (_) {
      // A bad handler must not stop the watch.
    }
  }

  List<String> _sendsWaiting() => [
    for (final e in _asks.entries)
      if (e.value.kind == 'send') e.key,
  ];

  void _settle(String requestId, bool ok) {
    final ask = _asks.remove(requestId);
    ask?.settle(ok);
  }

  void _hello() {
    _id = newSyncId();
    _lastHello = _now();
    hub.post({'v': syncVersion, 'from': tab.id, 't': 'hello', 'id': _id});
  }

  // Ask again - for a gap, or something that only looks like one (a forged `n`) - not too often.
  void _resync() {
    if (_now() - _lastHello >= _watchResyncMs) _hello();
  }

  void _stopPolling() {
    _holderPoll?.cancel();
    _holderPoll = null;
  }

  void _endRun(String ended) {
    _stopPolling();
    _setState(SessionRunState(runId: _state.runId, ended: ended));
    _following = null;
    _pending = [];
    // A message sent to an earlier run whose end was never seen still waits for the session.
    _pollHolder();
  }

  void _seeRun(String runId, String from, [bool truncated = false]) {
    if (!(_state.running && _state.runId == runId)) {
      _epoch += 1;
      _runFrom = from;
    }
    _setState(SessionRunState(running: true, runId: runId, truncated: truncated));
    _pollHolder();
  }

  // Whether anyone still holds the session: asked of the lock manager, never by taking the lock -
  // a watcher holding it would make the next run look busy. Asked while a run is in view or a
  // message waits for its answer. A frozen holder still holds its lock: never taken for gone.
  void _pollHolder() {
    final locks = tab.locks;
    if (locks == null || _holderPoll != null || _closed) return;
    if (!_state.running && _sendsWaiting().isEmpty) return;
    var checking = false;
    _holderPoll = Timer.periodic(const Duration(milliseconds: _watchHolderPollMs), (_) {
      if (checking) return;
      if (!_state.running && _sendsWaiting().isEmpty) return _stopPolling();
      checking = true;
      heldExclusively(locks, name).then((held) {
        checking = false;
        if (held != false || _closed || _holderPoll == null) return;
        // Nobody holds the session: no run of it is going. Its last messages travel apart from
        // the lock - they get a moment. Then the run in view is gone, and every message that
        // waited when the session was seen free has its answer: no run will take it.
        final armed = _state.running ? _epoch : null;
        final waited = _sendsWaiting();
        _stopPolling();
        Timer(const Duration(milliseconds: _goneGraceMs), () {
          if (_closed) return;
          if (armed != null && _state.running && _epoch == armed) _endRun('gone');
          for (final requestId in waited) {
            _settle(requestId, false);
          }
          _pollHolder();
        });
      });
    });
  }

  void _onMessage(Object? data) {
    if (_closed) return;
    final m = holderMessageOf(data);
    if (m == null) return;
    switch (m.t) {
      case 'ack':
        // Only the instance of the run it went to answers a request.
        final ask = _asks[m.id];
        if (ask != null && ask.from == m.from) _settle(m.id!, m.ok);
        return;
      case 'run':
        if (m.state == 'running') {
          if (_following == m.runId) return;
          _seeRun(m.runId, m.from);
          // Nothing of it is posted until someone asks.
          _hello();
          return;
        }
        // The run's end, said by its own instance. A message to it with no answer by now was not
        // taken: that instance answers a message when it takes it, before it says the run is
        // over, and one instance's messages arrive in the order it posted them. Said by anyone
        // else, it is not that run's end.
        for (final e in [..._asks.entries]) {
          final ask = e.value;
          if (ask.kind == 'send' && ask.runId == m.runId && ask.from == m.from) {
            _settle(e.key, false);
          }
        }
        if (_state.running && _state.runId == m.runId && _runFrom == m.from) {
          _endRun(m.stopped ? 'stopped' : 'done');
        }
        return;
      case 'event':
        if (_following == m.runId) {
          if (m.n <= _lastN) return;
          // The next one, or a gap (missed, or forged far ahead): never skipped to - asked again.
          if (m.n != _lastN + 1) {
            _resync();
            return;
          }
          _lastN = m.n;
          _deliver(m.event!);
        } else if (_pending.length < _watchMaxPending) {
          _pending.add((runId: m.runId, n: m.n, event: m.event!));
        }
        return;
      case 'replay':
        if (m.to != _id) return;
        // A resync of the run it already follows passes on only what came after `_lastN`.
        final known = _following == m.runId ? _lastN : 0;
        final later = [
          for (final p in _pending)
            if (p.runId == m.runId && p.n > m.n) p,
        ]..sort((a, b) => a.n - b.n);
        _pending = [];
        _following = m.runId;
        if (!(_state.running && _state.runId == m.runId)) {
          _seeRun(m.runId, m.from, m.truncated);
        } else if (m.truncated && !_state.truncated) {
          _setState(SessionRunState(running: _state.running, runId: _state.runId, truncated: true));
        }
        for (var i = 0; i < m.events.length; i += 1) {
          if (m.ns[i] > known) _deliver(m.events[i]);
        }
        _lastN = max(known, m.n);
        for (final p in later) {
          if (p.n != _lastN + 1) break;
          _lastN = p.n;
          _deliver(p.event);
        }
        return;
    }
  }

  Future<bool> _ask(String kind, Map<String, Object?> message) {
    final runId = _state.runId;
    final from = _runFrom;
    if (_closed || !_state.running || runId == null || from == null) return Future.value(false);
    final requestId = newSyncId();
    final done = Completer<bool>();
    // A stop is idempotent, so it may give up after a while. A message may not: its answer is
    // the run's, however late that instance is.
    final timer = kind == 'stop'
        ? Timer(const Duration(milliseconds: _stopAckTimeoutMs), () => _settle(requestId, false))
        : null;
    _asks[requestId] = _Ask(kind, runId, from, (ok) {
      timer?.cancel();
      if (!done.isCompleted) done.complete(ok);
    });
    hub.post({'v': syncVersion, 'from': tab.id, 'id': requestId, ...message});
    _pollHolder();
    return done.future;
  }

  @override
  Future<bool> send(String text) {
    final clean = text.trim();
    if (clean.isEmpty || clean.length > relayMaxSendChars) return Future.value(false);
    return _ask('send', {'t': 'send', 'text': clean});
  }

  @override
  Future<bool> stop() => _ask('stop', {'t': 'stop'});

  @override
  void close() {
    if (_closed) return;
    _closed = true;
    _unlisten();
    _stopPolling();
    for (final requestId in [..._asks.keys]) {
      _settle(requestId, false);
    }
  }
}
