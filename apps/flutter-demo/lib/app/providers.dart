// The providers as the app offers them (`apps/app/src/ui/Onboarding.tsx`, `providers/*`): the
// cloud ones with the person's own key - their names, lines, key pages and regions GENERATED from
// the app's definitions (`providers.g.dart`, `tool/gen_providers.mjs`) -, their own
// OpenAI-compatible server, a chat model on this device - and, the demo's own, an agent on a server
// (agent-protocol). A cloud provider's models are its own listing, ranked by the app's tables.

import '../settings/demo_settings.dart';
import '../settings/models.dart';
import 'providers.g.dart';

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

  /// The entry a click on "Use for the chat" picks (a cloud provider's own: its id).
  final String modelId;

  /// Its regions - Qwen's and Kimi's, the app's.
  final List<AppRegion> regions;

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

/// The regions of a provider's key ([AppRegion]: the app's words and endpoints; none: no region).
List<AppRegion> regionChoicesOf(String provider) =>
    appProviders.where((p) => p.id == provider).firstOrNull?.regions ?? const [];

/// The app's order on the start screen (`PROVIDER_ORDER`), then the demo's agent on a server.
/// [device]: this build has a model on the device; [server]: it can connect an agent on a server
/// (not a store build, `distribution.dart`).
List<DemoProvider> demoProviders({required bool device, bool server = true}) => [
  for (final p in appProviders)
    DemoProvider(
      id: p.id,
      name: p.label,
      blurb: p.blurb,
      kind: ProviderKind.cloud,
      modelId: p.id,
      regions: p.regions,
    ),
  const DemoProvider(
    id: 'own-server',
    name: 'Your server (OpenAI-compatible)',
    blurb: 'Your own OpenAI-compatible server.',
    kind: ProviderKind.ownServer,
    modelId: ownServerModelOptionId,
  ),
  if (device)
    const DemoProvider(
      id: 'device',
      name: 'Chat on this device',
      blurb: 'A model that runs on this device. No key; it is downloaded once, when you ask.',
      kind: ProviderKind.device,
      modelId: deviceModelOptionId,
    ),
  if (server)
    const DemoProvider(
      id: 'backend',
      name: 'A server (agent backend)',
      blurb: 'An agent on a server that speaks agent-protocol: its models, tools and limits.',
      kind: ProviderKind.backend,
      modelId: serverModelOptionId,
    ),
];
