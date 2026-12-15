// The providers as the app offers them (`apps/app/src/ui/Onboarding.tsx`, `providers/*`): the
// cloud ones with the person's own key, their own OpenAI-compatible server, a chat model on this
// device - and, the demo's own, an agent on a server (agent-protocol). Each names the model it
// starts on; the rest of its models are in Settings → Models.

import '../settings/demo_settings.dart';
import '../settings/models.dart';

/// What kind of thing a provider is.
enum ProviderKind { cloud, ownServer, device, backend }

class DemoProvider {
  const DemoProvider({
    required this.id,
    required this.name,
    required this.blurb,
    required this.kind,
    required this.modelId,
    this.regions = const [],
  });

  final String id;
  final String name;

  /// The start screen's line under the name (`prov.*` of the app).
  final String blurb;
  final ProviderKind kind;

  /// The model a click on "Use for the chat" picks.
  final String modelId;

  /// Its regions ([value, label]) - Qwen's and Kimi's, from the core's data.
  final List<({String value, String label})> regions;

  /// The vault's name for its key (null: none - the device; the server's token is its own).
  String? get credentialRef => switch (kind) {
    ProviderKind.cloud || ProviderKind.ownServer => modelOf(modelId)?.credentialRef,
    ProviderKind.backend => serverCredentialRef,
    ProviderKind.device => null,
  };

  /// Every model of the list this provider serves.
  List<ModelOption> modelsIn(List<ModelOption> options) => switch (kind) {
    ProviderKind.cloud => [
      for (final m in options)
        if (m.isCloud && !m.customEndpoint && m.credentialRef == credentialRef) m,
    ],
    ProviderKind.ownServer => [
      for (final m in options)
        if (m.customEndpoint) m,
    ],
    ProviderKind.device => [
      for (final m in options)
        if (m.runtime == ModelRuntime.device) m,
    ],
    ProviderKind.backend => [
      for (final m in options)
        if (m.runtime == ModelRuntime.server) m,
    ],
  };

  /// The connect screen's title (`key.title`: "Connect {provider}").
  String get connectTitle => 'Connect $name';
}

ModelOption? modelOf(String id) {
  for (final m in [...cloudModels, serverModelOption]) {
    if (m.id == id) return m;
  }
  return null;
}

/// The regions of the core's data (`qwenRegions`, `kimiRegions`) with the app's words for them;
/// each value is held to the core's own by `regionBaseUrl` (a test).
const qwenRegionChoices = [
  (value: 'intl', label: 'Singapore (international)'),
  (value: 'cn', label: 'Beijing (China)'),
];
const kimiRegionChoices = [(value: 'intl', label: 'International'), (value: 'cn', label: 'China')];

/// The app's order on the start screen (`PROVIDER_ORDER`), then the demo's agent on a server.
/// [device]: this build has a model on the device.
List<DemoProvider> demoProviders({required bool device}) => [
  const DemoProvider(
    id: 'google',
    name: 'Google AI',
    blurb: 'Gemini models. There is a free tier.',
    kind: ProviderKind.cloud,
    modelId: 'google-flash',
  ),
  const DemoProvider(
    id: 'anthropic',
    name: 'Anthropic',
    blurb: 'Claude models.',
    kind: ProviderKind.cloud,
    modelId: 'anthropic-sonnet',
  ),
  const DemoProvider(
    id: 'openai',
    name: 'OpenAI',
    blurb: 'GPT models.',
    kind: ProviderKind.cloud,
    modelId: 'openai-sol',
  ),
  const DemoProvider(
    id: 'openrouter',
    name: 'OpenRouter',
    blurb: 'One key for models from many companies.',
    kind: ProviderKind.cloud,
    modelId: 'openrouter-kimi',
  ),
  const DemoProvider(
    id: 'deepseek',
    name: 'DeepSeek',
    blurb: 'DeepSeek models.',
    kind: ProviderKind.cloud,
    modelId: 'deepseek-chat',
  ),
  const DemoProvider(
    id: 'qwen',
    name: 'Qwen',
    blurb: 'Qwen models from Alibaba Cloud.',
    kind: ProviderKind.cloud,
    modelId: 'qwen-plus',
    regions: qwenRegionChoices,
  ),
  const DemoProvider(
    id: 'kimi',
    name: 'Kimi',
    blurb: 'Kimi models from Moonshot AI.',
    kind: ProviderKind.cloud,
    modelId: 'kimi-k2_6',
    regions: kimiRegionChoices,
  ),
  const DemoProvider(
    id: 'own-server',
    name: 'Your server (OpenAI-compatible)',
    blurb: 'Your own OpenAI-compatible server.',
    kind: ProviderKind.ownServer,
    modelId: 'own-server',
  ),
  if (device)
    const DemoProvider(
      id: 'device',
      name: 'Chat on this device',
      blurb: 'A model that runs on this device. No key; it is downloaded once, when you ask.',
      kind: ProviderKind.device,
      modelId: deviceModelOptionId,
    ),
  const DemoProvider(
    id: 'backend',
    name: 'A server (agent backend)',
    blurb: 'An agent on a server that speaks agent-protocol: its models, tools and limits.',
    kind: ProviderKind.backend,
    modelId: serverModelOptionId,
  ),
];
