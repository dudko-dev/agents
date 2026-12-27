// "Search by meaning" (Settings → Memory), the provider's side (apps/app's
// `models/embeddings.ts`, each provider's `embeddings` and `agent/embed.ts`): which connected
// provider embeds the index's text, with which of its models, what it would cost, whether it is on
// - and the ONE call that makes vectors.
//
// The Dart core has no embedding model, so the demo makes the request itself, as the app's
// providers' AI SDK packages do: Google's `batchEmbedContents`, and the OpenAI-compatible
// `/embeddings` of OpenAI, OpenRouter, Qwen and the person's Cloudflare AI Gateway. With THAT
// provider's key, read from the vault bound to it at the call and not kept, to THAT provider's
// host (the gateway's own headers are added by the client it goes through), no redirect
// followed, one request a call, no retry (a retry is a second charge). A failure is a kind ([EmbedError]) -
// never the provider's text, which can quote the key.
//
// A model ON THIS DEVICE (the app's multilingual-e5-small; its EmbeddingGemma 2 is not in the demo
// yet) makes vectors through `device/model.dart`'s embedder: nothing is sent for it.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart'
    show AbortSignal, ModelInfo, estimateTokens, gatewayProvider;
import 'package:http/http.dart' as http;

import 'vectors.dart';

/// How a provider embeds here (the app's `ProviderDef.embeddings`).
class EmbeddingDef {
  const EmbeddingDef({
    required this.isModel,
    required this.rank,
    required this.maxPerCall,
    required this.dimensions,
    required this.price,
    required this.base,
    this.defaultable,
  });

  /// A model of the listing that makes embeddings here.
  final bool Function(ModelInfo m) isModel;

  /// The default's order: higher first, then by id.
  final List<num> Function(ModelInfo m) rank;

  /// Whether a model may be the DEFAULT (OpenRouter's: multilingual, paid, a long window).
  final bool Function(ModelInfo m)? defaultable;

  /// Texts a request takes.
  final int maxPerCall;

  /// The size asked for (part of the vectors' key), or null: the model's own.
  final int? Function(String id) dimensions;

  /// US dollars per million input tokens, or null when not known.
  final num? Function(String id, ModelInfo? m) price;

  /// The API's address when the key's own has none.
  final String base;
}

/// Google's embedding size (the app's `GOOGLE_EMBEDDING_DIMENSIONS`).
const googleEmbeddingDimensions = 768;

final _openaiEmbeds = RegExp(r'^text-embedding-(?:3-small|3-large|ada-002)$');

/// US dollars per million input tokens (OpenAI's pricing, read 2026-11-29 for the app).
const _openaiPrice = {
  'text-embedding-3-small': 0.02,
  'text-embedding-3-large': 0.13,
  'text-embedding-ada-002': 0.1,
};

final _multilingual = RegExp(
  r'^(?:baai/bge-m3|intfloat/multilingual-e5-large(?:-instruct)?|qwen/qwen3-embedding-(?:0\.6b|4b|8b)|mongodb/voyage-4(?:-large)?|cohere/embed-5-(?:fast|pro)|google/gemini-embedding-2)(?::[a-z0-9-]+)?$',
);

/// A free variant: never the default (rate-limited, and served under the free providers' own
/// data policies).
bool _isFree(ModelInfo m) => m.id.endsWith(':free') || m.price?.input == 0;

/// Whether an OpenRouter embedding model may be the DEFAULT (the app's `openrouterDefaultable`):
/// documented multilingual, not free, and a window that takes the index's longest part.
bool openrouterDefaultable(ModelInfo m) =>
    _multilingual.hasMatch(m.id) &&
    !_isFree(m) &&
    (m.contextWindow == null || m.contextWindow! >= EmbeddingLimits.chunkTokensWorst);

List<num> _version(String id) {
  final m = RegExp(r'(\d+)(?:\.(\d+))?').firstMatch(id);
  return m == null ? [0, 0] : [int.parse(m[1]!), int.parse(m[2] ?? '0')];
}

/// The providers that embed here, as the app's (Google, OpenAI, OpenRouter, Qwen and the
/// gateway).
final Map<String, EmbeddingDef> embeddingDefs = {
  'google': EmbeddingDef(
    isModel: (m) => m.embedding && m.id.startsWith('gemini-embedding-'),
    // A released model before a preview; then the cheaper (001) before the newer.
    rank: (m) => [
      RegExp('preview|exp').hasMatch(m.id) ? 0 : 1,
      m.id == 'gemini-embedding-001' ? 1 : 0,
    ],
    // `batchEmbedContents` takes 100 texts.
    maxPerCall: 100,
    dimensions: (_) => googleEmbeddingDimensions,
    price: (id, _) => id == 'gemini-embedding-001'
        ? 0.15
        : id.startsWith('gemini-embedding-2')
        ? 0.2
        : null,
    base: 'https://generativelanguage.googleapis.com/v1beta',
  ),
  'openai': EmbeddingDef(
    isModel: (m) => _openaiEmbeds.hasMatch(m.id),
    // small (the cheapest) before large before ada-002.
    rank: (m) => [
      m.id.endsWith('-3-small')
          ? 2
          : m.id.endsWith('-3-large')
          ? 1
          : 0,
    ],
    maxPerCall: 2048,
    dimensions: (id) => id.startsWith('text-embedding-3-') ? 768 : null,
    price: (id, _) => _openaiPrice[id],
    base: 'https://api.openai.com/v1',
  ),
  'openrouter': EmbeddingDef(
    isModel: (m) => m.embedding,
    // The cheapest by the listing's price, one of unknown price last.
    rank: (m) => [-(m.price?.input ?? double.infinity)],
    defaultable: openrouterDefaultable,
    // OpenRouter documents no bound, and the vendors behind it differ: the app's own.
    maxPerCall: 32,
    dimensions: (_) => null,
    price: (_, m) => m?.price?.input,
    base: 'https://openrouter.ai/api/v1',
  ),
  'qwen': EmbeddingDef(
    isModel: (m) => RegExp(r'^text-embedding-v[34]$').hasMatch(m.id),
    rank: (m) => _version(m.id.replaceFirst('text-embedding-v', '')),
    maxPerCall: 10,
    dimensions: (_) => 768,
    price: (_, _) => 0.072,
    base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  ),
  // BGE-M3 (multilingual, on Workers AI) before OpenAI's small one; else the person chooses. The
  // address is the person's own, so there is none here, nor a price to say.
  gatewayProvider: EmbeddingDef(
    isModel: (m) => m.embedding,
    rank: (m) => [
      m.id.endsWith('/bge-m3')
          ? 2
          : m.id.endsWith('/text-embedding-3-small')
          ? 1
          : 0,
    ],
    defaultable: (m) => m.id.endsWith('/bge-m3') || m.id.endsWith('/text-embedding-3-small'),
    maxPerCall: 32,
    dimensions: (_) => null,
    price: (_, _) => null,
    base: '',
  ),
};

/// The provider ids that can embed here, in the start screen's order.
const embeddingProviderIds = ['google', 'openai', 'openrouter', 'qwen', gatewayProvider];

bool canEmbed(String provider) => embeddingDefs.containsKey(provider);

/// The models of a listing that make embeddings (none for a provider without them).
List<ModelInfo> embeddingModels(String provider, List<ModelInfo> models) {
  final def = embeddingDefs[provider];
  return def == null
      ? const []
      : [
          for (final m in models)
            if (def.isModel(m)) m,
        ];
}

int _compareRank(List<num> a, List<num> b) {
  for (var i = 0; i < (a.length > b.length ? a.length : b.length); i++) {
    final d = (i < b.length ? b[i] : 0) - (i < a.length ? a[i] : 0);
    if (d != 0 && !d.isNaN) return d.sign.toInt();
  }
  return 0;
}

/// The model a provider embeds with: the person's choice while the listing has it, else the
/// provider's best default. Null: none listed (or none may be the default).
({ModelInfo model, bool chosen})? pickEmbeddingModel(
  String provider,
  List<ModelInfo> models, [
  String? override,
]) {
  final def = embeddingDefs[provider];
  if (def == null) return null;
  final candidates = embeddingModels(provider, models);
  if (override != null && override.isNotEmpty) {
    final chosen = candidates.where((m) => m.id == override).firstOrNull;
    if (chosen != null) return (model: chosen, chosen: true);
  }
  final best = candidates.where((m) => def.defaultable?.call(m) ?? true).toList()
    ..sort((a, b) {
      final by = _compareRank(def.rank(a), def.rank(b));
      return by != 0 ? by : a.id.compareTo(b.id);
    });
  return best.isEmpty ? null : (model: best.first, chosen: false);
}

/// The provider Settings SUGGESTS while "Search by meaning" is off: the person's pick while it is
/// connected and can; else the chat's provider when it can; else the first connected one that
/// can. Never the one that embeds while it is on - that is the one saved ([resolveSemantic]).
String? resolveEmbeddingProvider({
  required String? chosen,
  required String? operator,
  required List<String> connected,
}) {
  final able = connected.where(canEmbed).toList();
  if (chosen != null && able.contains(chosen)) return chosen;
  if (operator != null && able.contains(operator)) return operator;
  return able.firstOrNull;
}

/// What the vectors of one model are stored under: the provider, the model and the size asked.
String embeddingKey(String provider, String modelId) =>
    '$provider|$modelId|${embeddingDefs[provider]?.dimensions(modelId) ?? 'native'}';

/// What sending so many tokens (the core's estimate, which errs high) costs, in US dollars (null:
/// price unknown).
({int tokens, double? usd}) embeddingEstimate(
  String provider,
  String modelId,
  num tokens, [
  ModelInfo? model,
]) {
  final n = tokens <= 0 ? 0 : tokens.ceil();
  final price = embeddingDefs[provider]?.price(modelId, model);
  return (tokens: n, usd: price == null ? null : n / 1000000 * price);
}

/// The tokens of a text as the bounds count them (the core's estimate: by kind of character).
int embeddingTokens(String text) => estimateTokens(text);

// ── on, off, unknown ────────────────────────────────────────────────────────────────────────

/// Why it turned itself off, as the settings keep it for Settings to say (`semanticOff`): the
/// saved provider gone, the saved model gone from its listing, nothing saved at all, or the
/// model on this device gone from it (`device`).
class SemanticOff {
  const SemanticOff(this.reason, {this.provider, this.model});

  /// 'provider' | 'model' | 'unsaved' | 'device'
  final String reason;
  final String? provider;
  final String? model;

  /// As the settings keep it: `reason|provider|model`.
  String encode() => [reason, provider ?? '', model ?? ''].join('|');

  static SemanticOff? decode(String raw) {
    final parts = raw.split('|');
    if (parts.length != 3) return null;
    final reason = parts[0];
    if (reason == 'unsaved') return const SemanticOff('unsaved');
    if (reason == 'device') return const SemanticOff('device');
    if ((reason != 'provider' && reason != 'model') || !canEmbed(parts[1])) return null;
    return SemanticOff(reason, provider: parts[1], model: parts[2].isEmpty ? null : parts[2]);
  }

  @override
  bool operator ==(Object other) =>
      other is SemanticOff &&
      other.reason == reason &&
      other.provider == provider &&
      other.model == model;

  @override
  int get hashCode => Object.hash(reason, provider, model);
}

/// What "Search by meaning" is, from the settings and what the demo knows now (the app's
/// `SemanticResolution`).
sealed class SemanticResolution {
  const SemanticResolution();
}

/// Turned off.
class SemanticOffNow extends SemanticResolution {
  const SemanticOffNow();
}

/// On, but the vault or the saved provider's listing is not read yet (or is being read again,
/// or its embedding models could not be read): NOTHING is sent and nothing cleared.
class SemanticUnknown extends SemanticResolution {
  const SemanticUnknown();
}

/// On, with the provider and the model SAVED when it was turned on.
class SemanticOn extends SemanticResolution {
  const SemanticOn(this.provider, this.modelId);
  final String provider;
  final String modelId;
}

/// On, with no model saved yet (a record from before): the one Settings shows is saved first.
class SemanticSave extends SemanticResolution {
  const SemanticSave(this.provider, this.modelId);
  final String provider;
  final String modelId;
}

/// On, but the saved provider is no longer connected, the saved model is no longer listed, or no
/// provider is saved: it is to be turned OFF. Never a fallback to another provider or model.
class SemanticGone extends SemanticResolution {
  const SemanticGone(this.off);
  final SemanticOff off;
}

/// The app's `resolveSemantic`: who embeds never changes by itself - the chat's provider, a new
/// connection or a better default never change who receives the person's text.
SemanticResolution resolveSemantic({
  required bool on,
  required String? provider,
  required String? model,
  required bool connectionsKnown,
  required List<String> connected,
  required ({List<ModelInfo> models, int fetchedAt, bool embeddingsUnread})? listing,
  required bool refreshing,
}) {
  if (!on) return const SemanticOffNow();
  if (!connectionsKnown) return const SemanticUnknown();
  final saved = provider == null || provider.isEmpty ? null : provider;
  final savedModel = model == null || model.isEmpty ? null : model;
  if (saved == null) return const SemanticGone(SemanticOff('unsaved'));
  if (!connected.contains(saved)) {
    return SemanticGone(SemanticOff('provider', provider: saved, model: savedModel));
  }
  if (!canEmbed(saved)) return const SemanticUnknown();
  if (listing == null || listing.fetchedAt <= 0 || refreshing || listing.embeddingsUnread) {
    return const SemanticUnknown();
  }
  if (savedModel == null) {
    final pick = pickEmbeddingModel(saved, listing.models);
    return pick == null
        ? SemanticGone(SemanticOff('model', provider: saved))
        : SemanticSave(saved, pick.model.id);
  }
  if (!embeddingModels(saved, listing.models).any((m) => m.id == savedModel)) {
    return SemanticGone(SemanticOff('model', provider: saved, model: savedModel));
  }
  return SemanticOn(saved, savedModel);
}

/// Who embeds on the device: the provider id saved for "On this device".
const deviceProvider = 'device';

/// The app's `resolveDeviceSemantic`: "Search by meaning" on with the model on this device saved.
/// Its files whole on the device embed; while they are being checked (or downloaded again)
/// nothing is made and nothing cleared; gone from the device, it turns OFF - never a fallback to a
/// provider, which would send what the person chose to keep here.
SemanticResolution resolveDeviceSemantic({
  required bool on,
  required String modelId,
  required String phase,
}) {
  if (!on) return const SemanticOffNow();
  if (phase == 'ready') return SemanticOn(deviceProvider, modelId);
  if (phase == 'unknown' || phase == 'downloading') return const SemanticUnknown();
  return const SemanticGone(SemanticOff('device'));
}

// ── the call ────────────────────────────────────────────────────────────────────────────────

/// Why making vectors failed, as Settings says it (the app's `EmbedFailureKind`). `consent` is the
/// demo's own: the person has not allowed the provider to receive their text (`privacy/`).
const embedFailureKinds = [
  'refused',
  'quota',
  'no-balance',
  'not-offered',
  'network',
  'unusable',
  'failed',
  'consent',
  'device-missing',
  'device-failed',
];

class EmbedError implements Exception {
  const EmbedError(this.kind);
  final String kind;
  @override
  String toString() => 'EmbedError($kind)';
}

/// The index's texts (`document`) or a search's query (`query`).
typedef EmbedPurpose = String;

/// What makes vectors: the key of its vectors, how many texts a call takes, and the call.
abstract class Embedder {
  String get key;
  int get maxPerCall;
  Future<({List<List<num>> vectors, int? tokens})> embed(
    List<String> texts,
    EmbedPurpose purpose,
    AbortSignal signal,
  );
}

/// Marks an embedder that runs ON THIS DEVICE (the app's `Embedder.local`): nothing is sent,
/// nothing costs, no quota - the index applies no per-minute bound and counts no tokens.
abstract class LocalEmbedder implements Embedder {}

/// What a failed answer means for Settings: the status first, then the provider's word.
String embedFailureOf(int status, String body) {
  final lower = body.toLowerCase();
  // An empty balance: a 402, Qwen's 400 `Arrearage`, OpenAI's 429 `insufficient_quota`.
  if (status == 402 || lower.contains('arrearage') || lower.contains('insufficient_quota')) {
    return 'no-balance';
  }
  // Google refuses a bad key with a 400 `API_KEY_INVALID`.
  if (lower.contains('api_key_invalid') || lower.contains('api key not valid')) return 'refused';
  if (status == 404) return 'not-offered';
  if (status == 429) return 'quota';
  if (status == 401 || status == 403) return 'refused';
  return 'failed';
}

/// The embedder of [provider]'s [modelId]: [keyOf] reads the key from the vault (bound to that
/// provider and its endpoint) at each call - null where the request carries [headers] and no key
/// (the gateway) -, [allowed] says whether the person allowed that provider to receive their
/// text - asked before every request, and a no sends nothing.
Embedder? httpEmbedder({
  required String provider,
  required String modelId,
  required Future<String?> Function()? keyOf,
  required bool Function() allowed,
  Map<String, String> headers = const {},
  String? baseURL,
  http.Client? client,
}) {
  final def = embeddingDefs[provider];
  if (def == null) return null;
  return _HttpEmbedder(
    provider,
    modelId,
    def,
    keyOf,
    allowed,
    (baseURL ?? def.base).replaceFirst(RegExp(r'/+$'), ''),
    client,
    headers,
  );
}

class _HttpEmbedder implements Embedder {
  _HttpEmbedder(
    this.provider,
    this.modelId,
    this.def,
    this.keyOf,
    this.allowed,
    this.base,
    this.client,
    this.headers,
  );

  final String provider;
  final String modelId;
  final EmbeddingDef def;
  final Future<String?> Function()? keyOf;
  final bool Function() allowed;
  final String base;
  final http.Client? client;
  final Map<String, String> headers;

  @override
  String get key => embeddingKey(provider, modelId);

  @override
  int get maxPerCall =>
      def.maxPerCall < EmbeddingLimits.perRequest ? def.maxPerCall : EmbeddingLimits.perRequest;

  @override
  Future<({List<List<num>> vectors, int? tokens})> embed(
    List<String> texts,
    EmbedPurpose purpose,
    AbortSignal signal,
  ) async {
    if (!allowed()) throw const EmbedError('consent');
    final values = texts.take(def.maxPerCall).toList();
    var apiKey = await keyOf?.call();
    if (keyOf != null && (apiKey == null || apiKey.isEmpty)) throw const EmbedError('refused');
    final dimensions = def.dimensions(modelId);
    final google = provider == 'google';
    final request = http.Request(
      'POST',
      Uri.parse(
        google
            ? '$base/models/${Uri.encodeComponent(modelId)}:batchEmbedContents'
            : '$base/embeddings',
      ),
    )..followRedirects = false;
    request.headers['content-type'] = 'application/json';
    request.headers.addAll(headers);
    if (google) {
      request.headers['x-goog-api-key'] = apiKey!;
      request.body = jsonEncode({
        'requests': [
          for (final text in values)
            {
              'model': 'models/$modelId',
              'content': {
                'parts': [
                  {'text': text},
                ],
              },
              'outputDimensionality': ?dimensions,
              // gemini-embedding-001 reads a task type: the index's texts as documents, a search
              // as a query.
              if (modelId == 'gemini-embedding-001')
                'taskType': purpose == 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
            },
        ],
      });
    } else {
      if (apiKey != null) request.headers['authorization'] = 'Bearer $apiKey';
      request.body = jsonEncode({
        'model': modelId,
        'input': values,
        'encoding_format': 'float',
        'dimensions': ?dimensions,
      });
    }
    apiKey = null;
    final own = client == null;
    final c = client ?? http.Client();
    final aborted = Completer<Never>();
    final off = signal.addListener(() {
      if (!aborted.isCompleted) aborted.completeError(signal.reason ?? const EmbedError('failed'));
    });
    try {
      final http.Response answer;
      try {
        answer = await Future.any([c.send(request).then(http.Response.fromStream), aborted.future]);
      } catch (_) {
        if (signal.aborted) rethrow;
        throw const EmbedError('network');
      }
      if (answer.statusCode != 200) {
        throw EmbedError(embedFailureOf(answer.statusCode, answer.body));
      }
      final parsed = _parse(answer.body, google, values.length);
      // A size was asked for (part of the vectors' key): a vector of another length is not of
      // this key - the answer is unusable, never stored or sent for again.
      if (dimensions != null && parsed.vectors.any((v) => v.length != dimensions)) {
        throw const EmbedError('unusable');
      }
      return parsed;
    } finally {
      off();
      if (own) c.close();
    }
  }
}

({List<List<num>> vectors, int? tokens}) _parse(String body, bool google, int count) {
  Object? json;
  try {
    json = jsonDecode(body);
  } on FormatException {
    throw const EmbedError('failed');
  }
  if (json is! Map) throw const EmbedError('failed');
  List<num>? numbers(Object? v) =>
      v is List && v.every((x) => x is num) ? [for (final x in v) x as num] : null;
  final vectors = <List<num>>[];
  int? tokens;
  if (google) {
    final rows = json['embeddings'];
    if (rows is! List) throw const EmbedError('failed');
    for (final r in rows) {
      final v = numbers(r is Map ? r['values'] : null);
      if (v == null) throw const EmbedError('failed');
      vectors.add(v);
    }
  } else {
    final rows = json['data'];
    if (rows is! List) throw const EmbedError('failed');
    final byIndex = <int, List<num>>{};
    for (var i = 0; i < rows.length; i++) {
      final r = rows[i];
      final v = numbers(r is Map ? r['embedding'] : null);
      if (v == null) throw const EmbedError('failed');
      final at = r is Map && r['index'] is int ? r['index'] as int : i;
      byIndex[at] = v;
    }
    for (var i = 0; i < byIndex.length; i++) {
      final v = byIndex[i];
      if (v == null) throw const EmbedError('failed');
      vectors.add(v);
    }
    final usage = json['usage'];
    final t = usage is Map ? (usage['prompt_tokens'] ?? usage['total_tokens']) : null;
    if (t is int && t > 0) tokens = t;
  }
  if (vectors.length != count) throw const EmbedError('failed');
  return (vectors: vectors, tokens: tokens);
}
