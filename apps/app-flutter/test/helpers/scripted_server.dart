// A scripted OpenAI-compatible server for the app's tests, shaped like a gateway: it lists the ids
// given and answers the run's calls - keeping, of each, the model asked and its output cap.

import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// Ids shaped like a gateway's long list: [count] models over [groups] vendors.
List<String> gatewayIds({int count = 240, int groups = 6}) => [
  for (var i = 0; i < count; i++) 'vendor-${i % groups}/model-$i',
];

class ScriptedServer {
  ScriptedServer(this.ids, {this.windows = const {}, this.refuse = const {}});

  List<String> ids;

  /// The windows the listing names (`max_model_len`), by id: the others name none.
  final Map<String, int> windows;

  /// Models answered with this status and words instead of a completion.
  final Map<String, (int, String)> refuse;

  /// Each chat completion: the model asked, the stage that asked and its `max_tokens`.
  final calls = <({String model, String stage, int? maxTokens})>[];

  /// Each listing request's path.
  final listed = <String>[];

  late final http.Client client = MockClient(_answer);

  static const _json = {'content-type': 'application/json'};

  Future<http.Response> _answer(http.Request request) async {
    if (request.method == 'GET') {
      listed.add(request.url.path);
      return http.Response(
        jsonEncode({
          'object': 'list',
          'data': [
            for (final id in ids) {'id': id, if (windows[id] != null) 'max_model_len': windows[id]},
          ],
        }),
        200,
        headers: _json,
      );
    }
    final sent = jsonDecode(request.body) as Map<String, Object?>;
    final model = sent['model'] as String;
    final system = '${((sent['messages'] as List).first as Map)['content']}';
    final stage = system.contains('You are the PLANNER') || system.contains('You are the Planner')
        ? 'planner'
        : system.contains('Synthesizer') || system.contains('SYNTHESIZER')
        ? 'synthesizer'
        : 'other';
    calls.add((model: model, stage: stage, maxTokens: sent['max_tokens'] as int?));
    if (refuse[model] case (final status, final words)) {
      return http.Response(
        jsonEncode({
          'error': {'message': words},
        }),
        status,
        headers: _json,
      );
    }
    final answer = stage == 'planner'
        ? jsonEncode({
            'thought': 'One step.',
            'steps': [
              {'description': 'Answer', 'complexity': 'medium'},
            ],
          })
        : 'Paris.';
    final choice = {
      'index': 0,
      'finish_reason': 'stop',
      sent['stream'] == true ? 'delta' : 'message': {'role': 'assistant', 'content': answer},
    };
    final body = jsonEncode({
      'choices': [choice],
    });
    return sent['stream'] == true
        ? http.Response(
            'data: $body\n\ndata: [DONE]\n\n',
            200,
            headers: {'content-type': 'text/event-stream'},
          )
        : http.Response(body, 200, headers: _json);
  }
}
