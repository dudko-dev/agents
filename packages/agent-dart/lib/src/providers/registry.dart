// Models described by provider + id, resolved into a [LanguageModel] (`providers/types.ts` +
// `providers/registry.ts`): the same spec shape, the same per-stage layering (a partial override
// inherits the base provider and credentials; another provider must bring its own key), the
// same key rules (`credentialRef` into a [CredentialStore], an inline `apiKey` only with a
// warning). The provider seam: [registerProvider] adds a provider type a host builds itself.

import 'package:http/http.dart' as http;

import '../llm/model.dart';
import 'anthropic.dart';
import 'gateway.dart';
import 'google.dart';
import 'openai_compatible.dart';

/// Where API keys come from (`CredentialStore`): a vault, the platform's secure storage, a
/// test's map. Never the config itself.
abstract interface class CredentialStore {
  Future<String?> getApiKey(String credentialRef);
}

/// A [CredentialStore] over a map (tests, a host that keeps keys elsewhere).
class MapCredentialStore implements CredentialStore {
  MapCredentialStore(this.keys);
  final Map<String, String> keys;
  @override
  Future<String?> getApiKey(String credentialRef) async => keys[credentialRef];
}

/// A [CredentialStore] that is not kept anywhere (`MemoryCredentialStore`): tests, an ephemeral
/// session, a host that keeps keys elsewhere and hands them over at start.
class MemoryCredentialStore implements CredentialStore {
  MemoryCredentialStore([Map<String, String>? initial]) : _keys = {...?initial};
  final Map<String, String> _keys;
  @override
  Future<String?> getApiKey(String credentialRef) async => _keys[credentialRef];
  Future<void> setApiKey(String credentialRef, String key) async => _keys[credentialRef] = key;
  Future<void> deleteApiKey(String credentialRef) async => _keys.remove(credentialRef);
}

/// A model described by provider + id (`ProviderModelSpec`).
class ProviderModelSpec implements StageInput {
  const ProviderModelSpec({
    required this.providerType,
    required this.model,
    this.baseURL,
    this.credentialRef,
    this.apiKey,
    this.headers,
    this.providerOptions,
  });

  /// 'openai' | 'anthropic' | 'google' | 'openai-compatible' | 'xai' | 'deepseek' | 'gateway' |
  /// 'openrouter' | 'qwen' | 'kimi' | a registered type.
  final String providerType;
  final String model;

  /// Provider endpoint override. Required for `openai-compatible`.
  final String? baseURL;

  /// Id under which the API key is stored in the [CredentialStore]. Preferred.
  final String? credentialRef;

  /// Dev-only inline API key (logs a warning). Prefer [credentialRef].
  final String? apiKey;
  final Map<String, String>? headers;
  final Map<String, Object?>? providerOptions;
}

/// A per-stage override: inherits the base provider + credentials, changes what it sets.
class StageOverride implements StageInput {
  const StageOverride({
    this.model,
    this.baseURL,
    this.credentialRef,
    this.apiKey,
    this.headers,
    this.providerOptions,
  });
  final String? model;
  final String? baseURL;
  final String? credentialRef;
  final String? apiKey;
  final Map<String, String>? headers;
  final Map<String, Object?>? providerOptions;

  bool get isEmpty =>
      model == null &&
      baseURL == null &&
      credentialRef == null &&
      apiKey == null &&
      headers == null &&
      providerOptions == null;
}

/// Builds a model of one provider type from a resolved spec and its key.
typedef ProviderFactory =
    LanguageModel Function(
      ProviderModelSpec spec,
      String? apiKey, {
      required String clientName,
      http.Client? client,
    });

const _requiresBaseUrl = {'openai-compatible', 'cloudflare-gateway'};

const _baseUrls = {
  'openai': 'https://api.openai.com/v1',
  'xai': 'https://api.x.ai/v1',
  'deepseek': 'https://api.deepseek.com/v1',
  // The Vercel AI Gateway's OpenAI-compatible endpoint: model ids are "provider/model".
  'gateway': 'https://ai-gateway.vercel.sh/v1',
  'openrouter': 'https://openrouter.ai/api/v1',
  // Qwen on Alibaba Cloud Model Studio and Kimi on Moonshot AI: the international region by
  // default; another region is its `baseURL` (`regionBaseUrl('qwen', 'cn')`).
  'qwen': 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  'kimi': 'https://api.moonshot.ai/v1',
};

/// The name each type's models carry (`<name>.chat`): Kimi's is Moonshot AI's package's.
const _providerNames = {'kimi': 'moonshotai'};

/// How each type sends an assistant turn's reasoning back (the AI SDK package the browser core
/// and the app use for it).
const _reasoningHistory = {
  'openai-compatible': ReasoningHistory.nonEmpty,
  'qwen': ReasoningHistory.nonEmpty,
  'kimi': ReasoningHistory.moonshot,
  'deepseek': ReasoningHistory.deepseek,
};

final Map<String, ProviderFactory> _providers = {
  for (final type in const [
    'openai',
    'xai',
    'deepseek',
    'gateway',
    'openai-compatible',
    'openrouter',
    'qwen',
    'kimi',
  ])
    type: (spec, key, {required clientName, client}) => OpenAICompatibleModel(
      modelId: spec.model,
      baseURL: spec.baseURL ?? _baseUrls[type]!,
      apiKey: key,
      headers: spec.headers ?? const {},
      providerName: type == 'openai-compatible' ? clientName : (_providerNames[type] ?? type),
      client: client,
      reasoningHistory: _reasoningHistory[type] ?? ReasoningHistory.none,
    ),
  // The person's own Cloudflare AI Gateway: its `/compat` endpoint (the spec's `baseURL`), a
  // request shaped as Workers AI takes it.
  'cloudflare-gateway': (spec, key, {required clientName, client}) => OpenAICompatibleModel(
    modelId: spec.model,
    baseURL: spec.baseURL!,
    apiKey: key,
    headers: spec.headers ?? const {},
    providerName: 'cloudflare-gateway',
    client: client,
    reasoningHistory: ReasoningHistory.nonEmpty,
    transformRequestBody: gatewayRequestBody,
  ),
  'anthropic': (spec, key, {required clientName, client}) => AnthropicModel(
    modelId: spec.model,
    apiKey: key,
    baseURL: spec.baseURL,
    // Anthropic refuses a browser's call without this opt-in (Flutter web); the web core sends
    // it on every platform too. Host headers may override it.
    headers: {...anthropicBrowserAccess, ...?spec.headers},
    client: client,
  ),
  'google': (spec, key, {required clientName, client}) => GoogleModel(
    modelId: spec.model,
    apiKey: key,
    baseURL: spec.baseURL,
    headers: spec.headers ?? const {},
    client: client,
  ),
};

/// Add (or replace) a provider type: a spec with this `providerType` is then built by [factory].
void registerProvider(String providerType, ProviderFactory factory) {
  _providers[providerType] = factory;
}

/// The provider types the registry can build.
List<String> get providerTypes => _providers.keys.toList();

ProviderModelSpec _normalizeSpec(ProviderModelSpec spec) {
  if (_requiresBaseUrl.contains(spec.providerType) && (spec.baseURL ?? '').isEmpty) {
    throw ArgumentError(
      'provider "${spec.providerType}" requires a baseURL (point it at your server)',
    );
  }
  return spec;
}

/// A stage's input resolved against the base: a ready model, or a full spec.
sealed class ResolvedStage {}

class DirectStage extends ResolvedStage {
  DirectStage(this.model);
  final LanguageModel model;
}

class SpecStage extends ResolvedStage {
  SpecStage(this.spec);
  final ProviderModelSpec spec;
}

/// Resolve one stage (`resolveStage`).
ResolvedStage resolveStage(StageInput base, StageInput? override, String stageName) {
  if (override is LanguageModel) return DirectStage(override);
  if (override is ProviderModelSpec) {
    if (base is ProviderModelSpec &&
        override.providerType != base.providerType &&
        override.credentialRef == null &&
        override.apiKey == null) {
      throw ArgumentError(
        '$stageName: provider "${override.providerType}" differs from the base "${base.providerType}"; set $stageName.credentialRef or apiKey (cross-provider key inheritance is unsafe)',
      );
    }
    return SpecStage(_normalizeSpec(override));
  }
  if (base is LanguageModel) {
    if (override is StageOverride && !override.isEmpty) {
      throw ArgumentError(
        '$stageName: cannot layer a partial override onto a direct model — pass a full model or ProviderModelSpec for $stageName',
      );
    }
    return DirectStage(base);
  }
  if (base is! ProviderModelSpec) {
    throw ArgumentError('$stageName: base model must be a LanguageModel or a ProviderModelSpec');
  }
  final ov = override is StageOverride ? override : const StageOverride();
  return SpecStage(
    _normalizeSpec(
      ProviderModelSpec(
        providerType: base.providerType,
        model: ov.model ?? base.model,
        baseURL: ov.baseURL ?? base.baseURL,
        credentialRef: ov.credentialRef ?? base.credentialRef,
        apiKey: ov.apiKey ?? base.apiKey,
        headers: ov.headers ?? base.headers,
        providerOptions: ov.providerOptions ?? base.providerOptions,
      ),
    ),
  );
}

Future<String?> _resolveApiKey(
  ProviderModelSpec spec,
  CredentialStore? credentials,
  void Function(String) warn,
) async {
  if (spec.apiKey != null) {
    warn(
      '[agent-dart] using an inline apiKey for provider "${spec.providerType}"; prefer credentialRef so the key stays in secure storage',
    );
    return spec.apiKey;
  }
  if (spec.credentialRef != null) {
    if (credentials == null) {
      throw StateError(
        'credentialRef "${spec.credentialRef}" is set but no CredentialStore was provided to the agent',
      );
    }
    final key = await credentials.getApiKey(spec.credentialRef!);
    if (key == null || key.isEmpty) {
      throw StateError(
        'no API key found in the CredentialStore for credentialRef "${spec.credentialRef}"',
      );
    }
    return key;
  }
  return null;
}

/// Build the model of a resolved stage (`buildModelFromStage`).
Future<LanguageModel> buildModelFromStage(
  ResolvedStage resolved, {
  CredentialStore? credentials,
  String clientName = 'agent-dart',
  http.Client? httpClient,
  void Function(String)? warn,
}) async {
  switch (resolved) {
    case DirectStage(:final model):
      return model;
    case SpecStage(:final spec):
      final factory = _providers[spec.providerType];
      if (factory == null) {
        throw ArgumentError(
          'unknown provider "${spec.providerType}" (built in: ${providerTypes.join(', ')}; add one with registerProvider)',
        );
      }
      final key = await _resolveApiKey(spec, credentials, warn ?? (_) {});
      return factory(spec, key, clientName: clientName, client: httpClient);
  }
}
