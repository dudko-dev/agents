// What every model call to one of the person's servers goes through. Its spec carries only the
// server's id ([serverMarkOf]); the key and the extra headers are added here - read from the
// vault at the call, for that address only, never put in a spec, a setting or a run's saved state
// - and a redirect is never followed. An error's body is cleared of their values before anything
// reads it, and what the server said is written into the error for the chat to say (the web
// app's `withoutSecrets` and `serverWords`, `providers/local.ts` and `unavailable.ts`). A call to
// their Cloudflare AI Gateway goes the same way with the gateway's own headers, and keeps the
// error codes that say what failed.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;

import 'gateway.dart';
import 'own_server.dart';

/// The header a server model's spec carries: which server it is. Taken off before the request
/// leaves.
const _serverMark = 'x-dudko-server';

/// The spec headers of a model of [server].
Map<String, String> serverMarkOf(OwnServer server) => {_serverMark: server.id};

/// The server a request is for (`local:<id>`), by the mark of its model's spec.
String? serverProviderOfRequest(http.BaseRequest request) {
  final id = request.headers[_serverMark];
  return id == null ? null : serverProvider(id);
}

/// A server's secrets as a call carries them.
typedef ServerSecrets = ({String key, Map<String, String> headers});

/// The most of an error's body that is read, and the longest event line looked into.
const _errorBytes = 64 * 1024;
const _longLine = 1024 * 1024;

/// How much of a server's own words is kept.
const _wordsLimit = 300;

class ServerCalls extends http.BaseClient {
  ServerCalls(
    this._inner, {
    required this.serverOf,
    required this.secretsOf,
    this.gateway,
    this.gatewaySecretsOf,
  });
  final http.Client _inner;

  /// The person's gateway now (null: none), and its secrets, from the vault, for its address.
  final GatewayConnection? Function()? gateway;
  final Future<GatewaySecrets> Function(GatewayConnection gateway)? gatewaySecretsOf;

  /// The person's server of an id (null: removed).
  final OwnServer? Function(String id) serverOf;

  /// Its key and headers, from the vault, for its address.
  final Future<ServerSecrets> Function(OwnServer server) secretsOf;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    if (request.headers.remove(gatewayMarkHeader) != null) return _sendToGateway(request);
    final id = request.headers.remove(_serverMark);
    if (id == null) return _inner.send(request);
    final server = serverOf(id);
    if (server == null) throw ProviderError('disabled');
    final ServerSecrets secrets;
    final Map<String, String> headers;
    try {
      // The app's own refusals before anything leaves: the address, then a saved header.
      final base = server.spec.checkedBaseUrl;
      if (!isUnderBase('${request.url}', base)) {
        throw ProviderError('local-url-outside', detail: {'base': base});
      }
      secrets = await secretsOf(server);
      headers = checkServerHeaders(secrets.headers);
    } on ProviderError catch (e) {
      return _notSent(request, id, e);
    }
    request.followRedirects = false;
    request.headers.addAll(headers);
    if (secrets.key.isNotEmpty) request.headers['authorization'] = 'Bearer ${secrets.key}';
    final response = await _inner.send(request);
    return _cleaned(response, id, [secrets.key, ...headers.values]);
  }

  /// A request of a gateway model: under its address only, with its own headers and no
  /// `Authorization` (the vendors' keys are the gateway's).
  Future<http.StreamedResponse> _sendToGateway(http.BaseRequest request) async {
    final connection = gateway?.call();
    if (connection == null) throw ProviderError('disabled');
    final Map<String, String> headers;
    try {
      final root = gatewayRootUrl(connection.url);
      if (!isUnderBase('${request.url}', root)) {
        throw ProviderError('local-url-outside', detail: {'base': root});
      }
      headers = gatewayHeadersOf(await gatewaySecretsOf!(connection));
    } on ProviderError catch (e) {
      return _notSent(request, gatewayProvider, e);
    }
    request.followRedirects = false;
    request.headers.removeWhere((name, _) => name.toLowerCase() == 'authorization');
    request.headers.addAll(headers);
    final response = await _inner.send(request);
    return _cleaned(response, gatewayProvider, gatewaySecrets(headers));
  }

  /// The app's own refusal before anything leaves, as an answer the core reads.
  http.StreamedResponse _notSent(http.BaseRequest request, String id, ProviderError e) {
    final said = utf8.encode(
      jsonEncode({
        'error': {'message': serverAnswer(id, 0, e.code)},
      }),
    );
    return http.StreamedResponse(
      Stream.value(said),
      400,
      contentLength: said.length,
      request: request,
    );
  }

  /// The answer with [hidden] taken out of it and its errors written for the chat.
  Future<http.StreamedResponse> _cleaned(
    http.StreamedResponse response,
    String id,
    List<String> hidden,
  ) async {
    if (response.statusCode >= 200 && response.statusCode < 300) {
      final type = response.headers['content-type'] ?? '';
      return type.startsWith('text/event-stream')
          ? _with(response, _cleanEvents(response.stream, id, hidden), null)
          : response;
    }
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in response.stream) {
      bytes.add(chunk);
      if (bytes.length >= _errorBytes) break;
    }
    final text = withoutSecrets(utf8.decode(bytes.takeBytes(), allowMalformed: true), hidden);
    final said = utf8.encode(_errorBody(id, response.statusCode, text));
    return _with(response, Stream.value(said), said.length);
  }

  http.StreamedResponse _with(http.StreamedResponse res, Stream<List<int>> body, int? length) =>
      http.StreamedResponse(
        body,
        res.statusCode,
        contentLength: length,
        request: res.request,
        headers: {...res.headers}..remove('content-length'),
        isRedirect: res.isRedirect,
        persistentConnection: res.persistentConnection,
        reasonPhrase: res.reasonPhrase,
      );

  @override
  void close() => _inner.close();
}

/// [text] with every one of [secrets] (and its JSON spelling) replaced: a server may echo the
/// request it refused.
String withoutSecrets(String text, Iterable<String> secrets) {
  final forms = <String>{
    for (final s in secrets)
      if (s.length >= 4) ...[s, jsonEncode(s).substring(1, jsonEncode(s).length - 1)],
  }.toList()..sort((a, b) => b.length - a.length);
  var out = text;
  for (final form in forms) {
    out = out.replaceAll(form, '***');
  }
  return out;
}

Object? _first(Object? v) => v is List ? (v.isEmpty ? null : v.first) : v;

/// What a server said of a failed call, in one line: the message of its error body, in the shapes
/// OpenAI-compatible servers and gateways use (`error.message`, `error`, `message`, `detail`,
/// `errors[0].message`, a list of errors), or a short plain-text body. Null when it said nothing
/// readable (an HTML page, an empty body).
String? serverWords(Object? body) {
  final top = _first(body);
  final said = top is Map
      ? [
          for (final v in [top['error'], top['errors'], top['message'], top['detail'], top['msg']])
            switch (_first(v)) {
              final Map<Object?, Object?> e => e['message'] ?? e['msg'] ?? e['detail'],
              final one => one,
            },
        ]
      : [top];
  final text = said.whereType<String>().where((w) => w.trim().isNotEmpty).firstOrNull;
  if (text == null || RegExp(r'^\s*<').hasMatch(text)) return null;
  final line = text.replaceAll(RegExp(r'[\u0000-\u001f\u007f\s]+'), ' ').trim();
  final runes = line.runes.toList();
  return runes.length > _wordsLimit
      ? '${String.fromCharCodes(runes.take(_wordsLimit - 1)).trimRight()}…'
      : line;
}

/// A server's answer as an error's message: which server, the status and its words, on one line
/// - readable where the core writes it (a step's summary) and read back for the chat. Status 0:
/// the app refused to send, and the words are its reason (a [ProviderError] code).
String serverAnswer(String id, int status, String? words) =>
    'server $id, status $status: ${words ?? ''}';

final _answer = RegExp(r'server (cloudflare-gateway|[a-z0-9]{1,24}), status (\d{1,3}): ([^\n]*)');

/// The answer of one of the person's servers that [text] carries, if it does.
({String id, int status, String words})? serverAnswerIn(String text) {
  final m = _answer.firstMatch(text);
  return m == null ? null : (id: m[1]!, status: int.parse(m[2]!), words: m[3]!.trim());
}

/// An error's body as the core and the watch above read it: the server's code words kept (which
/// failure it is), its message replaced by the marked one.
String _errorBody(String id, int status, String text) {
  Object? body;
  try {
    body = jsonDecode(text);
  } on FormatException {
    body = text;
  }
  final top = _first(body);
  final error = top is Map ? _first(top['error']) : null;
  String? word(String key) {
    final v = error is Map ? error[key] : null;
    return v is String && v.length <= 200 ? v : null;
  }

  // The gateway's and Workers AI's codes come in lists too (`errors`, `error`): which failure it
  // is, is read from them (`gatewayErrors`).
  final listed = id == gatewayProvider && top is Map
      ? [
          for (final v in [top['errors'], top['error']])
            if (v is List)
              for (final e in v)
                if (e is Map) {'code': ?e['code'], 'message': ?e['message']},
        ]
      : const <Object>[];

  return jsonEncode({
    if (top is Map) ...{
      for (final key in const ['name', 'internalCode', 'message'])
        if (top[key] case final Object v) key: v,
    },
    if (listed.isNotEmpty) 'errors': listed,
    'error': {
      'message': serverAnswer(id, status, serverWords(body)),
      'code': ?word('code'),
      'type': ?word('type'),
    },
  });
}

/// A stream of events with any error event cleared of the secrets and marked like an error body;
/// every other line as it came.
Stream<List<int>> _cleanEvents(Stream<List<int>> source, String id, List<String> secrets) async* {
  final line = BytesBuilder(copy: false);
  List<int> clean(Uint8List bytes) {
    final text = utf8.decode(bytes, allowMalformed: true);
    if (!text.startsWith('data:') || !text.contains('"error"')) return bytes;
    Object? data;
    try {
      data = jsonDecode(text.substring(5));
    } on FormatException {
      return bytes;
    }
    if (data is! Map || data['error'] == null) return bytes;
    final safe = withoutSecrets(text.substring(5), secrets);
    Object? body;
    try {
      body = jsonDecode(safe);
    } on FormatException {
      body = safe;
    }
    return utf8.encode(
      'data: ${jsonEncode({
        'error': {'message': serverAnswer(id, 200, serverWords(body))},
      })}${text.endsWith('\r\n') ? '\r\n' : '\n'}',
    );
  }

  await for (final chunk in source) {
    var start = 0;
    for (var i = 0; i < chunk.length; i++) {
      if (chunk[i] != 0x0a) continue;
      line.add(chunk.sublist(start, i + 1));
      yield clean(line.takeBytes());
      start = i + 1;
    }
    if (start < chunk.length) line.add(chunk.sublist(start));
    // An error event is small: a very long line is handed on for the core's own bound.
    if (line.length > _longLine) yield line.takeBytes();
  }
  if (line.isNotEmpty) yield clean(line.takeBytes());
}
