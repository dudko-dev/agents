// The browser's built-in model on the connect screen of "Chat on this device" (the web build):
// what it is - the browser's OWN model, named per browser (Chrome: Gemini Nano, Edge: Phi-4-mini),
// downloaded, kept and updated by the browser, nothing sent anywhere -, whether it is on this
// device (`availability()`), what is needed where it is not, and its load with Start / Unload.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../app/i18n.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'built_in.dart';

/// The words of one availability (null while it is being asked).
String builtInStateText(BuiltInAvailability? state) => switch (state) {
  null => tr('device.checking'),
  BuiltInAvailability.available => tr('fl.bi.available'),
  BuiltInAvailability.downloadable => tr('fl.bi.downloadable'),
  BuiltInAvailability.downloading => tr('fl.bi.downloading'),
  BuiltInAvailability.unavailable => tr('fl.bi.unavailable'),
  BuiltInAvailability.none => tr('fl.bi.none'),
};

/// What the model is: named where the browser is known, else both browsers' models.
String builtInWhatText(BrowserModel? model) => model == null
    ? tr('fl.bi.unnamed')
    : tr('fl.bi.named', {'browser': model.browser, 'model': model.model});

class BuiltInModelPanel extends StatefulWidget {
  const BuiltInModelPanel({
    super.key,
    required this.loader,
    required this.probe,
    this.onStart,
    this.loaderOwned = true,
    this.modelId,
  });

  /// The load of the model (the chat's device controller).
  final LocalModelController<OnDeviceLanguageModel> loader;

  /// Which model, and whether it is here.
  final BuiltInProbe probe;

  /// After a load: the chat takes the model.
  final VoidCallback? onStart;

  /// Whether the loader's state is this model's (false: the loader is on another model, so it
  /// is shown as not loaded).
  final bool loaderOwned;

  /// The id the loader is switched to before Start (the web build's loader holds WebLLM's models
  /// too); null keeps the loader's.
  final String? modelId;

  @override
  State<BuiltInModelPanel> createState() => _BuiltInModelPanelState();
}

class _BuiltInModelPanelState extends State<BuiltInModelPanel> {
  BuiltInAvailability? _state;

  @override
  void initState() {
    super.initState();
    widget.loader.addListener(_changed);
    unawaited(_ask());
  }

  @override
  void didUpdateWidget(BuiltInModelPanel old) {
    super.didUpdateWidget(old);
    if (old.loader != widget.loader) {
      old.loader.removeListener(_changed);
      widget.loader.addListener(_changed);
    }
  }

  @override
  void dispose() {
    widget.loader.removeListener(_changed);
    super.dispose();
  }

  void _changed() {
    if (mounted) setState(() {});
    // A load moves the model from downloadable to available: asked again once it settles.
    if (!widget.loader.loading) unawaited(_ask());
  }

  Future<void> _ask() async {
    final state = await widget.probe.availability();
    if (mounted && state != _state) setState(() => _state = state);
  }

  Future<void> _start() async {
    final id = widget.modelId;
    if (id != null) {
      widget.loader.modelId = id;
      widget.loader.contextWindowTokens = null;
    }
    await widget.loader.load();
    if (widget.loader.ready) widget.onStart?.call();
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final loader = widget.loader;
    final mine = widget.loaderOwned;
    final state = _state;
    final runs =
        state != null &&
        state != BuiltInAvailability.none &&
        state != BuiltInAvailability.unavailable;
    final window = loader.contextWindow;
    return Gapped(
      gap: 8,
      children: [
        Semantics(
          header: true,
          child: Text(tr('fl.bi.title'), style: look.text(size: 15, weight: FontWeight.w600)),
        ),
        Note(builtInWhatText(widget.probe.browserModel)),
        Note(
          builtInStateText(state),
          key: const ValueKey('built-in-state'),
          tone: state == BuiltInAvailability.available
              ? NoteTone.ok
              : runs || state == null
              ? NoteTone.muted
              : NoteTone.warn,
        ),
        if (mine && loader.error != null) Note(loader.error!, tone: NoteTone.warn),
        if (mine && loader.loading)
          ModelLoadBar(progress: loader.progress, text: loader.text)
        else if (mine && loader.ready)
          Wrap(
            spacing: 8,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Note(
                window == null
                    ? tr('fl.dev.loaded')
                    : tr('fl.dev.loadedWindow', {'window': '${(window / 1024).round()}k'}),
                tone: NoteTone.ok,
              ),
              PanelButton(
                label: tr('fl.dev.unload'),
                ghost: true,
                onPressed: () => unawaited(loader.unload()),
              ),
            ],
          )
        else if (runs)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: PanelButton(
              key: const ValueKey('built-in-start'),
              label: tr('fl.dev.start'),
              onPressed: loader.loading ? null : () => unawaited(_start()),
            ),
          ),
      ],
    );
  }
}
