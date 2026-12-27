// A scripted Cloudflare AI Gateway for the app's tests: its `/compat` listing, chat and
// embeddings and the Workers AI route, in the shapes the real ones answer with. Every request is
// kept. The address, the token and the Access service token are made up.

import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const gatewayHost = 'ai.example.test';
const gatewayRoot = 'https://$gatewayHost';
const gwToken = 'gw-token-FAKE-0001';
const gwAccessId = 'access-id-FAKE-0002';
const gwAccessSecret = 'access-secret-FAKE-0003';

/// What `/compat/models` lists: a few vendors, Workers AI ids with their `@`, and two without
/// (which the route does not know).
const gatewayListed = [
  'openai/gpt-5.2',
  'openai/gpt-5-mini',
  'anthropic/claude-sonnet-4-5',
  'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  'workers-ai/@cf/openai/gpt-oss-120b',
  'openai/text-embedding-3-small',
  'workers-ai/@cf/baai/bge-m3',
  'workers-ai/@cf/deepgram/aura-2-en',
  'workers-ai/@cf/openai/whisper-large-v3-turbo',
  'workers-ai/llama-3.1-8b-instruct',
  'workers-ai/bge-m3',
];

/// A refusal of a chat call, as `/compat` answers it.
typedef GatewayRefused = ({int status, Map<String, Object?> body});

const retired410 = (
  status: 410,
  body: <String, Object?>{
    'name': 'AiError',
    'internalCode': 5028,
    'httpCode': 410,
    'message': 'AiError: This model has been deprecated.',
  },
);

const retired5028 = (
  status: 400,
  body: <String, Object?>{
    'success': false,
    'errors': [
      {'code': 5028, 'message': 'AiError: This model has been deprecated.'},
    ],
  },
);

const noSuch5007 = (
  status: 400,
  body: <String, Object?>{
    'name': 'AiError',
    'internalCode': 5007,
    'httpCode': 400,
    'message': 'No such model',
  },
);

const licence5016 = (
  status: 403,
  body: <String, Object?>{
    'name': 'AiError',
    'internalCode': 5016,
    'httpCode': 403,
    'message': 'Model Agreement: Prior to using this model, you must submit the prompt \'agree\'.',
  },
);

/// The gateway's own refusal of a token: no code of a model.
const forbidden403 = (
  status: 403,
  body: <String, Object?>{
    'success': false,
    'error': [
      {'code': 2009, 'message': 'Unauthorized'},
    ],
  },
);

final gatewayPng = Uint8List.fromList([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
final gatewayMp3 = Uint8List.fromList([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]);

class ScriptedGateway {
  ScriptedGateway({this.listed = gatewayListed});

  List<String> listed;

  /// Models whose chat calls are refused.
  final refused = <String, GatewayRefused>{};

  /// When set, the next chat model asked is refused so, and stays refused ([refused]).
  GatewayRefused? refuseNext;

  /// Every request as it was sent.
  final requests = <http.Request>[];

  /// Each chat call: the model asked and the stage that asked.
  final calls = <({String model, String stage})>[];

  /// The models [calls] asked, in order.
  List<String> get asked => [for (final c in calls) c.model];

  /// The requests whose path ends with [suffix].
  List<http.Request> to(String suffix) => [
    for (final r in requests)
      if (r.url.path.endsWith(suffix)) r,
  ];

  late final http.Client client = MockClient(_answer);

  static const _json = {'content-type': 'application/json'};

  http.Response _say(Object? body, [int status = 200]) =>
      http.Response(jsonEncode(body), status, headers: _json);

  Future<http.Response> _answer(http.Request request) async {
    requests.add(request);
    final path = request.url.path;
    if (request.method == 'GET' && path.endsWith('/compat/models')) {
      return _say({
        'object': 'list',
        'data': [
          for (final id in listed) {'id': id},
        ],
      });
    }
    if (path.contains('/workers-ai/')) {
      if (path.contains('/deepgram/')) {
        return http.Response.bytes(gatewayMp3, 200, headers: {'content-type': 'audio/mpeg'});
      }
      return _say({
        'success': true,
        'result': path.contains('whisper')
            ? {'text': 'hello there'}
            : {'image': base64Encode(gatewayPng)},
      });
    }
    final sent = jsonDecode(request.body) as Map<String, Object?>;
    if (path.endsWith('/compat/embeddings')) {
      final input = sent['input'] as List;
      return _say({
        'data': [
          for (var i = 0; i < input.length; i++) {'index': i, 'embedding': List.filled(8, 0.5)},
        ],
      });
    }
    if (!path.endsWith('/compat/chat/completions')) return http.Response('not here', 404);
    final model = sent['model'] as String;
    final system = '${((sent['messages'] as List).first as Map)['content']}';
    final stage = system.contains('You are the PLANNER') || system.contains('You are the Planner')
        ? 'planner'
        : system.contains('Synthesizer') || system.contains('SYNTHESIZER')
        ? 'synthesizer'
        : 'other';
    calls.add((model: model, stage: stage));
    if (refuseNext case final next?) {
      refused[model] = next;
      refuseNext = null;
    }
    if (refused[model] case final no?) return _say(no.body, no.status);
    final answer = stage == 'planner'
        ? jsonEncode({
            'thought': 'One step.',
            'steps': [
              {'description': 'Answer', 'complexity': 'medium'},
            ],
          })
        : 'Paris.';
    final stream = sent['stream'] == true;
    final body = jsonEncode({
      'choices': [
        {
          'index': 0,
          'finish_reason': 'stop',
          stream ? 'delta' : 'message': {'role': 'assistant', 'content': answer},
        },
      ],
    });
    return stream
        ? http.Response(
            'data: $body\n\ndata: [DONE]\n\n',
            200,
            headers: {'content-type': 'text/event-stream'},
          )
        : http.Response(body, 200, headers: _json);
  }
}
