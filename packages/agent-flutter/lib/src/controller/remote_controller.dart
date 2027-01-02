// The controller of an agent on a SERVER: a gateway that speaks agent-protocol (the swarm's
// gateway on any platform, the reference backend, a Go / Rust one). A port of
// @dudko.dev/agent-web-ui's `createRemoteAgentController`, line for line where it can be: the
// same snapshot, the same methods; nothing of the agent is in the app (no model, no key, no
// tool) - the app sends the person's messages and answers, and folds the gateway's event stream
// through the same reducer.
//
//   POST /sessions                         the first message starts the session; every message
//                                          carries the person's `thinking` (`setThinking`:
//                                          'off' as 'none', nothing for 'auto')
//   POST /sessions/:id/messages            every later one: a turn of its own, or - sent while a
//                                          turn runs (`send`) - `steer: true`, INTO that turn
//   POST /sessions/:id/answers/:requestId  a parked approval: { approved, reason? }; a question
//                                          (`ask_user`): { output: <the answer> }
//   POST /sessions/:id/stop                Stop
//   GET  /sessions/:id/events              SSE, resumed with Last-Event-ID after a drop
//
// The protocol's version: every answer of the gateway names it (`agent-protocol-version`); a
// MAJOR version this controller does not know is refused with a clear error - nothing of such a
// server is folded or sent again. A server that names none is taken as version 1.

import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:dudko_agent/dudko_agent.dart' show RunFile;

import 'package:http/http.dart' as http;

import '../state/json.dart';
import '../state/reducer.dart';
import 'controller.dart';
import 'ids.dart';
import 'sse.dart';

/// Whether an event belongs to a turn this controller started (`live`), and its cursor.
class RemoteEventInfo {
  const RemoteEventInfo({required this.live, this.id});
  final bool live;
  final String? id;
}

/// An error answer of the gateway (`{ error: { code, message } }`).
class GatewayError implements Exception {
  const GatewayError(this.status, this.code, this.message);
  final int status;
  final String? code;
  final String message;
  @override
  String toString() => message;
}

/// A request the server refused, with the host's headers it went with (to tell them from others).
class _Refused extends GatewayError {
  const _Refused(super.status, super.code, super.message, this.sent);
  final String sent;
}

/// A server whose protocol version this controller does not speak.
class RemoteProtocolError implements Exception {
  const RemoteProtocolError(this.message);
  final String message;
  @override
  String toString() => message;
}

/// The replay of a session given is in once its stream has been quiet this long (ms).
const replayQuietMs = 150;

/// …and at the latest this long after it opened (ms).
const replayMaxMs = 5000;

/// …or this long after its first piece came (ms).
const replayHoldMs = 1200;

class _TurnEntry {
  _TurnEntry(this.action, this.attempt, this.scope);
  final AgentAction action;
  final int attempt;
  final String? scope;
}

class _Turn {
  _Turn(this.number, this.start);
  final int number;
  final Json start;
  List<_TurnEntry> entries = [];
  // The lowest attempt that wrote each part, so no event is checked against them all.
  final parts = <String, int>{};
}

class _Waiting {
  _Waiting(this.id, this.text);
  final String id;
  final String text;
}

/// An agent on a server, as a controller. The stream of a session given as `sessionId` is opened
/// at once; otherwise the first [run] starts a session. [dispose] closes the stream.
class RemoteAgentController extends AgentController {
  RemoteAgentController({
    required String baseUrl,
    String? sessionId,
    this.headers,
    http.Client? client,
    this.onSessionId,
    this.onEvent,
    this.maxEvents,
    int reconnectMinMs = 1000,
    int reconnectMaxMs = 30000,
    int Function()? now,
    String Function()? newMessageId,
    super.thinking,
    super.thinkingLevels,
    super.pageContextOptions,
    super.pageContextPlatform,
  }) : _base = baseUrl.replaceFirst(RegExp(r'(?<!/)/+$'), ''),
       _client = client ?? http.Client(),
       _ownsClient = client == null,
       _minWait = max(0, reconnectMinMs),
       _now = now ?? (() => DateTime.now().millisecondsSinceEpoch),
       _newId = newMessageId ?? newUuid,
       super(spread(createInitialAgentState(), {'status': 'ready'})) {
    _maxWait = max(_minWait, reconnectMaxMs);
    _wait = _minWait;
    final sid = sessionId?.trim();
    _sessionId = sid == null || sid.isEmpty ? null : sid;
    _restoring = _sessionId != null;
    _held = state;
    if (_sessionId != null) unawaited(_openStream());
  }

  final String _base;
  final http.Client _client;
  final bool _ownsClient;

  /// Headers for every request (a bearer, a signed visitor token), called before each one.
  final FutureOr<Map<String, String>> Function()? headers;

  /// Told the session's id when it changes (null: forgotten).
  final void Function(String? sessionId)? onSessionId;

  /// Every event after the reducer folded it.
  final void Function(Json event, RemoteEventInfo info)? onEvent;
  final int? maxEvents;

  final int _minWait;
  late final int _maxWait;
  final int Function() _now;
  final String Function() _newId;

  String? _sessionId;
  final Set<String> _answering = {};
  bool _restoring = false;
  Timer? _quietTimer;
  Timer? _maxTimer;
  Timer? _holdTimer;
  Json _held = const {};

  _Turn? _turn;
  List<String> _turnIds = [];
  bool _turnFinal = false;
  // The chat in view, counted up by [reset] / [loadChat]: a request made for an earlier one must
  // not write into this one.
  int _view = 0;

  List<_Waiting> _waiting = [];
  final Set<String> _sentHere = {};
  RemoteEventInfo? _frameInfo;
  final Map<String, Completer<ChatRunResult?>> _runs = {};

  // the stream
  Completer<void>? _streamAbort;
  Timer? _retryTimer;
  String? _cursor;
  RemoteCursor? _lastCursor;
  late int _wait;
  int _serverRetry = 0;
  int _streamGeneration = 0;
  // The host's headers the stream was refused with (400 / 401 / 403): not asked for with the same.
  String? _denied;

  // Set once a server named a protocol version this controller does not speak: nothing more is
  // sent to it, and its stream is not opened again.
  String? _refused;

  String? get sessionId => _sessionId;

  /// A session is being read back (the view held).
  bool get restoring => _restoring;

  @override
  bool get holdView => _restoring;

  @override
  Json get viewState => _restoring ? _held : state;

  @override
  Json snapshotOf(Json s) {
    return {
      ...s,
      'isRunning': s['status'] == 'running',
      'isReady': s['status'] == 'ready',
      'pendingApprovals': [
        for (final a in objs(s, 'approvals'))
          if (a['status'] == 'pending' && a['remote'] != true && !_answering.contains(a['id']))
            // A server keeps no "Always" (`approve`): a write's card must not offer one.
            a['siteWrite'] is Map
                ? {
                    ...a,
                    'siteWrite': {...(a['siteWrite'] as Map), 'once': true},
                  }
                : a,
      ],
      // The model's questions (`ask_user`): its turn parks on them; `answerQuestion` posts it.
      'pendingQuestions': _pendingQuestionsOf(s),
      'approvalMode': 'ask-writes',
      'sessionId': _sessionId ?? '',
      'chatLanguage': chatLanguageOf(s) ?? 'app',
      'restoring': _restoring,
    };
  }

  /// The model's questions the person may answer here: asked, not answered, not answered here yet.
  List<Json> _pendingQuestionsOf(Json s) => [
    for (final q in objs(s, 'questions'))
      if (q['status'] == 'pending' &&
          q['remote'] != true &&
          !isTruthy(q['subagent']) &&
          !_answering.contains(q['id']))
        {
          'id': q['id'],
          'question': q['question'],
          'options': [for (final o in objs(q, 'options')) Json.of(o)],
          'multiple': q['multiple'],
          'allowOther': q['allowOther'],
        },
  ];

  void _restored() {
    _quietTimer?.cancel();
    _maxTimer?.cancel();
    _holdTimer?.cancel();
    _quietTimer = _maxTimer = _holdTimer = null;
    if (!_restoring) return;
    _restoring = false;
    notifyNow();
  }

  void _quietSoon([bool piece = false]) {
    if (!_restoring) return;
    _quietTimer?.cancel();
    _quietTimer = Timer(const Duration(milliseconds: replayQuietMs), _restored);
    _maxTimer ??= Timer(const Duration(milliseconds: replayMaxMs), _restored);
    if (piece) _holdTimer ??= Timer(const Duration(milliseconds: replayHoldMs), _restored);
  }

  bool _turnIsOurs() => _turnIds.any(_sentHere.contains);

  void _fold(AgentAction action, [int attempt = 0, String? scope]) {
    final turn = _turn;
    if (turn != null) {
      if (scope != null) {
        if ((turn.parts[scope] ?? attempt) < attempt) {
          // A later attempt writes this part again: the earlier copy goes, the turn is folded anew.
          turn.entries = [
            for (final e in turn.entries)
              if (!(e.scope == scope && e.attempt < attempt)) e,
          ];
          var s = turn.start;
          for (final e in turn.entries) {
            s = agentStateReducer(s, e.action);
          }
          setState(s);
        }
        turn.parts[scope] = attempt;
      }
      turn.entries.add(_TurnEntry(action, attempt, scope));
    }
    apply(action);
    if (action is EventAction && !disposed) _tell(action.event);
  }

  void _tell(Json e) {
    try {
      onEvent?.call(e, _frameInfo ?? const RemoteEventInfo(live: true));
    } catch (_) {
      // a bad host handler must not break the stream
    }
  }

  EventAction _event(Json e) => EventAction(e, maxEvents: maxEvents, at: _now());

  void _queueShown() {
    for (final w in _waiting) {
      _fold(_event({'type': 'message.queued', 'id': w.id, 'text': w.text}));
    }
  }

  void _endTurn(Json body) {
    final status = body['status'];
    final text = body['text'] is String ? body['text'] as String : '';
    if (status == 'completed') {
      if (!_turnFinal && text.isNotEmpty) _fold(_event({'type': 'final', 'text': text}));
    } else if (status == 'stopped') {
      _fold(_event({'type': 'stopped'}));
    } else if (status == 'failed') {
      final error = body['error'] is String && (body['error'] as String).isNotEmpty
          ? body['error']
          : 'the turn failed';
      _fold(_event({'type': 'error', 'phase': 'run', 'error': error}));
    }
    final ChatRunResult? result = status == 'failed'
        ? null
        : ChatRunResult(
            runId: body['runId'] is String ? body['runId'] as String : '',
            finalText: '${state['finalText'] ?? ''}'.isNotEmpty ? '${state['finalText']}' : text,
            steps: objs(state, 'steps').length,
            stopped: status == 'stopped',
            usage: obj(body, 'usage') ?? obj(state, 'usage') ?? emptyUsage(),
          );
    for (final id in _turnIds) {
      final done = _runs.remove(id);
      if (done != null && !done.isCompleted) done.complete(result);
    }
    _turn = null;
    _turnIds = [];
    _turnFinal = false;
    _answering.clear();
    apply(StatusAction(_waiting.isNotEmpty ? 'running' : 'ready'));
  }

  void _onFrame(RemoteFrame frame) {
    Object? parsed;
    try {
      parsed = jsonDecode(frame.data);
    } catch (_) {
      return;
    }
    final raw = parsed is Map ? obj(parsed, 'event') : null;
    if (raw == null || raw['type'] is! String) return;
    try {
      _foldFrame(frame, raw);
    } finally {
      _frameInfo = null;
    }
  }

  void _foldFrame(RemoteFrame frame, Json raw) {
    final cursor = RemoteCursor.parse(frame.id);
    RemoteEventInfo info() => RemoteEventInfo(live: _turnIsOurs(), id: frame.id);
    _frameInfo = info();
    final attempt = cursor?.attempt ?? 0;
    final shown = remoteEventOf(raw);
    final type = raw['type'];
    if (type == 'turn.started') {
      final ids = [
        for (final x in list(raw, 'messageIds'))
          if (x is String) x,
      ];
      _waiting = [
        for (final w in _waiting)
          if (!ids.contains(w.id)) w,
      ];
      _turnIds = ids;
      _frameInfo = info();
      _turnFinal = false;
      apply(const StatusAction('running'));
      _turn = _Turn(cursor?.turn ?? 0, state);
      final goal = raw['input'] is String ? raw['input'] as String : '';
      _fold(_event({'type': 'run.start', 'goal': goal}));
      _queueShown();
    } else if (type == 'turn.ended') {
      // What the turn took in while it ran is no turn of its own.
      final steered = list(raw, 'steered');
      if (steered.isNotEmpty) {
        _waiting = [
          for (final w in _waiting)
            if (!steered.contains(w.id)) w,
        ];
      }
      _endTurn(raw);
    } else if (type == 'tool.approval-resolved' && raw['parked'] == true) {
      // The run parked on the question: still the person's to answer, not refused.
    } else {
      if (type == 'tool.approval-resolved' && raw['id'] is String) {
        _answering.remove(raw['id']);
      }
      if (type == 'final') _turnFinal = true;
      // A message steered into this turn reached it: it waits for no turn of its own.
      if (type == 'message.delivered' && raw['messageId'] is String) {
        _waiting = [
          for (final w in _waiting)
            if (w.id != raw['messageId']) w,
        ];
      }
      if (type == 'user.question-answered' && raw['id'] is String) {
        _answering.remove(raw['id']);
      }
      _fold(_event(shown), attempt, remoteEventScope(raw));
    }
    if (type == 'turn.started' || type == 'turn.ended') _tell(shown);
  }

  // ── requests ──

  /// A request's headers, and the host's own of them as one string (to tell them from others).
  Future<(Map<String, String>, String)> _headersFor(Map<String, String> extra) async {
    final host = headers == null ? const <String, String>{} : await headers!();
    final given = [
      for (final e in host.entries) jsonEncode([e.key.toLowerCase(), e.value]),
    ]..sort();
    return ({...host, ...extra}, given.join());
  }

  Future<http.StreamedResponse> _request(
    String path, {
    required String method,
    Object? body,
    Map<String, String> extraHeaders = const {},
    Future<void>? abort,
  }) async {
    final req = http.AbortableRequest(method, Uri.parse('$_base$path'), abortTrigger: abort);
    final (sending, given) = await _headersFor({
      if (body != null) 'content-type': 'application/json',
      ...extraHeaders,
    });
    req.headers.addAll(sending);
    if (body != null) req.body = jsStringify(body);
    final res = await _client.send(req);
    final versionProblem = remoteProtocolProblem(res.headers[remoteProtocolHeader]);
    if (versionProblem != null) {
      _refused = versionProblem;
      unawaited(res.stream.listen(null).cancel());
      throw RemoteProtocolError(versionProblem);
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      String? code;
      var message = "the agent's server answered ${res.statusCode}";
      try {
        final parsed = jsonDecode(await res.stream.bytesToString());
        final error = parsed is Map ? obj(parsed, 'error') : null;
        if (error?['code'] is String) code = error!['code'] as String;
        if (error?['message'] is String) message = error!['message'] as String;
      } catch (_) {
        // no JSON body
      }
      throw _Refused(res.statusCode, code, message, given);
    }
    return res;
  }

  Future<Object?> _post(String path, Object body) async {
    final res = await _request(path, method: 'POST', body: body);
    // A request is taken again: a stream that was refused may be too.
    if (_denied != null) _reopen();
    try {
      return jsonDecode(await res.stream.bytesToString());
    } catch (_) {
      return null;
    }
  }

  void _sayError(Object err) =>
      _fold(_event({'type': 'error', 'phase': 'execute', 'error': errorText(err)}));

  // ── the stream ──

  void _closeStream() {
    _denied = null;
    _streamGeneration += 1;
    final abort = _streamAbort;
    _streamAbort = null;
    if (abort != null && !abort.isCompleted) abort.complete();
    _retryTimer?.cancel();
    _retryTimer = null;
  }

  void _scheduleReconnect(int generation) {
    if (disposed || generation != _streamGeneration || _retryTimer != null) return;
    final delay = min(_maxWait, max(_wait, _serverRetry));
    final doubled = max(_minWait, _wait * 2);
    _wait = min(_maxWait, doubled == 0 ? _minWait : doubled);
    _retryTimer = Timer(Duration(milliseconds: delay), () async {
      _retryTimer = null;
      if (_denied != null) {
        var now = _denied;
        try {
          now = (await _headersFor(const {})).$2;
        } catch (_) {
          // none to compare: as the same
        }
        if (now == _denied) {
          _scheduleReconnect(generation);
          return;
        }
      }
      if (generation == _streamGeneration) unawaited(_openStream(generation));
    });
  }

  /// Ask for the stream at once, whatever was waited for (nothing when one is open).
  void _reopen() {
    if (disposed || _sessionId == null) return;
    _retryTimer?.cancel();
    _retryTimer = null;
    _wait = _minWait;
    unawaited(_openStream());
  }

  Future<void> _openStream([int? gen]) async {
    final generation = gen ?? _streamGeneration;
    final sid = _sessionId;
    if (disposed ||
        _refused != null ||
        sid == null ||
        generation != _streamGeneration ||
        _streamAbort != null) {
      return;
    }
    final abort = Completer<void>();
    _streamAbort = abort;
    StreamSubscription<String>? sub;
    try {
      final res = await _request(
        '/sessions/${Uri.encodeComponent(sid)}/events',
        method: 'GET',
        extraHeaders: {'accept': 'text/event-stream', 'last-event-id': ?_cursor},
        abort: abort.future,
      );
      if (generation == _streamGeneration) _denied = null;
      _quietSoon();
      final parser = SseParser((frame) {
        if (generation != _streamGeneration) return;
        final at = RemoteCursor.parse(frame.id);
        if (at != null && _lastCursor != null && at.compareTo(_lastCursor!) <= 0) return;
        if (at != null) _lastCursor = at;
        if (frame.id != null && frame.id!.isNotEmpty) _cursor = frame.id;
        _wait = _minWait;
        _onFrame(frame);
      }, (ms) => _serverRetry = ms);
      final done = Completer<void>();
      sub = res.stream
          .transform(utf8.decoder)
          .listen(
            (chunk) {
              if (generation != _streamGeneration) return;
              parser.push(chunk);
              _quietSoon(true);
            },
            onError: (Object _) {
              if (!done.isCompleted) done.complete();
            },
            onDone: () {
              if (!done.isCompleted) done.complete();
            },
            cancelOnError: true,
          );
      await Future.any([done.future, abort.future]);
    } on RemoteProtocolError catch (err) {
      if (generation == _streamGeneration && !disposed) {
        _sayError(err);
        if (identical(_streamAbort, abort)) _streamAbort = null;
        _restored();
        return;
      }
    } on GatewayError catch (err) {
      if (generation == _streamGeneration && !disposed) {
        if (err.status == 404) {
          _lostSession();
          return;
        }
        if (err.status == 400 || err.status == 401 || err.status == 403) {
          // Said once. Asked for again when the host's headers are others, a request is taken,
          // the session is another, or at [reload].
          if (_denied == null) _sayError(err);
          _denied = err is _Refused ? err.sent : '';
        }
      }
    } catch (_) {
      // a dropped connection: reconnect below
    } finally {
      await sub?.cancel();
      if (identical(_streamAbort, abort)) _streamAbort = null;
      if (generation == _streamGeneration) _restored();
    }
    _scheduleReconnect(generation);
  }

  /// Drop the stream as a lost connection would (it reconnects after the backoff, resuming
  /// after its cursor). For a host that knows the network went away - and for tests.
  void dropStream() {
    if (disposed) return;
    _closeStream();
    _scheduleReconnect(_streamGeneration);
  }

  void _setSession(String? next) {
    if (next == _sessionId) return;
    _sessionId = next;
    changed();
    try {
      onSessionId?.call(next);
    } catch (_) {
      // the host's problem
    }
  }

  void _forgetSession() {
    _restored();
    _closeStream();
    _cursor = null;
    _lastCursor = null;
    _turn = null;
    _turnIds = [];
    _turnFinal = false;
    _setSession(null);
  }

  /// The stream answered 404: the server no longer knows the session, so nothing more of it will
  /// come. What was under way ends here - the answer as stopped, the runs that wait with no
  /// result, the words no turn took back to the person - and the next message starts a new session.
  void _lostSession() {
    final busy =
        state['status'] == 'running' || _turn != null || _waiting.isNotEmpty || _runs.isNotEmpty;
    final left = [for (final w in _waiting) w.text];
    final view = _view;
    _forgetSession();
    // (`onSessionId` may have reset the chat: nothing of the old one belongs to it then.)
    if (!busy || view != _view) return;
    final runs = [..._runs.values];
    _waiting = [];
    _runs.clear();
    _answering.clear();
    _fold(_event({'type': 'stopped'}));
    if (left.isNotEmpty) {
      _fold(UndeliveredAction([...list(state, 'undelivered').map((x) => '$x'), ...left]));
    }
    apply(const StatusAction('ready'));
    _sayError('the agent’s server no longer knows this conversation: the turn is lost');
    for (final done in runs) {
      if (!done.isCompleted) done.complete(null);
    }
  }

  // ── the methods ──

  @override
  Future<ChatRunResult?> run(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    Map<String, Object?>? context,
    bool byVoice = false,
  }) async {
    if (disposed) return null;
    _restored();
    if (state['status'] == 'running') return null;
    if (_refused != null) {
      _sayError(RemoteProtocolError(_refused!));
      return null;
    }
    if ((attachments != null && attachments.isNotEmpty) || (files != null && files.isNotEmpty)) {
      _sayError('this agent takes text only: attachments are not sent');
      return null;
    }
    final text = goal.trim().isNotEmpty ? goal : (label ?? '');
    if (text.trim().isEmpty) return null;
    final view = _view;
    final id = _newId();
    final shown = (label?.trim().isNotEmpty ?? false) ? label! : text;
    apply(const StatusAction('running'));
    apply(SubmittedAction(shown));
    _waiting.add(_Waiting(id, text));
    _sentHere.add(id);
    final ended = Completer<ChatRunResult?>();
    _runs[id] = ended;
    try {
      // What the person is looking at (the message's `context`; the gateway keeps only the keys
      // its operator allows). The turn is shown as under way while it is read.
      final got = pageContextFor(context);
      final pageCtx = got is Future ? await got : got;
      // Not before the caller has the word back.
      await Future<void>.value();
      // Another chat, or a stop (it gave the words back), meanwhile: nothing is sent.
      if (!disposed && view == _view && _waiting.any((w) => w.id == id)) {
        await _sendMessage(id, text, pageCtx);
      }
    } catch (err) {
      // No longer waiting here: the chat went, a turn took the words, or they were given back
      // already (Stop, a lost session).
      if (!_waiting.any((w) => w.id == id)) return ended.future;
      _runs.remove(id);
      _waiting = [
        for (final w in _waiting)
          if (w.id != id) w,
      ];
      _fold(_event({'type': 'stopped'}));
      apply(const StatusAction('ready'));
      apply(UndeliveredAction([...list(state, 'undelivered').map((x) => '$x'), text]));
      _sayError(err);
      return null;
    }
    return ended.future;
  }

  // The message's `thinking` (agent-protocol): the person's pick, nothing for 'auto'.
  Map<String, Object?> _thinkingField() {
    final level = thinkingState.runLevel();
    return level == null ? const {} : {'thinking': level};
  }

  Future<void> _sendMessage(String id, String text, Map<String, Object?>? context) async {
    final sid = _sessionId;
    final view = _view;
    final thinking = {..._thinkingField(), 'context': ?context};
    if (sid != null) {
      try {
        await _post('/sessions/${Uri.encodeComponent(sid)}/messages', {
          'text': text,
          'id': id,
          ...thinking,
        });
        return;
      } on GatewayError catch (err) {
        final gone = err.status == 404 || (err.status == 409 && err.code == 'session_ended');
        if (!gone || _sessionId != sid || view != _view) rethrow;
        _forgetSession();
      }
    }
    final made = await _post('/sessions', {'message': text, 'id': id, ...thinking});
    // [reset] / [loadChat] meanwhile: the new session is not the one in view.
    if (disposed || view != _view) return;
    final newSid = made is Map ? made['sessionId'] : null;
    if (newSid is! String) throw StateError('the agent’s server started no session');
    _closeStream();
    _cursor = null;
    _lastCursor = null;
    _wait = _minWait;
    _setSession(newSid);
    unawaited(_openStream());
  }

  @override
  bool send(String text, {Map<String, Object?>? context}) {
    final clean = text.trim();
    final sid = _sessionId;
    if (disposed || state['status'] != 'running' || clean.isEmpty || sid == null) return false;
    final id = _newId();
    _waiting.add(_Waiting(id, clean));
    _sentHere.add(id);
    _fold(_event({'type': 'message.queued', 'id': id, 'text': clean}));
    final path = '/sessions/${Uri.encodeComponent(sid)}/messages';
    // A turn that runs keeps its own; a message that becomes the next turn takes it.
    // A message into a running turn goes at once: the preview, never a request that waits.
    final got = pageContextFor(context, ask: false);
    final pageCtx = got is Future ? null : got;
    final body = {'text': clean, 'id': id, ..._thinkingField(), 'context': ?pageCtx};
    // INTO the running turn (as the local controller's `send` steers its run): the gateway takes
    // it at the turn's next boundary and names it on the stream (`messageId`). A turn that ends
    // first, or a gateway that only queues, makes it the next turn's - it waits here until a turn
    // takes it either way.
    _post(path, {...body, 'steer': true})
        .catchError((Object err) {
          // A gateway that takes no message into a running turn: an ordinary one, then.
          if (err is GatewayError && err.status == 400 && err.code == 'steer_not_allowed') {
            return _post(path, body);
          }
          throw err;
        })
        .then(
          (_) {},
          onError: (Object err) {
            // No longer waiting (taken by a turn, or handed back by Stop or a lost session).
            if (!_waiting.any((w) => w.id == id)) return;
            _waiting = [
              for (final w in _waiting)
                if (w.id != id) w,
            ];
            _fold(
              UndeliveredAction([
                ...list(state, 'undelivered').map((x) => '$x'),
                clean,
              ], keepQueued: true),
            );
            _sayError(err);
          },
        );
    return true;
  }

  @override
  void stop() {
    final sid = _sessionId;
    if (disposed || sid == null || state['status'] != 'running') return;
    final left = [for (final w in _waiting) w.text];
    _waiting = [];
    for (final id in _runs.keys.toList()) {
      if (!_turnIds.contains(id)) {
        final done = _runs.remove(id);
        if (done != null && !done.isCompleted) done.complete(null);
      }
    }
    if (left.isNotEmpty) {
      _fold(UndeliveredAction([...list(state, 'undelivered').map((x) => '$x'), ...left]));
    }
    if (_turn == null) {
      _fold(_event({'type': 'stopped'}));
      apply(const StatusAction('ready'));
    }
    _post('/sessions/${Uri.encodeComponent(sid)}/stop', const {}).catchError((Object err) {
      _sayError(err);
      return null;
    });
  }

  void _answer(String id, Json body) {
    final sid = _sessionId;
    if (disposed || sid == null || _answering.contains(id)) return;
    _answering.add(id);
    changed();
    _post(
      '/sessions/${Uri.encodeComponent(sid)}/answers/${Uri.encodeComponent(id)}',
      body,
    ).catchError((Object err) {
      // Answered already (another tab, a retry): the stream will say how.
      if (err is GatewayError && err.status == 409) return null;
      _answering.remove(id);
      changed();
      _sayError(err);
      return null;
    });
  }

  bool _pendingApproval(String id) =>
      objs(state, 'approvals').any((a) => a['id'] == id && a['status'] == 'pending');

  @override
  void approve(String id, {bool remember = false}) {
    // "Always allow" is not a server's: every call is decided on its own there.
    if (_pendingApproval(id)) _answer(id, {'approved': true});
  }

  @override
  void deny(String id, [String? reason]) {
    if (!_pendingApproval(id)) return;
    _answer(id, {
      'approved': false,
      if (reason != null && reason.isNotEmpty)
        'reason': reason.length > 2000 ? reason.substring(0, 2000) : reason,
    });
  }

  /// A question of the model (`ask_user`): its turn parked on a `tool` item with the question's
  /// id, answered with the person's answer as the tool's output.
  @override
  bool answerQuestion(String id, QuestionAnswer answer) {
    if (disposed || _sessionId == null || _answering.contains(id)) return false;
    if (!_pendingQuestionsOf(state).any((q) => q['id'] == id)) return false;
    _answer(id, {'output': answer.toJson()});
    return true;
  }

  /// The server's policy decides.
  @override
  void setApprovalMode(String mode) {}

  /// On the view alone, as [markHeard]: the server's agent is not told of it.
  @override
  bool setChatLanguage(String language, {String? sessionId}) {
    if (disposed || !AgentController.isChatLanguage(language)) return false;
    apply(ChatLanguageAction(language == 'app' ? null : language));
    return true;
  }

  /// On the view alone: the server's agent is not told how far was heard.
  @override
  void markHeard(String messageId, int? offset, {String? sessionId}) =>
      apply(HeardAction(messageId, offset));

  @override
  void reset() {
    if (disposed) return;
    _view += 1;
    for (final done in _runs.values) {
      if (!done.isCompleted) done.complete(null);
    }
    _runs.clear();
    _waiting = [];
    _answering.clear();
    _forgetSession();
    apply(const ResetAction());
    apply(const StatusAction('ready'));
  }

  /// Opens the stream again at once.
  @override
  void reload() {
    // Asked for by hand: a refusal is said again.
    _denied = null;
    _reopen();
  }

  /// Continue another session: its stream is read back from the start.
  @override
  void loadChat(String sessionId, {List<Json>? messages, Json? totalUsage}) {
    if (disposed) return;
    final next = sessionId.trim();
    if (next.isEmpty || next == _sessionId) return;
    reset();
    _held = state;
    _restoring = true;
    _setSession(next);
    notifyNow();
    unawaited(_openStream());
  }

  @override
  void sendUndelivered() {
    final texts = [for (final x in list(state, 'undelivered')) '$x'];
    if (disposed || texts.isEmpty || state['status'] == 'running') return;
    apply(const UndeliveredAction([], settle: true));
    unawaited(run(texts.join('\n\n')));
  }

  @override
  void dispose() {
    if (disposed) return;
    _quietTimer?.cancel();
    _maxTimer?.cancel();
    _holdTimer?.cancel();
    _closeStream();
    for (final done in _runs.values) {
      if (!done.isCompleted) done.complete(null);
    }
    _runs.clear();
    super.dispose();
    if (_ownsClient) _client.close();
  }
}
