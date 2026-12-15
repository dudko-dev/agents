// One loopback server that answers like the Gemini API does to a grounded search - the one
// built-in provider of `config.search` - in the shapes the TypeScript cores' helper
// (`packages/agent-web/tests/helpers/search-server.ts`) recorded from the live API (made-up
// content, the real structure):
//   POST /v1beta/models/{model}:generateContent   header x-goog-api-key
//   -> { candidates: [{ content, groundingMetadata: { groundingChunks, groundingSupports, ... } }],
//        usageMetadata }
// Strict where the real API is: a wrong key is HTTP 400 API_KEY_INVALID, an unknown model 404.
// Never a real key: tests pass a made-up one.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

typedef SearchHit = ({
  String method,
  String path,
  String? model,
  Map<String, String> query,
  Map<String, String> headers,
  Object? body,
});

/// The host of a real result link, and the shape of one (the token is made up).
const redirectHost = 'vertexaisearch.cloud.google.com';
String redirectLink(int n) =>
    'https://$redirectHost/grounding-api-redirect/AUZIYQE${'$n'.padLeft(2, '0')}xYjcQPv4h58To2AahCTgx-Eo7YCzkVal_OMGp4sC2Q==';

final defaultItems = <Map<String, Object?>>[
  {'title': 'docs.example.com', 'url': redirectLink(1), 'text': 'Run the installer, then restart.'},
  {'title': 'example.org', 'url': redirectLink(2), 'text': 'It worked for me.'},
  {'title': 'example.net', 'url': redirectLink(3), 'text': 'A long story about installing.'},
];

/// What one recorded call reported: 8 + 35 tokens in, 92 out.
const defaultUsage = <String, Object?>{
  'promptTokenCount': 8,
  'candidatesTokenCount': 92,
  'totalTokenCount': 135,
  'toolUsePromptTokenCount': 35,
  'serviceTier': 'standard',
};

const _statusCode = {
  400: 'INVALID_ARGUMENT',
  401: 'UNAUTHENTICATED',
  403: 'PERMISSION_DENIED',
  404: 'NOT_FOUND',
  429: 'RESOURCE_EXHAUSTED',
  500: 'INTERNAL',
};

/// Misbehaviour, one thing at a time: `{'kind': 'status', 'status': 429, 'echoKey': true}`,
/// `{'kind': 'redirect', 'to': url}`, `{'kind': 'not-json'}`, `{'kind': 'huge', 'bytes': n}`,
/// `{'kind': 'hang'}`.
class LocalSearch {
  LocalSearch._(this._server);
  final HttpServer _server;
  final hits = <SearchHit>[];
  final _never = Completer<void>();
  int get port => _server.port;
  String get url => 'http://127.0.0.1:$port';
  Future<void> close() async {
    if (!_never.isCompleted) _never.complete();
    await _server.close(force: true);
  }
}

final _generate = RegExp(r'^/v1beta/models/([^/:]+):generateContent$');

Future<LocalSearch> startLocalSearch({
  required String key,
  List<Map<String, Object?>>? items,
  String? answer,
  bool supports = true,
  Map<String, Object?>? usage = defaultUsage,
  String? model,
  Map<String, Object?>? fault,
}) async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  final srv = LocalSearch._(server);
  final sources = items ?? defaultItems;
  server.listen((req) async {
    final raw = await utf8.decodeStream(req);
    Object? body;
    try {
      body = raw.isEmpty ? null : jsonDecode(raw);
    } on FormatException {
      body = raw;
    }
    final m = _generate.firstMatch(req.uri.path);
    final asked = m == null ? null : Uri.decodeComponent(m.group(1)!);
    final headers = <String, String>{};
    req.headers.forEach((k, v) => headers[k] = v.join(','));
    srv.hits.add((
      method: req.method,
      path: req.uri.path,
      model: asked,
      query: req.uri.queryParameters,
      headers: headers,
      body: body,
    ));
    final res = req.response;
    Future<void> json(int status, Object? value) async {
      res
        ..statusCode = status
        ..headers.set('content-type', 'application/json; charset=UTF-8')
        ..write(jsonEncode(value));
      await res.close();
    }

    // A Google API error: a code, a sentence, a status word, sometimes details.
    Future<void> refuse(int status, String message, [String? code, String? reason]) =>
        json(status, {
          'error': {
            'code': status,
            'message': message,
            'status': code ?? _statusCode[status] ?? 'UNKNOWN',
            if (reason != null)
              'details': [
                {'@type': 'type.googleapis.com/google.rpc.ErrorInfo', 'reason': reason},
              ],
          },
        });

    try {
      switch (fault?['kind']) {
        case 'status':
          // Like an API that repeats what it was sent in its error.
          return await refuse(
            fault!['status'] as int,
            fault['echoKey'] == true
                ? 'the key $key is not valid here'
                : 'You exceeded your current quota, please check your plan and billing details.',
            fault['code'] as String?,
            fault['reason'] as String?,
          );
        case 'redirect':
          res
            ..statusCode = 302
            ..headers.set('location', fault!['to'] as String);
          return await res.close();
        case 'not-json':
          res
            ..headers.set('content-type', 'text/html')
            ..write('<html>login</html>');
          return await res.close();
        case 'huge':
          res
            ..headers.set('content-type', 'application/json')
            ..write('{"pad":"${'x' * (fault!['bytes'] as int)}"}');
          return await res.close();
        case 'hang':
          await srv._never.future;
          return;
      }
      if (m == null || req.method != 'POST') {
        res.statusCode = 404;
        return await res.close();
      }
      if (req.headers.value('x-goog-api-key') != key) {
        return await refuse(
          400,
          'API key not valid. Please pass a valid API key.',
          'INVALID_ARGUMENT',
          'API_KEY_INVALID',
        );
      }
      if (model != null && asked != model) {
        return await refuse(404, 'This model models/$asked is no longer available to new users.');
      }
      final text = answer ?? sources.map((i) => i['text']).whereType<String>().join(' ');
      await json(200, {
        'candidates': [
          {
            'content': {
              'parts': [
                {'text': text},
              ],
              'role': 'model',
            },
            'finishReason': 'STOP',
            'groundingMetadata': sources.isEmpty
                ? <String, Object?>{}
                : {
                    'searchEntryPoint': {'renderedContent': '<div class="container"></div>'},
                    'groundingChunks': [
                      for (final i in sources)
                        {
                          'web': {'uri': i['url'], 'title': i['title']},
                        },
                    ],
                    if (supports)
                      'groundingSupports': [
                        for (var n = 0; n < sources.length; n += 1)
                          if (sources[n]['text'] != null)
                            {
                              'segment': {'text': sources[n]['text']},
                              'groundingChunkIndices': [n],
                            },
                      ],
                  },
          },
        ],
        'usageMetadata': ?usage,
        'modelVersion': asked,
      });
    } on Object {
      // the client went away
    }
  });
  return srv;
}
