// The MCP sign-in's answer on a desktop (Linux, Windows, macOS): RFC 8252's loopback redirect. The
// authorization page opens in the SYSTEM browser - no web view in the app - and the authorization
// server sends the person back to `http://127.0.0.1:<port>/callback`, a listener this app opened
// for that one answer:
//
// - bound to 127.0.0.1 only (a loopback IP literal, never `localhost`, never another interface), on
//   a port the system picks;
// - it takes ONE answer: a `GET` of exactly `/callback` whose `state` is the one of the request
//   this app opened; anything else (another method, another path, another or no state) is refused
//   with a 400 and the listener keeps waiting;
// - closed after that answer, or after the timeout, or when the flow is given up - a second answer
//   finds nothing listening;
// - it answers the browser with a small page that says the tab may be closed, and nothing else
//   (no script; the query is never echoed).

import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart' show visibleForTesting;

/// The path the authorization server sends the person back to.
const mcpLoopbackCallbackPath = '/callback';

/// The redirect URI that is REGISTERED (DCR, a client document): the loopback literal without a
/// port - the authorization server must take any port there (RFC 8252, section 7.3).
const mcpLoopbackRedirectUrl = 'http://127.0.0.1$mcpLoopbackCallbackPath';

const _donePage =
    '<!doctype html><meta charset="utf-8"><title>Signed in</title>'
    '<meta name="viewport" content="width=device-width,initial-scale=1">'
    '<body style="font:16px system-ui,sans-serif;margin:3em auto;max-width:28em;padding:0 1em">'
    '<p>The sign-in is done. You can close this tab and go back to the app.</p></body>';

/// One loopback listener for one sign-in (see the file's header).
class McpLoopbackRedirect {
  McpLoopbackRedirect._(this._server, this._timeout, this._onTaken) : port = _server.port;

  final HttpServer _server;
  final Duration _timeout;
  final Future<void> Function()? _onTaken;
  final _answer = Completer<Uri>();
  String? _state;
  Timer? _timer;
  bool _closed = false;
  // Taken at once, before any await: of two answers that arrive together, only one is.
  bool _taken = false;

  /// Open a listener on 127.0.0.1 and an ephemeral port. [address] is for tests of the guard: a
  /// non-loopback address is refused before anything is bound.
  ///
  /// [onTaken] is for tests of the one-answer guard: awaited right after an answer is taken and
  /// before it is answered, so a second request provably arrives while the first is in flight.
  static Future<McpLoopbackRedirect> bind({
    Duration timeout = const Duration(minutes: 5),
    InternetAddress? address,
    @visibleForTesting Future<void> Function()? onTaken,
  }) async {
    final at = address ?? InternetAddress.loopbackIPv4;
    if (!at.isLoopback || at.type != InternetAddressType.IPv4 || at.address != '127.0.0.1') {
      throw ArgumentError('the sign-in listener binds to 127.0.0.1 only');
    }
    final server = await HttpServer.bind(at, 0);
    final redirect = McpLoopbackRedirect._(server, timeout, onTaken);
    server.listen(redirect._handle, onError: (Object _) {});
    return redirect;
  }

  /// The port the system gave.
  final int port;

  /// The redirect URI of this sign-in: `http://127.0.0.1:<port>/callback`.
  Uri get redirectUri => Uri(scheme: 'http', host: '127.0.0.1', port: port, path: '/callback');

  /// The `state` of the authorization request this app opened: the only answer taken carries it.
  /// The timeout starts here.
  void expect(String state) {
    if (state.isEmpty) throw ArgumentError('a sign-in needs its state');
    _state = state;
    _timer ??= Timer(_timeout, () {
      if (!_answer.isCompleted) {
        _answer.completeError(TimeoutException('the sign-in was not finished in time', _timeout));
      }
      unawaited(close());
    });
  }

  /// The address the browser was sent back to (with its `code`, `state`, `iss`).
  Future<Uri> get answer => _answer.future;

  Future<void> _handle(HttpRequest req) async {
    final res = req.response;
    final expected = _state;
    final ok =
        !_closed &&
        !_taken &&
        expected != null &&
        req.method == 'GET' &&
        req.uri.path == mcpLoopbackCallbackPath &&
        req.uri.queryParametersAll['state']?.length == 1 &&
        req.uri.queryParameters['state'] == expected;
    if (!ok) {
      res.statusCode = HttpStatus.badRequest;
      res.headers.contentType = ContentType.text;
      res.write('Not a sign-in this app is waiting for.');
      await res.close().catchError((Object _) {});
      return;
    }
    _taken = true;
    await _onTaken?.call();
    res.statusCode = HttpStatus.ok;
    res.headers.contentType = ContentType.html;
    res.headers.set('cache-control', 'no-store');
    res.headers.set('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'");
    res.write(_donePage);
    await res.close().catchError((Object _) {});
    _answer.complete(
      Uri(scheme: 'http', host: '127.0.0.1', port: port, path: req.uri.path, query: req.uri.query),
    );
    await close();
  }

  /// Stop listening (a second answer finds nothing). The answer, if none came, fails.
  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    _timer?.cancel();
    if (!_answer.isCompleted) {
      _answer.completeError(StateError('the sign-in was given up'));
    }
    // A pending `answer` that nobody awaits must not be an unhandled error.
    unawaited(_answer.future.then<void>((_) {}, onError: (Object _) {}));
    await _server.close(force: true);
  }
}
