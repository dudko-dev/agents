// The providers' model listings - the port of the app's `providers/list/*.ts` and `http.ts`: one
// call per provider, each response checked against the app's schema (zod's rules: a page that
// does not fit is refused, an item that does not fit is left out), normalised to the same
// `ModelInfo`. A security boundary: a listing is untrusted - no redirect followed, the body
// capped (declared and streamed), JSON only (an HTML page is refused), every field bounded - and
// the key is read from the [CredentialStore] at each call and sent in a header only: never in a
// URL, an error or a log. Every rule has a `guard:` test in `test/providers_listing_test.dart`.

import 'anthropic.dart';
import 'gateway.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import '../models/data.g.dart' as data;
import '../models/families.dart';
import 'model_info.dart';
import 'registry.dart';
import 'server.dart';

// ── the schema rules (zod's, as the app's listings use them) ──────────────────

class _Bad implements Exception {
  const _Bad();
}

const _bad = _Bad();

Map<String, Object?> _object(Object? v) => v is Map<String, Object?> ? v : throw _bad;

/// An optional field: absent → null; present → [check] (which refuses `null`, as zod's
/// `.optional()` does).
T? _opt<T>(Map<String, Object?> m, String key, T Function(Object?) check) =>
    m.containsKey(key) ? check(m[key]) : null;

/// zod's `.optional().catch(undefined)`: a field that does not fit is as if absent.
T? _lenient<T>(Map<String, Object?> m, String key, T Function(Object?) check) {
  try {
    return _opt(m, key, check);
  } on _Bad {
    return null;
  }
}

String Function(Object?) _string({int min = 0, required int max}) =>
    (v) => v is String && v.length >= min && v.length <= max ? v : throw _bad;

/// `id` / `name`: 1-200 characters.
final _id = _string(min: 1, max: 200);

int _int(Object? v) {
  if (v is int) return v;
  if (v is double && v.isFinite && v == v.truncateToDouble()) return v.toInt();
  throw _bad;
}

/// `tokens`: a positive integer up to 100,000,000.
int _tokens(Object? v) {
  final n = _int(v);
  return n > 0 && n <= 100000000 ? n : throw _bad;
}

int _nonNegative(Object? v) {
  final n = _int(v);
  return n >= 0 ? n : throw _bad;
}

bool _bool(Object? v) => v is bool ? v : throw _bad;

List<String> Function(Object?) _strings({int maxLength = 1 << 30, int maxItems = 1 << 30}) => (v) {
  if (v is! List || v.length > maxItems) throw _bad;
  return [for (final s in v) s is String && s.length <= maxLength ? s : throw _bad];
};

List<Object?> _array(Object? v) => v is List ? v : throw _bad;

/// The page's items (a page that does not fit: `bad-response`), each item checked on its own (one
/// that does not fit: left out).
List<T> _pageOf<T>(
  Object? body,
  List<Object?>? Function(Map<String, Object?> page) items,
  T Function(Map<String, Object?> item) item,
) {
  List<Object?>? raw;
  try {
    raw = items(_object(body));
  } on _Bad {
    throw ProviderError('bad-response');
  }
  final out = <T>[];
  for (final one in raw ?? const []) {
    try {
      out.add(item(_object(one)));
    } on _Bad {
      continue;
    }
  }
  return out;
}

List<Object?>? _dataOf(Map<String, Object?> page) => _opt(page, 'data', _array);

int? _ms(int? seconds) => seconds == null || seconds == 0 ? null : seconds * 1000;

// ── the parsers ───────────────────────────────────────────────────────────────

/// Gemini's `models.list` page (`parseGoogleModels`): the models that generate content or embed.
List<ModelInfo> parseGoogleModels(Object? body) {
  final rows = _pageOf(
    body,
    (p) {
      _opt(p, 'nextPageToken', _string(max: 1 << 30));
      return _opt(p, 'models', _array);
    },
    (m) => (
      name: _id(m['name']),
      displayName: _opt(m, 'displayName', _id),
      inputTokenLimit: _opt(m, 'inputTokenLimit', _tokens),
      methods: _opt(m, 'supportedGenerationMethods', _strings()) ?? const <String>[],
    ),
  );
  return [
    for (final m in rows)
      if (m.methods.contains('generateContent') || m.methods.contains('embedContent'))
        () {
          final id = m.name.replaceFirst(RegExp('^models/'), '');
          final generates = m.methods.contains('generateContent');
          return ModelInfo(
            id: id,
            label: m.displayName ?? id,
            contextWindow: m.inputTokenLimit,
            tools: generates && !id.startsWith('gemma'),
            embedding: !generates,
          );
        }(),
  ];
}

/// The date of an ISO 8601 string, in ms (`Date.parse`: a date alone is UTC).
int? _dateMs(String? text) {
  if (text == null) return null;
  final dateOnly = RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(text);
  return DateTime.tryParse(dateOnly ? '${text}T00:00:00Z' : text)?.millisecondsSinceEpoch;
}

/// Anthropic's `GET /v1/models` page (`parseAnthropicModels`).
List<ModelInfo> parseAnthropicModels(Object? body) => [
  for (final m in _pageOf(
    body,
    (p) {
      _opt(p, 'has_more', _bool);
      _opt(p, 'last_id', _string(max: 1 << 30));
      return _dataOf(p);
    },
    (m) => (
      id: _id(m['id']),
      displayName: _opt(m, 'display_name', _id),
      createdAt: _opt(m, 'created_at', _string(max: 64)),
      maxInput: _opt(m, 'max_input_tokens', _tokens),
    ),
  ))
    ModelInfo(
      id: m.id,
      label: m.displayName ?? m.id,
      contextWindow: m.maxInput ?? anthropicWindow(m.id),
      created: _dateMs(m.createdAt),
      tools: true,
    ),
];

({String id, int? created}) _idCreated(Map<String, Object?> m) =>
    (id: _id(m['id']), created: _opt(m, 'created', _nonNegative));

/// OpenAI's `GET /v1/models` (`parseOpenAIModels`): ids only; windows from the data.
List<ModelInfo> parseOpenAIModels(Object? body) => [
  for (final m in _pageOf(body, _dataOf, _idCreated))
    ModelInfo(
      id: m.id,
      label: m.id,
      contextWindow: openaiWindow(m.id),
      created: _ms(m.created),
      tools: true,
    ),
];

/// DeepSeek's `GET /models` (`parseDeepSeekModels`): the text models.
List<ModelInfo> parseDeepSeekModels(Object? body) {
  final rows = _pageOf(
    body,
    _dataOf,
    (m) => (
      id: _id(m['id']),
      name: _opt(m, 'name', _id),
      window: _opt(m, 'context_window', _tokens),
      input: _opt(m, 'input_modalities', _strings()),
      output: _opt(m, 'output_modalities', _strings()),
    ),
  );
  return [
    for (final m in rows)
      if ((m.output ?? const ['text']).contains('text'))
        ModelInfo(
          id: m.id,
          label: m.name ?? m.id,
          contextWindow: m.window,
          tools: true,
          vision: m.input?.contains('image'),
        ),
  ];
}

/// Model Studio's `GET /models` (`parseQwenModels`): ids only; what each can do from the data.
List<ModelInfo> parseQwenModels(Object? body) => [
  for (final m in _pageOf(body, _dataOf, _idCreated))
    () {
      final facts = qwenFacts(m.id);
      return ModelInfo(
        id: m.id,
        label: m.id,
        created: _ms(m.created),
        tools: facts.tools,
        contextWindow: facts.contextWindow,
        vision: facts.vision ? true : null,
      );
    }(),
];

/// Moonshot's `GET /models` (`parseKimiModels`).
List<ModelInfo> parseKimiModels(Object? body) => [
  for (final m in _pageOf(
    body,
    _dataOf,
    (m) => (
      id: _id(m['id']),
      created: _opt(m, 'created', _nonNegative),
      window: _opt(m, 'context_length', _tokens),
      images: _opt(m, 'supports_image_in', _bool),
    ),
  ))
    ModelInfo(
      id: m.id,
      label: m.id,
      contextWindow: m.window,
      created: _ms(m.created),
      tools: true,
      vision: m.images,
    ),
];

/// A per-token price string as dollars per million (`perMillion`).
num? _perMillion(String? perToken) {
  if (perToken == null || perToken.trim().isEmpty) return null;
  final n = double.tryParse(perToken.trim());
  if (n == null || !n.isFinite || n < 0) return null;
  final v = (n * 1e6 * 1e4).round() / 1e4;
  return v == v.truncateToDouble() ? v.toInt() : v;
}

/// OpenRouter's `GET /api/v1/models` (`parseOpenRouterModels`): chat models that take tools, the
/// models that make images and the ones that hear audio; a `:batch` variant never.
List<ModelInfo> parseOpenRouterModels(Object? body) {
  final price = _string(max: 32);
  final rows = _pageOf(body, _dataOf, (m) {
    final pricing = _opt(m, 'pricing', (v) {
      final p = _object(v);
      return (
        prompt: _opt(p, 'prompt', price),
        completion: _opt(p, 'completion', price),
        audio: _opt(p, 'audio', price),
      );
    });
    final arch = _opt(m, 'architecture', (v) {
      final a = _object(v);
      return (
        input: _opt(a, 'input_modalities', _strings()),
        output: _opt(a, 'output_modalities', _strings()),
      );
    });
    return (
      id: _id(m['id']),
      name: _opt(m, 'name', _id),
      created: _opt(m, 'created', _nonNegative),
      window: _opt(m, 'context_length', (v) => v == null ? null : _tokens(v)),
      pricing: pricing,
      params: _opt(m, 'supported_parameters', _strings()),
      input: arch?.input,
      output: arch?.output,
    );
  });
  final out = <ModelInfo>[];
  for (final m in rows) {
    final chat =
        (m.params ?? const []).contains('tools') && (m.output ?? const ['text']).contains('text');
    final images = (m.output ?? const []).contains('image');
    final hears =
        (m.input ?? const []).contains('audio') && (m.output ?? const ['text']).contains('text');
    if (m.id.endsWith(':batch') || !(chat || images || hears)) continue;
    final input = _perMillion(m.pricing?.prompt);
    final output = _perMillion(m.pricing?.completion);
    out.add(
      ModelInfo(
        id: m.id,
        label: m.name ?? m.id,
        contextWindow: m.window,
        price: input != null && output != null ? (input: input, output: output) : null,
        created: _ms(m.created),
        tools: chat,
        image: images,
        vision: m.input?.contains('image'),
        audio: hears,
        audioPrice: hears ? _perMillion(m.pricing?.audio) : null,
      ),
    );
  }
  return out;
}

/// OpenRouter's embedding models (`parseOpenRouterEmbeddingModels`): every field lenient.
List<ModelInfo> parseOpenRouterEmbeddingModels(Object? body) {
  final rows = _pageOf(
    body,
    _dataOf,
    (m) => (
      id: _id(m['id']),
      name: _lenient(m, 'name', _id),
      created: _lenient(m, 'created', _nonNegative),
      window: _lenient(m, 'context_length', _tokens),
      top: _lenient(m, 'top_provider', (v) => _lenient(_object(v), 'context_length', _tokens)),
      prompt: _lenient(m, 'pricing', (v) => _lenient(_object(v), 'prompt', _string(max: 32))),
      output: _lenient(
        m,
        'architecture',
        (v) => _lenient(_object(v), 'output_modalities', _strings()),
      ),
    ),
  );
  return [
    for (final m in rows)
      if ((m.output ?? const []).contains('embeddings') && !m.id.endsWith(':batch'))
        () {
          final input = _perMillion(m.prompt);
          final windows = [if (m.window != null) m.window!, if (m.top != null) m.top!];
          return ModelInfo(
            id: m.id,
            label: m.name ?? m.id,
            contextWindow: windows.isEmpty ? null : windows.reduce((a, b) => a < b ? a : b),
            price: input != null ? (input: input, output: 0) : null,
            created: _ms(m.created),
            tools: false,
            embedding: true,
          );
        }(),
  ];
}

final _saysNonChatType = RegExp(
  r'^(embeddings?|rerank|tts|stt|asr|image|audio)$',
  caseSensitive: false,
);

/// A list of models in the shapes OpenAI-compatible endpoints use (`itemsOf`): `{ data }`,
/// Ollama's `{ models }` or a bare array.
List<Object?> _itemsOf(Object? body) {
  if (body is List) return body;
  if (body is Map && body['data'] is List) return body['data'] as List;
  if (body is Map && body['models'] is List) return body['models'] as List;
  throw ProviderError('bad-response');
}

/// One entry of such a list (`ListedModel`): null when it does not fit.
({String? id, String? name, String? model, int? created, int? window, bool noTools, bool nonChat})?
_listedModel(Object? raw) {
  try {
    final o = _object(raw);
    final windows = [
      for (final k in ['max_model_len', 'context_length', 'context_window', 'max_context_length'])
        _opt(o, k, _tokens),
    ];
    final params = _lenient(o, 'supported_parameters', _strings(maxLength: 64, maxItems: 200));
    final output = _lenient<List<String>?>(
      o,
      'architecture',
      (v) => _opt(_object(v), 'output_modalities', _strings(maxLength: 32, maxItems: 20)),
    );
    final type = _lenient(o, 'type', _string(max: 32));
    return (
      id: _opt(o, 'id', _id),
      name: _opt(o, 'name', _id),
      model: _opt(o, 'model', _id),
      created: _opt(o, 'created', _nonNegative),
      window: windows.firstWhere((w) => w != null, orElse: () => null),
      // The listing's own word that the model takes no tools, or does not chat.
      noTools: params != null && params.isNotEmpty && !params.contains('tools'),
      nonChat:
          _saysNonChatType.hasMatch(type ?? '') ||
          (output != null && output.isNotEmpty && !output.contains('text')),
    );
  } on _Bad {
    return null;
  }
}

/// A server's `GET /models` (`parseLocalModels`): OpenAI's `{ data }`, Ollama's `{ models }` or
/// a bare array; any of `id` / `model` / `name`; the window the person gave, else the listing's,
/// else 4,096 (marked assumed); at most 5,000 models.
List<ModelInfo> parseLocalModels(Object? body, ServerSpec server) {
  final items = _itemsOf(body);
  final window = server.checkedWindow;
  final imageModel = server.imageModel;
  final speechModel = server.speechModel;
  bool isImage(String id) => imageModel != null ? id == imageModel : data.localImageId.hasMatch(id);
  bool isSpeech(String id) =>
      speechModel != null ? id == speechModel : data.localSpeechId.hasMatch(id);
  final tools = server.tools == ServerToolMode.native;
  final seen = <String>{};
  final out = <ModelInfo>[];
  for (final raw in items) {
    final m = _listedModel(raw);
    if (m == null) continue;
    final id = m.id ?? m.model ?? m.name;
    if (id == null || !seen.add(id)) continue;
    final image = isImage(id);
    final speech = !image && isSpeech(id);
    out.add(
      ModelInfo(
        id: id,
        label: m.name != null && m.name != id && m.id == null ? m.name! : id,
        contextWindow: window ?? m.window ?? data.localDefaultWindow,
        windowAssumed: window == null && m.window == null,
        listedNoTools: m.noTools,
        listedNonChat: m.nonChat,
        created: _ms(m.created),
        tools: tools,
        vision: server.vision,
        image: image,
        imageEdits: image && server.imageEdits,
        speech: speech,
        named: id == imageModel || id == speechModel,
      ),
    );
    if (out.length >= data.maxLocalModels) break;
  }
  if (imageModel != null && seen.add(imageModel)) {
    out.add(
      ModelInfo(
        id: imageModel,
        label: imageModel,
        tools: false,
        image: true,
        imageEdits: server.imageEdits,
        named: true,
      ),
    );
  }
  if (speechModel != null && !seen.contains(speechModel)) {
    out.add(
      ModelInfo(id: speechModel, label: speechModel, tools: false, speech: true, named: true),
    );
  }
  return out;
}

// The Deepgram voices the Workers AI route takes as JSON, the one speech-to-text model that takes
// a recording inside JSON, and the ids that rerank or embed.
final _gatewaySpeaks = RegExp(r'^workers-ai/@cf/deepgram/aura-');
const _gatewayTranscribes = 'workers-ai/@cf/openai/whisper-large-v3-turbo';
final _gatewayReranks = RegExp('rerank', caseSensitive: false);
final _gatewayEmbeds = RegExp(r'embed|\bbge-', caseSensitive: false);

/// A Workers AI model's id is `@cf/…` or `@hf/…`: a `workers-ai/` id without the `@` is none the
/// route knows (`servedId`).
final _gatewayNotServed = RegExp(r'^workers-ai/(?!@)');

/// A gateway's `GET /compat/models` (`parseGatewayModels`): every model it knows of,
/// `<provider>/<model>`. It names no Workers AI picture model: the built-in ones and the one typed
/// in the form are added. It says nothing of windows or tools. What the app calls natively
/// (speech, speech to text, pictures) is in use whatever the person's choice of the gateway's
/// models is (`named`). A list with no model at all is empty (nothing is added to it).
List<ModelInfo> parseGatewayModels(Object? body, [GatewaySpec? gateway]) {
  final typed = gateway?.pictureModel;
  final byId = <String, ModelInfo>{};
  for (final raw in _itemsOf(body)) {
    final m = _listedModel(raw);
    if (m == null) continue;
    final id = m.id ?? m.model ?? m.name;
    if (id == null || byId.containsKey(id) || _gatewayNotServed.hasMatch(id)) continue;
    final speech = _gatewaySpeaks.hasMatch(id);
    final audio = !speech && id == _gatewayTranscribes;
    final reranks = !speech && !audio && _gatewayReranks.hasMatch(id);
    final embedding = !speech && !audio && !reranks && _gatewayEmbeds.hasMatch(id);
    byId[id] = ModelInfo(
      id: id,
      label: id,
      contextWindow: m.window,
      listedNoTools: m.noTools,
      listedNonChat: m.nonChat || reranks,
      created: _ms(m.created),
      tools: !(speech || audio || reranks || embedding),
      speech: speech,
      audio: audio,
      embedding: embedding,
      named: speech || audio,
    );
    if (byId.length >= data.maxLocalModels) break;
  }
  if (byId.isEmpty) return const [];
  for (final model in {?typed, ...data.gatewayPictureModels}) {
    final id = 'workers-ai/$model';
    final listed = byId[id];
    byId[id] = ModelInfo(
      id: id,
      label: listed?.label ?? id,
      contextWindow: listed?.contextWindow,
      listedNoTools: listed?.listedNoTools ?? false,
      listedNonChat: listed?.listedNonChat ?? false,
      created: listed?.created,
      speech: listed?.speech ?? false,
      audio: listed?.audio ?? false,
      embedding: listed?.embedding ?? false,
      tools: false,
      image: true,
      named: true,
      preferred: model == typed,
    );
  }
  return [...byId.values];
}

// ── the HTTP side ─────────────────────────────────────────────────────────────

/// GET [url] and read its JSON (`requestJson`): no redirect followed (a 3xx is refused, as the
/// browser's `redirect: 'error'` fails the fetch), a status that is not 2xx its error, an HTML
/// page refused, the body capped at [data.maxListingBytes] - declared and as it streams. The
/// headers are what carries the key; nothing of them (or of the URL's query) goes into an error.
Future<Object?> requestListingJson(
  http.Client client,
  Uri url,
  Map<String, String> headers, {
  Duration timeout = const Duration(seconds: 60),
  int maxBytes = data.maxListingBytes,
}) async {
  final request = http.Request('GET', url)
    ..followRedirects = false
    ..headers.addAll({'accept': 'application/json', ...headers});
  final http.StreamedResponse res;
  try {
    res = await client.send(request).timeout(timeout);
  } on ProviderError {
    rethrow;
  } catch (_) {
    throw ProviderError('network');
  }
  if (res.statusCode >= 300 && res.statusCode < 400) {
    unawaited(res.stream.drain<void>().catchError((_) {}));
    throw ProviderError('network', status: res.statusCode);
  }
  if (res.statusCode < 200 || res.statusCode >= 300) {
    // Google and xAI answer a key they do not know with 400, not 401: only the body says so.
    if (res.statusCode == 400 && await _saysWrongKey(res.stream, timeout)) {
      throw ProviderError('unauthorized', status: res.statusCode);
    }
    if (res.statusCode != 400) unawaited(res.stream.drain<void>().catchError((_) {}));
    throw errorOfStatus(res.statusCode);
  }
  final type = (res.headers['content-type'] ?? '').toLowerCase();
  if (type.contains('html')) {
    unawaited(res.stream.drain<void>().catchError((_) {}));
    throw ProviderError('bad-response');
  }
  final declared = res.contentLength;
  if (declared != null && declared > maxBytes) {
    unawaited(res.stream.drain<void>().catchError((_) {}));
    throw ProviderError('bad-response');
  }
  final bytes = BytesBuilder(copy: false);
  try {
    await for (final chunk in res.stream.timeout(timeout)) {
      if (bytes.length + chunk.length > maxBytes) throw ProviderError('bad-response');
      bytes.add(chunk);
    }
  } on ProviderError {
    rethrow;
  } catch (_) {
    throw ProviderError('network');
  }
  try {
    return jsonDecode(utf8.decode(bytes.takeBytes(), allowMalformed: true));
  } on FormatException {
    throw ProviderError('bad-response');
  }
}

/// What a host lets the listings do: which providers may be listed at all (none by default: a
/// listing is opt-in), where their keys are, and the HTTP client (a test's, or one with the host's
/// own proxy).
class ListingConfig {
  const ListingConfig({
    this.enabled = const {},
    required this.credentials,
    this.keyRefs = const {},
    this.regions = const {},
    this.servers = const [],
    this.gateway,
    this.client,
    this.timeout = const Duration(seconds: 60),
    this.embeddingsTimeout = const Duration(milliseconds: data.embeddingsListingTimeoutMs),
  });

  /// The providers (`google`, ..., `local:<id>`; `local` for every server) whose listing may be
  /// read. A provider not here is refused before anything is sent (`disabled`).
  final Set<String> enabled;

  /// Where the keys are: read at each call, never kept.
  final CredentialStore credentials;

  /// The credential ref of each built-in provider's key (default: the provider's id).
  final Map<String, String> keyRefs;

  /// The region of Qwen / Kimi (`intl`, the default, or `cn`).
  final Map<String, String> regions;

  /// The person's servers.
  final List<ServerSpec> servers;

  /// Their Cloudflare AI Gateway.
  final GatewaySpec? gateway;

  final http.Client? client;
  final Duration timeout;

  /// How long OpenRouter's embedding models are waited for (they never fail the listing).
  final Duration embeddingsTimeout;

  bool isEnabled(String provider) =>
      enabled.contains(provider) || (isServerProvider(provider) && enabled.contains('local'));
}

/// The base URL of a region of Qwen / Kimi (`regionBaseUrl`): checked where the URL is made - a
/// region that is not one of the provider's is refused (`invalid-credential`) before any request.
String regionBaseUrl(String provider, String? region) {
  final regions = switch (provider) {
    'qwen' => data.qwenRegions,
    'kimi' => data.kimiRegions,
    _ => throw ArgumentError.value(provider, 'provider', 'has no regions'),
  };
  final value = region ?? regions.first.value;
  for (final r in regions) {
    if (r.value == value) return r.baseUrl;
  }
  throw ProviderError('invalid-credential');
}

/// Read one provider's models (`listModels`). Throws a [ProviderError]: `disabled` when the host
/// did not enable it, `invalid-credential` without a key, else the listing's own.
Future<Listing> listModels(String provider, ListingConfig config, {int? now}) async {
  if (!isProviderId(provider) || isOnDeviceProvider(provider)) {
    throw ArgumentError.value(provider, 'provider', 'is not a provider with a listing');
  }
  if (!config.isEnabled(provider)) throw ProviderError('disabled');
  final at = now ?? DateTime.now().millisecondsSinceEpoch;
  final own = config.client == null;
  final client = config.client ?? http.Client();
  try {
    if (isServerProvider(provider)) return await _listServer(provider, config, client, at);
    if (provider == gatewayProvider) return await _listGateway(config, client, at);
    // The region first: a bad one never reaches the store or the network.
    final base = switch (provider) {
      'qwen' || 'kimi' => regionBaseUrl(provider, config.regions[provider]),
      _ => null,
    };
    final key = await config.credentials.getApiKey(config.keyRefs[provider] ?? provider);
    if (key == null || key.isEmpty) throw ProviderError('invalid-credential');
    Future<Object?> get(String url, Map<String, String> headers, {Duration? timeout}) =>
        requestListingJson(client, Uri.parse(url), headers, timeout: timeout ?? config.timeout);
    final bearer = {'authorization': 'Bearer $key'};
    switch (provider) {
      case 'google':
        final models = <ModelInfo>[];
        var token = '';
        for (var page = 0; page < data.maxListingPages; page++) {
          final url = Uri.https('generativelanguage.googleapis.com', '/v1beta/models', {
            'pageSize': '1000',
            if (token.isNotEmpty) 'pageToken': token,
          });
          final body = await get('$url', {'x-goog-api-key': key});
          models.addAll(parseGoogleModels(body));
          final next = body is Map ? body['nextPageToken'] : null;
          if (next is! String || next.isEmpty || next == token) break;
          token = next;
        }
        return Listing(provider: provider, models: models, fetchedAt: at);
      case 'anthropic':
        final models = <ModelInfo>[];
        var after = '';
        for (var page = 0; page < data.maxListingPages; page++) {
          final url = Uri.https('api.anthropic.com', '/v1/models', {
            'limit': '1000',
            if (after.isNotEmpty) 'after_id': after,
          });
          final body = await get('$url', {
            'x-api-key': key,
            'anthropic-version': '2023-06-01',
            ...anthropicBrowserAccess,
          });
          models.addAll(parseAnthropicModels(body));
          final more = body is Map ? body['has_more'] : null;
          final last = body is Map ? body['last_id'] : null;
          if (more != true || last is! String || last.isEmpty || last == after) break;
          after = last;
        }
        return Listing(provider: provider, models: models, fetchedAt: at);
      case 'openai':
        final body = await get('https://api.openai.com/v1/models', bearer);
        return Listing(provider: provider, models: parseOpenAIModels(body), fetchedAt: at);
      case 'deepseek':
        final body = await get('${data.deepseekBaseUrl}/models', bearer);
        return Listing(provider: provider, models: parseDeepSeekModels(body), fetchedAt: at);
      case 'qwen':
        final body = await get('$base/models', bearer);
        return Listing(provider: provider, models: parseQwenModels(body), fetchedAt: at);
      case 'kimi':
        final body = await get('$base/models', bearer);
        return Listing(provider: provider, models: parseKimiModels(body), fetchedAt: at);
      case 'openrouter':
        // The model list is public: the key is checked on its own endpoint first.
        await get('https://openrouter.ai/api/v1/key', bearer);
        final embeddingsRead =
            get(
              data.openrouterEmbeddingsListing,
              bearer,
              timeout: config.embeddingsTimeout,
            ).then<List<ModelInfo>?>((b) {
              final m = parseOpenRouterEmbeddingModels(b);
              return m.isEmpty ? null : m;
            }, onError: (Object _) => null);
        final body = await get('https://openrouter.ai/api/v1/models', bearer);
        final embeddings = await embeddingsRead;
        final models = parseOpenRouterModels(body);
        final ids = {for (final m in models) m.id};
        return Listing(
          provider: provider,
          models: [
            ...models,
            for (final m in embeddings ?? const <ModelInfo>[])
              if (!ids.contains(m.id)) m,
          ],
          fetchedAt: at,
          embeddingsUnread: embeddings == null,
        );
    }
    throw ArgumentError.value(provider, 'provider');
  } finally {
    if (own) client.close();
  }
}

Future<Listing> _listServer(
  String provider,
  ListingConfig config,
  http.Client client,
  int at,
) async {
  final id = serverIdOf(provider);
  final server = config.servers.where((s) => s.id == id).firstOrNull;
  if (server == null) throw ProviderError('invalid-credential');
  final base = server.checkedBaseUrl;
  server.checkedWindow;
  final headers = await server.requestHeaders(config.credentials);
  final guarded = ServerClient(base, inner: _Unclosable(client));
  final body = await requestListingJson(
    guarded,
    Uri.parse('$base/models'),
    headers,
    timeout: config.timeout,
  );
  final models = parseLocalModels(body, server);
  if (!models.any((m) => m.image || m.speech || !data.localNonChat.hasMatch(m.id))) {
    throw ProviderError('local-no-models');
  }
  return Listing(provider: provider, models: models, fetchedAt: at);
}

/// The gateway's listing (`listGateway`): what was typed is checked before any request, the
/// headers go to the gateway's address only, and a refusal of its token or of Access is said as
/// such (`cf-refused`).
Future<Listing> _listGateway(ListingConfig config, http.Client client, int at) async {
  final gateway = config.gateway;
  if (gateway == null) throw ProviderError('invalid-credential');
  final root = gateway.root;
  final headers = await gateway.requestHeaders(config.credentials);
  gateway.pictureModel;
  final Object? body;
  try {
    body = await requestListingJson(
      ServerClient(root, inner: _Unclosable(client)),
      Uri.parse('$root/compat/models'),
      headers,
      timeout: config.timeout,
    );
  } on ProviderError catch (e) {
    if (e.code == 'unauthorized' || e.code == 'forbidden') {
      throw ProviderError('cf-refused', status: e.status);
    }
    rethrow;
  }
  final models = parseGatewayModels(body, gateway);
  if (models.isEmpty) throw ProviderError('no-models');
  return Listing(provider: gatewayProvider, models: models, fetchedAt: at);
}

/// The caller's client, lent to a [ServerClient] that must not close it.
class _Unclosable extends http.BaseClient {
  _Unclosable(this._inner);
  final http.Client _inner;
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) => _inner.send(request);
  @override
  void close() {}
}

/// Whether a refusal's body (its first 64 KB) says that the KEY is wrong. Nothing of the body goes
/// further.
Future<bool> _saysWrongKey(Stream<List<int>> body, Duration timeout) async {
  final bytes = <int>[];
  try {
    await for (final part in body.timeout(timeout)) {
      bytes.addAll(part);
      if (bytes.length >= 64 * 1024) break;
    }
  } catch (_) {
    // What came is read.
  }
  return RegExp(
    '"API_KEY_INVALID"|API key not valid|(incorrect|invalid) API key',
    caseSensitive: false,
  ).hasMatch(utf8.decode(bytes, allowMalformed: true));
}
