// A scripted OpenAI-compatible chat-completions endpoint on loopback - the Dart twin of the
// TypeScript cores' `tests/helpers/openai-server.ts`. It exercises the REAL provider and the REAL
// wire (SSE framing, `tool_calls` deltas split across chunks, json_schema responses) without a
// network call or a key; only the model's judgement is scripted.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

class ScriptedReply {
  const ScriptedReply({
    this.text,
    this.toolCalls,
    this.reasoning,
    this.cutOff = false,
    this.status,
    this.usage,
    this.after,
  });
  final String? text;
  final List<({String name, Object? args})>? toolCalls;
  final String? reasoning;
  final bool cutOff;

  /// Answer with this HTTP status and an OpenAI-shaped error body.
  final int? status;
  final ({int prompt, int completion, int? reasoning})? usage;

  /// Hold the answer until this completes.
  final Future<void>? after;
}

typedef Script = ScriptedReply Function(Map<String, Object?> request);

class LocalOpenAI {
  LocalOpenAI._(this._server, this.requests, this.authorizations);
  final HttpServer _server;
  final List<Map<String, Object?>> requests;

  /// The `authorization` header of each request, in the order of [requests].
  final List<String?> authorizations;
  String get baseURL => 'http://127.0.0.1:${_server.port}/v1';
  Future<void> close() => _server.close(force: true);
}

const _head = {
  'id': 'chatcmpl-test',
  'object': 'chat.completion.chunk',
  'created': 1,
  'model': 'scripted',
};

Map<String, Object?> _usageOf(ScriptedReply r) {
  final p = r.usage?.prompt ?? 10;
  final c = r.usage?.completion ?? 5;
  return {
    'prompt_tokens': p,
    'completion_tokens': c,
    'total_tokens': p + c,
    if (r.usage?.reasoning != null)
      'completion_tokens_details': {'reasoning_tokens': r.usage!.reasoning},
  };
}

String _sse(Object payload) => 'data: ${jsonEncode(payload)}\n\n';

String _streamBody(ScriptedReply r) {
  final parts = <String>[];
  Map<String, Object?> chunk(Map<String, Object?> delta, [String? finish]) => {
    ..._head,
    'choices': [
      {'index': 0, 'delta': delta, 'finish_reason': ?finish},
    ],
  };
  parts.add(_sse(chunk({'role': 'assistant'})));
  final reasoning = r.reasoning;
  if (reasoning != null && reasoning.isNotEmpty) {
    final size = (reasoning.length / 2).ceil().clamp(1, 1 << 30);
    for (var i = 0; i < reasoning.length; i += size) {
      final end = i + size > reasoning.length ? reasoning.length : i + size;
      parts.add(_sse(chunk({'reasoning_content': reasoning.substring(i, end)})));
    }
  }
  final calls = r.toolCalls;
  if (calls != null && calls.isNotEmpty) {
    for (var index = 0; index < calls.length; index += 1) {
      parts.add(
        _sse(
          chunk({
            'tool_calls': [
              {
                'index': index,
                'id': 'call_$index',
                'type': 'function',
                'function': {'name': calls[index].name, 'arguments': ''},
              },
            ],
          }),
        ),
      );
      final args = jsonEncode(calls[index].args ?? <String, Object?>{});
      final half = (args.length / 2).ceil();
      for (final fragment in [args.substring(0, half), args.substring(half)]) {
        parts.add(
          _sse(
            chunk({
              'tool_calls': [
                {
                  'index': index,
                  'function': {'arguments': fragment},
                },
              ],
            }),
          ),
        );
      }
    }
    parts.add(_sse(chunk({}, 'tool_calls')));
  } else {
    final text = r.text ?? '';
    final size = (text.length / 3).ceil().clamp(1, 1 << 30);
    for (var i = 0; i < text.length; i += size) {
      final end = i + size > text.length ? text.length : i + size;
      parts.add(_sse(chunk({'content': text.substring(i, end)})));
    }
    parts.add(_sse(chunk({}, r.cutOff ? 'length' : 'stop')));
  }
  parts.add(_sse({..._head, 'choices': <Object?>[], 'usage': _usageOf(r)}));
  parts.add('data: [DONE]\n\n');
  return parts.join();
}

String _jsonBody(ScriptedReply r) {
  final calls = r.toolCalls;
  return jsonEncode({
    'id': 'chatcmpl-test',
    'object': 'chat.completion',
    'created': 1,
    'model': 'scripted',
    'choices': [
      {
        'index': 0,
        'message': calls != null && calls.isNotEmpty
            ? {
                'role': 'assistant',
                'content': null,
                'tool_calls': [
                  for (var i = 0; i < calls.length; i += 1)
                    {
                      'id': 'call_$i',
                      'type': 'function',
                      'function': {'name': calls[i].name, 'arguments': jsonEncode(calls[i].args)},
                    },
                ],
              }
            : {'role': 'assistant', 'content': r.text ?? '', 'reasoning_content': ?r.reasoning},
        'finish_reason': calls != null && calls.isNotEmpty
            ? 'tool_calls'
            : (r.cutOff ? 'length' : 'stop'),
      },
    ],
    'usage': _usageOf(r),
  });
}

/// Start the endpoint on an ephemeral port; [script] decides each answer.
Future<LocalOpenAI> startLocalOpenAI(Script script) async {
  final requests = <Map<String, Object?>>[];
  final authorizations = <String?>[];
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen((req) async {
    final body = await utf8.decoder.bind(req).join();
    if (!req.uri.path.endsWith('/chat/completions')) {
      req.response.statusCode = 404;
      await req.response.close();
      return;
    }
    final parsed = (jsonDecode(body.isEmpty ? '{}' : body) as Map).cast<String, Object?>();
    requests.add(parsed);
    authorizations.add(req.headers.value('authorization'));
    final reply = script(parsed);
    if (reply.after != null) await reply.after;
    final res = req.response;
    try {
      if (reply.status != null) {
        res.statusCode = reply.status!;
        res.headers.set('content-type', 'application/json');
        res.headers.set('retry-after-ms', '1');
        res.write(
          jsonEncode({
            'error': {
              'message': reply.text ?? 'scripted ${reply.status}',
              'type': 'scripted_error',
            },
          }),
        );
      } else if (parsed['stream'] == true) {
        res.headers.set('content-type', 'text/event-stream; charset=utf-8');
        res.write(_streamBody(reply));
      } else {
        res.headers.set('content-type', 'application/json; charset=utf-8');
        res.write(_jsonBody(reply));
      }
      await res.close();
    } catch (_) {
      // The client went away (a stop).
    }
  });
  return LocalOpenAI._(server, requests, authorizations);
}

/// The system prompt of a request ('' when none).
String systemOf(Map<String, Object?> req) {
  for (final m in (req['messages'] as List).cast<Map<String, Object?>>()) {
    if (m['role'] == 'system') return m['content'] as String? ?? '';
  }
  return '';
}

/// The (first) user message of a request.
String userOf(Map<String, Object?> req) {
  for (final m in (req['messages'] as List).cast<Map<String, Object?>>()) {
    if (m['role'] == 'user') {
      final c = m['content'];
      return c is String ? c : jsonEncode(c);
    }
  }
  return '';
}

/// Tool results already in the conversation, oldest first.
List<String> toolResults(Map<String, Object?> req) => [
  for (final m in (req['messages'] as List).cast<Map<String, Object?>>())
    if (m['role'] == 'tool') m['content'] as String,
];

/// Names of the tools offered in a request.
List<String> toolNames(Map<String, Object?> req) => [
  for (final t in (req['tools'] as List?)?.cast<Map<String, Object?>>() ?? const [])
    (t['function'] as Map)['name'] as String,
];

/// The request is a structured-output call.
bool isStructured(Map<String, Object?> req) => req['response_format'] != null;

/// The stage of a request, by the role its system prompt gives the model.
String stageOf(Map<String, Object?> req) {
  final s = systemOf(req).toLowerCase();
  if (s.contains('you are the replanner')) return 'replanner';
  if (s.contains('you are the planner')) return 'planner';
  if (s.contains('you are the executor')) return 'executor';
  if (s.contains('you are the synthesizer')) return 'synthesizer';
  if (s.startsWith('summarize')) return 'summary';
  return 'other';
}
