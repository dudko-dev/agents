// The demo of dudko_agent_flutter: connect a provider key (an agent ON THIS DEVICE, every call
// straight from the app to the provider) or a backend URL (an agent ON A SERVER that speaks
// agent-protocol), then chat - with the saved chats on the device, the seven presets, light and
// dark, and the chat's 33 languages.
//
// Start-up options, for a link or a screenshot (the web's query string, or --dart-define
// elsewhere): `backend` (connect to that server at once), `ask` (send this first message),
// `preset`, `theme` (`auto` | `light` | `dark`), `lang`.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast.dart';

import 'connect.dart';

String? _option(String name) {
  final fromUrl = Uri.base.queryParameters[name];
  if (fromUrl != null && fromUrl.isNotEmpty) return fromUrl;
  final defined = switch (name) {
    'backend' => const String.fromEnvironment('backend'),
    'ask' => const String.fromEnvironment('ask'),
    'preset' => const String.fromEnvironment('preset'),
    'theme' => const String.fromEnvironment('theme'),
    'lang' => const String.fromEnvironment('lang'),
    _ => '',
  };
  return defined.isEmpty ? null : defined;
}

void main() => runApp(const DemoApp());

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
  AgentController? _controller;
  String? _source;

  @override
  void initState() {
    super.initState();
    unawaited(_open());
  }

  Future<void> _open() async {
    final db = await openAgentDatabase(name: 'dudko-agent-demo.db');
    if (!mounted) return;
    setState(() => _db = db);
    final backend = _option('backend');
    if (backend != null) _connectRemote(backend, ask: _option('ask'));
  }

  void _connectRemote(String url, {String? ask}) {
    final controller = RemoteAgentController(baseUrl: url);
    setState(() {
      _controller?.dispose();
      _controller = controller;
      _source = url;
    });
    if (ask != null) unawaited(controller.run(ask));
  }

  void _connectLocal(AgentConfig config) {
    final controller = LocalAgentController(config);
    setState(() {
      _controller?.dispose();
      _controller = controller;
      _source = null;
    });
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
      title: 'dudko_agent_flutter demo',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorScheme: scheme, brightness: dark ? Brightness.dark : Brightness.light),
      home: db == null
          ? const Scaffold(body: Center(child: CircularProgressIndicator()))
          : controller == null
          ? ConnectScreen(db: db, onLocal: _connectLocal, onRemote: (url) => _connectRemote(url))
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
