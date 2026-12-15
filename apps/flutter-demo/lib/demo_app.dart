// The demo's shell, as the app's (apps/app: Onboarding, Settings, nav.ts): home is the chat when
// a provider is connected and the start screen when none is; Settings (its pill tabs) and a
// provider's Connect screen open above it, one page per level, Back one level up, Close (and
// Esc) back to the chat, typed text not saved asked about first. Everything Settings changes
// reaches the agent: a setting that is baked in when an agent is created builds it again
// (between runs, the conversation kept); the consent mode and the thinking level are applied
// live.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast.dart' hide Field;
import 'package:sembast/utils/database_utils.dart' show getNonEmptyStoreNames;

import 'app/controls.dart';
import 'app/look.dart';
import 'app/providers.dart';
import 'app/screens.dart';
import 'app/unsaved.dart';
import 'chat_commands.dart';
import 'device_models.dart';
import 'mcp_screen.dart';
import 'settings/agent_config.dart';
import 'settings/agent_settings_panel.dart';
import 'settings/controls.dart';
import 'settings/demo_settings.dart';
import 'settings/look.dart';
import 'settings/model_panel.dart';
import 'settings/models.dart';

/// What the app is given by its platform (and a test by its fakes).
class DemoDeps {
  DemoDeps({
    required this.db,
    required this.vault,
    required this.mcp,
    this.device,
    this.models,
    this.recognizer,
    this.options = const {},
    this.createAgentWith,
    this.fetchSkill,
    this.openLink,
    this.remoteClient,
  });

  /// The demo's database: saved chats, the core's memory, the notebook, the workspace - and
  /// the settings.
  final Database db;

  /// Where the keys are kept.
  final SecretVault vault;

  /// The person's MCP servers: their tools go to an agent on this device.
  final McpServers mcp;

  /// The browser's built-in model (the web build).
  final LocalModelController<OnDeviceLanguageModel>? device;

  /// The models on this device with their picker (llama.cpp, off the web).
  final DeviceModels? models;

  /// Dictation through the platform's speech recognition (null: the chat's default).
  final SpeechRecognizerLike Function()? recognizer;

  /// Start-up options: `backend`, `ask`, `preset`, `theme`, `lang`, `mcp`, `mcpTry`.
  final Map<String, String> options;

  /// Builds the agent (a test's scripted one).
  final Future<Agent> Function(AgentConfig config)? createAgentWith;

  /// Fetches a SKILL.md from an address.
  final Future<String> Function(Uri url)? fetchSkill;

  /// The HTTP client of an agent on a server (a test's; null: the platform's).
  final http.Client? remoteClient;

  /// Opens a link in the platform's browser.
  final Future<void> Function(Uri url)? openLink;
}

class DemoApp extends StatefulWidget {
  const DemoApp({super.key, required this.deps});
  final DemoDeps deps;
  @override
  State<DemoApp> createState() => DemoAppState();
}

class DemoAppState extends State<DemoApp> {
  DemoDeps get _deps => widget.deps;
  late final _keys = ProviderCredentialStore(_deps.vault);
  late final _store = SettingsStore(_deps.db);
  late final VirtualFileSystem _files = VirtualFileSystem(
    store: SembastVfsStore(_deps.db),
    namespace: 'demo',
  );
  late final List<ModelOption> _options = modelOptions(
    device: _deps.models != null
        ? false
        : _deps.device != null
        ? true
        : null,
  );
  final _navigator = GlobalKey<NavigatorState>();
  final _screensKey = GlobalKey<NavigatorState>();
  final _unsaved = UnsavedInput();

  /// The screens open above home, the top one last.
  List<AppScreenEntry> _stack = const [];

  /// Settings' tab.
  String _tab = 'providers';
  bool _advancedOpen = false;

  DemoSettings _settings = DemoSettings();
  ModelChoice _choice = const ModelChoice();
  Set<String>? _savedKeys;
  bool _loaded = false;

  AgentController? _controller;

  /// The server the chat is connected to (an agent-protocol address), when it is.
  String? _source;
  String? _problem;

  /// What the agent in [_controller] was built with; another key = build it again.
  String _built = '';
  bool _pending = false;

  /// The model the agent in [_controller] runs on (the chosen one may still wait for its key).
  String? _activeId;

  /// The settings and the agent's config as they stand (a test reads them).
  DemoSettings get settings => _settings;
  ModelChoice get choice => _choice;
  AgentController? get controller => _controller;

  ModelOption get _model =>
      _options.firstWhere((m) => m.id == _choice.id, orElse: () => _options.first);

  LocalModelController<OnDeviceLanguageModel>? get _loader => _deps.models?.device ?? _deps.device;

  @override
  void initState() {
    super.initState();
    _deps.mcp.addListener(_changed);
    _deps.device?.addListener(_changed);
    _deps.models?.addListener(_changed);
    _deps.models?.device.addListener(_changed);
    unawaited(_open());
  }

  Future<void> _open() async {
    final o = _deps.options;
    var settings = await _store.load();
    var choice = await _store.loadModel();
    final saved = await _readKeys();
    // A link's options: for this visit, on top of what is kept.
    settings = settings.update({
      'preset': ?chatPresetIdOf(o['preset']),
      'theme': ?o['theme'],
      'lang': ?o['lang'],
    });
    final backend = o['backend'];
    if (backend != null) choice = choice.copyWith(id: serverModelOptionId, backend: backend);
    if (!mounted) return;
    setState(() {
      _settings = settings;
      _choice = choice;
      _savedKeys = saved;
      _loaded = true;
    });
    unawaited(_loadMcp());
    if (backend != null) {
      _connectServer(backend, ask: o['ask']);
    } else {
      _apply();
    }
    if (o['mcp'] != null) WidgetsBinding.instance.addPostFrameCallback((_) => _openMcp());
  }

  Future<void> _loadMcp() async {
    await _deps.mcp.load();
    final add = _deps.options['mcp'];
    if (add != null && add != 'open' && _deps.mcp.server('demo') == null) {
      await _deps.mcp.add(McpServerSpec(name: 'demo', url: add, protocol: 'auto'));
    }
  }

  /// Which keys are in the vault, for the provider and endpoint each model names. Asked of the
  /// vault, never read: only "there is one" leaves it.
  Future<Set<String>> _readKeys() async {
    final bindings = await _keys.bindings().catchError((Object _) => <CredentialBinding>[]);
    final found = <String>{};
    for (final m in cloudModels) {
      final spec = modelSpecOf(m, _choice);
      final origin = credentialOriginOf(m.providerType!, spec?.baseURL ?? m.baseURL);
      if (bindings.any(
        (b) => b.ref == m.credentialRef && b.providerType == m.providerType && b.origin == origin,
      )) {
        found.add(m.credentialRef!);
      }
    }
    // The server's access token: there for the address typed, by its origin.
    final server = serverOriginOf(_choice.backend);
    if (server != null &&
        bindings.any(
          (b) =>
              b.ref == serverCredentialRef &&
              b.providerType == serverCredentialType &&
              b.origin == server,
        )) {
      found.add(serverCredentialRef);
    }
    return found;
  }

  Future<void> _keysChanged() async {
    final saved = await _readKeys();
    if (!mounted) return;
    setState(() => _savedKeys = saved);
    // A new key under the same ref: the agent is built again with it.
    _built = '';
    _apply();
  }

  void _changed() {
    if (!mounted) return;
    // A model loaded from its Connect screen: the chat goes to it (as a saved key does).
    final top = _stack.lastOrNull;
    if (top != null && top.name == 'connect') {
      final p = _providers.where((p) => p.id == top.provider).firstOrNull;
      if (p != null && p.kind == ProviderKind.device && _isConnected(p)) {
        _connectedFrom(p);
        return;
      }
    }
    setState(() {});
    _apply();
  }

  // ── the agent ─────────────────────────────────────────────────────────────

  SettingsEffect get _effect => effectOf(
    _settings,
    _model,
    _savedKeys ?? const {},
    modelWindow: _model.runtime == ModelRuntime.device ? _loader?.contextWindow : null,
  );

  /// The model as the core takes it - or null while there is nothing to talk to (no key yet, no
  /// model loaded, no address).
  StageInput? get _stage {
    final m = _model;
    switch (m.runtime) {
      case ModelRuntime.server:
        return null;
      case ModelRuntime.device:
        return _loader?.model;
      case ModelRuntime.cloud:
        final spec = modelSpecOf(m, _choice);
        if (spec == null) return null;
        final hasKey = _savedKeys?.contains(m.credentialRef) ?? false;
        // Your own server may ask for no key at all.
        if (m.customEndpoint && !hasKey) {
          return ProviderModelSpec(
            providerType: spec.providerType,
            model: spec.model,
            baseURL: spec.baseURL,
          );
        }
        return hasKey ? spec : null;
    }
  }

  bool get _ready => _model.runtime == ModelRuntime.server ? _source != null : _stage != null;

  /// The model the chat is on while the chosen one is not ready yet (null: they are the same).
  ModelOption? get _stillOn {
    final id = _activeId;
    if (id == null || id == _choice.id || _ready || _controller is! LocalAgentController) {
      return null;
    }
    return _options.where((m) => m.id == id).firstOrNull;
  }

  AgentConfig _configFor(StageInput stage) {
    final onDevice = stage is OnDeviceLanguageModel;
    final config = configOf(
      base: AgentConfig(
        model: stage,
        credentials: _keys,
        memory: SembastContextStore(_deps.db),
        // The workspace's tools: the agent reads what was attached and writes reports, pages
        // and data the person opens from the chat.
        tools: createFileTools(_files),
      ),
      settings: _settings,
      effect: _effect,
      choice: _choice,
      notebook: SembastSkillStore(_deps.db),
      onDevice: onDevice,
    );
    return _settings.mcp ? _deps.mcp.applyTo(config) : config;
  }

  /// Bring the agent in line with the settings: build it again when something baked in at its
  /// creation changed (never in the middle of a run - then once the run ends), and hand the
  /// consent mode and the thinking level to the controller as they are.
  void _apply() {
    if (!_loaded) return;
    final model = _model;
    if (model.runtime == ModelRuntime.server) {
      _live();
      return;
    }
    final stage = _stage;
    final current = _controller;
    final key = stage == null
        ? ''
        : '${rebuildKeyOf(_settings, _effect, model, _choice)}|mcp${_settings.mcp ? _deps.mcp.version : 'off'}'
              '|${identityHashCode(stage is OnDeviceLanguageModel ? stage : model.id)}';
    if (current is LocalAgentController) {
      if (key != _built) {
        if (current.value.isRunning) {
          _pending = true;
        } else if (stage != null) {
          _built = key;
          _pending = false;
          current.update(_configFor(stage));
          if (_activeId != model.id) setState(() => _activeId = model.id);
        }
      }
    } else {
      // Nothing to talk to yet: the chat is there, the agent is built once there is a model.
      final placeholder = ProviderModelSpec(
        providerType: model.providerType ?? 'openai',
        model: model.model,
      );
      final created = LocalAgentController(
        stage == null ? AgentConfig(model: placeholder) : _configFor(stage),
        autoStart: stage != null,
        createAgentWith: _deps.createAgentWith,
      );
      _built = stage == null ? '' : key;
      _activeId = stage == null ? null : model.id;
      _swap(created, source: null);
    }
    _live();
  }

  void _swap(AgentController next, {required String? source}) {
    final old = _controller;
    old?.removeListener(_controllerChanged);
    next.addListener(_controllerChanged);
    setState(() {
      _controller = next;
      _source = source;
    });
    old?.dispose();
  }

  /// The consent mode and the thinking level: applied at once, mid-run even.
  void _live() {
    final c = _controller;
    if (c == null) return;
    if (c.value.approvalMode != _settings.approvalMode) c.setApprovalMode(_settings.approvalMode);
    final thinking = controllerThinkingOf(_settings.thinking);
    if (c.value.thinking != thinking) c.setThinking(thinking);
  }

  /// The chat's own switches (the composer's consent mode and thinking chips) are the same
  /// settings as the panel's; and a build that waited for a run to end is made now.
  void _controllerChanged() {
    final c = _controller;
    if (c == null || !mounted) return;
    final patch = <String, Object?>{};
    final mode = c.value.approvalMode;
    if (mode != _settings.approvalMode && approvalModes.contains(mode)) {
      patch['approvalMode'] = mode;
    }
    final thinking = switch (c.value.thinking) {
      'auto' => 'off',
      'off' => 'none',
      final level => level,
    };
    if (thinking != _settings.thinking && settingsThinkingChoices.contains(thinking)) {
      patch['thinking'] = thinking;
    }
    if (patch.isNotEmpty) _update(patch, apply: false);
    if (_pending && !c.value.isRunning) scheduleMicrotask(_apply);
  }

  void _update(Map<String, Object?> patch, {bool apply = true}) {
    setState(() => _settings = _settings.update(patch));
    unawaited(_store.save(_settings));
    if (apply) _apply();
  }

  void _reset() {
    setState(() => _settings = DemoSettings());
    unawaited(_store.save(_settings));
    _apply();
  }

  void _setChoice(ModelChoice next) {
    final endpointChanged =
        next.ownServerUrl != _choice.ownServerUrl ||
        !_sameMap(next.regions, _choice.regions) ||
        serverOriginOf(next.backend) != serverOriginOf(_choice.backend);
    setState(() {
      _choice = next;
      _problem = null;
    });
    unawaited(_store.saveModel(next));
    // A key is bound to its endpoint: another address is another key.
    if (endpointChanged) {
      unawaited(_keysChanged());
    } else {
      _apply();
    }
  }

  static bool _sameMap(Map<String, String> a, Map<String, String> b) =>
      a.length == b.length && a.entries.every((e) => b[e.key] == e.value);

  void _selectModel(String id) {
    if (id == _choice.id || !_options.any((m) => m.id == id)) return;
    final wasServer = _model.runtime == ModelRuntime.server;
    setState(() {
      _choice = _choice.copyWith(id: id);
      _problem = null;
    });
    unawaited(_store.saveModel(_choice));
    if (_model.runtime == ModelRuntime.server) {
      // The chat stays on its agent until a server is connected.
      return;
    }
    if (wasServer && _controller is RemoteAgentController) {
      _controller?.removeListener(_controllerChanged);
      final old = _controller;
      _controller = null;
      _source = null;
      old?.dispose();
    }
    _apply();
  }

  void _connectServer(String address, {String? ask}) {
    final url = address.trim();
    // https; http only for this computer (a token would cross the network in the clear).
    if (serverOriginOf(url) == null) {
      setState(() => _problem = 'The server is an https address (http only for this computer).');
      return;
    }
    setState(() => _problem = null);
    final created = RemoteAgentController(
      baseUrl: url,
      client: _deps.remoteClient,
      // The session last open on this server: the conversation is there after a restart.
      sessionId: _choice.sessions[url],
      onSessionId: (id) => _sessionChanged(url, id),
      // The access token, asked of the vault before each request and answered only for this
      // address's origin. It goes in a header: never in the address, a log line or an error.
      headers: () async {
        final token = await _keys.keyFor(
          serverCredentialRef,
          providerType: serverCredentialType,
          baseURL: url,
        );
        return token == null ? const {} : {'authorization': 'Bearer $token'};
      },
    );
    _built = '';
    _swap(created, source: url);
    _live();
    if (ask != null) unawaited(created.run(ask));
  }

  void _sessionChanged(String url, String? id) {
    if (!mounted || _choice.sessions[url] == id) return;
    final sessions = {..._choice.sessions};
    if (id == null || id.isEmpty) {
      sessions.remove(url);
    } else {
      sessions[url] = id;
    }
    _choice = _choice.copyWith(sessions: sessions);
    unawaited(_store.saveModel(_choice));
  }

  void _disconnectServer() {
    final old = _controller;
    old?.removeListener(_controllerChanged);
    setState(() {
      _controller = null;
      _source = null;
    });
    old?.dispose();
  }

  /// The start-up option `mcp`: Settings → MCP servers; with `mcpTry`, the screen that calls
  /// that tool of the server `demo`.
  void _openMcp() {
    openSettings('mcp');
    final tryTool = _deps.options['mcpTry'];
    if (tryTool == null) return;
    WidgetsBinding.instance.addPostFrameCallback(
      (_) => _screensKey.currentState?.push(
        MaterialPageRoute<void>(
          builder: (_) => McpScreen(servers: _deps.mcp, tryAtStart: 'demo__$tryTool'),
        ),
      ),
    );
  }

  void _openLink(String href) {
    final uri = Uri.tryParse(href);
    if (uri == null || !(uri.scheme == 'https' || uri.scheme == 'http')) return;
    unawaited((_deps.openLink ?? openElicitationLink)(uri));
  }

  @override
  void dispose() {
    _deps.mcp.removeListener(_changed);
    _deps.device?.removeListener(_changed);
    _deps.models?.removeListener(_changed);
    _deps.models?.device.removeListener(_changed);
    _controller?.removeListener(_controllerChanged);
    _controller?.dispose();
    super.dispose();
  }

  // ── the screens ───────────────────────────────────────────────────────────

  /// The providers the start screen and Settings → Providers list.
  late final List<DemoProvider> _providers = demoProviders(
    device: _options.any((m) => m.runtime == ModelRuntime.device),
  );

  /// Which providers are connected: a key in the vault, an address, a model loaded, a server.
  Set<String> get _connected => {
    for (final p in _providers)
      if (_isConnected(p)) p.id,
  };

  bool _isConnected(DemoProvider p) => switch (p.kind) {
    ProviderKind.cloud => _savedKeys?.contains(p.credentialRef) ?? false,
    ProviderKind.ownServer => _choice.ownServerUrl.trim().isNotEmpty,
    ProviderKind.device => _loader?.model != null,
    ProviderKind.backend => _source != null,
  };

  /// The provider of the model the chat is on.
  DemoProvider? get _inUse {
    final m = _stillOn ?? _model;
    for (final p in _providers) {
      if (p.modelsIn(_options).any((o) => o.id == m.id)) return p;
    }
    return null;
  }

  void _open2(AppScreenEntry entry) => setState(() => _stack = [..._stack, entry]);

  /// Settings, on [tab] (one level above the chat).
  void openSettings([String? tab]) {
    if (tab != null) _tab = tab;
    if (_stack.isNotEmpty && _stack.last.name == 'settings') {
      setState(() {});
      return;
    }
    _open2(const (name: 'settings', provider: null));
  }

  void _openConnect(DemoProvider p) => _open2((name: 'connect', provider: p.id));

  /// Leave [levels] screens (all of them: Close); typed text not saved asks first.
  Future<void> _leave({bool all = false}) async {
    if (_stack.isEmpty) return;
    if (_unsaved.any) {
      final context = _screensKey.currentContext;
      if (context == null) return;
      final go = await confirmDialog(
        context,
        title: 'Close without saving?',
        text: 'Close without saving? What you typed in the form will be lost.',
        confirm: 'Close',
        danger: true,
      );
      if (!go || !mounted) return;
    }
    setState(() => _stack = all ? [] : _stack.sublist(0, _stack.length - 1));
  }

  /// Whether a screen above the chat is open (a test reads it).
  List<String> get screens => [for (final e in _stack) e.name];

  /// The provider's own model becomes the chat's (unless the chat already is on one of its).
  void _useProvider(DemoProvider p) {
    if (p.modelsIn(_options).any((m) => m.id == _choice.id)) return;
    if (p.kind == ProviderKind.backend) {
      _selectModel(serverModelOptionId);
      if (_choice.backend.trim().isNotEmpty) _connectServer(_choice.backend);
      return;
    }
    _selectModel(p.modelId);
  }

  /// The connect screen's work is done: the chat is on that provider, the screens close.
  void _connectedFrom(DemoProvider p) {
    _useProvider(p);
    setState(() => _stack = []);
  }

  /// After a key was saved on a connect screen, the chat goes to it (as the app does).
  void _afterKey(DemoProvider p) {
    unawaited(
      _keysChanged().then((_) {
        if (!mounted || !_isConnected(p)) return;
        if (_stack.isNotEmpty && _stack.last.provider == p.id) _connectedFrom(p);
      }),
    );
  }

  Future<void> _removeKey(DemoProvider p, BuildContext context) async {
    final go = await confirmDialog(
      context,
      title: 'Remove the key',
      text: 'The ${p.name} key is deleted from this device.',
      confirm: 'Remove the key',
      danger: true,
    );
    if (!go || !mounted) return;
    if (p.kind == ProviderKind.backend) _disconnectServer();
    final ref = p.credentialRef;
    if (ref != null) await _keys.deleteKey(ref);
    await _keysChanged();
  }

  /// App and data → Delete everything on this device: the keys, the settings, the chats, the
  /// files, the notebook, the MCP servers.
  Future<void> _deleteEverything(BuildContext context) async {
    final go = await confirmDialog(
      context,
      title: 'Delete everything on this device',
      text:
          'Your keys, settings, chats, files, the lessons and the MCP servers are deleted from '
          'this device. This cannot be undone.',
      confirm: 'Delete everything',
      danger: true,
    );
    if (!go || !mounted) return;
    _disconnectServer();
    for (final b in await _keys.bindings().catchError((Object _) => <CredentialBinding>[])) {
      await _keys.deleteKey(b.ref);
    }
    for (final s in [..._deps.mcp.servers]) {
      await _deps.mcp.remove(s.spec.name);
    }
    for (final name in getNonEmptyStoreNames(_deps.db).toList()) {
      await StoreRef<Object, Object?>(name).drop(_deps.db);
    }
    if (!mounted) return;
    final old = _controller;
    old?.removeListener(_controllerChanged);
    setState(() {
      _settings = DemoSettings();
      _choice = const ModelChoice();
      _controller = null;
      _source = null;
      _activeId = null;
      _built = '';
      _stack = [];
      _tab = 'providers';
    });
    old?.dispose();
    await _store.save(_settings);
    await _keysChanged();
  }

  @override
  Widget build(BuildContext context) {
    final s = _settings;
    final platform = View.of(context).platformDispatcher.platformBrightness;
    final appearance = appearanceOf(s);
    final tokens = chatTokensOf(appearance);
    final chat = AgentChatTheme.resolve(
      platformBrightness: platform,
      preset: s.preset == 'default' ? null : s.preset,
      theme: s.theme == 'auto' ? null : s.theme,
      skin: s.skin,
      extra: tokens,
    );
    final look = appLookOf(appearance, chat);
    final colors = ColorScheme.fromSeed(
      seedColor: look.accent,
      brightness: chat.brightness,
      surface: look.panel,
    );
    return MaterialApp(
      navigatorKey: _navigator,
      title: 'dudko_agent_flutter demo',
      debugShowCheckedModeBanner: false,
      // The chat's catalogs and the app's look for everything drawn outside the chat too (the
      // start screen, Settings, the dialogs), in the language picked.
      builder: (context, child) => AgentLabelsScope(
        labels: AgentLabels.forLocale(s.lang),
        child: AgentChatThemeScope(
          theme: chat,
          child: DemoLookScope(
            look: look,
            child: UnsavedInputScope(input: _unsaved, child: child!),
          ),
        ),
      ),
      theme: ThemeData(colorScheme: colors, brightness: chat.brightness),
      // The system's Back (the Android gesture) goes one level up, as the Back button does.
      home: PopScope(
        canPop: _stack.isEmpty,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) unawaited(_leave());
        },
        child: Scaffold(
          backgroundColor: look.bg,
          body: !_loaded
              ? Center(child: CircularProgressIndicator(color: look.accent))
              : Builder(builder: (context) => _screens(context, tokens)),
        ),
      ),
    );
  }

  /// Home (the chat, or the start screen while nothing is connected) and the screens above it,
  /// one page each: the system's Back (the Android gesture, the iOS swipe) goes one level up, as
  /// the Back button does.
  Widget _screens(BuildContext context, Map<String, String> tokens) {
    final connected = _connected;
    final home = connected.isEmpty && _controller is! RemoteAgentController
        ? StartScreen(
            providers: _providers,
            connected: connected,
            onPick: _openConnect,
            tools: [_language(compact: true)],
          )
        : _chat(context, tokens);
    return Navigator(
      key: _screensKey,
      pages: [
        _ScreenPage(
          key: const ValueKey('home'),
          child: AppBackground(child: home),
        ),
        for (final (i, e) in _stack.indexed)
          _ScreenPage(
            key: ValueKey('screen-$i-${e.name}-${e.provider}'),
            child: PopScope(
              canPop: false,
              onPopInvokedWithResult: (didPop, _) {
                if (!didPop) unawaited(_leave());
              },
              child: AppBackground(
                child: Builder(
                  builder: (context) => e.name == 'settings'
                      ? _settingsScreen(context)
                      : _connectScreen(context, e.provider!),
                ),
              ),
            ),
          ),
      ],
      onDidRemovePage: (_) {},
    );
  }

  Widget _language({bool compact = false}) => SizedBox(
    width: compact ? 132 : null,
    child: LanguageSelect(
      key: ValueKey(compact ? 'bar-lang' : 'select-lang'),
      value: _settings.lang,
      names: languageNames,
      onChanged: (v) => _update({'lang': v}),
    ),
  );

  // ── Connect {provider} ────────────────────────────────────────────────────

  Widget _connectScreen(BuildContext context, String id) {
    final p = _providers.firstWhere((p) => p.id == id);
    final models = p.modelsIn(_options);
    // The provider's form: the model the chat is on when it is this provider's, else its own.
    final selected = models.firstWhere(
      (m) => m.id == _choice.id,
      orElse: () => models.firstWhere((m) => m.id == p.modelId, orElse: () => models.first),
    );
    final connected = _isConnected(p);
    return AppScreen(
      key: ValueKey('connect-$id'),
      title: p.connectTitle,
      onBack: () => unawaited(_leave()),
      onClose: () => unawaited(_leave(all: true)),
      children: [
        Lead(p.blurb),
        AppCard(
          child: ModelPanel(
            bare: true,
            models: _options,
            selected: selected,
            choice: _choice,
            onSelect: _selectModel,
            onChoice: _setChoice,
            credentials: _keys,
            savedKeys: _savedKeys,
            onKeyChange: () => _afterKey(p),
            ready: connected,
            device: _deps.models == null ? _deps.device : null,
            deviceModels: _deps.models,
            onDeviceStart: _apply,
            serverConnected: _controller is RemoteAgentController,
            onConnectServer: (address) {
              if (_choice.id != serverModelOptionId) _selectModel(serverModelOptionId);
              _connectServer(address);
              if (_source != null) setState(() => _stack = []);
            },
            onDisconnectServer: _disconnectServer,
            onOpenLink: _openLink,
            problem: _problem,
          ),
        ),
        if (p.kind != ProviderKind.backend)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: AppButton(
              key: const ValueKey('connect-use'),
              label: 'Use for the chat',
              primary: true,
              onPressed: connected ? () => _connectedFrom(p) : null,
            ),
          ),
      ],
    );
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  Widget _settingsScreen(BuildContext context) {
    final c = _controller;
    final remote = c is RemoteAgentController;
    final fill = _tab == 'mcp' && !remote && _settings.mcp;
    return AppScreen(
      key: const ValueKey('settings-screen'),
      title: 'Settings',
      onBack: () => unawaited(_leave()),
      onClose: () => unawaited(_leave(all: true)),
      top: [
        PillTabs(tabs: settingsTabs, selected: _tab, onSelect: (id) => setState(() => _tab = id)),
      ],
      fill: fill ? McpServersPanel(servers: _deps.mcp, showTitle: false) : null,
      children: [
        ValueListenableBuilder<AgentSnapshot?>(
          valueListenable: c ?? ValueNotifier<AgentSnapshot?>(null),
          builder: (context, snapshot, _) => Gapped(
            key: ValueKey('tab-body-$_tab'),
            gap: 20,
            children: _tabBody(context, snapshot, remote),
          ),
        ),
      ],
    );
  }

  AgentSettingsPanel _group(SettingsGroup group, AgentSnapshot? snapshot, bool remote, {Key? key}) {
    final c = _controller;
    return AgentSettingsPanel(
      key: key,
      group: group,
      settings: _settings,
      update: _update,
      onReset: _reset,
      model: _model,
      effect: _effect,
      credentials: _keys,
      savedKeys: _savedKeys,
      onKeyChange: () => unawaited(_keysChanged()),
      lessons: snapshot?.learned ?? const [],
      onForget: c is LocalAgentController ? c.forgetSkill : null,
      remote: remote,
      onDevice: _model.runtime == ModelRuntime.device,
      fetchSkill: _deps.fetchSkill,
      onOpenLink: _openLink,
    );
  }

  List<Widget> _tabBody(BuildContext context, AgentSnapshot? snapshot, bool remote) {
    final connected = _connected;
    final inUse = _inUse;
    switch (_tab) {
      case 'providers':
        return [
          const Lead(
            'Each provider answers with your own key, kept encrypted on this device and sent only '
            'to that provider.',
          ),
          Gapped(
            gap: 10,
            children: [
              for (final p in _providers)
                ProviderRow(
                  provider: p,
                  connected: connected.contains(p.id),
                  inUse: inUse?.id == p.id && _ready,
                  actions: [
                    if (connected.contains(p.id) && !(inUse?.id == p.id && _ready))
                      AppButton(
                        key: ValueKey('use-${p.id}'),
                        label: 'Use for the chat',
                        small: true,
                        primary: true,
                        onPressed: () => _useProvider(p),
                      ),
                    AppButton(
                      key: ValueKey('connect-${p.id}'),
                      label: connected.contains(p.id) ? 'Change' : 'Connect',
                      small: true,
                      onPressed: () => _openConnect(p),
                    ),
                    if (connected.contains(p.id) &&
                        (p.kind == ProviderKind.cloud || p.kind == ProviderKind.backend))
                      Builder(
                        builder: (context) => AppButton(
                          key: ValueKey('remove-key-${p.id}'),
                          label: p.kind == ProviderKind.backend ? 'Disconnect' : 'Remove the key',
                          small: true,
                          danger: true,
                          onPressed: () => unawaited(_removeKey(p, context)),
                        ),
                      ),
                  ],
                ),
            ],
          ),
        ];
      case 'models':
        final model = _model;
        final provider = _providers.where((p) => p.modelsIn(_options).contains(model)).firstOrNull;
        return [
          AppSection(
            title: 'In use',
            children: [
              if (remote)
                const Lead('Set by the server.', key: ValueKey('tiers-by-server'))
              else
                AppCard(
                  child: Gapped(
                    gap: 12,
                    children: [
                      Field(
                        label: 'Balanced',
                        below: const Lead('Most steps, and the answer.'),
                        child: SelectBox<String>(
                          key: const ValueKey('model-select'),
                          semanticLabel: 'Balanced',
                          value: model.id,
                          options: [
                            for (final m in _options)
                              if (m.runtime != ModelRuntime.server)
                                SelectOption(m.id, m.label, group: m.group),
                          ],
                          onChanged: _selectModel,
                        ),
                      ),
                      if (!_ready && provider != null)
                        Note(
                          '${model.short} waits: connect ${provider.name} in Providers.',
                          tone: NoteTone.warn,
                        ),
                      if (_stillOn case final on?)
                        Note(
                          'Until then the chat stays on ${on.short}.',
                          key: const ValueKey('still-on'),
                        ),
                      _group(SettingsGroup.tiers, snapshot, remote),
                    ],
                  ),
                ),
            ],
          ),
          _group(SettingsGroup.abilities, snapshot, remote),
          StatefulBuilder(
            builder: (context, setLocal) => DetailsCard(
              key: const ValueKey('advanced'),
              open: _advancedOpen,
              onToggle: (v) => setLocal(() => _advancedOpen = v),
              semanticLabel: 'Advanced',
              summary: Text(
                'Advanced',
                style: DemoLook.read(context).text(weight: FontWeight.w600),
              ),
              children: [_group(SettingsGroup.advanced, snapshot, remote)],
            ),
          ),
        ];
      case 'memory':
        return [_group(SettingsGroup.memory, snapshot, remote)];
      case 'skills':
        return [_group(SettingsGroup.skills, snapshot, remote)];
      case 'mcp':
        return [_group(SettingsGroup.mcp, snapshot, remote)];
      default:
        final current = appearanceOf(_settings);
        final platform = View.of(context).platformDispatcher.platformBrightness;
        return [
          AppSection(title: 'Language', children: [_language()]),
          AppSection(
            title: 'Appearance',
            children: [
              LayoutBuilder(
                builder: (context, box) {
                  final columns = (box.maxWidth / 146).floor().clamp(1, 4);
                  final w = (box.maxWidth - 10 * (columns - 1)) / columns;
                  return Wrap(
                    spacing: 10,
                    runSpacing: 10,
                    children: [
                      for (final a in Appearance.values)
                        SizedBox(
                          width: w,
                          child: LookCard(
                            key: ValueKey('look-${a.name}'),
                            name: a.label,
                            selected: current == a,
                            onSelect: () => _update(a.patch),
                            glass: a == Appearance.glass,
                            contrast: a == Appearance.contrast,
                            chip: a.chip(
                              AgentChatTheme.resolve(
                                platformBrightness: platform,
                                preset: a.patch['preset'] == 'default'
                                    ? null
                                    : a.patch['preset']! as String,
                                theme: a.patch['theme']! as String,
                              ),
                            ),
                          ),
                        ),
                    ],
                  );
                },
              ),
            ],
          ),
          _group(SettingsGroup.consent, snapshot, remote),
          _group(SettingsGroup.chatUi, snapshot, remote),
          AppSection(
            title: 'Your data',
            children: [
              const Lead(
                'Everything is kept on this device: the keys (encrypted), the settings, the chats '
                'and the files.',
              ),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  AppButton(
                    key: const ValueKey('reset'),
                    label: 'Reset the settings',
                    small: true,
                    onPressed: _reset,
                  ),
                  Builder(
                    builder: (context) => AppButton(
                      key: const ValueKey('delete-all'),
                      label: 'Delete everything on this device',
                      small: true,
                      danger: true,
                      onPressed: () => unawaited(_deleteEverything(context)),
                    ),
                  ),
                ],
              ),
              Text.rich(
                TextSpan(
                  children: [
                    const TextSpan(text: 'Built with '),
                    linkSpan(
                      context,
                      'dudko_agent_flutter',
                      () => _openLink('https://pub.dev/packages/dudko_agent_flutter'),
                    ),
                    const TextSpan(text: '.'),
                  ],
                ),
                style: DemoLook.read(context).text(size: 14, color: DemoLook.read(context).muted),
              ),
            ],
          ),
        ];
    }
  }

  // ── the chat ──────────────────────────────────────────────────────────────

  Widget _chat(BuildContext context, Map<String, String> tokens) {
    final look = DemoLook.read(context);
    final c = _controller;
    final s = _settings;
    // The chip names the model the chat is ON: the chosen one once it is ready.
    final model = _stillOn ?? _model;
    final width = MediaQuery.sizeOf(context).width;
    final inset = width >= 641 ? 20.0 : 12.0;
    final gear = AppIconButton(
      key: const ValueKey('open-settings'),
      icon: AppIcons.gear,
      label: 'Settings',
      onPressed: () => openSettings(),
    );
    final brand = Padding(
      padding: const EdgeInsetsDirectional.only(start: 12, end: 4),
      // Under 360 px the mark alone: the bar keeps its buttons.
      child: width < 360 ? const AppMark() : AppBrand(size: 24, compact: width < 430),
    );
    // `.app .awr-chat__header`: the service bar - 62 px, 12 px from the top, a pill.
    final headerStyle = ChatHeaderStyle(
      margin: EdgeInsets.fromLTRB(inset, 12, inset, 0),
      padding: const EdgeInsetsDirectional.only(start: 4, end: 8),
      height: 62,
      decoration: BoxDecoration(
        color: look.panel.withValues(alpha: 0.72),
        border: Border.all(color: look.borderStrong),
        borderRadius: BorderRadius.circular(999),
      ),
    );
    if (c == null) {
      // An agent on a server, not connected yet.
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AppBar62(
            children: [
              AppBrand(compact: width < 430),
              const Spacer(),
              gear,
            ],
          ),
          Expanded(
            child: Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(
                  'Connect your agent-protocol server in Settings → Providers: its agent answers '
                  'here.',
                  textAlign: TextAlign.center,
                  style: look.text(size: 14, color: look.muted),
                ),
              ),
            ),
          ),
        ],
      );
    }
    final recognizer = _deps.recognizer;
    return Builder(
      builder: (context) => AgentChat(
        key: ValueKey(c),
        // No browser plugin here: a link of an answer is copied (only http(s) / mailto ever
        // reach this).
        onOpenLink: (href) {
          unawaited(Clipboard.setData(ClipboardData(text: href)));
          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Link copied: $href')));
        },
        controller: c,
        headerStart: brand,
        headerEnd: gear,
        headerStyle: headerStyle,
        // The model chip switches the same model as Settings → Models: the agent is built
        // again on the new one, the conversation kept.
        model: c is RemoteAgentController
            ? null
            : ComposerModelChip(
                label: model.short,
                shortLabel: model.short,
                value: model.id,
                options: [
                  for (final m in _options)
                    if (m.runtime != ModelRuntime.server)
                      ComposerModelOption(id: m.id, label: m.label, section: m.group),
                ],
                onSelect: _selectModel,
              ),
        // The thinking chip: the controller's level for the NEXT run - the same setting as
        // Settings → Models → Advanced.
        showThinking: s.thinkingChip,
        showCommands: s.commands,
        commands: s.orchestrate
            ? chatCommands(c, onDevice: c is LocalAgentController ? c.config.model : null)
            : const [],
        textOnly: !s.attachments,
        longText: s.messageLimit
            ? const ComposerLongText(maxInputChars: 4000, excerptChars: 4000)
            : null,
        showMic: s.dictation,
        speech: recognizer == null || !s.dictation
            ? null
            : ComposerSpeechOptions(createRecognizer: recognizer),
        files: c is LocalAgentController ? _files : null,
        showFiles: s.filesPanel,
        // Their questions come here; an agent on a server has its own servers.
        mcp: _source == null && s.mcp ? _deps.mcp : null,
        showApps: s.mcp && s.mcpApps,
        onOpenElicitationLink: openElicitationLink,
        history: s.history ? ChatStore(_deps.db) : null,
        historySource: _source,
        transcript: TranscriptOptions(
          showThoughts: s.showThoughts,
          showToolCalls: s.showToolCalls,
          showUsage: s.showUsage,
        ),
        showTotalUsage: s.showUsage,
        showContext: s.contextMeter && s.maxTotalTokens > 0 ? s.maxTotalTokens : null,
        preset: s.preset == 'default' ? null : s.preset,
        theme: s.theme,
        skin: s.skin,
        tokens: tokens,
        locale: s.lang,
      ),
    );
  }
}

/// A screen above the chat: its name and, for Connect, the provider.
typedef AppScreenEntry = ({String name, String? provider});

/// A screen of the app: it replaces the one under it at once, as the web app's screens do (no
/// slide, no fade).
class _ScreenPage extends Page<void> {
  const _ScreenPage({required LocalKey super.key, required this.child});
  final Widget child;

  @override
  Route<void> createRoute(BuildContext context) => _ScreenRoute(this);
}

class _ScreenRoute extends PageRoute<void> {
  _ScreenRoute(_ScreenPage page) : super(settings: page);

  // The page as it is now: a rebuild of the shell hands a new one under the same key.
  Widget get _child => (settings as _ScreenPage).child;

  @override
  Duration get transitionDuration => Duration.zero;

  @override
  Duration get reverseTransitionDuration => Duration.zero;

  @override
  bool get maintainState => true;

  @override
  Color? get barrierColor => null;

  @override
  String? get barrierLabel => null;

  @override
  Widget buildPage(BuildContext context, Animation<double> animation, Animation<double> _) =>
      _child;
}
