// What keeps a 2026-07-28 connection's `subscriptions/listen` stream open (`mcp/listen.ts`): the
// stream is opened again when it ends while the connection is open - with a jittered backoff from
// 1 s to 60 s, at most 10 attempts in a row (a stream that stays up a minute resets the count) -
// and never after a final refusal (401 / 403 / 404 / 405, -32601, -32602). Once a stream is back
// the tool list is reported as changed: a change in the gap was announced to nobody.

import 'dart:async';
import 'dart:math' as math;

import '../abort.dart';
import 'transport.dart';

const mcpListenRetryBaseMs = 1000;
const mcpListenRetryMaxMs = 60000;
const mcpListenStableMs = 60000;
const mcpListenMaxAttempts = 10;

/// The delay before attempt [attempt] (1-based): the full exponential delay less up to half of
/// it, by [random] (`mcpListenRetryDelay`).
int mcpListenRetryDelay(int attempt, [double Function()? random]) {
  final exponent = math.max(0, attempt - 1);
  final full = math
      .min(mcpListenRetryMaxMs, mcpListenRetryBaseMs * math.pow(2, exponent))
      .toDouble();
  final drawn = (random ?? math.Random().nextDouble)();
  final share = drawn.isFinite ? math.min(1.0, math.max(0.0, drawn)) : 0.0;
  return (full - (full / 2) * share).round();
}

/// Why a failed attempt is not tried again, or null when it may be.
String? mcpListenFinalReason(Object? err) {
  if (err is McpUnauthorizedError) return 'the server refused the authorization';
  if (err is McpHttpError) {
    if (err.status == 401 || err.status == 403) return 'the server refused the authorization';
    if (err.status == 404 || err.status == 405) {
      return 'the server does not offer subscriptions/listen';
    }
  }
  if (err is McpRpcError) {
    if (err.code == -32601) return 'the server does not offer subscriptions/listen';
    if (err.code == -32602) return 'the server refused the request';
  }
  return null;
}

/// One server's listen stream, kept open.
class McpListenSupervisor {
  McpListenSupervisor({
    required this.server,
    required this.listen,
    required this.log,
    required this.onResubscribed,
    this.random,
  });

  final String server;
  final Future<McpListenSubscription> Function(AbortSignal signal) listen;
  final void Function(String level, String message) log;
  final void Function() onResubscribed;
  final double Function()? random;

  bool _started = false;
  bool _stopped = false;
  int _attempts = 0;
  Timer? _retry;
  Timer? _stable;
  AbortController? _inFlight;
  McpListenSubscription? _current;
  AbortController? _live;

  String _seconds(int ms) => '${(ms / 1000).toStringAsFixed(1)} s';

  void _again(String what) {
    if (_attempts >= mcpListenMaxAttempts) {
      log(
        'warn',
        '[mcp] $server: $what; gave up after $_attempts attempts in a row - tool list changes are not announced until the server is connected again (refreshServer still re-lists)',
      );
      return;
    }
    _attempts += 1;
    final delay = mcpListenRetryDelay(_attempts, random);
    log(
      'warn',
      '[mcp] $server: $what; listening again in ${_seconds(delay)} (attempt $_attempts of $mcpListenMaxAttempts)',
    );
    _retry = Timer(Duration(milliseconds: delay), () {
      _retry = null;
      unawaited(_open(true));
    });
  }

  void _ended(McpListenSubscription subscription, String cause) {
    if (_stopped || !identical(_current, subscription)) return;
    _current = null;
    _stable?.cancel();
    _stable = null;
    if (cause == 'local') return;
    _again(
      'the tool list change stream ended (${cause == 'graceful' ? 'closed by the server' : 'dropped'})',
    );
  }

  Future<void> _open(bool resubscribe) async {
    if (_stopped) return;
    final attempt = AbortController();
    _inFlight = attempt;
    McpListenSubscription subscription;
    try {
      subscription = await listen(attempt.signal);
    } catch (err) {
      if (identical(_inFlight, attempt)) _inFlight = null;
      if (_stopped) return;
      final last = mcpListenFinalReason(err);
      if (last != null) {
        log(
          'warn',
          '[mcp] $server: could not subscribe to tool list changes - ${errorMessage(err)}; not tried again: $last',
        );
        return;
      }
      _again('could not subscribe to tool list changes - ${errorMessage(err)}');
      return;
    }
    if (identical(_inFlight, attempt)) _inFlight = null;
    if (_stopped) return;
    if (subscription.honoredFilter['toolsListChanged'] != true) {
      log('info', '[mcp] $server: the server did not agree to announce tool list changes');
      attempt.abort();
      return;
    }
    _current = subscription;
    _live = attempt;
    _stable = Timer(const Duration(milliseconds: mcpListenStableMs), () {
      _stable = null;
      _attempts = 0;
    });
    unawaited(
      subscription.closed.then(
        (cause) => _ended(subscription, cause),
        onError: (Object _) => _ended(subscription, 'remote'),
      ),
    );
    if (resubscribe) {
      log(
        'info',
        '[mcp] $server: listening for tool list changes again (attempt $_attempts); the tool list is read again',
      );
      try {
        onResubscribed();
      } catch (err) {
        log('warn', '[mcp] $server: the tool list change callback failed - ${errorMessage(err)}');
      }
    }
  }

  /// Open the first stream. Completes once it was acknowledged, or the attempt failed.
  Future<void> start() async {
    if (_started || _stopped) return;
    _started = true;
    await _open(false);
  }

  /// For good: no retry, no log, nothing pending. Safe to call twice.
  void stop() {
    _stopped = true;
    _retry?.cancel();
    _retry = null;
    _stable?.cancel();
    _stable = null;
    _inFlight?.abort();
    _inFlight = null;
    _live?.abort();
    _live = null;
    _current = null;
  }
}
