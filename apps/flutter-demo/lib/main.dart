// The demo of dudko_agent_flutter: connect a provider key (an agent ON THIS DEVICE, every call
// straight from the app to the provider) or a backend URL (an agent ON A SERVER that speaks
// agent-protocol), then chat - with the saved chats on the device, the seven presets, light and
// dark, and the chat's 33 languages.
//
// Start-up options, for a link or a screenshot (the web's query string, or --dart-define
// elsewhere): `backend` (connect to that server at once), `ask` (send this first message),
// `preset`, `theme` (`auto` | `light` | `dark`), `lang`, `mcp` (`open`: the MCP servers screen at
// once; an https or loopback address: add it as the server `demo`), `mcpTry` (with `mcp`: call that
// tool of the server `demo` from the screen's "Try a tool" once it is connected).

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast.dart';

import 'chat_commands.dart';
import 'connect.dart';
import 'device_models.dart';
import 'engines/llama.dart';
import 'engines/prompt_api.dart';
import 'engines/speech_plugin.dart';
import 'mcp_screen.dart';
import 'oauth_client.dart';

/// Where the MCP OAuth sign-in comes back: the web build's `auth.html` on this origin, an app
/// scheme elsewhere (registered by the platform's flutter_web_auth_2 set-up).
String _mcpRedirect() {
  if (!kIsWeb) return 'dudkoagent://oauth';
  final u = Uri.base.resolve('auth.html');
  return Uri(
    scheme: u.scheme,
    host: u.host,
    port: u.hasPort ? u.port : null,
    path: u.path,
  ).toString();
}

String? _option(String name) {
  final fromUrl = Uri.base.queryParameters[name];
  if (fromUrl != null && fromUrl.isNotEmpty) return fromUrl;
  final defined = switch (name) {
    'backend' => const String.fromEnvironment('backend'),
    'ask' => const String.fromEnvironment('ask'),
    'preset' => const String.fromEnvironment('preset'),
    'theme' => const String.fromEnvironment('theme'),
    'lang' => const String.fromEnvironment('lang'),
    'mcp' => const String.fromEnvironment('mcp'),
    'mcpTry' => const String.fromEnvironment('mcpTry'),
    _ => '',
  };
  return defined.isEmpty ? null : defined;
}

void main() {
  // The native model engine's notices, in the app's licence page (nothing on the web).
  registerEngineLicences();
  runApp(const DemoApp());
}

class DemoApp extends StatefulWidget {
  const DemoApp({super.key});
  @override
  State<DemoApp> createState() => _DemoAppState();
}

class _DemoAppState extends State<DemoApp> {
  String? _preset = chatPresetIdOf(_option('preset'));
  String _theme = switch (_option('theme')) {
    'light' => 'light',
    'dark' => 'dark',
    _ => 'auto',
  };
  String _lang = _option('lang') ?? 'en';

  Database? _db;
  // The workspace on the device: what the person attaches and the agent writes (`fs_*` tools).
  VirtualFileSystem? _files;
  AgentController? _controller;
  String? _source;
  // The person's MCP servers: their tools go to an agent on this device.
  final McpServers _mcp = McpServers(
    vault: defaultVault(namespace: 'dudko-agent-demo-mcp'),
    redirectUrl: _mcpRedirect(),
    // On the site the demo has a client document (oauth_client.dart); elsewhere it registers.
    clientMetadataUrl: demoClientMetadataUrlFor(_mcpRedirect()),
  );
  // A model ON this device. Off the web: llama.cpp with the picker of small models (a consent,
  // then a download kept under the app's support directory) or the person's own file.
  final DeviceModels? _models = switch (nativeDeviceHost()) {
    final host? => DeviceModels(host: host),
    null => null,
  };
  // On the web: the browser's built-in model, loaded on the connect screen after a tap. Both are
  // kept while the app lives.
  final LocalModelController<OnDeviceLanguageModel>? _device = switch (deviceRuntime()) {
    final runtime? => LocalModelController(deviceModelId, createOnDeviceEngine(runtime)),
    null => null,
  };
  // Dictation: the platform's own speech recognition where the plugin has one; null leaves the
  // composer its default (the browser's recognizer on the web, no microphone button on Linux).
  final SpeechRecognizerLike Function()? _recognizer = pluginRecognizerFactory();
  AgentConfig? _base;
  int _mcpVersion = -1;
  final _navigator = GlobalKey<NavigatorState>();

  @override
  void initState() {
    super.initState();
    unawaited(_open());
  }

  Future<void> _open() async {
    _mcp.addListener(_mcpChanged);
    unawaited(_loadMcp());
    final db = await openAgentDatabase(name: 'dudko-agent-demo.db');
    if (!mounted) return;
    setState(() {
      _db = db;
      _files = VirtualFileSystem(store: SembastVfsStore(db), namespace: 'demo');
    });
    if (_option('mcp') != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _openMcp());
    }
    final backend = _option('backend');
    if (backend != null) _connectRemote(backend, ask: _option('ask'));
  }

  Future<void> _loadMcp() async {
    await _mcp.load();
    final add = _option('mcp');
    if (add != null && add != 'open' && _mcp.server('demo') == null) {
      await _mcp.add(McpServerSpec(name: 'demo', url: add, protocol: 'auto'));
    }
  }

  // The servers' tools changed (connected, switched off, a rule): an agent on this device is
  // built again with them, between runs.
  void _mcpChanged() {
    final base = _base;
    final c = _controller;
    if (base == null || c is! LocalAgentController || _mcp.version == _mcpVersion) return;
    if (c.value.isRunning) return;
    _mcpVersion = _mcp.version;
    c.update(_mcp.applyTo(base));
  }

  void _openMcp() => _navigator.currentState?.push(
    MaterialPageRoute<void>(
      builder: (_) => McpScreen(
        servers: _mcp,
        tryAtStart: _option('mcpTry') == null ? null : 'demo__${_option('mcpTry')}',
      ),
    ),
  );

  // The agent's own lessons, with Forget.
  void _openNotebook(BuildContext context, LocalAgentController c) => showModalBottomSheet<void>(
    context: context,
    builder: (_) => ValueListenableBuilder<AgentSnapshot>(
      valueListenable: c,
      builder: (context, s, _) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: LearnedSkills(lessons: s.learned, onForget: c.forgetSkill),
        ),
      ),
    ),
  );

  void _connectRemote(String url, {String? ask}) {
    final controller = RemoteAgentController(baseUrl: url);
    setState(() {
      _controller?.dispose();
      _controller = controller;
      _source = url;
    });
    if (ask != null) unawaited(controller.run(ask));
  }

  void _connectLocal(AgentConfig input) {
    final files = _files;
    // The agent on the device gets the workspace's tools: it reads what was attached and writes
    // reports, pages and data the person opens from the chat.
    final config = files == null
        ? input
        : input.copyWith(tools: {...?input.tools, ...createFileTools(files)});
    _base = config;
    _mcpVersion = _mcp.version;
    final controller = LocalAgentController(_mcp.applyTo(config));
    setState(() {
      _controller?.dispose();
      _controller = controller;
      _source = null;
    });
  }

  /// The model the agent on this device runs (a label: the key's provider has one model here).
  ComposerModelChip? _modelChip() {
    final spec = _base?.model;
    if (_controller is! LocalAgentController) return null;
    if (spec is OnDeviceLanguageModel) {
      return ComposerModelChip(label: _models?.currentName ?? onDeviceProvider);
    }
    if (spec is! ProviderModelSpec) return null;
    return ComposerModelChip(label: spec.model, shortLabel: spec.model.split('/').last);
  }

  void _disconnect() {
    setState(() {
      _controller?.dispose();
      _controller = null;
    });
  }

  @override
  void dispose() {
    _controller?.dispose();
    _device?.dispose();
    _models?.dispose();
    _mcp.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final look = AgentChatTheme.resolve(
      platformBrightness: View.of(context).platformDispatcher.platformBrightness,
      preset: _preset,
      theme: _theme == 'auto' ? null : _theme,
    );
    final dark = look.brightness == Brightness.dark;
    final scheme = ColorScheme.fromSeed(
      seedColor: look.accent,
      brightness: look.brightness,
      surface: look.bg,
    );
    final db = _db;
    final controller = _controller;
    return MaterialApp(
      navigatorKey: _navigator,
      title: 'dudko_agent_flutter demo',
      debugShowCheckedModeBanner: false,
      // The chat's catalogs for what is drawn outside the chat too (the model picker's `dm.*`
      // words and its dialogs), in the language picked in the chat.
      builder: (context, child) =>
          AgentLabelsScope(labels: AgentLabels.forLocale(_lang), child: child!),
      theme: ThemeData(colorScheme: scheme, brightness: dark ? Brightness.dark : Brightness.light),
      home: db == null
          ? const Scaffold(body: Center(child: CircularProgressIndicator()))
          : controller == null
          ? ConnectScreen(
              db: db,
              onLocal: _connectLocal,
              onRemote: (url) => _connectRemote(url),
              onMcp: _openMcp,
              device: _device,
              models: _models,
            )
          : Scaffold(
              backgroundColor: look.bg,
              appBar: AppBar(
                backgroundColor: look.bg,
                foregroundColor: look.fg,
                title: const Text('Agent', overflow: TextOverflow.ellipsis),
                actions: [
                  _Menu(
                    tooltip: 'Preset',
                    icon: Icons.palette_outlined,
                    value: _preset ?? 'default',
                    values: ['default', ...chatPresetIds],
                    onSelected: (v) => setState(() => _preset = v == 'default' ? null : v),
                  ),
                  _Menu(
                    tooltip: 'Light or dark',
                    icon: Icons.brightness_6_outlined,
                    value: _theme,
                    values: const ['auto', 'light', 'dark'],
                    onSelected: (v) => setState(() => _theme = v),
                  ),
                  _Menu(
                    tooltip: 'Language',
                    icon: Icons.translate,
                    value: _lang,
                    values: agentLabelLocales,
                    onSelected: (v) => setState(() => _lang = v),
                  ),
                  if (controller is LocalAgentController)
                    Builder(
                      builder: (context) => IconButton(
                        tooltip: 'Notebook',
                        icon: const Icon(Icons.menu_book_outlined),
                        onPressed: () => _openNotebook(context, controller),
                      ),
                    ),
                  IconButton(
                    tooltip: 'MCP servers',
                    icon: const Icon(Icons.hub_outlined),
                    onPressed: _openMcp,
                  ),
                  IconButton(
                    tooltip: 'Disconnect',
                    icon: const Icon(Icons.logout),
                    onPressed: _disconnect,
                  ),
                ],
              ),
              body: SafeArea(
                child: Builder(
                  builder: (context) => AgentChat(
                    // No browser plugin here: a link of an answer is copied (only http(s) /
                    // mailto ever reach this).
                    onOpenLink: (href) {
                      unawaited(Clipboard.setData(ClipboardData(text: href)));
                      ScaffoldMessenger.of(
                        context,
                      ).showSnackBar(SnackBar(content: Text('Link copied: $href')));
                    },
                    controller: controller,
                    model: _modelChip(),
                    // The thinking chip: the controller's own level for the NEXT run - an
                    // agent on this device gets it as the run's `thinking`, one on a server with
                    // each message. "Default" sends nothing.
                    showThinking: true,
                    commands: chatCommands(controller, onDevice: _base?.model),
                    longText: const ComposerLongText(maxInputChars: 8000),
                    speech: _recognizer == null
                        ? null
                        : ComposerSpeechOptions(createRecognizer: _recognizer),
                    files: controller is LocalAgentController ? _files : null,
                    // Their questions come here; an agent on a server has its own servers.
                    mcp: _source == null ? _mcp : null,
                    onOpenElicitationLink: openElicitationLink,
                    history: ChatStore(db),
                    historySource: _source,
                    preset: _preset,
                    theme: _theme,
                    locale: _lang,
                  ),
                ),
              ),
            ),
    );
  }
}

class _Menu extends StatelessWidget {
  const _Menu({
    required this.tooltip,
    required this.icon,
    required this.value,
    required this.values,
    required this.onSelected,
  });
  final String tooltip;
  final IconData icon;
  final String value;
  final List<String> values;
  final ValueChanged<String> onSelected;

  @override
  Widget build(BuildContext context) => PopupMenuButton<String>(
    tooltip: tooltip,
    icon: Icon(icon),
    initialValue: value,
    onSelected: onSelected,
    itemBuilder: (_) => [
      for (final v in values) PopupMenuItem(value: v, child: Text(v == value ? '$v ✓' : v)),
    ],
  );
}
