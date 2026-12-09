// The deprecated HTTP+SSE transport (2024-11-05): a dropped stream, opened again - the port of
// the TypeScript cores' `mcp/sse-reconnect.ts` (the same names, rules and sentences).
//
// On that transport the GET stream IS the session: a stream that drops takes the session with
// it, and a new stream is a NEW session - so "reconnecting" is a new connection: the handshake
// again (`initialize`) and the tools listed again. This file keeps the schedule and the state;
// the connector does the connecting.
//
// - The schedule is Streamable HTTP's (`reconnection`): attempt n (0, 1, ...) waits
//   `initialReconnectionDelay * reconnectionDelayGrowFactor^n`, at most `maxReconnectionDelay`;
//   after `maxRetries` failed attempts the server is given up on ("down") until the host connects
//   it again. A reconnection that succeeds starts the count afresh at the next drop.
// - A call in flight when the stream dropped is NOT sent again (`dropped`).
// - A call made while reconnecting waits for it, at most `waitMs` (the connect deadline), then
//   fails with `reconnecting`; once the attempts are spent, with `down`.
// - Logs: a `warn` for the drop and each failed attempt, an `info` when back, an `error` when
//   given up on. Nothing after `stop()`.

import 'dart:async';
import 'dart:math' as math;

import '../abort.dart';

/// The backoff of a dropped stream: the names and meaning of Streamable HTTP's `reconnection`.
class McpReconnectionOptions {
  const McpReconnectionOptions({
    this.initialReconnectionDelay,
    this.maxReconnectionDelay,
    this.reconnectionDelayGrowFactor,
    this.maxRetries,
  });

  /// The wait before the first attempt, in ms (default 1000).
  final num? initialReconnectionDelay;

  /// The longest wait between two attempts, in ms (default 30 000).
  final num? maxReconnectionDelay;

  /// Each wait is the one before times this (default 1.5).
  final num? reconnectionDelayGrowFactor;

  /// Failed attempts in a row before the server is given up on (default 5; 0: none is made).
  final num? maxRetries;
}

/// The options a connection uses (every field set).
class McpSseReconnection {
  const McpSseReconnection({
    required this.initialReconnectionDelay,
    required this.maxReconnectionDelay,
    required this.reconnectionDelayGrowFactor,
    required this.maxRetries,
  });
  final num initialReconnectionDelay;
  final num maxReconnectionDelay;
  final num reconnectionDelayGrowFactor;
  final int maxRetries;
}

/// The defaults: the ones the connectors give Streamable HTTP's GET stream.
const mcpSseReconnectionDefaults = McpSseReconnection(
  initialReconnectionDelay: 1000,
  maxReconnectionDelay: 30000,
  reconnectionDelayGrowFactor: 1.5,
  maxRetries: 5,
);

/// [given] over the defaults, field by field; a field that is not a usable number (finite, not
/// negative; the grow factor at least 1, the retries whole) keeps its default.
McpSseReconnection mcpSseReconnectionOf([McpReconnectionOptions? given]) {
  num pick(num? value, num fallback, bool Function(num v) ok) =>
      value != null && value.isFinite && value >= 0 && ok(value) ? value : fallback;
  const d = mcpSseReconnectionDefaults;
  return McpSseReconnection(
    initialReconnectionDelay: pick(
      given?.initialReconnectionDelay,
      d.initialReconnectionDelay,
      (_) => true,
    ),
    maxReconnectionDelay: pick(given?.maxReconnectionDelay, d.maxReconnectionDelay, (_) => true),
    reconnectionDelayGrowFactor: pick(
      given?.reconnectionDelayGrowFactor,
      d.reconnectionDelayGrowFactor,
      (v) => v >= 1,
    ),
    maxRetries: pick(given?.maxRetries, d.maxRetries, (v) => v == v.roundToDouble()).toInt(),
  );
}

/// The wait before attempt [attempt] (0, 1, ...).
int mcpSseReconnectDelay(McpSseReconnection options, int attempt) => math
    .min(
      options.initialReconnectionDelay *
          math.pow(options.reconnectionDelayGrowFactor, math.max(0, attempt)),
      options.maxReconnectionDelay,
    )
    .round();

/// Why a call to a server over HTTP+SSE failed without a result: `dropped` (in flight when the
/// stream dropped; not sent again), `reconnecting` (did not come back within the wait), `down`
/// (the attempts were spent).
String mcpSseUnavailableMessage(
  String server,
  String reason, {
  String? tool,
  int? waitMs,
  int? attempts,
}) => switch (reason) {
  'dropped' =>
    'MCP server "$server": the HTTP+SSE stream dropped while ${tool != null ? '"$tool"' : 'the call'} was in flight; the call was not sent again (a tool call may not be safe to repeat), and whether the server ran it is unknown',
  'reconnecting' =>
    'MCP server "$server" is reconnecting (its HTTP+SSE stream dropped) and did not come back within ${waitMs ?? 0} ms; the call was not sent',
  _ =>
    'MCP server "$server" is down: its HTTP+SSE stream dropped and ${attempts ?? 0} reconnection attempt(s) failed; the call was not sent - connect the server again',
};

/// A call to a server over HTTP+SSE that failed for its stream.
class McpSseUnavailableError implements Exception {
  McpSseUnavailableError(this.server, this.reason, {String? tool, int? waitMs, int? attempts})
    : message = mcpSseUnavailableMessage(
        server,
        reason,
        tool: tool,
        waitMs: waitMs,
        attempts: attempts,
      );
  final String server;

  /// `dropped` | `reconnecting` | `down`.
  final String reason;
  final String message;
  String get name => 'McpSseUnavailableError';
  @override
  String toString() => message;
}

/// One server's reconnection (`createMcpSseReconnector`).
class McpSseReconnector {
  McpSseReconnector({
    required this.server,
    required this.options,
    required this.reconnect,
    required this.log,
    Object Function(int ms, void Function() fire)? timer,
  }) : _timer = timer ?? _defaultTimer;

  final String server;
  final McpSseReconnection options;

  /// One attempt: a new stream, the handshake and the listing, the connection switched to it.
  final Future<void> Function() reconnect;
  final void Function(String level, String message) log;

  // A timer is anything with a `cancel()` (a `Timer`, or a test's).
  final Object Function(int ms, void Function() fire) _timer;
  static Object _defaultTimer(int ms, void Function() fire) =>
      Timer(Duration(milliseconds: ms), fire);

  String _state = 'connected';
  int _drops = 0;
  int _attempts = 0;
  Object? _pending;
  final _waiters = <void Function()>{};

  /// `connected` | `reconnecting` | `down` | `closed`.
  String get state => _state;

  /// How many times the stream dropped: a call that saw this change while in flight was cut.
  int get drops => _drops;

  static void _cancel(Object? t) => (t as dynamic)?.cancel();

  void _settle(String next) {
    _state = next;
    for (final wake in [..._waiters]) {
      wake();
    }
  }

  void _schedule() {
    if (_attempts >= options.maxRetries) {
      log(
        'error',
        '[mcp] $server: gave up reconnecting the HTTP+SSE stream after $_attempts attempt(s) - the server is down; connect it again',
      );
      _settle('down');
      return;
    }
    final delay = mcpSseReconnectDelay(options, _attempts);
    _pending = _timer(delay, () {
      _pending = null;
      unawaited(_attempt(delay));
    });
  }

  Future<void> _attempt(int waited) async {
    if (_state != 'reconnecting') return;
    _attempts += 1;
    try {
      await reconnect();
    } catch (err) {
      if (_state != 'reconnecting') return;
      final more = _attempts < options.maxRetries;
      final next = more ? mcpSseReconnectDelay(options, _attempts) : 0;
      log(
        'warn',
        '[mcp] $server: reconnection attempt $_attempts of ${options.maxRetries} failed - ${err is McpSseUnavailableError ? err.message : '$err'}${more ? '; the next in $next ms' : ''}',
      );
      _schedule();
      return;
    }
    if (_state != 'reconnecting') return;
    log(
      'info',
      '[mcp] $server: reconnected over HTTP+SSE (a new session, after $_attempts attempt(s) and $waited ms of the last wait)',
    );
    _attempts = 0;
    _settle('connected');
  }

  /// The stream dropped ([why]): reconnect. Ignored unless connected. True when it started.
  bool dropped(String why) {
    if (_state != 'connected') return false;
    _drops += 1;
    _attempts = 0;
    _state = 'reconnecting';
    log(
      'warn',
      '[mcp] $server: the HTTP+SSE stream dropped ($why); calls in flight fail, ${options.maxRetries > 0 ? 'reconnecting in ${mcpSseReconnectDelay(options, 0)} ms (at most ${options.maxRetries} attempt(s))' : 'no reconnection is tried (maxRetries: 0)'}',
    );
    _schedule();
    return true;
  }

  /// Completes when a call may be sent: at once while connected (and after [stop]); while
  /// reconnecting, once it is back - at most [waitMs], or until [signal] gives up. Throws
  /// [McpSseUnavailableError].
  Future<void> ready(int waitMs, [AbortSignal? signal]) {
    if (_state == 'connected' || _state == 'closed') return Future.value();
    if (_state == 'down') {
      return Future.error(McpSseUnavailableError(server, 'down', attempts: _attempts));
    }
    if (signal != null && signal.aborted) return Future.error(signal.reason ?? AbortError());
    final done = Completer<void>();
    Object? wait;
    void Function()? unlisten;
    late void Function() wake;
    void finish() {
      _waiters.remove(wake);
      _cancel(wait);
      unlisten?.call();
    }

    wake = () {
      finish();
      if (done.isCompleted) return;
      if (_state == 'down') {
        done.completeError(McpSseUnavailableError(server, 'down', attempts: _attempts));
      } else {
        done.complete();
      }
    };
    _waiters.add(wake);
    if (signal != null) {
      unlisten = signal.addListener(() {
        finish();
        if (!done.isCompleted) done.completeError(signal.reason ?? AbortError());
      });
    }
    wait = _timer(math.max(0, waitMs), () {
      wait = null;
      finish();
      if (!done.isCompleted) {
        done.completeError(McpSseUnavailableError(server, 'reconnecting', waitMs: waitMs));
      }
    });
    return done.future;
  }

  /// For good: no attempt, no log. Safe to call twice.
  void stop() {
    _cancel(_pending);
    _pending = null;
    if (_state != 'closed') _settle('closed');
  }
}
