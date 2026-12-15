// The demo's one page, laid out as the web demo's (apps/demo/src/App.tsx, app.css): the service
// bar, then the settings folded on top of the chat - the "Model" card and the "Agent settings"
// card - with the MCP servers beside them on a wide screen. On a phone it is one column in the
// page's own scroll. Everything the cards change reaches the agent: a setting that is baked in
// when an agent is created builds it again (between runs, the conversation kept); the consent
// mode and the thinking level are applied live.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast.dart';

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

  void _openMcp() {
    final tryTool = _deps.options['mcpTry'];
    _navigator.currentState?.push(
      MaterialPageRoute<void>(
        builder: (_) =>
            McpScreen(servers: _deps.mcp, tryAtStart: tryTool == null ? null : 'demo__$tryTool'),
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

  // ── the page ──────────────────────────────────────────────────────────────

  @override
  Widget build(BuildContext context) {
    final s = _settings;
    final platform = View.of(context).platformDispatcher.platformBrightness;
    final preset = s.preset == 'default' ? null : s.preset;
    final scheme = s.theme == 'auto' ? null : s.theme;
    final probe = AgentChatTheme.resolve(
      platformBrightness: platform,
      preset: preset,
      theme: scheme,
      skin: s.skin,
    );
    final webDemo = isWebDemoLook(preset: s.preset, skin: s.skin, brightness: probe.brightness);
    final tokens = webDemo ? webDemoChatTokens : const <String, String>{};
    final chat = webDemo
        ? AgentChatTheme.resolve(
            platformBrightness: platform,
            preset: preset,
            theme: scheme,
            skin: s.skin,
            extra: tokens,
          )
        : probe;
    final look = DemoLook.of(chat, webDemo: webDemo);
    final colors = ColorScheme.fromSeed(
      seedColor: look.accent,
      brightness: chat.brightness,
      surface: look.panel,
    );
    return MaterialApp(
      navigatorKey: _navigator,
      title: 'dudko_agent_flutter demo',
      debugShowCheckedModeBanner: false,
      // The chat's catalogs and the page's look for everything drawn outside the chat too (the
      // model picker's dialogs, the MCP screen), in the language picked in the settings.
      builder: (context, child) => AgentLabelsScope(
        labels: AgentLabels.forLocale(s.lang),
        child: AgentChatThemeScope(
          theme: chat,
          child: DemoLookScope(look: look, child: child!),
        ),
      ),
      theme: ThemeData(colorScheme: colors, brightness: chat.brightness),
      home: Scaffold(
        backgroundColor: look.bg,
        body: !_loaded
            ? Center(child: CircularProgressIndicator(color: look.accent))
            : DecoratedBox(
                // A faint glow of the accent behind the header, as on the web demo.
                decoration: BoxDecoration(
                  gradient: RadialGradient(
                    center: const Alignment(0, -1.6),
                    radius: 1.1,
                    colors: [look.glow, look.glow.withValues(alpha: 0)],
                    stops: const [0, 0.7],
                  ),
                ),
                child: SafeArea(child: _page(context, look, tokens)),
              ),
      ),
    );
  }

  Widget _page(BuildContext context, DemoLook look, Map<String, String> tokens) => LayoutBuilder(
    builder: (context, box) {
      final width = box.maxWidth;
      // --svc-bar-inset: 12px, 20px from 641px.
      final inset = width >= 641 ? 20.0 : 12.0;
      final header = _Header(onMcp: _settings.mcp ? _openMcp : null, narrow: width <= 520);
      final setup = _setup(context);
      final chat = _chat(context, tokens);
      final footer = _Footer(onOpenLink: _openLink);
      if (width > 900) {
        // One screen tall: the chat column (the settings folded on top, at most half of it, the
        // chat taking the rest) and the servers beside it, each scrolling on its own.
        return Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1440),
            child: Padding(
              padding: EdgeInsets.symmetric(horizontal: inset, vertical: 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  header,
                  const SizedBox(height: 12),
                  Expanded(
                    child: LayoutBuilder(
                      builder: (context, main) {
                        // grid-template-columns: minmax(380px, 560px) minmax(0, 1fr)
                        final left = (main.maxWidth - 16).clamp(380.0, 560.0);
                        return Row(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            SizedBox(
                              width: left,
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  ConstrainedBox(
                                    constraints: BoxConstraints(maxHeight: main.maxHeight / 2),
                                    child: SingleChildScrollView(child: setup),
                                  ),
                                  const SizedBox(height: 10),
                                  Expanded(child: chat),
                                ],
                              ),
                            ),
                            const SizedBox(width: 16),
                            Expanded(
                              child: !_settings.mcp
                                  ? const SizedBox.shrink()
                                  : _ServersCard(
                                      servers: _deps.mcp,
                                      remote: _controller is RemoteAgentController,
                                    ),
                            ),
                          ],
                        );
                      },
                    ),
                  ),
                  const SizedBox(height: 12),
                  footer,
                ],
              ),
            ),
          ),
        );
      }
      // A phone: one column in the page's own scroll - the settings, then the chat.
      final height = (box.maxHeight * 0.75).clamp(420.0, double.infinity);
      return SingleChildScrollView(
        padding: EdgeInsets.symmetric(horizontal: inset, vertical: 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            header,
            const SizedBox(height: 12),
            setup,
            const SizedBox(height: 16),
            SizedBox(height: height, child: chat),
            const SizedBox(height: 12),
            footer,
          ],
        ),
      );
    },
  );

  /// `.app__setup`: the two cards, 10px apart.
  Widget _setup(BuildContext context) {
    final c = _controller;
    final model = _model;
    final remote = c is RemoteAgentController;
    return Gapped(
      key: const ValueKey('setup'),
      gap: 10,
      children: [
        ModelPanel(
          models: _options,
          selected: model,
          choice: _choice,
          onSelect: _selectModel,
          onChoice: _setChoice,
          credentials: _keys,
          savedKeys: _savedKeys,
          onKeyChange: () => unawaited(_keysChanged()),
          ready: _ready,
          device: _deps.models == null ? _deps.device : null,
          deviceModels: _deps.models,
          onDeviceStart: _apply,
          serverConnected: remote,
          onConnectServer: _connectServer,
          onDisconnectServer: _disconnectServer,
          onOpenLink: _openLink,
          problem: _problem,
          stillOn: _stillOn,
        ),
        ValueListenableBuilder<AgentSnapshot?>(
          valueListenable: c ?? ValueNotifier<AgentSnapshot?>(null),
          builder: (context, snapshot, _) => AgentSettingsPanel(
            settings: _settings,
            update: _update,
            onReset: _reset,
            model: model,
            effect: _effect,
            credentials: _keys,
            savedKeys: _savedKeys,
            onKeyChange: () => unawaited(_keysChanged()),
            lessons: snapshot?.learned ?? const [],
            onForget: c is LocalAgentController ? c.forgetSkill : null,
            remote: remote,
            onDevice: model.runtime == ModelRuntime.device,
            fetchSkill: _deps.fetchSkill,
            onOpenLink: _openLink,
          ),
        ),
      ],
    );
  }

  Widget _chat(BuildContext context, Map<String, String> tokens) {
    final look = DemoLook.read(context);
    final c = _controller;
    final s = _settings;
    // The chip names the model the chat is ON: the chosen one once it is ready.
    final model = _stillOn ?? _model;
    if (c == null) {
      // `.app__empty`
      return DecoratedBox(
        decoration: BoxDecoration(
          color: look.panel,
          border: Border.all(color: look.border),
          borderRadius: BorderRadius.circular(look.radius),
        ),
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Text(
              'Type the address of your agent-protocol server above and connect: its agent '
              'answers here.',
              textAlign: TextAlign.center,
              style: look.text(size: 14, color: look.muted),
            ),
          ),
        ),
      );
    }
    final recognizer = _deps.recognizer;
    return ClipRRect(
      borderRadius: BorderRadius.circular(look.radius),
      child: DecoratedBox(
        position: DecorationPosition.foreground,
        decoration: BoxDecoration(
          border: Border.all(color: look.border),
          borderRadius: BorderRadius.circular(look.radius),
        ),
        child: Builder(
          builder: (context) => AgentChat(
            key: ValueKey(c),
            // No browser plugin here: a link of an answer is copied (only http(s) / mailto ever
            // reach this).
            onOpenLink: (href) {
              unawaited(Clipboard.setData(ClipboardData(text: href)));
              ScaffoldMessenger.of(
                context,
              ).showSnackBar(SnackBar(content: Text('Link copied: $href')));
            },
            controller: c,
            title: 'Agent',
            // The model chip switches the same model as the settings' picker: the agent is
            // built again on the new one, the conversation kept.
            model: ComposerModelChip(
              label: model.short,
              shortLabel: model.short,
              value: model.id,
              options: [
                for (final m in _options)
                  ComposerModelOption(id: m.id, label: m.label, section: m.group),
              ],
              onSelect: _selectModel,
            ),
            // The thinking chip: the controller's level for the NEXT run - the same setting as
            // the panel's Thinking select.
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
        ),
      ),
    );
  }
}

/// The project's mark (apps/demo/src/mark.svg), drawn from its path data.
class _Mark extends StatelessWidget {
  const _Mark({required this.color});
  final Color color;
  @override
  Widget build(BuildContext context) =>
      CustomPaint(size: const Size.square(24), painter: _MarkPainter(color));
}

class _MarkPainter extends CustomPainter {
  _MarkPainter(this.color);
  final Color color;
  static const _strokes = [
    'M28.5 17.5L18.9 12.2Q13 9 13.0 15.4L13.0 26.0',
    'M13.0 38.0L13.0 48.6Q13 55 18.9 51.8L28.5 46.5',
    'M39.5 40.5L49.1 35.2Q55 32 49.1 28.8L39.5 23.5',
  ];
  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 64);
    final stroke = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 5.5
      ..strokeJoin = StrokeJoin.round;
    for (final d in _strokes) {
      canvas.drawPath(svgPath(d), stroke);
    }
    canvas.drawCircle(const Offset(27, 32), 5, Paint()..color = color);
  }

  @override
  bool shouldRepaint(_MarkPainter old) => old.color != color;
}

/// `.app__header`: the service bar - the same pill as the site's (62px, the mark 24px, 16px in).
class _Header extends StatelessWidget {
  const _Header({required this.onMcp, required this.narrow});

  /// Null: no MCP here (the switch is off).
  final VoidCallback? onMcp;
  final bool narrow;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Container(
      height: 62,
      padding: const EdgeInsets.only(left: 16, right: 10),
      decoration: BoxDecoration(
        // rgb(11 16 26 / 0.8) over the page: the panel at 80%.
        color: look.panel.withValues(alpha: 0.8),
        border: Border.all(color: look.borderStrong),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        children: [
          _Mark(color: look.accent),
          const SizedBox(width: 10),
          Expanded(
            child: Semantics(
              header: true,
              child: Text.rich(
                TextSpan(
                  children: [
                    const TextSpan(text: 'Agent '),
                    TextSpan(
                      text: 'Flutter',
                      style: TextStyle(color: look.accentStrong, fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: look.text(size: 17, weight: FontWeight.w500),
              ),
            ),
          ),
          // `.app__links a`: 14px, 500, muted, padding 7px 12px (8px on a phone).
          if (onMcp != null)
            Semantics(
              button: true,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: onMcp,
                child: MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: Padding(
                    padding: EdgeInsets.symmetric(horizontal: narrow ? 8 : 12, vertical: 14),
                    child: Text(
                      'MCP servers',
                      style: look.text(size: 14, weight: FontWeight.w500, color: look.muted),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// The wide screen's second column: the person's MCP servers, in a card.
class _ServersCard extends StatelessWidget {
  const _ServersCard({required this.servers, this.remote = false});
  final McpServers servers;

  /// An agent on a server uses the server's own MCP servers.
  final bool remote;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: look.panel,
        border: Border.all(color: look.border),
        borderRadius: BorderRadius.circular(look.radius),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(look.radius),
        child: remote
            ? const Padding(
                key: ValueKey('mcp-by-server'),
                padding: EdgeInsets.all(15),
                child: Gapped(
                  gap: 6,
                  children: [FieldLabel('MCP servers'), Note('Set by the server.')],
                ),
              )
            : McpServersPanel(servers: servers),
      ),
    );
  }
}

/// `.app__footer`: 12px, muted, centred.
class _Footer extends StatelessWidget {
  const _Footer({required this.onOpenLink});
  final ValueChanged<String> onOpenLink;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Text.rich(
        TextSpan(
          children: [
            const TextSpan(text: 'Keys are stored '),
            TextSpan(
              text: 'encrypted at rest',
              style: TextStyle(fontWeight: FontWeight.w700, color: look.muted),
            ),
            const TextSpan(text: ' (the device’s vault) and never leave this device. Built with '),
            linkSpan(
              context,
              'dudko_agent_flutter',
              () => onOpenLink('https://pub.dev/packages/dudko_agent_flutter'),
            ),
            const TextSpan(text: '.'),
          ],
        ),
        textAlign: TextAlign.center,
        style: look.text(size: 12, color: look.muted),
      ),
    );
  }
}
