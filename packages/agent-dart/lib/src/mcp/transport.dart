// The MCP client's wire: JSON-RPC over Streamable HTTP in both revisions the TypeScript cores
// speak - the 2025 revisions (the `initialize` handshake, `Mcp-Session-Id`, the GET stream for
// a server's notices) and 2026-07-28 (`server/discover`, no session, every request carrying its
// version, client info and capabilities in `_meta` and the `Mcp-Method` / `Mcp-Name` headers, a
// `subscriptions/listen` stream for notices). The TypeScript cores use the MCP SDK's client for
// this; there the SDK's transport sets the same headers and bodies (the test servers' wire tests
// pin them), here they are written out.
//
// Bounds the SDK does not have: every message the server sends - a JSON body or one Server-Sent
// Event - is read up to [McpTransport.maxMessageBytes] and refused past it, and every request has
// a deadline ([McpTransport.requestTimeoutMs], the SDK's 60 s default).

import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:http/http.dart' as http;

import '../abort.dart';
import 'shared.dart';
import 'sse_reconnect.dart';

/// The SDK's request deadline (`DEFAULT_REQUEST_TIMEOUT_MSEC`).
const mcpDefaultRequestTimeoutMs = 60000;

/// The most one message from a server may take, in bytes (a JSON body, or one event's data).
const mcpMaxMessageBytes = 16 * 1024 * 1024;

/// 2026-07-28: how long a `subscriptions/listen` stream may take to be acknowledged.
const mcpListenAckTimeoutMs = 10000;

/// The server answered a request with a JSON-RPC error.
class McpRpcError implements Exception {
  McpRpcError(this.code, this.message, [this.data]);
  final int code;
  final String message;
  final Object? data;
  @override
  String toString() => 'MCP error $code: $message';
}

/// The server answered with an HTTP status the request could not go on with.
class McpHttpError implements Exception {
  McpHttpError(this.status, this.message);
  final int status;
  final String message;
  @override
  String toString() => message;
}

/// The server demands an authorization the connection does not hold (a 401 that the OAuth
/// provider could not answer without a person). The TypeScript `UnauthorizedError`.
class McpUnauthorizedError implements Exception {
  McpUnauthorizedError([this.message = 'Unauthorized']);
  final String message;
  String get name => 'UnauthorizedError';
  @override
  String toString() => message;
}

/// A 403 `insufficient_scope` in the middle of a connection: the call fails with the scope the
/// server asked for, and the host decides (the TypeScript cores' `onInsufficientScope: 'throw'`
/// for a provider with a human step - never a new authorization from inside a tool call).
class McpInsufficientScopeError implements Exception {
  McpInsufficientScopeError(this.scope);
  final String? scope;
  @override
  String toString() =>
      'The MCP server needs a wider authorization${scope != null ? ' (scope "$scope")' : ''}; '
      'the call was not sent again';
}

/// A message from the server was larger than [mcpMaxMessageBytes].
class McpMessageTooLargeError implements Exception {
  McpMessageTooLargeError(this.limit);
  final int limit;
  @override
  String toString() => 'the MCP server sent a message larger than $limit bytes; refused';
}

/// A 2026-07-28 `input_required` result reached a caller that does not answer one.
class McpInputRequiredError implements Exception {
  McpInputRequiredError(this.result);
  final Map<String, Object?> result;
  @override
  String toString() => 'the MCP server answered input_required';
}

/// A Bearer challenge (`WWW-Authenticate`): what discovery and a wider scope start from.
class McpAuthChallenge {
  const McpAuthChallenge({this.resourceMetadata, this.scope, this.error});
  final String? resourceMetadata;
  final String? scope;
  final String? error;

  static McpAuthChallenge? parse(String? header) {
    if (header == null || !RegExp(r'^\s*bearer\b', caseSensitive: false).hasMatch(header)) {
      return null;
    }
    String? param(String name) {
      final m = RegExp(
        '\\b$name\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^\\s,]+))',
        caseSensitive: false,
      ).firstMatch(header);
      return m == null ? null : (m.group(1) ?? m.group(2));
    }

    return McpAuthChallenge(
      resourceMetadata: param('resource_metadata'),
      scope: param('scope'),
      error: param('error'),
    );
  }
}

/// What the transport asks of an authorization: the token to send, and what to do with a 401.
abstract class McpTransportAuth {
  /// The access token to send, or null for none.
  Future<String?> accessToken();

  /// A 401 arrived: renew (a refresh) and answer true to send the request again once, or answer
  /// false - the request then fails with [McpUnauthorizedError]. [refused] is the access token
  /// the request carried (`''`: none): when the stored one is another by now, nothing needs to be
  /// renewed.
  Future<bool> unauthorized(McpAuthChallenge? challenge, {String? refused});
}

/// One Server-Sent Event.
class _Event {
  _Event(this.event, this.data, this.id, this.retry);
  final String? event;
  final String data;
  final String? id;
  final int? retry;
}

/// [bytes] as they are, refused once more than [max] of them came with no line end: the line
/// splitter holds a line until it ends, so the bound has to count before it.
Stream<List<int>> _boundedLines(Stream<List<int>> bytes, int max) {
  // A line is its data plus the field name (and, the first one, a byte order mark).
  final limit = max + 16;
  var length = 0;
  return bytes.map((chunk) {
    for (final b in chunk) {
      if (b == 0x0a || b == 0x0d) {
        length = 0;
      } else if (++length > limit) {
        throw McpMessageTooLargeError(max);
      }
    }
    return chunk;
  });
}

/// Server-Sent Events read from bytes, each event's data (and each line) at most [max] bytes.
Stream<_Event> _readEvents(Stream<List<int>> bytes, int max) async* {
  String? event;
  String? id;
  int? retry;
  final data = <String>[];
  var size = 0;
  final lines = _boundedLines(bytes, max).transform(utf8.decoder).transform(const LineSplitter());
  await for (final line in lines) {
    if (line.isEmpty) {
      if (data.isNotEmpty) yield _Event(event, data.join('\n'), id, retry);
      event = null;
      retry = null;
      data.clear();
      size = 0;
      continue;
    }
    if (line.startsWith(':')) continue;
    final colon = line.indexOf(':');
    final field = colon < 0 ? line : line.substring(0, colon);
    var value = colon < 0 ? '' : line.substring(colon + 1);
    if (value.startsWith(' ')) value = value.substring(1);
    switch (field) {
      case 'event':
        event = value;
      case 'data':
        size += value.length + 1;
        // A UTF-16 length under-counts bytes by at most 3x: the exact bound is checked on the
        // joined text below, this one stops a runaway event early.
        if (size > max) throw McpMessageTooLargeError(max);
        data.add(value);
      case 'id':
        id = value;
      case 'retry':
        retry = int.tryParse(value);
    }
  }
  if (data.isNotEmpty) yield _Event(event, data.join('\n'), id, retry);
}

/// A body read whole, at most [max] bytes.
Future<String> _readBounded(Stream<List<int>> bytes, int max) async {
  final out = BytesBuilderLite();
  await for (final chunk in bytes) {
    out.add(chunk);
    if (out.length > max) throw McpMessageTooLargeError(max);
  }
  return utf8.decode(out.takeBytes(), allowMalformed: true);
}

/// A tiny growable byte buffer (dart:typed_data's BytesBuilder without the import churn).
class BytesBuilderLite {
  final List<int> _bytes = [];
  int get length => _bytes.length;
  void add(List<int> chunk) => _bytes.addAll(chunk);
  List<int> takeBytes() => List<int>.of(_bytes);
}

Object? _decode(String text) {
  try {
    return jsonDecode(text);
  } catch (_) {
    throw const FormatException('the MCP server sent a message that is not JSON');
  }
}

/// A server notice: its method and params.
typedef McpNotificationHandler = void Function(String method, Map<String, Object?> params);

/// A server's request to the client (`elicitation/create`, `ping`): answer its result, or throw
/// an [McpRpcError] to answer an error.
typedef McpServerRequestHandler =
    Future<Map<String, Object?>> Function(String method, Map<String, Object?> params);

/// The result of the handshake.
class McpHandshake {
  const McpHandshake({
    required this.era,
    required this.version,
    required this.capabilities,
    this.instructions,
    this.serverInfo,
  });
  final String era;
  final String version;
  final Map<String, Object?> capabilities;
  final String? instructions;
  final Map<String, Object?>? serverInfo;
}

/// A `subscriptions/listen` stream (2026-07-28) once acknowledged.
class McpListenSubscription {
  McpListenSubscription(this.honoredFilter, this.closed);

  /// The filter the server agreed to (its acknowledgement).
  final Map<String, Object?> honoredFilter;

  /// How the stream ended: `local` (this side), `graceful` (the server's result), `remote`.
  final Future<String> closed;
}

/// One connection's wire. Not public API: `connectMcpHttp` drives it.
class McpTransport {
  McpTransport({
    required this.url,
    required this.client,
    this.headers = const {},
    this.auth,
    this.clientInfo = const {'name': 'agent-dart', 'version': '0.0.0'},
    this.capabilities = const {},
    this.requestTimeoutMs = mcpDefaultRequestTimeoutMs,
    this.maxMessageBytes = mcpMaxMessageBytes,
    this.log,
    this.sse = false,
    this.reconnection = mcpSseReconnectionDefaults,
  });

  final Uri url;
  final http.Client client;
  final Map<String, String> headers;
  final McpTransportAuth? auth;
  final Map<String, Object?> clientInfo;
  final Map<String, Object?> capabilities;
  final int requestTimeoutMs;
  final int maxMessageBytes;
  final void Function(String level, String message)? log;

  /// The deprecated HTTP+SSE transport (2024-11-05): [url] is the GET stream, whose `endpoint`
  /// event names where to POST (the same origin only); every answer and notice arrives on that
  /// stream. The 2025 revisions only.
  final bool sse;

  /// The backoff of the 2025 GET stream (the SDK's `reconnectionOptions`); for [sse] the
  /// connector's (`sse_reconnect.dart`), not this transport's.
  final McpSseReconnection reconnection;

  /// HTTP+SSE: the stream dropped after the session was up (its reason). Called BEFORE the
  /// requests waiting on it fail, so the connector counts the drop first. Not after [close].
  void Function(String why)? onSseDropped;

  McpNotificationHandler? onNotification;
  McpServerRequestHandler? onRequest;

  /// 'legacy' | 'modern', once connected.
  String era = 'legacy';

  /// The negotiated revision ('' before the handshake).
  String version = '';
  String? sessionId;
  bool _initialized = false;
  bool _closed = false;
  var _nextId = 0;
  final _open = <AbortController>{};

  // ── the handshake ──

  /// Connect with [mode] (`legacy` / `auto` / `modern`). [onProbeBlocked] is told when the
  /// version probe did not reach the server (a network failure): an `auto` connection then
  /// speaks the 2025 revisions, as the TypeScript cores' SDK does.
  Future<McpHandshake> connect(String mode, {void Function()? onProbeBlocked}) async {
    if (sse) {
      if (mode != 'legacy') {
        throw ArgumentError('the HTTP+SSE transport speaks the 2025 revisions only');
      }
      await _openSse();
    }
    if (mode != 'legacy') {
      Map<String, Object?>? discovered;
      Object? refusal;
      try {
        era = 'modern';
        version = mcpModernProtocolVersion;
        discovered = await request('server/discover', null, timeoutMs: requestTimeoutMs);
      } on McpUnauthorizedError {
        rethrow;
      } on McpInsufficientScopeError {
        rethrow;
      } on McpMessageTooLargeError {
        rethrow;
      } on McpHttpError catch (e) {
        refusal = e;
      } on McpRpcError catch (e) {
        refusal = e;
      } on FormatException catch (e) {
        refusal = e;
      } catch (e) {
        if (e is AbortError || e is TimeoutError) rethrow;
        refusal = e;
        onProbeBlocked?.call();
      }
      final versions = discovered?['supportedVersions'];
      if (discovered != null && versions is List && versions.contains(mcpModernProtocolVersion)) {
        final meta = discovered['_meta'];
        return McpHandshake(
          era: 'modern',
          version: mcpModernProtocolVersion,
          capabilities: _object(discovered['capabilities']),
          instructions: discovered['instructions'] is String
              ? discovered['instructions'] as String
              : null,
          serverInfo: meta is Map
              ? _objectOrNull(meta['io.modelcontextprotocol/serverInfo'])
              : null,
        );
      }
      if (mode == 'modern') {
        era = 'legacy';
        version = '';
        throw StateError(
          'The server did not offer protocol $mcpModernProtocolVersion'
          '${refusal != null ? ' ($refusal)' : ''} - $mcpModernRefusedHint',
        );
      }
      log?.call('info', 'version probe (server/discover) - ${refusal ?? 'not offered'}');
    }
    era = 'legacy';
    version = '';
    final init = await request('initialize', {
      'protocolVersion': mcpLegacyProtocolVersion,
      'capabilities': capabilities,
      'clientInfo': clientInfo,
    });
    final v = init['protocolVersion'];
    if (v is! String || !mcpLegacyProtocolVersions.contains(v)) {
      throw StateError('Server\'s protocol version is not supported: $v');
    }
    version = v;
    _initialized = true;
    await notify('notifications/initialized');
    return McpHandshake(
      era: 'legacy',
      version: v,
      capabilities: _object(init['capabilities']),
      instructions: init['instructions'] is String ? init['instructions'] as String : null,
      serverInfo: _objectOrNull(init['serverInfo']),
    );
  }

  // ── requests ──

  Map<String, Object?> _withMeta(Map<String, Object?>? params) {
    if (era != 'modern') return params ?? const {};
    final meta = {
      ...?_objectOrNull(params?['_meta']),
      'io.modelcontextprotocol/protocolVersion': mcpModernProtocolVersion,
      'io.modelcontextprotocol/clientInfo': clientInfo,
      'io.modelcontextprotocol/clientCapabilities': capabilities,
    };
    return {...?params, '_meta': meta};
  }

  /// Send a request and answer its result. A JSON-RPC error throws [McpRpcError]; an
  /// `input_required` result throws [McpInputRequiredError] unless [allowInputRequired].
  Future<Map<String, Object?>> request(
    String method,
    Map<String, Object?>? params, {
    AbortSignal? signal,
    int? timeoutMs,
    bool allowInputRequired = false,
  }) async {
    if (_closed) throw StateError('the MCP connection is closed');
    final id = method == 'server/discover' ? 'server-discover-probe-${_nextId++}' : _nextId++;
    final body = <String, Object?>{
      'jsonrpc': '2.0',
      'id': id,
      'method': method,
      if (era == 'modern' || params != null) 'params': _withMeta(params),
    };
    final deadline = timeoutMs ?? requestTimeoutMs;
    final local = AbortController();
    _open.add(local);
    final timer = Timer(
      Duration(milliseconds: deadline),
      () => local.abort(TimeoutError('MCP request "$method" timed out after $deadline ms')),
    );
    final linked = AbortSignal.any([signal, local.signal]);
    try {
      final result = await _post(body, method, params, linked, expectId: id);
      if (result == null) throw StateError('the MCP server sent no response to "$method"');
      if (result['resultType'] == 'input_required' && !allowInputRequired) {
        throw McpInputRequiredError(result);
      }
      return result;
    } catch (e) {
      // Given up on our side: a 2025 server is told (`notifications/cancelled`).
      if (linked.aborted && era == 'legacy' && _initialized && method != 'initialize') {
        unawaited(
          notify('notifications/cancelled', {
            'requestId': id,
            'reason': '${linked.reason ?? 'aborted'}',
          }).catchError((_) {}),
        );
      }
      if (linked.aborted) throw linked.reason ?? AbortError();
      rethrow;
    } finally {
      timer.cancel();
      _open.remove(local);
    }
  }

  /// Send a notification.
  Future<void> notify(String method, [Map<String, Object?>? params]) async {
    final body = <String, Object?>{
      'jsonrpc': '2.0',
      'method': method,
      if (era == 'modern' || params != null) 'params': _withMeta(params),
    };
    final local = AbortController();
    _open.add(local);
    final timer = Timer(Duration(milliseconds: requestTimeoutMs), local.abort);
    try {
      await _post(body, method, params, local.signal);
    } finally {
      timer.cancel();
      _open.remove(local);
    }
  }

  Map<String, String> _headersFor(String method, Map<String, Object?>? params, String? token) {
    final name = switch (method) {
      'tools/call' || 'prompts/get' => params?['name'],
      'resources/read' => params?['uri'],
      _ => null,
    };
    return {
      ...headers,
      'accept': 'application/json, text/event-stream',
      'content-type': 'application/json',
      if (era == 'modern') 'mcp-method': method,
      if (era == 'modern' && name is String) 'mcp-name': name,
      if (version.isNotEmpty) 'mcp-protocol-version': version,
      if (sessionId != null && era == 'legacy') 'mcp-session-id': sessionId!,
      if (token != null) 'authorization': 'Bearer $token',
    };
  }

  Future<http.StreamedResponse> _send(
    String verb,
    Map<String, String> h,
    String? body,
    AbortSignal signal, {
    Uri? target,
  }) async {
    signal.throwIfAborted();
    final req = http.AbortableRequest(verb, target ?? url, abortTrigger: signal.whenAborted)
      ..headers.addAll(h)
      ..followRedirects = false;
    if (body != null) req.body = body;
    try {
      return await client.send(req);
    } on http.RequestAbortedException {
      throw signal.reason ?? AbortError();
    } catch (e) {
      if (signal.aborted) throw signal.reason ?? AbortError();
      rethrow;
    }
  }

  /// POST [message]; for a request, read until the response with [expectId] and answer its
  /// result. A 401 is answered once through [auth].
  Future<Map<String, Object?>?> _post(
    Map<String, Object?> message,
    String method,
    Map<String, Object?>? params,
    AbortSignal signal, {
    Object? expectId,
  }) async {
    final encoded = jsonEncode(message);
    if (sse) return _postSse(encoded, signal, expectId: expectId);
    for (var attempt = 0; ; attempt++) {
      final token = await auth?.accessToken();
      final res = await _send('POST', _headersFor(method, params, token), encoded, signal);
      if (res.statusCode == 401) {
        final challenge = McpAuthChallenge.parse(res.headers['www-authenticate']);
        await _drain(res);
        if (attempt == 0 &&
            auth != null &&
            await auth!.unauthorized(challenge, refused: token ?? '')) {
          continue;
        }
        throw McpUnauthorizedError(
          'the MCP server requires an authorization${auth == null ? '' : ' - a person must sign in'}',
        );
      }
      if (res.statusCode == 403) {
        final challenge = McpAuthChallenge.parse(res.headers['www-authenticate']);
        if (challenge?.error == 'insufficient_scope') {
          await _drain(res);
          throw McpInsufficientScopeError(challenge!.scope);
        }
      }
      final sid = res.headers['mcp-session-id'];
      if (method == 'initialize' && sid != null && sid.isNotEmpty) sessionId = sid;
      if (res.statusCode == 202 || res.statusCode == 204) {
        await _drain(res);
        return null;
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        final text = await _readBounded(res.stream, 64 * 1024).catchError((_) => '');
        final rpc = _objectOrNull(_tryDecode(text));
        final err = _objectOrNull(rpc?['error']);
        if (err != null && err['code'] is int) {
          throw McpRpcError(err['code'] as int, '${err['message'] ?? ''}', err['data']);
        }
        if (res.statusCode == 404 && sessionId != null) {
          throw McpHttpError(404, 'the MCP session expired (HTTP 404)');
        }
        throw McpHttpError(
          res.statusCode,
          'HTTP ${res.statusCode}${text.isNotEmpty ? ': ${text.length > 300 ? text.substring(0, 300) : text}' : ''}',
        );
      }
      final type = res.headers['content-type'] ?? '';
      if (type.contains('text/event-stream')) {
        Map<String, Object?>? found;
        await for (final ev in _readEvents(res.stream, maxMessageBytes)) {
          if (utf8.encode(ev.data).length > maxMessageBytes) {
            throw McpMessageTooLargeError(maxMessageBytes);
          }
          final answer = await _dispatch(_decode(ev.data), expectId);
          if (answer != null) {
            found = answer;
            break;
          }
        }
        if (found == null && expectId != null) {
          throw StateError('the MCP server closed the stream before answering "$method"');
        }
        return found == null ? null : _resultOf(found);
      }
      final text = await _readBounded(res.stream, maxMessageBytes);
      if (text.trim().isEmpty) return null;
      final answer = await _dispatch(_decode(text), expectId);
      if (answer == null && expectId != null) {
        throw StateError('the MCP server sent no response to "$method"');
      }
      return answer == null ? null : _resultOf(answer);
    }
  }

  Map<String, Object?> _resultOf(Map<String, Object?> response) {
    final err = _objectOrNull(response['error']);
    if (err != null) {
      throw McpRpcError(
        err['code'] is int ? err['code'] as int : -32603,
        '${err['message'] ?? ''}',
        err['data'],
      );
    }
    return _object(response['result']);
  }

  /// One message or a batch: notices and the server's requests handled, the response with
  /// [expectId] answered.
  Future<Map<String, Object?>?> _dispatch(Object? decoded, Object? expectId) async {
    final messages = decoded is List ? decoded : [decoded];
    Map<String, Object?>? answer;
    for (final m in messages) {
      final msg = _objectOrNull(m);
      if (msg == null) continue;
      final method = msg['method'];
      final id = msg['id'];
      if (method is String && id != null) {
        unawaited(_answerServer(id, method, _object(msg['params'])));
      } else if (method is String) {
        try {
          onNotification?.call(method, _object(msg['params']));
        } catch (e) {
          log?.call('warn', 'a notice handler failed - $e');
        }
      } else if (id != null && expectId != null && '$id' == '$expectId') {
        answer = msg;
      }
    }
    return answer;
  }

  Future<void> _answerServer(Object id, String method, Map<String, Object?> params) async {
    Map<String, Object?> reply;
    try {
      final handler = onRequest;
      if (method == 'ping') {
        reply = {'jsonrpc': '2.0', 'id': id, 'result': <String, Object?>{}};
      } else if (handler == null) {
        throw McpRpcError(-32601, 'Method not found: $method');
      } else {
        reply = {'jsonrpc': '2.0', 'id': id, 'result': await handler(method, params)};
      }
    } on McpRpcError catch (e) {
      reply = {
        'jsonrpc': '2.0',
        'id': id,
        'error': {'code': e.code, 'message': e.message},
      };
    } catch (e) {
      reply = {
        'jsonrpc': '2.0',
        'id': id,
        'error': {'code': -32603, 'message': 'the client could not answer'},
      };
    }
    if (_closed) return;
    final local = AbortController();
    _open.add(local);
    final timer = Timer(Duration(milliseconds: requestTimeoutMs), local.abort);
    try {
      await _post(reply, '', null, local.signal);
    } catch (e) {
      log?.call('warn', 'could not answer the server\'s "$method" - $e');
    } finally {
      timer.cancel();
      _open.remove(local);
    }
  }

  Future<void> _drain(http.StreamedResponse res) async {
    try {
      await res.stream.drain<void>();
    } catch (_) {}
  }

  // ── the deprecated HTTP+SSE transport (2024-11-05) ──

  Uri? _endpoint;
  StreamSubscription<_Event>? _sseStream;
  final _waiting = <String, Completer<Map<String, Object?>>>{};

  /// Open the GET stream and wait for its `endpoint` event. A 401 is answered once through
  /// [auth] (the SDK's `onUnauthorized`); the endpoint must be on the stream's own origin.
  Future<void> _openSse() async {
    final local = AbortController();
    _open.add(local);
    final endpoint = Completer<Uri>();
    for (var attempt = 0; ; attempt++) {
      final token = await auth?.accessToken();
      final res = await _send(
        'GET',
        {
          ...headers,
          'accept': 'text/event-stream',
          if (token != null) 'authorization': 'Bearer $token',
        },
        null,
        local.signal,
      );
      if (res.statusCode == 401) {
        final challenge = McpAuthChallenge.parse(res.headers['www-authenticate']);
        await _drain(res);
        if (attempt == 0 &&
            auth != null &&
            await auth!.unauthorized(challenge, refused: token ?? '')) {
          continue;
        }
        throw McpUnauthorizedError(
          'the MCP server requires an authorization${auth == null ? '' : ' - a person must sign in'}',
        );
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        await _drain(res);
        throw McpHttpError(res.statusCode, 'SSE error: HTTP ${res.statusCode}');
      }
      if (!(res.headers['content-type'] ?? '').contains('text/event-stream')) {
        await _drain(res);
        throw McpHttpError(res.statusCode, 'SSE error: the answer is not an event stream');
      }
      _sseStream = _readEvents(res.stream, maxMessageBytes).listen(
        (ev) {
          if (ev.event == 'endpoint') {
            // One session per connection: a second endpoint is not followed.
            if (endpoint.isCompleted) return;
            final Uri target;
            try {
              target = url.resolve(ev.data.trim());
            } catch (_) {
              endpoint.completeError(const FormatException('the SSE endpoint is not a URL'));
              return;
            }
            if (target.origin != url.origin) {
              endpoint.completeError(
                StateError('Endpoint origin does not match connection origin: ${target.origin}'),
              );
              return;
            }
            endpoint.complete(target);
            return;
          }
          if (ev.event != null && ev.event != 'message') return;
          if (utf8.encode(ev.data).length > maxMessageBytes) {
            _failSse(McpMessageTooLargeError(maxMessageBytes));
            return;
          }
          final Object? decoded;
          try {
            decoded = _decode(ev.data);
          } catch (e) {
            log?.call('warn', 'SSE stream: $e');
            return;
          }
          final notices = <Object?>[];
          for (final m in decoded is List ? decoded : [decoded]) {
            final msg = _objectOrNull(m);
            if (msg == null) continue;
            if (msg['method'] == null && msg['id'] != null) {
              _waiting.remove('${msg['id']}')?.complete(msg);
            } else {
              notices.add(msg);
            }
          }
          if (notices.isNotEmpty) unawaited(_dispatch(notices, null));
        },
        onError: (Object e) {
          if (!endpoint.isCompleted) {
            endpoint.completeError(e);
          } else if (!_closed) {
            onSseDropped?.call('$e');
          }
          _failSse(e);
        },
        onDone: () {
          final ended = StateError('the MCP server ended the SSE stream');
          if (!endpoint.isCompleted) {
            endpoint.completeError(ended);
          } else if (!_closed) {
            onSseDropped?.call('the server ended the stream');
          }
          _failSse(ended);
          if (!_closed) log?.call('warn', 'the SSE stream ended');
        },
        cancelOnError: true,
      );
      break;
    }
    try {
      _endpoint = await endpoint.future;
    } catch (_) {
      unawaited(_sseStream?.cancel().catchError((Object _) {}));
      rethrow;
    }
  }

  void _failSse(Object error) {
    final waiting = [..._waiting.values];
    _waiting.clear();
    for (final w in waiting) {
      if (!w.isCompleted) w.completeError(error);
    }
  }

  /// POST one message to the endpoint (answered 202); a request's response is read off the
  /// stream. A 401 is answered once through [auth].
  Future<Map<String, Object?>?> _postSse(
    String encoded,
    AbortSignal signal, {
    Object? expectId,
  }) async {
    final endpoint = _endpoint;
    if (endpoint == null) throw StateError('Not connected');
    Completer<Map<String, Object?>>? waiter;
    if (expectId != null) {
      waiter = Completer<Map<String, Object?>>();
      // The stream may fail while the POST is still under way, before anything listens here: the
      // failure is read below, and is no unhandled error meanwhile.
      waiter.future.ignore();
      _waiting['$expectId'] = waiter;
    }
    try {
      for (var attempt = 0; ; attempt++) {
        final token = await auth?.accessToken();
        final res = await _send(
          'POST',
          {
            ...headers,
            'content-type': 'application/json',
            if (version.isNotEmpty) 'mcp-protocol-version': version,
            if (token != null) 'authorization': 'Bearer $token',
          },
          encoded,
          signal,
          target: endpoint,
        );
        if (res.statusCode == 401) {
          final challenge = McpAuthChallenge.parse(res.headers['www-authenticate']);
          await _drain(res);
          if (attempt == 0 &&
              auth != null &&
              await auth!.unauthorized(challenge, refused: token ?? '')) {
            continue;
          }
          throw McpUnauthorizedError(
            'the MCP server requires an authorization${auth == null ? '' : ' - a person must sign in'}',
          );
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          final text = await _readBounded(res.stream, 64 * 1024).catchError((_) => '');
          throw McpHttpError(
            res.statusCode,
            'Error POSTing to endpoint (HTTP ${res.statusCode})${text.isNotEmpty ? ': ${text.length > 300 ? text.substring(0, 300) : text}' : ''}',
          );
        }
        await _drain(res);
        break;
      }
      if (waiter == null) return null;
      final answer = await Future.any([
        waiter.future,
        signal.whenAborted.then<Map<String, Object?>>((_) => throw signal.reason ?? AbortError()),
      ]);
      return _resultOf(answer);
    } finally {
      if (expectId != null) _waiting.remove('$expectId');
    }
  }

  // ── the 2025 GET stream ──

  StreamSubscription<_Event>? _getStream;
  Timer? _getRetry;
  var _getAttempts = 0;
  String? _lastEventId;

  /// The SDK's reconnection backoff, as the browser core sets it (the defaults of
  /// [reconnection]).
  static const getInitialDelayMs = 1000;
  static const getMaxDelayMs = 30000;
  static const getGrowFactor = 1.5;
  static const getMaxRetries = 5;

  /// The least a server's `retry` is taken for, and how long a notice stream with no event has to
  /// stay open for the attempts to start afresh: a server that closes at once is not asked again
  /// in a loop.
  static const getMinRetryMs = 1000;
  static const getStableMs = 5000;

  /// Open the server's notice stream (the 2025 revisions' GET), and open it again when it ends.
  /// A server that answers 405 offers none.
  void openNoticeStream() {
    if (era != 'legacy' || _closed || sse) return;
    unawaited(_openGet());
  }

  Future<void> _openGet() async {
    if (_closed) return;
    final local = AbortController();
    _open.add(local);
    try {
      final token = await auth?.accessToken();
      final res = await _send(
        'GET',
        {
          ...headers,
          'accept': 'text/event-stream',
          if (version.isNotEmpty) 'mcp-protocol-version': version,
          'mcp-session-id': ?sessionId,
          'last-event-id': ?_lastEventId,
          if (token != null) 'authorization': 'Bearer $token',
        },
        null,
        local.signal,
      );
      if (res.statusCode == 405) {
        await _drain(res);
        _open.remove(local);
        return;
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        await _drain(res);
        throw McpHttpError(res.statusCode, 'HTTP ${res.statusCode}');
      }
      final open = Stopwatch()..start();
      void settled() {
        if (open.elapsedMilliseconds >= getStableMs) _getAttempts = 0;
      }

      final done = Completer<void>();
      _getStream = _readEvents(res.stream, maxMessageBytes).listen(
        (ev) {
          _getAttempts = 0;
          if (ev.id != null) _lastEventId = ev.id;
          if (ev.retry != null) _retryHint = ev.retry;
          try {
            unawaited(_dispatch(_decode(ev.data), null));
          } catch (e) {
            log?.call('warn', 'notice stream: $e');
          }
        },
        onError: (Object e) {
          settled();
          if (!done.isCompleted) done.completeError(e);
        },
        onDone: () {
          settled();
          if (!done.isCompleted) done.complete();
        },
        cancelOnError: true,
      );
      await done.future;
      _open.remove(local);
      _scheduleGet('the notice stream ended');
    } catch (e) {
      _open.remove(local);
      if (_closed || local.signal.aborted) return;
      _scheduleGet('the notice stream failed - $e');
    }
  }

  int? _retryHint;

  void _scheduleGet(String why) {
    if (_closed) return;
    if (_getAttempts >= reconnection.maxRetries) {
      log?.call('warn', '$why; gave up after $_getAttempts attempts');
      return;
    }
    final hint = _retryHint;
    final delay = hint == null
        ? mcpSseReconnectDelay(reconnection, _getAttempts)
        : math.max(hint, getMinRetryMs);
    _getAttempts += 1;
    log?.call('info', '$why; reconnecting in $delay ms');
    _getRetry = Timer(Duration(milliseconds: delay), () => unawaited(_openGet()));
  }

  // ── the 2026-07-28 listen stream ──

  var _listenSeq = 0;

  /// Open a `subscriptions/listen` stream for [filter]; answers once the server acknowledged it.
  Future<McpListenSubscription> listen(
    Map<String, Object?> filter, {
    AbortSignal? signal,
    int ackTimeoutMs = mcpListenAckTimeoutMs,
  }) async {
    final id = 'listen:${_listenSeq++}';
    final local = AbortController();
    _open.add(local);
    final linked = AbortSignal.any([signal, local.signal]);
    final ack = Completer<Map<String, Object?>>();
    final closed = Completer<String>();
    final ackTimer = Timer(Duration(milliseconds: ackTimeoutMs), () {
      if (!ack.isCompleted) {
        ack.completeError(
          TimeoutError('subscriptions/listen was not acknowledged in $ackTimeoutMs ms'),
        );
        local.abort();
      }
    });
    final body = jsonEncode({
      'jsonrpc': '2.0',
      'id': id,
      'method': 'subscriptions/listen',
      'params': _withMeta({'notifications': filter}),
    });
    unawaited(() async {
      try {
        final token = await auth?.accessToken();
        final res = await _send(
          'POST',
          _headersFor('subscriptions/listen', null, token),
          body,
          linked,
        );
        if (res.statusCode < 200 || res.statusCode >= 300) {
          final text = await _readBounded(res.stream, 64 * 1024).catchError((_) => '');
          final err = _objectOrNull(_objectOrNull(_tryDecode(text))?['error']);
          throw err != null && err['code'] is int
              ? McpRpcError(err['code'] as int, '${err['message'] ?? ''}')
              : McpHttpError(res.statusCode, 'HTTP ${res.statusCode}');
        }
        final type = res.headers['content-type'] ?? '';
        if (!type.contains('text/event-stream')) {
          final text = await _readBounded(res.stream, maxMessageBytes);
          final err = _objectOrNull(_objectOrNull(_tryDecode(text))?['error']);
          throw err != null && err['code'] is int
              ? McpRpcError(err['code'] as int, '${err['message'] ?? ''}')
              : StateError('subscriptions/listen was not answered with a stream');
        }
        await for (final ev in _readEvents(res.stream, maxMessageBytes)) {
          final msg = _objectOrNull(_decode(ev.data));
          if (msg == null) continue;
          if (msg['method'] == 'notifications/subscriptions/acknowledged') {
            if (!ack.isCompleted) {
              ack.complete(_object(_object(msg['params'])['notifications']));
            }
            continue;
          }
          if (msg['id'] != null && '${msg['id']}' == id) {
            final err = _objectOrNull(msg['error']);
            if (!ack.isCompleted) {
              ack.completeError(
                err != null && err['code'] is int
                    ? McpRpcError(err['code'] as int, '${err['message'] ?? ''}')
                    : StateError('subscriptions/listen ended before it was acknowledged'),
              );
            }
            if (!closed.isCompleted) closed.complete('graceful');
            return;
          }
          await _dispatch(msg, null);
        }
        if (!ack.isCompleted) {
          ack.completeError(StateError('subscriptions/listen ended before it was acknowledged'));
        }
        if (!closed.isCompleted) closed.complete(linked.aborted ? 'local' : 'remote');
      } catch (e) {
        if (!ack.isCompleted) ack.completeError(e);
        if (!closed.isCompleted) closed.complete(linked.aborted ? 'local' : 'remote');
      } finally {
        ackTimer.cancel();
        _open.remove(local);
      }
    }());
    final honored = await ack.future;
    return McpListenSubscription(honored, closed.future);
  }

  /// Close the connection: every request and stream given up; a 2025 session is ended with a
  /// DELETE (best effort).
  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    _getRetry?.cancel();
    _failSse(StateError('the MCP connection is closed'));
    unawaited(_sseStream?.cancel().catchError((Object _) {}));
    // Abort first (the requests' and streams' sockets go), then let the readers go without
    // waiting on them: a reader parked on a stream that never ends is not waited for.
    for (final c in [..._open]) {
      c.abort();
    }
    _open.clear();
    unawaited(_getStream?.cancel().catchError((Object _) {}));
    if (era == 'legacy' && sessionId != null && !sse) {
      try {
        final token = await auth?.accessToken();
        final res = await _send(
          'DELETE',
          {
            ...headers,
            'mcp-session-id': sessionId!,
            if (version.isNotEmpty) 'mcp-protocol-version': version,
            if (token != null) 'authorization': 'Bearer $token',
          },
          null,
          AbortSignal.timeout(5000),
        );
        await _drain(res);
      } catch (_) {}
    }
    log?.call('info', 'transport closed');
  }

  bool get closed => _closed;
}

Object? _tryDecode(String text) {
  try {
    return jsonDecode(text);
  } catch (_) {
    return null;
  }
}

Map<String, Object?> _object(Object? v) => _objectOrNull(v) ?? <String, Object?>{};

Map<String, Object?>? _objectOrNull(Object? v) =>
    v is Map ? {for (final e in v.entries) '${e.key}': e.value} : null;
