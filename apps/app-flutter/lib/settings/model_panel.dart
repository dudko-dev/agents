// The "Model" card - a port of the web demo's `components/Settings.tsx`: the model picker, the
// chosen model's note, its key (kept in the vault) or a model on the device, and "Get a key".
// Open while there is nothing to talk to; once a key is saved (or a model loaded) it folds into
// one line, so the chat gets the height.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../device_chat/built_in.dart';
import '../device_chat/built_in_panel.dart';
import '../device_chat/web_chat.dart';
import '../device_chat/web_chat_panel.dart';
import '../device_models.dart';
import '../app/providers.dart';
import '../device_models_panel.dart';
import 'agent_config.dart';
import 'controls.dart';
import 'demo_settings.dart';
import 'look.dart';
import 'models.dart';
import '../app/i18n.dart';
import '../app/providers.g.dart' show AppRegionWords;

class ModelPanel extends StatefulWidget {
  const ModelPanel({
    super.key,
    required this.models,
    required this.selected,
    required this.choice,
    required this.onSelect,
    required this.onChoice,
    required this.credentials,
    required this.savedKeys,
    required this.onKeyChange,
    required this.ready,
    this.device,
    this.builtIn,
    this.webChat,
    this.deviceModels,
    this.onDeviceStart,
    this.serverConnected = false,
    this.onConnectServer,
    this.onDisconnectServer,
    this.onOpenLink,
    this.problem,
    this.stillOn,
    this.bare = false,
  });

  /// Only the form of [selected] (its key, its address, its device model, its server), without
  /// the card and the picker: a provider's card in Settings and its connect screen.
  final bool bare;

  final List<ModelOption> models;
  final ModelOption selected;
  final ModelChoice choice;
  final ValueChanged<String> onSelect;

  /// What the person typed beside the model: an id, an address.
  final ValueChanged<ModelChoice> onChoice;

  /// The key vault.
  final ProviderCredentialStore credentials;

  /// The refs of the keys in the vault (null while it is being asked).
  final Set<String>? savedKeys;

  /// After a key is saved or removed: build the agent again.
  final VoidCallback onKeyChange;

  /// A usable model is in hand (a key saved / a model loaded / a server connected).
  final bool ready;

  /// The browser's built-in model (the web build).
  final LocalModelController<OnDeviceLanguageModel>? device;

  /// Which model the browser has and whether it is here (the web build).
  final BuiltInProbe? builtIn;

  /// WebLLM's catalogue on WebGPU (the web build), under the browser's own model.
  final WebDeviceChat? webChat;

  /// The models on this device with their picker (llama.cpp, off the web).
  final DeviceModelPicker? deviceModels;
  final VoidCallback? onDeviceStart;

  final bool serverConnected;
  final ValueChanged<String>? onConnectServer;
  final VoidCallback? onDisconnectServer;
  final ValueChanged<String>? onOpenLink;

  /// Something the person must know (a server's address refused).
  final String? problem;

  /// The model the chat is still on while the chosen one waits for its key or its load.
  final ModelOption? stillOn;

  @override
  State<ModelPanel> createState() => _ModelPanelState();
}

class _ModelPanelState extends State<ModelPanel> {
  bool? _userOpen;

  @override
  void initState() {
    super.initState();
    widget.device?.addListener(_changed);
  }

  @override
  void didUpdateWidget(ModelPanel old) {
    super.didUpdateWidget(old);
    // A switched model starts over: open while it still needs a key or a load.
    if (old.selected.id != widget.selected.id) _userOpen = null;
    if (old.device != widget.device) {
      old.device?.removeListener(_changed);
      widget.device?.addListener(_changed);
    }
  }

  @override
  void dispose() {
    widget.device?.removeListener(_changed);
    super.dispose();
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  String get _status {
    final ready = widget.ready;
    return switch (widget.selected.runtime) {
      ModelRuntime.device => tr(ready ? 'fl.st.loaded' : 'fl.st.notLoaded'),
      ModelRuntime.server => tr(ready ? 'fl.st.connected' : 'fl.st.addAddress'),
      ModelRuntime.cloud => tr(ready ? 'fl.st.keyStored' : 'fl.st.addKey'),
    };
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final selected = widget.selected;
    final open = _userOpen ?? !widget.ready;
    final forms = [
      ...switch (selected.runtime) {
        ModelRuntime.cloud => _cloud(context),
        ModelRuntime.device => _device(context),
        ModelRuntime.server => _server(context),
      },
      if (widget.problem != null) Note(widget.problem!, tone: NoteTone.warn),
      if (widget.stillOn case final on?)
        Note(tr('fl.stillOn', {'model': on.short}), key: const ValueKey('still-on')),
    ];
    if (widget.bare) return Gapped(gap: 12, children: forms);
    return DetailsCard(
      open: open,
      marker: false,
      onToggle: (now) => setState(() => _userOpen = now),
      summary: Row(
        crossAxisAlignment: CrossAxisAlignment.baseline,
        textBaseline: TextBaseline.alphabetic,
        children: [
          Text(tr('pick.model'), style: look.text(weight: FontWeight.w600)),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              selected.label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: look.text(),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            _status,
            style: look.text(
              size: 12,
              weight: FontWeight.w500,
              color: widget.ready ? look.ok : look.warn,
            ),
          ),
        ],
      ),
      children: [
        Field(
          label: tr('pick.model'),
          child: SelectBox<String>(
            key: const ValueKey('model-select'),
            semanticLabel: tr('pick.model'),
            value: selected.id,
            options: [for (final m in widget.models) SelectOption(m.id, m.label, group: m.group)],
            onChanged: widget.onSelect,
          ),
        ),
        Note(selected.note),
        ...forms,
      ],
    );
  }

  List<Widget> _cloud(BuildContext context) {
    final selected = widget.selected;
    final choice = widget.choice;
    final spec = modelSpecOf(selected, choice);
    final keyUrl = selected.keyUrl;
    return [
      if (selected.customModel)
        Field(
          label: tr('fl.modelId'),
          child: TextBox(
            key: const ValueKey('model-id'),
            semanticLabel: tr('fl.modelId'),
            value: choice.customModelIds[selected.id] ?? '',
            placeholder: selected.model,
            onChanged: (v) => widget.onChoice(
              choice.copyWith(customModelIds: {...choice.customModelIds, selected.id: v}),
            ),
          ),
        ),
      if (selected.customEndpoint)
        Field(
          label: tr('key.baseUrl'),
          child: TextBox(
            key: const ValueKey('own-server'),
            semanticLabel: tr('key.baseUrl'),
            value: choice.ownServerUrl,
            placeholder: 'http://127.0.0.1:11434/v1',
            keyboardType: TextInputType.url,
            onChanged: (v) => widget.onChoice(choice.copyWith(ownServerUrl: v)),
          ),
        ),
      if (regionProviders.contains(selected.providerType))
        Field(
          label: tr('key.region'),
          below: Note(tr('key.regionHint')),
          child: SelectBox<String>(
            key: ValueKey('region-${selected.providerType}'),
            semanticLabel: tr('key.region'),
            value: choice.regions[selected.providerType] ?? 'intl',
            options: [
              for (final r in regionChoicesOf(selected.providerType!))
                SelectOption(r.value, r.label),
            ],
            onChanged: (v) => widget.onChoice(
              choice.copyWith(regions: {...choice.regions, selected.providerType!: v}),
            ),
          ),
        ),
      ApiKeyForm(
        // A key is bound to its provider and endpoint: another endpoint is another form.
        key: ValueKey('key-${selected.credentialRef}-${spec?.baseURL}'),
        credentials: widget.credentials,
        credentialRef: selected.credentialRef!,
        providerType: selected.providerType!,
        baseURL: spec?.baseURL ?? (selected.customEndpoint ? choice.ownServerUrl : null),
        label: selected.keyLabel ?? tr('key.apiKey'),
        placeholder: selected.keyPlaceholder ?? 'sk-…',
        present: widget.savedKeys?.contains(selected.credentialRef) ?? false,
        onChange: (_) => widget.onKeyChange(),
      ),
      if (keyUrl != null)
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 24),
            child: Align(
              alignment: AlignmentDirectional.centerStart,
              heightFactor: 1,
              child: LinkLine(
                tr('fl.getA', {'what': selected.keyLabel}),
                onTap: () => widget.onOpenLink?.call(keyUrl),
              ),
            ),
          ),
        ),
    ];
  }

  List<Widget> _device(BuildContext context) {
    final models = widget.deviceModels;
    if (models != null) {
      return [
        DeviceModelsPanel(
          models: models,
          onStart: () {
            widget.onDeviceStart?.call();
            setState(() => _userOpen = false);
          },
          onOpenLink: widget.onOpenLink,
        ),
      ];
    }
    final loader = widget.device!;
    final probe = widget.builtIn;
    void started() {
      widget.onDeviceStart?.call();
      setState(() => _userOpen = false);
    }

    final webChat = widget.webChat;
    if (probe != null || webChat != null) {
      // The web build: the browser's own model, then WebLLM's catalogue - one loader for both.
      return [
        Gapped(
          gap: 20,
          children: [
            if (probe != null)
              BuiltInModelPanel(
                loader: loader,
                probe: probe,
                modelId: webChat == null ? null : browserBuiltInModelId,
                loaderOwned: webChat == null || loader.modelId == browserBuiltInModelId,
                onStart: started,
              ),
            if (webChat != null)
              WebChatPanel(
                chat: webChat,
                loader: loader,
                onStart: started,
                onOpenLink: widget.onOpenLink,
              ),
          ],
        ),
      ];
    }
    final window = loader.contextWindow;
    return [
      Gapped(
        gap: 8,
        children: [
          if (!loader.supported)
            Note(
              loader.engine.unsupportedMessage ?? tr('fl.prompt.unsupported'),
              tone: NoteTone.warn,
            ),
          if (loader.error != null) Note(loader.error!, tone: NoteTone.warn),
          if (loader.loading)
            ModelLoadBar(progress: loader.progress, text: loader.text)
          else if (loader.ready)
            Row(
              children: [
                Expanded(
                  child: Note(
                    window == null
                        ? tr('fl.dev.loaded')
                        : tr('fl.dev.loadedWindow', {'window': '${(window / 1024).round()}k'}),
                    tone: NoteTone.ok,
                  ),
                ),
                const SizedBox(width: 8),
                PanelButton(
                  label: tr('fl.dev.unload'),
                  ghost: true,
                  onPressed: () => unawaited(loader.unload()),
                ),
              ],
            )
          else
            PanelButton(
              label: tr('fl.dev.start'),
              onPressed: loader.supported ? () => unawaited(loader.load()) : null,
            ),
        ],
      ),
    ];
  }

  List<Widget> _server(BuildContext context) {
    final choice = widget.choice;
    return [
      Field(
        label: tr('key.baseUrl'),
        child: Row(
          children: [
            Expanded(
              child: TextBox(
                key: const ValueKey('backend'),
                semanticLabel: tr('key.baseUrl'),
                value: choice.backend,
                placeholder: 'https://agent.example.com',
                keyboardType: TextInputType.url,
                onChanged: (v) => widget.onChoice(choice.copyWith(backend: v)),
                onSubmitted: () => widget.onConnectServer?.call(choice.backend),
              ),
            ),
            const SizedBox(width: 8),
            if (widget.serverConnected)
              PanelButton(
                label: tr('fl.disconnect'),
                ghost: true,
                onPressed: widget.onDisconnectServer,
              )
            else
              PanelButton(
                label: tr('key.connect'),
                onPressed: choice.backend.trim().isEmpty
                    ? null
                    : () => widget.onConnectServer?.call(choice.backend),
              ),
          ],
        ),
      ),
      Note(tr('fl.srv.note')),
      // The server's access token, when it asks for one: in the vault, bound to this address,
      // sent as `Authorization: Bearer` to it and to nothing else.
      if (serverOriginOf(choice.backend) != null)
        ApiKeyForm(
          key: ValueKey('token-${serverOriginOf(choice.backend)}'),
          credentials: widget.credentials,
          credentialRef: serverCredentialRef,
          providerType: serverCredentialType,
          baseURL: choice.backend,
          label: tr('fl.srv.token'),
          placeholder: 'token',
          present: widget.savedKeys?.contains(serverCredentialRef) ?? false,
          onChange: (_) => widget.onKeyChange(),
        ),
    ];
  }
}
