// A model the key cannot use (`app/unavailable.dart`, the app's `watchModel` and
// `describeUnavailable`): the watched client of the model calls, which model a request is for, and
// the sentence the chat says. The chat end to end is in `demo_app_test.dart`.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/helpers.dart';
import 'package:dudko_agent_app/app/search.dart' show isModelUnavailable;
import 'package:dudko_agent_app/app/unavailable.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'helpers/scripted_gemini.dart';

const _gemini = 'https://generativelanguage.googleapis.com/v1beta';

ModelInfo _model(String id, String label) => ModelInfo(id: id, label: label, tools: true);

void main() {
  test('which model a call is for: Gemini by its path, the others by the body', () {
    expect(
      modelOfRequest(
        http.Request('POST', Uri.parse('$_gemini/models/gemini-4-carbon:generateContent')),
      ),
      'gemini-4-carbon',
    );
    expect(
      modelOfRequest(
        http.Request(
          'POST',
          Uri.parse('$_gemini/models/gemini-4-neon:streamGenerateContent?alt=sse'),
        ),
      ),
      'gemini-4-neon',
    );
    final openai = http.Request('POST', Uri.parse('https://api.openai.com/v1/chat/completions'))
      ..body = jsonEncode({'model': 'gpt-6'});
    expect(modelOfRequest(openai), 'gpt-6');
    final anthropic = http.Request('POST', Uri.parse('https://api.anthropic.com/v1/messages'))
      ..body = jsonEncode({'model': 'claude-x'});
    expect(modelOfRequest(anthropic), 'claude-x');
    // A listing, an embedding, a body that is not JSON: no model call.
    expect(modelOfRequest(http.Request('GET', Uri.parse('$_gemini/models'))), isNull);
    final embed = http.Request('POST', Uri.parse('https://api.openai.com/v1/embeddings'))
      ..body = jsonEncode({'model': 'e'});
    expect(modelOfRequest(embed), isNull);
    final broken = http.Request('POST', Uri.parse('https://api.openai.com/v1/chat/completions'))
      ..body = 'not json';
    expect(modelOfRequest(broken), isNull);
  });

  test("a person's server: a gateway's refusals of a model it lists, and no others", () {
    bool gone(int status, Object? body) =>
        isModelUnavailable('local:gw1', (status: status, body: body));
    Map<String, Object?> gateway(int code, {int status = 400}) => {
      'success': false,
      'error': [
        {'code': code, 'message': 'x'},
      ],
      'name': 'AiGatewayError',
      'httpCode': status,
      'internalCode': code,
      'message': 'x',
    };
    Map<String, Object?> workers(int code, int status) => {
      'name': 'AiError',
      'internalCode': code,
      'httpCode': status,
      'message': 'x',
    };
    expect(gone(400, gateway(2008)), isTrue);
    expect(gone(501, gateway(2020, status: 501)), isTrue);
    expect(gone(403, gateway(2049, status: 403)), isTrue);
    expect(gone(410, workers(5028, 410)), isTrue);
    expect(gone(400, workers(5007, 400)), isTrue);
    expect(
      gone(404, {
        'error': {'message': 'model "a/b/c" not found, try pulling it first'},
      }),
      isTrue,
    );
    // Anything else is a failed run, not a model to set aside.
    expect(gone(400, gateway(2001)), isFalse);
    expect(gone(500, workers(3001, 500)), isFalse);
    expect(
      gone(403, {
        'error': {'message': 'Forbidden'},
      }),
      isFalse,
    );
    expect(
      gone(400, {
        'error': {'message': 'max_tokens is too large'},
      }),
      isFalse,
    );
  });

  group('the watched client', () {
    late List<(String, String)> reported;
    late http.Response Function() answer;
    late UnavailableWatch client;
    setUp(() {
      reported = [];
      client = UnavailableWatch(
        MockClient((_) async => answer()),
        providerOf: (url) => url.host == 'generativelanguage.googleapis.com' ? 'google' : null,
        onUnavailable: (p, m) => reported.add((p, m)),
      );
    });

    Future<http.Response> post(String url) async => http.Response.fromStream(
      await client.send(http.Request('POST', Uri.parse(url))..body = '{}'),
    );

    test('GUARD: a zero quota is reported, not retryable, and carries no provider text', () async {
      answer = () => http.Response(jsonEncode(zeroQuotaBody('gemini-4-carbon')), 429);
      final res = await post('$_gemini/models/gemini-4-carbon:generateContent');
      expect(reported, [('google', 'gemini-4-carbon')]);
      expect(res.statusCode, unavailableStatus);
      expect(ApiCallError(message: '', statusCode: res.statusCode).isRetryable, isFalse);
      final error = (jsonDecode(res.body) as Map)['error'] as Map;
      expect(
        error['message'],
        'The model gemini-4-carbon is not available with this key '
        '[provider google 429 RESOURCE_EXHAUSTED].',
      );
      expect(res.body, isNot(contains('quota')));
    });

    test('GUARD: an ordinary rate limit passes as it came (the core retries it)', () async {
      final body = jsonEncode(rateLimitBody('gemini-4-carbon'));
      answer = () => http.Response(body, 429, headers: {'retry-after': '1'});
      final res = await post('$_gemini/models/gemini-4-carbon:generateContent');
      expect(reported, isEmpty);
      expect(res.statusCode, 429);
      expect(res.body, body);
      expect(res.headers['retry-after'], '1');
    });

    test('a key refused, a success and another host pass as they came', () async {
      answer = () => http.Response(
        jsonEncode({
          'error': {
            'code': 400,
            'status': 'INVALID_ARGUMENT',
            'details': [
              {'reason': 'API_KEY_INVALID'},
            ],
          },
        }),
        400,
      );
      expect((await post('$_gemini/models/gemini-4-carbon:generateContent')).statusCode, 400);
      answer = () => http.Response('{"candidates":[]}', 200);
      expect(
        (await post('$_gemini/models/gemini-4-carbon:generateContent')).body,
        '{"candidates":[]}',
      );
      answer = () => http.Response(jsonEncode(zeroQuotaBody('m')), 429);
      final other = await post('https://example.com/v1beta/models/m:generateContent');
      expect(other.statusCode, 429, reason: 'not a connected provider: not judged');
      expect(reported, isEmpty);
    });

    test('a model Gemini does not have (404 NOT_FOUND) is unavailable too', () async {
      answer = () => http.Response(
        jsonEncode({
          'error': {'code': 404, 'message': 'models/x is not found', 'status': 'NOT_FOUND'},
        }),
        404,
      );
      final res = await post('$_gemini/models/x:generateContent');
      expect(reported, [('google', 'x')]);
      expect(res.statusCode, unavailableStatus);
    });
  });

  test('the sentence: the model, its roles; the provider with several; a helper', () {
    final carbon = _model('gemini-4-carbon', 'Gemini 4 Carbon');
    final hydrogen = _model('gemini-4-hydrogen', 'Gemini 4 Hydrogen');
    final picks = RolePicks(
      RolePick(carbon, const PickReason('newest'), 'google'),
      RolePick(carbon, const PickReason('newest'), 'google'),
      RolePick(hydrogen, const PickReason('newest'), 'google'),
    );
    final helper = HelperProfile(
      name: 'claude',
      provider: 'anthropic',
      model: _model('claude-x', 'Claude X'),
      description: '',
    );
    final models = describeUnavailable(
      [
        (provider: 'google', id: 'gemini-4-carbon'),
        (provider: 'google', id: 'gemini-4-carbon'),
        (provider: 'anthropic', id: 'claude-x'),
        (provider: 'openai', id: 'gpt-x'),
      ],
      picks,
      [helper],
    );
    expect(models.length, 3, reason: 'each model once');
    expect(
      unavailableText(models[0], named: false, providerName: 'Google AI'),
      'Gemini 4 Carbon (Smart, Balanced) is not available with this key.',
    );
    expect(
      unavailableText(models[0], named: true, providerName: 'Google AI'),
      'Gemini 4 Carbon · Google AI (Smart, Balanced) is not available with this key.',
    );
    expect(
      unavailableText(models[1], named: true, providerName: 'Anthropic'),
      'Claude X · Anthropic (ask_model claude) is not available with this key.',
    );
    expect(
      unavailableText(models[2], named: false, providerName: 'OpenAI'),
      'gpt-x (—) is not available with this key.',
    );
  });
}
