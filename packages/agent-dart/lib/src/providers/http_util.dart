// What the built-in providers share: a JSON POST with the AI SDK's retry rule (two retries of a
// 408 / 409 / 429 / 5xx, `retry-after-ms` / `retry-after` honoured, else 2 s doubled), cancelled
// by the call's abort signal, and a hand-written Server-Sent Events reader.

import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../abort.dart';
import '../json.dart';
import '../llm/model.dart';

/// How many times a failed request is retried (the AI SDK's `maxRetries` default).
const defaultMaxRetries = 2;

Duration _retryDelay(http.BaseResponse? res, int attempt) {
  final ms = int.tryParse(res?.headers['retry-after-ms'] ?? '');
  if (ms != null && ms >= 0 && ms < 60000) return Duration(milliseconds: ms);
  final s = num.tryParse(res?.headers['retry-after'] ?? '');
  if (s != null && s >= 0 && s < 60) return Duration(milliseconds: (s * 1000).round());
  return Duration(milliseconds: 2000 * (1 << attempt));
}

String _errorMessageOf(String body, int status) {
  final j = asObject(tryJsonDecode(body));
  final e = j?['error'];
  if (e is Map && e['message'] is String) return e['message'] as String;
  if (e is String) return e;
  if (j?['message'] is String) return j!['message'] as String;
  return body.isNotEmpty ? body : 'HTTP $status';
}

Future<void> _sleep(Duration d, AbortSignal? signal) => raceAbort(Future<void>.delayed(d), signal);

/// POST [body] as JSON; answers the response once its status is 2xx (its body still to read).
/// A non-2xx answer is an [ApiCallError] (retried when retryable); an abort throws its reason.
Future<http.StreamedResponse> postJson(
  http.Client client,
  Uri url,
  Map<String, String> headers,
  Object body, {
  AbortSignal? signal,
  int maxRetries = defaultMaxRetries,
}) async {
  final encoded = jsonEncode(body);
  for (var attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    final req = http.AbortableRequest('POST', url, abortTrigger: signal?.whenAborted)
      ..headers.addAll({'content-type': 'application/json', ...headers})
      ..body = encoded;
    http.StreamedResponse res;
    try {
      res = await client.send(req);
    } on http.RequestAbortedException {
      throw signal?.reason ?? AbortError();
    } catch (e) {
      if (signal?.aborted == true) throw signal!.reason ?? AbortError();
      // A network failure: retried like a 5xx (the AI SDK retries a fetch failure too).
      if (attempt < maxRetries) {
        await _sleep(_retryDelay(null, attempt), signal);
        continue;
      }
      throw ApiCallError(message: 'Cannot connect to API: ${errorMessage(e)}', url: '$url');
    }
    if (res.statusCode >= 200 && res.statusCode < 300) return res;
    String text;
    try {
      text = await res.stream.bytesToString();
    } catch (_) {
      text = '';
    }
    final err = ApiCallError(
      message: _errorMessageOf(text, res.statusCode),
      statusCode: res.statusCode,
      responseBody: text,
      url: '$url',
    );
    if (!err.isRetryable || attempt >= maxRetries) throw err;
    await _sleep(_retryDelay(res, attempt), signal);
  }
}

/// Read a JSON body.
Future<Map<String, Object?>> readJson(http.StreamedResponse res, AbortSignal? signal) async {
  final text = await raceAbort(res.stream.bytesToString(), signal);
  final j = asObject(tryJsonDecode(text));
  if (j == null) throw ApiCallError(message: 'Invalid JSON response', responseBody: text);
  return j;
}

/// One Server-Sent Event.
class SseEvent {
  const SseEvent(this.event, this.data);
  final String? event;
  final String data;
}

/// The most one line of a provider's stream, or one event's data, may take. Generous: one event
/// can carry a whole base64 picture.
const maxSseEventBytes = 64 * 1024 * 1024;

ApiCallError _tooLarge(int max) =>
    ApiCallError(message: 'The provider sent a Server-Sent Event larger than $max bytes; refused');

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
        throw _tooLarge(max);
      }
    }
    return chunk;
  });
}

/// Parse a byte stream of Server-Sent Events (the `event:` / `data:` framing, events ended by a
/// blank line, `:` comments ignored), each line and each event's data bounded by
/// [maxEventBytes]. Stops at the signal.
Stream<SseEvent> readSse(
  Stream<List<int>> bytes, {
  AbortSignal? signal,
  int maxEventBytes = maxSseEventBytes,
}) async* {
  String? event;
  final data = <String>[];
  var size = 0;
  final lines = _boundedLines(
    bytes,
    maxEventBytes,
  ).transform(utf8.decoder).transform(const LineSplitter());
  await for (final line in lines) {
    if (signal?.aborted == true) throw signal!.reason ?? AbortError();
    if (line.isEmpty) {
      if (data.isNotEmpty) yield SseEvent(event, data.join('\n'));
      event = null;
      data.clear();
      size = 0;
      continue;
    }
    if (line.startsWith(':')) continue;
    final colon = line.indexOf(':');
    final field = colon < 0 ? line : line.substring(0, colon);
    var value = colon < 0 ? '' : line.substring(colon + 1);
    if (value.startsWith(' ')) value = value.substring(1);
    if (field == 'event') {
      event = value;
    } else if (field == 'data') {
      // Characters, not bytes (at most 3 bytes each): enough to bound what is held.
      size += value.length + 1;
      if (size > maxEventBytes) throw _tooLarge(maxEventBytes);
      data.add(value);
    }
  }
  if (data.isNotEmpty) yield SseEvent(event, data.join('\n'));
}

/// The tool result as a string for the wire (`JSON.stringify` of a JSON value, a text as is).
String toolOutputText(ToolResultOutput o) =>
    o.value is String ? o.value as String : asJson(o.value);
