// The models the demo can drive - a port of the web demo's `models.ts` and of the tier rules of
// its `use-model.ts`: cloud providers called straight from the app with the person's own key
// (`cloud_models.g.dart`, the web demo's list), the providers only this demo had, a model ON the
// device where this build has an engine, and an agent on a server.

import 'cloud_models.g.dart';

/// Where a model runs.
enum ModelRuntime {
  /// A provider's API, the person's own key.
  cloud,

  /// A model on this device: the browser's built-in one (the web), llama.cpp (elsewhere).
  device,

  /// An agent on a server that speaks agent-protocol: no model and no key in the app.
  server,
}

class ModelOption {
  const ModelOption({
    required this.id,
    required this.group,
    required this.label,
    this.runtime = ModelRuntime.cloud,
    this.providerType,
    this.baseURL,
    required this.model,
    this.customModel = false,
    this.customEndpoint = false,
    this.credentialRef,
    this.keyLabel,
    this.keyPlaceholder,
    this.keyUrl,
    required this.note,
    this.contextWindow,
    this.rank,
  });

  final String id;

  /// The picker's group (a provider family, a runtime).
  final String group;
  final String label;
  final ModelRuntime runtime;

  /// The Dart core's provider type (`ProviderModelSpec.providerType`).
  final String? providerType;

  /// The provider's endpoint, for the ones that serve the OpenAI chat API at their own address.
  final String? baseURL;

  /// The model id as the API expects it.
  final String model;

  /// The id is typed by the person ([model] is the placeholder).
  final bool customModel;

  /// The endpoint is typed by the person too (your own OpenAI-compatible server).
  final bool customEndpoint;

  /// Where the key is kept in the vault.
  final String? credentialRef;
  final String? keyLabel;
  final String? keyPlaceholder;
  final String? keyUrl;
  final String note;

  /// The context window, in tokens (unset = 128k).
  final int? contextWindow;

  /// Where the model stands among its provider's models: 1 = the light one. What "auto" tiers
  /// read. Unset = never an auto tier.
  final int? rank;

  bool get isCloud => runtime == ModelRuntime.cloud;

  /// The label without its "— fast" tail (the chip, the tier states).
  String get short => label.split(' — ').first;
}

/// The providers of the app (`apps/app`) the web demo's list does not carry, as the Dart core
/// calls them: DeepSeek, Qwen on Alibaba Cloud Model Studio and Kimi on Moonshot AI (the last two
/// in a region: `ModelChoice.regions`, the core's `regionBaseUrl`), then your own server.
const _extraCloudModels = <ModelOption>[
  ModelOption(
    id: 'deepseek-chat',
    group: 'DeepSeek',
    label: 'DeepSeek Chat',
    providerType: 'deepseek',
    model: 'deepseek-chat',
    credentialRef: 'deepseek',
    keyLabel: 'DeepSeek API key',
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    note: 'DeepSeek’s chat model, called with your own key.',
  ),
  ModelOption(
    id: 'qwen-flash',
    group: 'Qwen · Alibaba Cloud',
    label: 'Qwen Flash — fast',
    providerType: 'qwen',
    model: 'qwen-flash',
    credentialRef: 'qwen',
    keyLabel: 'Model Studio API key',
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://modelstudio.console.alibabacloud.com/',
    note: 'Qwen’s fast model on Alibaba Cloud Model Studio, in the region of your key.',
    contextWindow: 1000000,
    rank: 1,
  ),
  ModelOption(
    id: 'qwen-plus',
    group: 'Qwen · Alibaba Cloud',
    label: 'Qwen Plus — balanced',
    providerType: 'qwen',
    model: 'qwen-plus',
    credentialRef: 'qwen',
    keyLabel: 'Model Studio API key',
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://modelstudio.console.alibabacloud.com/',
    note: 'Qwen’s balanced model on Alibaba Cloud Model Studio, in the region of your key.',
    contextWindow: 1000000,
    rank: 2,
  ),
  ModelOption(
    id: 'qwen-max',
    group: 'Qwen · Alibaba Cloud',
    label: 'Qwen Max — smart',
    providerType: 'qwen',
    model: 'qwen-max',
    credentialRef: 'qwen',
    keyLabel: 'Model Studio API key',
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://modelstudio.console.alibabacloud.com/',
    note: 'Qwen’s strongest model on Alibaba Cloud Model Studio, in the region of your key.',
    contextWindow: 128000,
    rank: 3,
  ),
  ModelOption(
    id: 'kimi-k2_6',
    group: 'Kimi · Moonshot AI',
    label: 'Kimi K2.6 — balanced',
    providerType: 'kimi',
    model: 'kimi-k2.6',
    credentialRef: 'kimi',
    keyLabel: 'Moonshot (Kimi) API key',
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://platform.kimi.ai/',
    note:
        'Cheap, images and video, thinking you can switch off. No PDFs (convert them first). In '
        'the region of your key.',
    contextWindow: 262144,
    rank: 1,
  ),
  ModelOption(
    id: 'kimi-k3',
    group: 'Kimi · Moonshot AI',
    label: 'Kimi K3 — smart',
    providerType: 'kimi',
    model: 'kimi-k3',
    credentialRef: 'kimi',
    keyLabel: 'Moonshot (Kimi) API key',
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://platform.kimi.ai/',
    note: 'Kimi’s flagship (open weights): always thinks, images and video, a 1M window.',
    contextWindow: 1048576,
    rank: 2,
  ),
  ModelOption(
    id: 'own-server',
    group: 'Your server (OpenAI-compatible)',
    label: 'Any model — type its id and address',
    providerType: 'openai-compatible',
    model: 'llama3.2',
    customModel: true,
    customEndpoint: true,
    credentialRef: 'openai-compatible',
    keyLabel: 'API key (if your server asks for one)',
    keyPlaceholder: 'your server’s key',
    note:
        'Ollama, LM Studio, llama.cpp, vLLM: any server that speaks the OpenAI chat API - '
        'http on this device, https elsewhere.',
  ),
];

/// The keys of the web demo's list the app offers too (it has no Groq, Cerebras, Mistral or xAI;
/// its Kimi is the core's own provider, above).
const _appKeys = {'google', 'anthropic', 'openai', 'openrouter'};

/// The id of the model on this device (one entry: which model is picked in its own list).
const deviceModelOptionId = 'on-device';

/// The id of "an agent on a server".
const serverModelOptionId = 'server';

/// A model that runs ON the device, for a build with an engine for one.
ModelOption deviceModelOption({required bool builtIn}) => builtIn
    ? const ModelOption(
        id: deviceModelOptionId,
        group: 'Local · built into the browser',
        label: 'The browser’s own model — no key',
        runtime: ModelRuntime.device,
        model: 'built-in',
        note:
            'The browser’s built-in model (Chrome’s and Edge’s Prompt API on a desktop): no key, '
            'and nothing you write leaves the device. The browser downloads it once, when you ask.',
      )
    : const ModelOption(
        id: deviceModelOptionId,
        group: 'Local · llama.cpp (on this device, no key)',
        label: 'A model on this device — pick it below',
        runtime: ModelRuntime.device,
        model: 'gguf',
        note:
            'A small model that runs on this device: no key, and nothing you write leaves it. '
            'It is downloaded once, when you ask.',
      );

const serverModelOption = ModelOption(
  id: serverModelOptionId,
  group: 'A server (agent-protocol)',
  label: 'An agent on a server — type its address',
  runtime: ModelRuntime.server,
  model: 'https://agent.example.com',
  note:
      'An agent on a server that speaks agent-protocol (the swarm gateway, the reference '
      'backend, your own). No key in the app: the models, the tools and the limits are the '
      'server’s.',
);

/// Every cloud model: the web demo's list of the app's providers, then the app's others.
final List<ModelOption> cloudModels = [
  for (final m in webCloudModels)
    if (_appKeys.contains(m.credentialRef)) m,
  ..._extraCloudModels,
];

/// The picker's list for this build: the cloud models, a model on the device where there is an
/// engine ([device]: `true` = the browser's built-in one, `false` = llama.cpp, null = none), and
/// an agent on a server.
List<ModelOption> modelOptions({bool? device}) => [
  ...cloudModels,
  if (device != null) deviceModelOption(builtIn: device),
  serverModelOption,
];

/// The model a first visit starts on (the web demo's).
const defaultModelId = 'google-flash';

/// What can be a light or a strong executor: the cloud models with a fixed id.
final List<ModelOption> tierModels = [
  for (final m in cloudModels)
    if (!m.customModel) m,
];

/// "Auto" tiers for a chosen model: the lightest ranked model of the SAME key below it and the
/// strongest above it. The same key, so auto tiers never ask for a second one. A model on the
/// device, a typed id or a provider with a single model has none.
({ModelOption? light, ModelOption? strong}) autoTiers(ModelOption chosen) {
  final rank = chosen.rank;
  if (rank == null || !chosen.isCloud) return (light: null, strong: null);
  final family = [
    for (final m in tierModels)
      if (m.credentialRef == chosen.credentialRef && m.rank != null && m.id != chosen.id) m,
  ]..sort((a, b) => a.rank!.compareTo(b.rank!));
  ModelOption? light;
  ModelOption? strong;
  for (final m in family) {
    if (m.rank! < rank) light ??= m;
    if (m.rank! > rank) strong = m;
  }
  return (light: light, strong: strong);
}

/// A tier setting ('auto', '' or a model id) as the model it names - null = none.
ModelOption? tierModelOf(String setting, ModelOption? auto) {
  if (setting == 'auto') return auto;
  for (final m in tierModels) {
    if (m.id == setting) return m;
  }
  return null;
}
