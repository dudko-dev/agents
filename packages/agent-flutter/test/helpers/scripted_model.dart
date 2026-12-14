// The conformance model in Dart: a scripted OpenAI-compatible Chat Completions endpoint on
// loopback, driven by the RULES of an agent-protocol scenario - a port of
// packages/agent-protocol/src/scripted-model.ts (the same `when` / `reply`, `hold` and release,
// the same streamed and plain bodies). No key, no network.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

typedef J = Map<String, Object?>;

String _stageOf(J req) {
  final system = [
    for (final m in (req['messages'] as List? ?? const []))
      if (m is Map && m['role'] == 'system') _textOf(m['content']),
  ].join('\n').toLowerCase();
  if (system.contains('you are the replanner')) return 'replanner';
  if (system.contains('you are the planner')) return 'planner';
  if (system.contains('you are the executor')) return 'executor';
  if (system.contains('you are the synthesizer')) return 'synthesizer';
  if (system.contains('you compress') || system.startsWith('summarize')) return 'summary';
  return 'other';
}

String _textOf(Object? content) => content is String ? content : jsonEncode(content ?? '');

bool matchesWhen(J req, J? when) {
  if (when == null) return true;
  final messages = [for (final m in (req['messages'] as List? ?? const [])) m as Map];
  final toolResults = messages.where((m) => m['role'] == 'tool').length;
  final format = (req['response_format'] as Map?)?['type'];
  final structured = format == 'json_schema' || format == 'json_object';
  if (when.containsKey('structured') && when['structured'] != structured) return false;
  if (when.containsKey('stage') && when['stage'] != _stageOf(req)) return false;
  if (when.containsKey('toolResults') && when['toolResults'] != toolResults) return false;
  if (when.containsKey('minToolResults') && toolResults < (when['minToolResults'] as num)) {
    return false;
  }
  if (when.containsKey('offersTool') &&
      !(req['tools'] as List? ?? const []).any(
        (t) => t is Map && (t['function'] as Map?)?['name'] == when['offersTool'],
      )) {
    return false;
  }
  if (when.containsKey('userIncludes') &&
      !messages.any(
        (m) =>
            m['role'] == 'user' && _textOf(m['content']).contains(when['userIncludes'] as String),
      )) {
    return false;
  }
  // The request's `reasoning_effort` (the thinking the run asked for: a turn's `thinking`);
  // null = the request carries none.
  if (when.containsKey('reasoningEffort') && req['reasoning_effort'] != when['reasoningEffort']) {
    return false;
  }
  return true;
}

J replyFor(J script, J req) {
  for (final r in (script['rules'] as List? ?? const [])) {
    final rule = (r as Map).cast<String, Object?>();
    if (matchesWhen(req, (rule['when'] as Map?)?.cast<String, Object?>())) {
      return (rule['reply'] as Map).cast<String, Object?>();
    }
  }
  return (script['fallback'] as Map?)?.cast<String, Object?>() ??
      {'text': 'The conformance model has no rule for this request.'};
}

const _head = {'id': 'chatcmpl-conformance', 'created': 1, 'model': 'conformance'};
const _usage = {'prompt_tokens': 10, 'completion_tokens': 5, 'total_tokens': 15};
String _sse(Object payload) => 'data: ${jsonEncode(payload)}\n\n';
String _chunk(Object delta, [String? finish]) => _sse({
  ..._head,
  'object': 'chat.completion.chunk',
  'choices': [
    {'index': 0, 'delta': delta, 'finish_reason': finish},
  ],
});

String _contentOf(J reply) =>
    reply.containsKey('json') ? jsonEncode(reply['json']) : (reply['text'] as String? ?? '');

String _streamBody(J reply) {
  final parts = [
    _chunk({'role': 'assistant'}),
  ];
  final calls = reply['toolCalls'] as List?;
  if (calls != null && calls.isNotEmpty) {
    for (var index = 0; index < calls.length; index++) {
      final call = calls[index] as Map;
      parts.add(
        _chunk({
          'tool_calls': [
            {
              'index': index,
              'id': 'call_$index',
              'type': 'function',
              'function': {'name': call['name'], 'arguments': ''},
            },
          ],
        }),
      );
      final args = jsonEncode(call['args'] ?? {});
      final half = (args.length / 2).ceil();
      for (final piece in [args.substring(0, half), args.substring(half)]) {
        parts.add(
          _chunk({
            'tool_calls': [
              {
                'index': index,
                'function': {'arguments': piece},
              },
            ],
          }),
        );
      }
    }
    parts.add(_chunk({}, 'tool_calls'));
  } else {
    final text = _contentOf(reply);
    final size = (text.length / 3).ceil().clamp(1, 1 << 30);
    for (var i = 0; i < text.length; i += size) {
      parts.add(_chunk({'content': text.substring(i, (i + size).clamp(0, text.length))}));
    }
    parts.add(_chunk({}, reply['cutOff'] == true ? 'length' : 'stop'));
  }
  parts.add(_sse({..._head, 'object': 'chat.completion.chunk', 'choices': [], 'usage': _usage}));
  parts.add('data: [DONE]\n\n');
  return parts.join();
}

String _jsonBody(J reply) {
  final calls = reply['toolCalls'] as List?;
  final hasCalls = calls != null && calls.isNotEmpty;
  return jsonEncode({
    ..._head,
    'object': 'chat.completion',
    'choices': [
      {
        'index': 0,
        'message': hasCalls
            ? {
                'role': 'assistant',
                'content': null,
                'tool_calls': [
                  for (var i = 0; i < calls.length; i++)
                    {
                      'id': 'call_$i',
                      'type': 'function',
                      'function': {
                        'name': (calls[i] as Map)['name'],
                        'arguments': jsonEncode((calls[i] as Map)['args'] ?? {}),
                      },
                    },
                ],
              }
            : {'role': 'assistant', 'content': _contentOf(reply)},
        'finish_reason': hasCalls
            ? 'tool_calls'
            : reply['cutOff'] == true
            ? 'length'
            : 'stop',
      },
    ],
    'usage': _usage,
  });
}

/// The scripted model on a loopback port.
class ScriptedModel {
  ScriptedModel._(this._server);
  final HttpServer _server;
  J _script = {'rules': <Object?>[]};
  List<J> _log = [];
  bool _released = false;
  List<void Function()> _held = [];
  List<({int n, Completer<void> done})> _waiters = [];

  String get baseURL => 'http://127.0.0.1:${_server.port}/v1';

  static Future<ScriptedModel> start() async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final model = ScriptedModel._(server);
    server.listen(model._handle);
    return model;
  }

  /// The scenario's rules from now on; the request log and the holds start again.
  void use(J script) {
    for (final h in _held) {
      h();
    }
    _script = script;
    _log = [];
    _released = false;
    _held = [];
    _waiters = [];
  }

  List<J> get requests => List.unmodifiable(_log);

  /// The `authorization` header of the last chat request ('' when none).
  String lastAuthorization = '';

  Future<void> waitForRequests(int n, {Duration timeout = const Duration(seconds: 20)}) {
    if (_log.length >= n) return Future.value();
    final done = Completer<void>();
    _waiters.add((n: n, done: done));
    return done.future.timeout(timeout);
  }

  /// Let every held answer go (and the ones held later go at once).
  void release() {
    _released = true;
    final held = _held;
    _held = [];
    for (final h in held) {
      h();
    }
  }

  Future<void> close() => _server.close(force: true);

  Future<void> _handle(HttpRequest request) async {
    final body = await utf8.decoder.bind(request).join();
    final path = request.uri.path;
    if (request.method == 'GET' && path == '/v1/models') {
      request.response
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'object': 'list',
            'data': [
              {'id': 'conformance', 'object': 'model'},
            ],
          }),
        );
      await request.response.close();
      return;
    }
    if (request.method != 'POST' || path != '/v1/chat/completions') {
      request.response.statusCode = 404;
      await request.response.close();
      return;
    }
    final J req;
    try {
      req = (jsonDecode(body.isEmpty ? '{}' : body) as Map).cast<String, Object?>();
    } catch (_) {
      request.response.statusCode = 400;
      await request.response.close();
      return;
    }
    _log.add(req);
    lastAuthorization = request.headers.value('authorization') ?? '';
    for (final w in _waiters.where((x) => _log.length >= x.n).toList()) {
      if (!w.done.isCompleted) w.done.complete();
    }
    _waiters = _waiters.where((x) => _log.length < x.n).toList();
    final reply = replyFor(_script, req);
    final done = Completer<void>();
    void answer() {
      try {
        _write(request, req, reply);
      } catch (_) {
        // the client went away
      }
      request.response.close().catchError((Object _) {}).whenComplete(() {
        if (!done.isCompleted) done.complete();
      });
    }

    if (reply['hold'] == true && !_released) {
      _held.add(answer);
    } else {
      answer();
    }
    await done.future;
  }

  void _write(HttpRequest request, J req, J reply) {
    {
      if (req['stream'] == true) {
        request.response
          ..statusCode = 200
          ..headers.set('content-type', 'text/event-stream')
          ..write(_streamBody(reply));
      } else {
        request.response
          ..statusCode = 200
          ..headers.contentType = ContentType.json
          ..write(_jsonBody(reply));
      }
    }
  }
}
