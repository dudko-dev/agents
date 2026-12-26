// The providers as the app offers them (`apps/app/src/ui/Onboarding.tsx`, `providers/*`): the
// cloud ones with the person's own key - their names, lines, key pages and regions GENERATED from
// the app's definitions (`providers.g.dart`, `tool/gen_providers.mjs`) -, their own
// OpenAI-compatible servers (each one a row, then the row that adds another), a chat model on
// this device - and, the demo's own, an agent on a server (agent-protocol). A provider's models
// are its own listing, ranked by the app's tables.

import '../servers/own_server.dart';
import '../settings/demo_settings.dart';
import '../settings/models.dart';
import 'providers.g.dart';
import 'i18n.dart';

/// What kind of thing a provider is.
enum ProviderKind { cloud, ownServer, device, backend }

class DemoProvider {
  const DemoProvider({
    required this.id,
    String name = '',
    this.nameKey,
    required this.blurbKey,
    required this.kind,
    required this.modelId,
    this.regions = const [],
    this.server,
  }) : _name = name;

  final String id;
  final String _name;

  /// The key of its name in the app's words (null: a brand's name, [name] as given).
  final String? nameKey;

  /// The key of the start screen's line under the name (`prov.*` of the app).
  final String blurbKey;

  /// Its name, in the app's language for one the app names.
  String get name => nameKey == null ? _name : tr(nameKey!);

  /// The start screen's line under the name, in the app's language.
  String get blurb => tr(blurbKey);
  final ProviderKind kind;

  /// The entry a click on "Use for the chat" picks (a cloud provider's own: its id).
  final String modelId;

  /// Its regions - Qwen's and Kimi's, the app's.
  final List<AppRegion> regions;

  /// One of the person's servers (null: not one - the row that adds one too).
  final OwnServer? server;

  /// The row that adds one more of the person's servers.
  bool get addsServer => kind == ProviderKind.ownServer && server == null;

  /// Whether it has a listing of models and takes part in the roles: a cloud provider or one of
  /// the person's servers.
  bool get listed => kind == ProviderKind.cloud || server != null;

  /// The vault's name for its key (null: none - the device; the server's token is its own).
  String? get credentialRef => switch (kind) {
    ProviderKind.cloud => modelOf(modelId)?.credentialRef,
    ProviderKind.ownServer => server?.keyRef,
    ProviderKind.backend => serverCredentialRef,
    ProviderKind.device => null,
  };

  /// Every model of the list this provider serves.
  List<ModelOption> modelsIn(List<ModelOption> options) => switch (kind) {
    ProviderKind.cloud => [
      for (final m in options)
        if (m.isCloud && m.server == null && m.credentialRef == credentialRef) m,
    ],
    ProviderKind.ownServer => [
      for (final m in options)
        if (m.server != null && m.id == modelId) m,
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

  /// The connect screen's title (`key.title`: "Connect {provider}"; a server's own form:
  /// `srv.editTitle`); what is no provider is called by its name alone ("Chat on this device").
  String get connectTitle => switch (kind) {
    ProviderKind.cloud => tr('key.title', {'provider': name}),
    ProviderKind.ownServer =>
      server == null ? tr('key.title', {'provider': name}) : tr('srv.editTitle', {'server': name}),
    _ => name,
  };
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

/// The id of the row that adds a server.
const addServerProviderId = 'add-server';

/// The app's order on the start screen (`PROVIDER_ORDER`): the cloud providers, the person's
/// [servers] in their order, the row that adds one, a model on the device, then the demo's agent
/// on a server. [device]: this build has a model on the device; [server]: it can connect an agent
/// on a server (not a store build, `distribution.dart`).
List<DemoProvider> demoProviders({
  required bool device,
  bool server = true,
  List<OwnServer> servers = const [],
}) => [
  for (final p in appProviders)
    DemoProvider(
      id: p.id,
      name: p.label,
      blurbKey: p.blurbKey,
      kind: ProviderKind.cloud,
      modelId: p.id,
      regions: p.regions,
    ),
  for (final s in servers)
    DemoProvider(
      id: s.provider,
      name: s.name,
      blurbKey: 'srv.rowBlurb',
      kind: ProviderKind.ownServer,
      modelId: s.provider,
      server: s,
    ),
  if (servers.length < maxServers)
    DemoProvider(
      id: addServerProviderId,
      nameKey: 'prov.localName',
      blurbKey: 'prov.local',
      kind: ProviderKind.ownServer,
      modelId: '',
    ),
  if (device)
    DemoProvider(
      id: 'device',
      nameKey: 'prov.webllmName',
      blurbKey: 'fl.prov.deviceBlurb',
      kind: ProviderKind.device,
      modelId: deviceModelOptionId,
    ),
  if (server)
    const DemoProvider(
      id: 'backend',
      nameKey: 'fl.prov.backendName',
      blurbKey: 'fl.prov.backendBlurb',
      kind: ProviderKind.backend,
      modelId: serverModelOptionId,
    ),
];
