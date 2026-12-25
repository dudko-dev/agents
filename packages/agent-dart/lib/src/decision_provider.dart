// `config.decisionModel` as a spec (`decision-provider.ts`): a decision model the agent calls
// itself, with the user's key. The key is never written into the config: `credentialRef` names it
// in the agent's `CredentialStore`. The request goes through a guarded post: exactly the API's
// scheme, host and port, POST only, no redirect, the answer's size and time bounded, and - unless
// `allowPrivateNetwork` - no private or loopback address. A security boundary: every guard has a
// test (test/decision_test.dart) and a mutation check.
//
// Built in: Google's and OpenAI's Decisions APIs, OpenRouter's (Jev and the others it routes to),
// and an OpenAI-compatible server of yours that returns token logprobs. The browser core reaches
// the first three through the AI SDK's providers; here they are spoken over plain HTTP, the same
// requests and answers.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'abort.dart';
import 'decision.dart';
import 'decision_logprobs.dart';
import 'json.dart';
import 'llm/model.dart' show LanguageModel;
import 'providers/google.dart' show GoogleModel;
import 'providers/openai_compatible.dart' show OpenAICompatibleModel;
import 'providers/registry.dart';

/// 'google' | 'openai' | 'openrouter' | 'openai-compatible'
const decisionProviders = ['google', 'openai', 'openrouter', 'openai-compatible'];

const _decisionBaseUrl = {
  'google': 'https://generativelanguage.googleapis.com/v1beta',
  'openai': 'https://api.openai.com/v1',
  'openrouter': 'https://openrouter.ai/api/alpha',
};

/// An answer is a few hundred bytes; a megabyte is not an answer.
const decisionMaxResponseBytes = 1000000;

/// The guard's own ceiling. The decision's real deadline is `decision.timeoutMs`.
const decisionRequestTimeoutMs = 15000;

/// `config.decisionModel` as a spec (`IDecisionModelSpec`).
class DecisionModelSpec {
  const DecisionModelSpec({
    required this.providerType,
    required this.model,
    this.credentialRef,
    this.baseURL,
    this.headers,
    this.allowPrivateNetwork = false,
    this.httpClient,
  });
  final String providerType;

  /// e.g. 'gemini-decision-1', 'gpt-6-luna', 'typesafe/jev-1.13', or your server's model.
  final String model;

  /// Where the API key is kept in the agent's `CredentialStore` (a local server needs none).
  final String? credentialRef;

  /// Replaces the public endpoint (a gateway of yours that holds the key). Required for
  /// 'openai-compatible': the server's `/v1` base.
  final String? baseURL;
  final Map<String, String>? headers;

  /// Let the API itself be on a private / loopback address (a local server). Widens nothing else.
  final bool allowPrivateNetwork;

  /// The client under the guard (default a new `http.Client`). Dart only.
  final http.Client? httpClient;
}

Uri decisionBaseUrl(DecisionModelSpec spec) {
  final raw = spec.baseURL ?? _decisionBaseUrl[spec.providerType];
  if (raw == null) {
    throw ArgumentError(
      'decisionModel: provider "${spec.providerType}" needs a baseURL (your server\'s /v1)',
    );
  }
  final url = Uri.tryParse(raw);
  if (url == null || !url.hasScheme || url.host.isEmpty) {
    throw ArgumentError(
      'decisionModel: baseURL "${raw.length > 80 ? raw.substring(0, 80) : raw}" is not a URL',
    );
  }
  if (url.scheme != 'https' && url.scheme != 'http') {
    throw ArgumentError('decisionModel: baseURL must be http(s)');
  }
  return url;
}

final _ipv4 = RegExp(r'^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$');

/// A host that names a private, loopback, link-local or unspecified address (by its literal:
/// `localhost`, 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, 0/8, ::1, fc00::/7,
/// fe80::/10, an IPv4-mapped one of those).
bool isPrivateHost(String host) {
  var h = host.toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.substring(1, h.length - 1);
  if (h.endsWith('.')) h = h.substring(0, h.length - 1);
  if (h == 'localhost' || h.endsWith('.localhost')) return true;
  if (h.startsWith('::ffff:')) h = h.substring(7);
  final m = _ipv4.firstMatch(h);
  if (m != null) {
    final a = int.parse(m.group(1)!);
    final b = int.parse(m.group(2)!);
    return a == 0 ||
        a == 10 ||
        a == 127 ||
        (a == 169 && b == 254) ||
        (a == 172 && b >= 16 && b <= 31) ||
        (a == 192 && b == 168) ||
        (a == 100 && b >= 64 && b <= 127);
  }
  if (h.contains(':')) {
    if (h == '::' || h == '::1') return true;
    final first = h.split(':').first;
    final word = int.tryParse(first.isEmpty ? '0' : first, radix: 16) ?? 0;
    return (word & 0xfe00) == 0xfc00 || (word & 0xffc0) == 0xfe80;
  }
  return false;
}

int _portOf(Uri u) => u.hasPort ? u.port : (u.scheme == 'https' ? 443 : 80);

/// The post the decision call is made through: exactly [base]'s scheme, host and port, POST only
/// (it is the only thing it does), no redirect, the answer bounded in bytes and time. It is not
/// the model's own client policy and takes nothing from it.
DecisionPost guardedDecisionPost(
  Uri base, {
  bool allowPrivateNetwork = false,
  http.Client? client,
  int maxResponseBytes = decisionMaxResponseBytes,
  int timeoutMs = decisionRequestTimeoutMs,
}) => (url, headers, body, signal) async {
  if (url.scheme != base.scheme ||
      url.host.toLowerCase() != base.host.toLowerCase() ||
      _portOf(url) != _portOf(base)) {
    throw StateError('decisionModel: ${url.origin} is not the decision API\'s origin');
  }
  if (!allowPrivateNetwork && isPrivateHost(url.host)) {
    throw StateError(
      'decisionModel: ${url.host} is a private or loopback address (allowPrivateNetwork is off)',
    );
  }
  signal?.throwIfAborted();
  final c = client ?? http.Client();
  final timeout = AbortController();
  final timer = Timer(Duration(milliseconds: timeoutMs), () {
    timeout.abort(TimeoutError('the decision API did not answer within $timeoutMs ms'));
  });
  final both = signal == null ? timeout.signal : AbortSignal.any([signal, timeout.signal]);
  try {
    final req = http.AbortableRequest('POST', url, abortTrigger: both.whenAborted)
      ..followRedirects = false
      ..headers.addAll(headers)
      ..body = body;
    final res = await c.send(req);
    if (res.isRedirect || (res.statusCode >= 300 && res.statusCode < 400)) {
      throw StateError(
        'decisionModel: the decision API answered a redirect, which is not followed',
      );
    }
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in res.stream) {
      bytes.add(chunk);
      if (bytes.length > maxResponseBytes) {
        throw StateError('decisionModel: the answer is larger than $maxResponseBytes bytes');
      }
    }
    return (status: res.statusCode, body: utf8.decode(bytes.takeBytes(), allowMalformed: true));
  } on http.RequestAbortedException {
    throw both.reason ?? AbortError();
  } finally {
    timer.cancel();
    both.dispose();
    if (client == null) c.close();
  }
};

/// The question key sent to an API: the agent's own ids could break a vendor's key rules.
const _questionKey = 'decision';

String _criterion(DecisionOption o) =>
    o.description != null && o.description!.trim().isNotEmpty ? o.description! : o.id;

// The API refuses an empty state (Google's answers 400 "Missing text in content"), and a question
// asked without a context is its own subject.
String _stateOf(DecisionQuestion q) =>
    q.context != null && q.context!.trim().isNotEmpty ? q.context! : q.prompt;

int? _int(Object? v) => v is num ? v.toInt() : null;

Never _apiError(String provider, ({int status, String body}) r) {
  var message = '';
  final j = tryJsonDecode(r.body);
  if (j is Map) {
    final e = j['error'];
    message = e is String ? e : (e is Map ? '${e['message'] ?? ''}' : '');
  }
  throw StateError(
    'decisionModel: $provider answered ${r.status}${message.isNotEmpty ? ': ${message.length > 120 ? '${message.substring(0, 120)}…' : message}' : ''}',
  );
}

/// One of the Decisions APIs over HTTP: the same request and answer as the AI SDK's provider.
class HttpDecisionModel implements DecisionModel {
  HttpDecisionModel({
    required this.providerType,
    required this.model,
    required this.base,
    required this.post,
    this.apiKey,
    this.headers,
    String? name,
  }) : name = name ?? '$providerType:$model';
  final String providerType;
  final String model;
  final Uri base;
  final DecisionPost post;
  final String? apiKey;
  final Map<String, String>? headers;
  @override
  final String name;

  Uri get _url => Uri.parse('${base.toString().replaceAll(RegExp(r'/+$'), '')}/decisions');

  @override
  Future<DecisionAnswer> decide(DecisionQuestion question, DecisionCallOptions call) async {
    final key = apiKey;
    final auth = switch (providerType) {
      'google' => {'x-goog-api-key': ?key},
      _ => {if (key != null) 'authorization': 'Bearer $key'},
    };
    final Object body = switch (providerType) {
      'google' => {
        'model': model,
        'input': [
          {'type': 'text', 'text': _stateOf(question)},
        ],
        'questions': {
          _questionKey: {
            'type': 'choice',
            'instructions': question.prompt,
            'criteria': {for (final o in question.options) o.id: _criterion(o)},
          },
        },
      },
      'openai' => {
        'model': model,
        'input': [
          {
            'role': 'user',
            'content': [
              {'type': 'input_text', 'text': _stateOf(question)},
            ],
          },
        ],
        'questions': [
          {
            'type': 'choice',
            'name': _questionKey,
            'instructions': question.prompt,
            'choices': [
              for (final o in question.options) {'value': o.id, 'description': _criterion(o)},
            ],
          },
        ],
      },
      _ => {
        'model': model,
        'state': [
          {'type': 'text', 'text': _stateOf(question)},
        ],
        'questions': {
          _questionKey: {
            'type': 'choice',
            'instructions': question.prompt,
            'criteria': {for (final o in question.options) o.id: _criterion(o)},
          },
        },
      },
    };
    final r = await post(
      _url,
      {'content-type': 'application/json', ...?headers, ...auth},
      jsonEncode(body),
      call.abortSignal,
    );
    if (r.status < 200 || r.status >= 300) _apiError(providerType, r);
    final j = tryJsonDecode(r.body);
    if (j is! Map) throw StateError('decisionModel: $providerType did not answer JSON');
    Object? choice;
    Map<String, Object?> probabilities = const {};
    ({int? inputTokens, int? outputTokens})? usage;
    final u = j['usage'];
    if (providerType == 'openai') {
      final answers = j['answers'];
      final answer = answers is List
          ? answers
                .whereType<Map<dynamic, dynamic>>()
                .where((a) => a['name'] == _questionKey)
                .firstOrNull
          : null;
      if (answer != null && answer['type'] == 'choice') {
        choice = answer['choice'];
        final list = answer['probabilities'];
        probabilities = {
          if (list is List)
            for (final p in list.whereType<Map<dynamic, dynamic>>())
              '${p['value']}': p['probability'],
        };
      }
      if (u is Map) {
        usage = (inputTokens: _int(u['input_tokens']), outputTokens: _int(u['output_tokens']));
      }
    } else {
      final answers = j['answers'];
      final answer = answers is Map ? answers[_questionKey] : null;
      if (answer is Map && answer['type'] == 'choice') {
        choice = answer['choice'];
        final p = answer['probabilities'];
        if (p is Map) probabilities = {for (final e in p.entries) '${e.key}': e.value};
      }
      if (u is Map) {
        usage = providerType == 'google'
            ? (
                inputTokens: _int(u['total_input_tokens']),
                outputTokens: _int(u['total_output_tokens']),
              )
            : (inputTokens: _int(u['input_tokens']), outputTokens: _int(u['output_tokens']));
      }
    }
    final c = choice is String ? choice : '';
    final probability = probabilities[c];
    return DecisionAnswer(
      choice: c,
      // A model that returns no distribution gets confidence 0, so its answers are never used:
      // a threshold needs a probability, not a guess at one.
      confidence: probability is num ? probability.toDouble() : 0,
      usage: usage,
    );
  }
}

bool _isSpec(Object? input) => input is DecisionModelSpec;

void _validate(DecisionModelSpec spec, CredentialStore? credentials) {
  if (!decisionProviders.contains(spec.providerType)) {
    throw ArgumentError(
      'decisionModel: unknown provider "${spec.providerType}" (known: ${decisionProviders.join(', ')}); pass a DecisionModel for anything else',
    );
  }
  if (spec.model.isEmpty) throw ArgumentError('decisionModel: `model` is required');
  if (spec.providerType == 'openai-compatible' && spec.baseURL == null) {
    throw ArgumentError(
      'decisionModel: provider "openai-compatible" needs a baseURL (your server\'s /v1)',
    );
  }
  decisionBaseUrl(spec);
  final ref = spec.credentialRef;
  if (ref != null && ref.isNotEmpty) {
    if (credentials == null) {
      throw ArgumentError(
        'decisionModel: credentialRef "$ref" is set but no CredentialStore was provided to the agent',
      );
    }
  } else if (spec.baseURL == null) {
    throw ArgumentError('decisionModel: a hosted decision API needs a credentialRef');
  }
}

/// `config.decisionModel` -> the model the agent asks, or null when the feature is off. A
/// [DecisionModel] passes through untouched (its requests are the host's, like a tool's).
Future<DecisionModel?> resolveDecisionModel(Object? input, [CredentialStore? credentials]) async {
  if (input == null) return null;
  if (!_isSpec(input)) {
    if (input is! DecisionModel) {
      throw ArgumentError('decisionModel: expected a DecisionModel or a DecisionModelSpec');
    }
    return input;
  }
  final spec = input as DecisionModelSpec;
  _validate(spec, credentials);
  final ref = spec.credentialRef;
  final apiKey = ref != null && ref.isNotEmpty ? await credentials!.getApiKey(ref) : null;
  if (ref != null && ref.isNotEmpty && (apiKey == null || apiKey.isEmpty)) {
    throw ArgumentError(
      'decisionModel: no API key found in the CredentialStore for credentialRef "$ref"',
    );
  }
  final base = decisionBaseUrl(spec);
  final post = guardedDecisionPost(
    base,
    allowPrivateNetwork: spec.allowPrivateNetwork,
    client: spec.httpClient,
  );
  final name = '${spec.providerType}:${spec.model}';
  if (spec.providerType == 'openai-compatible') {
    return LogprobsDecisionModel(
      baseURL: base.toString(),
      model: spec.model,
      post: post,
      apiKey: apiKey,
      headers: spec.headers,
      name: name,
    );
  }
  return HttpDecisionModel(
    providerType: spec.providerType,
    model: spec.model,
    base: base,
    post: post,
    apiKey: apiKey,
    headers: spec.headers,
    name: name,
  );
}

/// A decision model from a ready [LanguageModel] (`decisionModelFromAiSdk`: the AI SDK's
/// `experimental_decide` over a model object). The Decisions API of the model's own provider,
/// with the model's own endpoint and key: Gemini's (`google`), OpenAI's (`openai`), OpenRouter's
/// (a model on openrouter.ai), and any other OpenAI-compatible server read through token
/// logprobs. Its requests go through the same guarded post as a spec's (the endpoint's origin
/// only, POST, no redirect, the size and time bounds; a private address only with
/// [allowPrivateNetwork]). A model of another kind (Anthropic, a host's own) has no Decisions
/// API here: an [ArgumentError] says so. [name] defaults to `<provider>:<modelId>`.
DecisionModel decisionModelFromLanguageModel(
  LanguageModel model, {
  String? name,
  Map<String, String>? headers,
  bool allowPrivateNetwork = false,
  http.Client? httpClient,
}) {
  final described = name ?? '${model.provider}:${model.modelId}';
  DecisionPost postFor(Uri base) =>
      guardedDecisionPost(base, allowPrivateNetwork: allowPrivateNetwork, client: httpClient);
  if (model is GoogleModel) {
    final base = Uri.parse(model.baseURL);
    return HttpDecisionModel(
      providerType: 'google',
      model: model.modelId,
      base: base,
      post: postFor(base),
      apiKey: model.apiKey,
      headers: {...model.headers, ...?headers},
      name: described,
    );
  }
  if (model is OpenAICompatibleModel) {
    final own = Uri.parse(model.baseURL);
    final merged = {...model.headers, ...?headers};
    if (own.host.toLowerCase() == 'openrouter.ai') {
      final base = Uri.parse(_decisionBaseUrl['openrouter']!);
      return HttpDecisionModel(
        providerType: 'openrouter',
        model: model.modelId,
        base: base,
        post: postFor(base),
        apiKey: model.apiKey,
        headers: merged,
        name: described,
      );
    }
    if (model.providerName == 'openai') {
      return HttpDecisionModel(
        providerType: 'openai',
        model: model.modelId,
        base: own,
        post: postFor(own),
        apiKey: model.apiKey,
        headers: merged,
        name: described,
      );
    }
    return LogprobsDecisionModel(
      baseURL: model.baseURL,
      model: model.modelId,
      post: postFor(own),
      apiKey: model.apiKey,
      headers: merged,
      name: described,
    );
  }
  throw ArgumentError(
    'decisionModelFromLanguageModel: ${model.provider} has no Decisions API here - use a Gemini, OpenAI, OpenRouter or OpenAI-compatible model, or a DecisionModelSpec',
  );
}
