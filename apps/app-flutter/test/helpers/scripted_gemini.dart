// A scripted Gemini endpoint for the chat's runs: each model call answered by the stage its
// system instruction names ("You are the PLANNER" / "EXECUTOR" / "REPLANNER" / "SYNTHESIZER"),
// streamed or not, and a model of [refused] answered as Gemini answers a model the key's plan has
// no quota for at all (429 RESOURCE_EXHAUSTED, `limit: 0`, the free tier's metrics - the shape of
// the app's `tests/fixtures/model-errors.json`; placeholders, no key or account data). Every model
// call is kept: which model, which stage.

import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// Gemini's answer for a model a free-tier key cannot use at all.
Map<String, Object?> zeroQuotaBody(String model) => {
  'error': {
    'code': 429,
    'message':
        'You exceeded your current quota, please check your plan and billing details. For more '
        'information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits.\n'
        '* Quota exceeded for metric: generativelanguage.googleapis.com/'
        'generate_content_free_tier_input_token_count, limit: 0, model: $model\n'
        '* Quota exceeded for metric: generativelanguage.googleapis.com/'
        'generate_content_free_tier_requests, limit: 0, model: $model\n'
        'Please retry in 38.2s.',
    'status': 'RESOURCE_EXHAUSTED',
    'details': [
      {
        '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
        'violations': [
          {
            'quotaMetric':
                'generativelanguage.googleapis.com/generate_content_free_tier_input_token_count',
            'quotaId': 'GenerateContentInputTokensPerModelPerMinute-FreeTier',
            'quotaDimensions': {'location': 'global', 'model': model},
          },
        ],
      },
      {'@type': 'type.googleapis.com/google.rpc.RetryInfo', 'retryDelay': '38s'},
    ],
  },
};

/// An ordinary rate limit: a quota above zero, used up for now (retried, as the AI SDK does).
Map<String, Object?> rateLimitBody(String model) => {
  'error': {
    'code': 429,
    'message':
        'Quota exceeded for metric: generativelanguage.googleapis.com/'
        'generate_content_free_tier_requests, limit: 5, model: $model',
    'status': 'RESOURCE_EXHAUSTED',
  },
};

class ScriptedGemini {
  ScriptedGemini({Set<String>? refused, this.limited = const {}}) : refused = {...?refused};

  /// The models answered with a zero quota.
  final Set<String> refused;

  /// The models answered with an ordinary rate limit.
  final Set<String> limited;

  /// The answer in place of the scripted one.
  String? answer;

  /// Each model call: the model and the stage.
  final calls = <({String model, String stage})>[];

  /// The calls to [model].
  int callsTo(String model) => calls.where((c) => c.model == model).length;

  static String _stageOf(String system) {
    for (final s in const ['PLANNER', 'EXECUTOR', 'REPLANNER', 'SYNTHESIZER']) {
      if (system.contains('You are the $s')) return s.toLowerCase();
    }
    return 'other';
  }

  String _answer(String stage, bool json) => switch (stage) {
    'planner' when json => jsonEncode({
      'thought': 'One step.',
      'steps': [
        {'description': 'Answer the question', 'complexity': 'medium'},
      ],
    }),
    'planner' => 'One step.\n1. Answer the question',
    'replanner' => jsonEncode({'decision': 'finish', 'reason': 'done'}),
    'synthesizer' => answer ?? 'Paris is the capital of France.',
    _ => answer ?? 'The capital of France is Paris.',
  };

  late final http.Client client = MockClient((request) async {
    final match = RegExp(r'/models/([^:/]+):(\w+)').firstMatch(request.url.path);
    if (request.url.host != 'generativelanguage.googleapis.com' || match == null) {
      return http.Response('not here', 404);
    }
    final model = match.group(1)!;
    final body = jsonDecode(request.body) as Map<String, Object?>;
    final parts = ((body['systemInstruction'] as Map?)?['parts'] as List?) ?? const [];
    final system = parts.map((p) => (p as Map)['text'] ?? '').join('\n');
    final stage = _stageOf(system);
    calls.add((model: model, stage: stage));
    const json = {'content-type': 'application/json'};
    if (refused.contains(model)) {
      return http.Response(jsonEncode(zeroQuotaBody(model)), 429, headers: json);
    }
    if (limited.contains(model)) {
      return http.Response(jsonEncode(rateLimitBody(model)), 429, headers: json);
    }
    final structured =
        (body['generationConfig'] as Map?)?['responseMimeType'] == 'application/json';
    final chunk = {
      'candidates': [
        {
          'content': {
            'role': 'model',
            'parts': [
              {'text': _answer(stage, structured)},
            ],
          },
          'finishReason': 'STOP',
        },
      ],
      'usageMetadata': {'promptTokenCount': 10, 'candidatesTokenCount': 5, 'totalTokenCount': 15},
    };
    if (match.group(2) == 'streamGenerateContent') {
      return http.Response(
        'data: ${jsonEncode(chunk)}\n\n',
        200,
        headers: {'content-type': 'text/event-stream'},
      );
    }
    return http.Response(jsonEncode(chunk), 200, headers: json);
  });
}
