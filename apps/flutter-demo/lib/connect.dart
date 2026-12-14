// Connect: a provider key for an agent on this device (kept in the platform's vault, bound to its
// provider and endpoint - `ProviderCredentialStore`), a model ON the device where this build has
// an engine for one (`engines/`: loaded only after a tap), or the URL of an agent-protocol server.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast.dart';

import 'device_models.dart';
import 'device_models_panel.dart';
import 'mcp_screen.dart' show openElicitationLink;

/// The providers the core speaks, with a model to start from.
const providers = <String, String>{
  'anthropic': 'claude-haiku-4-5',
  'openai': 'gpt-4.1-mini',
  'google': 'gemini-2.5-flash',
  'deepseek': 'deepseek-chat',
  'xai': 'grok-4',
  'openai-compatible': 'llama3.2',
};

/// The provider menu's entry of a model that runs on the device (no key, no provider).
const onDeviceProvider = 'on this device';

class ConnectScreen extends StatefulWidget {
  const ConnectScreen({
    super.key,
    required this.db,
    required this.onLocal,
    required this.onRemote,
    this.onMcp,
    this.device,
    this.models,
  });
  final Database db;

  /// The models on this device with a picker, where this build has the native engine (llama.cpp):
  /// the menu gets the same entry, and the picker stands in for [device]'s one button. The app
  /// owns it.
  final DeviceModels? models;

  /// The model on this device, when this build has an engine for one: the menu gets its entry.
  /// The app owns it (the loaded model outlives this screen).
  final LocalModelController<OnDeviceLanguageModel>? device;

  /// Opens the MCP servers screen (their tools go to an agent on this device).
  final VoidCallback? onMcp;
  final ValueChanged<AgentConfig> onLocal;
  final ValueChanged<String> onRemote;

  @override
  State<ConnectScreen> createState() => _ConnectScreenState();
}

class _ConnectScreenState extends State<ConnectScreen> {
  final _keys = ProviderCredentialStore(defaultVault(namespace: 'dudko-agent-demo'));
  final _settings = StoreRef<String, Object?>.main();
  bool _local = true;
  String _provider = 'anthropic';
  final _model = TextEditingController(text: providers['anthropic']);
  final _baseUrl = TextEditingController();
  final _key = TextEditingController();
  final _backend = TextEditingController();
  List<CredentialBinding> _saved = const [];
  String? _error;
  bool _busy = false;

  bool get _hasDevice => widget.device != null || widget.models != null;
  bool get _onDevice => _provider == onDeviceProvider && _hasDevice;

  @override
  void initState() {
    super.initState();
    widget.device?.addListener(_deviceChanged);
    unawaited(_load());
  }

  void _deviceChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    final last = await _settings.record('last').get(widget.db);
    final saved = await _keys.bindings().catchError((Object _) => <CredentialBinding>[]);
    if (!mounted) return;
    setState(() {
      _saved = saved;
      if (last is Map) {
        final device = last['provider'] == onDeviceProvider && _hasDevice;
        _provider = device || providers.containsKey(last['provider'])
            ? '${last['provider']}'
            : _provider;
        _model.text = '${last['model'] ?? providers[_provider]}';
        _baseUrl.text = '${last['baseURL'] ?? ''}';
        _backend.text = '${last['backend'] ?? ''}';
        _local = last['mode'] != 'remote';
      }
    });
  }

  @override
  void dispose() {
    widget.device?.removeListener(_deviceChanged);
    _model.dispose();
    _baseUrl.dispose();
    _key.dispose();
    _backend.dispose();
    super.dispose();
  }

  Future<void> _connectLocal() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final ref = _provider;
      final baseURL = _baseUrl.text.trim().isEmpty ? null : _baseUrl.text.trim();
      if (_key.text.trim().isNotEmpty) {
        await _keys.saveKey(ref: ref, providerType: _provider, baseURL: baseURL, apiKey: _key.text);
        _key.clear();
      }
      await _settings.record('last').put(widget.db, {
        'mode': 'local',
        'provider': _provider,
        'model': _model.text.trim(),
        'baseURL': ?baseURL,
      });
      widget.onLocal(
        _config(
          ProviderModelSpec(
            providerType: _provider,
            model: _model.text.trim(),
            baseURL: baseURL,
            credentialRef: ref,
          ),
        ),
      );
    } catch (err) {
      setState(() => _error = '$err');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  AgentConfig _config(StageInput model) => AgentConfig(
    model: model,
    credentials: _keys,
    memory: SembastContextStore(widget.db),
    planning: false,
    synthesize: false,
    askUser: true,
    // The agent's notebook, kept on the device: its lessons, each written with consent.
    learning: LearningConfig(store: SembastSkillStore(widget.db)),
    toolApproval: const ToolApprovalConfig(mode: ToolApprovalMode.askWrites),
  );

  // The model on this device is ready: the agent runs on it - no key, no call leaves the device.
  Future<void> _connectDevice() async {
    final model = (widget.models?.device ?? widget.device)?.model;
    if (model == null) return;
    await _settings.record('last').put(widget.db, {'mode': 'local', 'provider': onDeviceProvider});
    widget.onLocal(_config(model));
  }

  Future<void> _connectRemote() async {
    final url = _backend.text.trim();
    final uri = Uri.tryParse(url);
    if (uri == null || !(uri.scheme == 'https' || uri.scheme == 'http') || uri.host.isEmpty) {
      setState(() => _error = 'The server is an http(s) address.');
      return;
    }
    await _settings.record('last').put(widget.db, {
      'mode': 'remote',
      'backend': url,
      'provider': _provider,
      'model': _model.text.trim(),
    });
    widget.onRemote(url);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Connect the agent'),
        actions: [
          if (widget.onMcp != null)
            IconButton(
              tooltip: 'MCP servers',
              icon: const Icon(Icons.hub_outlined),
              onPressed: widget.onMcp,
            ),
        ],
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                SegmentedButton<bool>(
                  segments: const [
                    ButtonSegment(value: true, label: Text('On this device')),
                    ButtonSegment(value: false, label: Text('A server')),
                  ],
                  showSelectedIcon: false,
                  selected: {_local},
                  onSelectionChanged: (v) => setState(() => _local = v.first),
                ),
                const SizedBox(height: 16),
                if (_local) ...[
                  Text(
                    _onDevice
                        ? 'A model that runs on this device: no key, and nothing you write leaves '
                              'it. It is downloaded once, when you ask.'
                        : 'Your own key: every call goes from this app straight to the provider. '
                              'The key is kept in the device vault, for this provider only.',
                    style: theme.textTheme.bodySmall,
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    initialValue: _provider,
                    isExpanded: true,
                    decoration: const InputDecoration(labelText: 'Provider'),
                    items: [
                      for (final p in providers.keys) DropdownMenuItem(value: p, child: Text(p)),
                      if (_hasDevice)
                        const DropdownMenuItem(
                          value: onDeviceProvider,
                          child: Text(onDeviceProvider),
                        ),
                    ],
                    onChanged: (p) => setState(() {
                      _provider = p!;
                      _model.text = providers[p] ?? '';
                    }),
                  ),
                  if (_onDevice && widget.models != null)
                    DeviceModelsPanel(
                      models: widget.models!,
                      onStart: _connectDevice,
                      onOpenLink: (url) => unawaited(openElicitationLink(Uri.parse(url))),
                    )
                  else if (_onDevice)
                    _DeviceModel(device: widget.device!, onStart: _connectDevice)
                  else ...[
                    TextField(
                      controller: _model,
                      decoration: const InputDecoration(labelText: 'Model'),
                    ),
                    if (_provider == 'openai-compatible')
                      TextField(
                        controller: _baseUrl,
                        decoration: const InputDecoration(
                          labelText: 'Server address',
                          hintText: 'http://127.0.0.1:11434/v1',
                        ),
                      ),
                    TextField(
                      controller: _key,
                      obscureText: true,
                      autocorrect: false,
                      enableSuggestions: false,
                      decoration: InputDecoration(
                        labelText: 'API key',
                        helperText: _saved.any((b) => b.ref == _provider)
                            ? 'A key is saved for $_provider: leave empty to use it'
                            : null,
                      ),
                    ),
                    const SizedBox(height: 16),
                    FilledButton(
                      onPressed: _busy ? null : _connectLocal,
                      child: const Text('Start the chat'),
                    ),
                  ],
                  if (_saved.isNotEmpty) ...[
                    const SizedBox(height: 24),
                    Text('Saved keys', style: theme.textTheme.titleSmall),
                    for (final b in _saved)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(b.providerType),
                        subtitle: Text(b.origin, overflow: TextOverflow.ellipsis),
                        trailing: TextButton(
                          onPressed: () async {
                            await _keys.deleteKey(b.ref);
                            await _load();
                          },
                          child: const Text('Forget'),
                        ),
                      ),
                  ],
                ] else ...[
                  Text(
                    'An agent on a server that speaks agent-protocol (the swarm gateway, the '
                    'reference backend, your own). No key in the app.',
                    style: theme.textTheme.bodySmall,
                  ),
                  TextField(
                    controller: _backend,
                    keyboardType: TextInputType.url,
                    decoration: const InputDecoration(
                      labelText: 'Server address',
                      hintText: 'https://agent.example.com',
                    ),
                  ),
                  const SizedBox(height: 16),
                  FilledButton(onPressed: _connectRemote, child: const Text('Connect')),
                ],
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The model on this device: nothing is downloaded until "Download and load" is tapped; then its
/// progress, its failure in words, and the chat once it is ready.
class _DeviceModel extends StatelessWidget {
  const _DeviceModel({required this.device, required this.onStart});
  final LocalModelController<OnDeviceLanguageModel> device;
  final VoidCallback onStart;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final window = device.contextWindow;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 16),
        if (!device.supported)
          Text(
            device.engine.unsupportedMessage ?? 'This device cannot run this model.',
            style: TextStyle(color: theme.colorScheme.error),
          )
        else if (device.ready) ...[
          Text(
            window == null ? 'The model is loaded.' : 'The model is loaded: $window tokens.',
            style: theme.textTheme.bodySmall,
          ),
          const SizedBox(height: 12),
          FilledButton(onPressed: onStart, child: const Text('Start the chat')),
          TextButton(onPressed: device.unload, child: const Text('Unload')),
        ] else if (device.loading)
          ModelLoadBar(progress: device.progress, text: device.text)
        else
          FilledButton.tonal(onPressed: device.load, child: const Text('Download and load')),
        if (device.error != null)
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Text(device.error!, style: TextStyle(color: theme.colorScheme.error)),
          ),
      ],
    );
  }
}
