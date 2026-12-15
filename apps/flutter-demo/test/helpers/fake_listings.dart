// The providers' model listings for the tests: the Dart core's recorded-shape fixtures (fields
// only, no key) answered by host, every request kept (where it went, with which key), and a key
// that starts with `bad` refused with 401 - as a provider refuses a key it does not know.

import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _fixtures = '../../packages/agent-dart/test/fixtures/models';

String? _providerOf(String host) {
  if (host == 'generativelanguage.googleapis.com') return 'google';
  if (host == 'api.anthropic.com') return 'anthropic';
  if (host == 'api.openai.com') return 'openai';
  if (host == 'api.deepseek.com') return 'deepseek';
  if (host.contains('dashscope')) return 'qwen';
  if (host.contains('moonshot')) return 'kimi';
  if (host == 'openrouter.ai') return 'openrouter';
  return null;
}

class FakeListings {
  /// Each request: its host and the key it carried (whichever header).
  final requests = <({String host, String key})>[];

  late final http.Client client = MockClient((request) async {
    final key =
        request.headers['x-goog-api-key'] ??
        request.headers['x-api-key'] ??
        (request.headers['authorization'] ?? '').replaceFirst('Bearer ', '');
    requests.add((host: request.url.host, key: key));
    final provider = _providerOf(request.url.host);
    if (provider == null) return http.Response('not here', 404);
    if (key.startsWith('bad')) return http.Response('{"error":"no"}', 401);
    if (provider == 'openrouter' && request.url.path.endsWith('/key')) {
      return http.Response(jsonEncode({'data': {}}), 200);
    }
    final name = provider == 'openrouter' && request.url.path.contains('embeddings')
        ? 'openrouter-embeddings'
        : '$provider-models';
    Object? body = jsonDecode(File('$_fixtures/$name.json').readAsStringSync());
    // Anthropic's fixture is its two pages, by `after_id`.
    if (body is Map && body['pages'] is List) {
      final pages = body['pages'] as List;
      body = request.url.queryParameters['after_id'] == null ? pages[0] : pages[1];
    }
    return http.Response(jsonEncode(body), 200, headers: {'content-type': 'application/json'});
  });
}
