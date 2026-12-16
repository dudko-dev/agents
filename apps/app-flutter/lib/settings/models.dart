// What the demo can drive, as the app (`apps/app`) offers it: the app's cloud providers, called
// straight from the device with the person's own key (`providers.g.dart`, generated from the
// app's definitions) - each provider's models are its own listing, ranked by the app's tables -,
// your own OpenAI-compatible server, a model ON the device where this build has an engine, and an
// agent on a server.

import '../app/providers.g.dart';
import '../app/i18n.dart';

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

  bool get isCloud => runtime == ModelRuntime.cloud;

  /// A provider of the app: its models come from its listing.
  bool get listed => isCloud && !customEndpoint;

  /// The label without its "— fast" tail (the chip, the tier states).
  String get short => label.split(' — ').first;
}

/// Your own OpenAI-compatible server: the one entry whose id and address the person types.
ModelOption get ownServerModelOption => ModelOption(
  id: ownServerModelOptionId,
  group: tr('prov.localName'),
  label: tr('fl.own.label'),
  providerType: 'openai-compatible',
  model: 'llama3.2',
  customModel: true,
  customEndpoint: true,
  credentialRef: 'openai-compatible',
  keyLabel: tr('fl.own.keyLabel'),
  keyPlaceholder: tr('fl.own.keyPlaceholder'),
  note: tr('fl.own.note'),
);

/// The id of your own server's entry.
const ownServerModelOptionId = 'own-server';

/// Where the Dart core's wire format for a provider of the app is not its own id: OpenRouter's key
/// is kept, as it always was, for its OpenAI-compatible endpoint (the vault binds a key to its type
/// and origin, so the keys saved before still answer).
const _wire = <String, ({String type, String baseURL})>{
  'openrouter': (type: 'openai-compatible', baseURL: 'https://openrouter.ai/api/v1'),
};

/// A provider of the app as the demo's entry: no model of its own - the models come from the
/// provider's listing, ranked by the app's tables (`resolveRoles`), or the one model chosen in the
/// chat's menu.
ModelOption _providerOption(AppProvider p) => ModelOption(
  id: p.id,
  group: p.label,
  label: p.label,
  providerType: _wire[p.id]?.type ?? p.id,
  baseURL: _wire[p.id]?.baseURL,
  model: '',
  credentialRef: p.id,
  keyLabel: '${p.label} ${p.keyLabel}',
  keyPlaceholder: p.keyPlaceholder,
  keyUrl: p.keyUrl,
  note: p.blurb,
);

/// The id of the model on this device (one entry: which model is picked in its own list).
const deviceModelOptionId = 'on-device';

/// The id of "an agent on a server".
const serverModelOptionId = 'server';

/// A model that runs ON the device, for a build with an engine for one.
ModelOption deviceModelOption({required bool builtIn}) => builtIn
    ? ModelOption(
        id: deviceModelOptionId,
        group: tr('fl.dm.webGroup'),
        label: tr('fl.dm.webLabel'),
        runtime: ModelRuntime.device,
        model: 'built-in',
        note: tr('fl.dm.webNote'),
      )
    : ModelOption(
        id: deviceModelOptionId,
        group: tr('fl.dm.group'),
        label: tr('fl.dm.label'),
        runtime: ModelRuntime.device,
        model: 'gguf',
        note: tr('fl.dm.note'),
      );

ModelOption get serverModelOption => ModelOption(
  id: serverModelOptionId,
  group: tr('fl.sm.group'),
  label: tr('fl.sm.label'),
  runtime: ModelRuntime.server,
  model: 'https://agent.example.com',
  note: tr('fl.sm.note'),
);

/// The cloud entries: one per provider of the app (`providers.g.dart`, generated from
/// `apps/app/src/providers`), then your own server.
List<ModelOption> get cloudModels => [
  for (final p in appProviders) _providerOption(p),
  ownServerModelOption,
];

/// The picker's list for this build: the cloud entries, a model on the device where there is an
/// engine ([device]: `true` = the browser's built-in one, `false` = llama.cpp, null = none), and
/// an agent on a server ([server]: not in a store build, `distribution.dart`).
List<ModelOption> modelOptions({bool? device, bool server = true}) => [
  ...cloudModels,
  if (device != null) deviceModelOption(builtIn: device),
  if (server) serverModelOption,
];

/// The entry a first visit starts on (the app's first provider).
const defaultModelId = 'google';

/// The entry of an id stored by an earlier version, whose cloud entries were one per model
/// (`google-flash`, `openrouter-custom`): that provider's entry now. Any other id as it is.
String currentModelId(String id) {
  if (appProviders.any((p) => p.id == id)) return id;
  for (final p in appProviders) {
    if (id.startsWith('${p.id}-')) return p.id;
  }
  return id;
}
