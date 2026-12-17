// The picker of a model on this device (`device_models.dart`), on the Connect screen: the offered
// models with their licence and size, a consent before a byte is fetched, the download's progress
// with Stop, the failure in words, Delete, "a file on this device", and the chat once a model is
// loaded. The words the chat's catalogs have come from them (`dm.*`, in 33 languages); the rest
// are the demo's own English, as on the rest of this screen.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';

import 'app/i18n.dart';
import 'device_models.dart';

/// The demo's own words of the picker (the catalogs' `dm.*` say the rest).
abstract final class DeviceModelWords {
  static String get intro => tr('fl.dmw.intro');
  static String get load => tr('fl.dmw.load');
  static String get unload => tr('fl.dev.unload');
  static String get start => tr('fl.dmw.start');
  static String get loaded => tr('fl.dmw.loaded');
  static String loadedWindow(int tokens) => tr('fl.dmw.loadedWindow', {'tokens': '$tokens'});
  static String get ownFile => tr('fl.dmw.ownFile');
  static String get ownFileHint => tr('fl.dmw.ownFileHint');
  static String get chooseFile => tr('fl.dmw.chooseFile');
  static String get notGguf => tr('fl.dmw.notGguf');
  static String get unsupported => tr('fl.dmw.unsupported');
  static String get starting => tr('fl.dmw.starting');

  /// A model too big for this device's memory: listed, and marked (never hidden).
  static String tooBig(int gb) => tr('fl.dmw.tooBig', {'gb': '$gb'});

  /// The self-check after a model's first load here, and a failed one (said, not blocking).
  static String get checking => tr('fl.dmw.checking');
  static String get checkFailed => tr('fl.dmw.checkFailed');

  /// The consent: what is fetched, from where, where it is kept, how it goes away.
  static String consent(String size, String host) =>
      tr('fl.dmw.consent', {'size': size, 'host': host});
  static String get consentChecked => tr('fl.dmw.checked');
}

class DeviceModelsPanel extends StatefulWidget {
  const DeviceModelsPanel({
    super.key,
    required this.models,
    required this.onStart,
    this.onOpenLink,
  });

  final DeviceModels models;

  /// The loaded model goes to the chat.
  final VoidCallback onStart;

  /// Opens a model's licence page (null: the licence is named, not linked).
  final ValueChanged<String>? onOpenLink;

  @override
  State<DeviceModelsPanel> createState() => _DeviceModelsPanelState();
}

class _DeviceModelsPanelState extends State<DeviceModelsPanel> {
  DeviceModels get _m => widget.models;

  @override
  void initState() {
    super.initState();
    _m.addListener(_changed);
    unawaited(_m.refresh());
  }

  @override
  void didUpdateWidget(DeviceModelsPanel old) {
    super.didUpdateWidget(old);
    if (old.models != widget.models) {
      old.models.removeListener(_changed);
      _m.addListener(_changed);
      unawaited(_m.refresh());
    }
  }

  @override
  void dispose() {
    _m.removeListener(_changed);
    super.dispose();
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  /// An offered model that is not whole on the disk: asked first, fetched only on a yes.
  Future<void> _download(DeviceModelSpec spec) async {
    final agreed = await showDialog<bool>(
      context: context,
      builder: (_) => DeviceModelConsent(spec: spec, onOpenLink: widget.onOpenLink),
    );
    if (agreed != true || !mounted) return;
    await _m.load(spec.id, download: true);
  }

  Future<void> _delete(DeviceModelSpec spec) async {
    final labels = AgentLabels.of(context);
    final agreed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        constraints: const BoxConstraints(maxWidth: deviceModelDialogWidth),
        content: Text(labels.t('dm.deleteAsk', {'model': spec.name})),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(labels.t('cancel')),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(labels.t('delete')),
          ),
        ],
      ),
    );
    if (agreed != true || !mounted) return;
    await _m.delete(spec);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final labels = AgentLabels.of(context);
    final small = theme.textTheme.bodySmall;
    if (!_m.device.supported) {
      return Padding(
        padding: const EdgeInsets.only(top: 16),
        child: Text(
          _m.device.engine.unsupportedMessage ?? DeviceModelWords.unsupported,
          style: TextStyle(color: theme.colorScheme.error),
        ),
      );
    }
    final total = _m.totalBytes;
    final ownFile = _m.ownFile;
    final problem = _m.problem;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 16),
        Semantics(
          header: true,
          child: Text(labels.t('dm.title'), style: theme.textTheme.titleSmall),
        ),
        const SizedBox(height: 4),
        Text(DeviceModelWords.intro, style: small),
        for (final spec in _m.models) _card(context, _offered(context, spec)),
        _card(context, [
          Text(DeviceModelWords.ownFile, style: theme.textTheme.titleSmall),
          Text(
            ownFile == null ? DeviceModelWords.ownFileHint : modelFileName(ownFile),
            style: small,
          ),
          if (ownFile != null && (_m.loadingId(ownFile) || _m.readyId(ownFile)))
            ..._active(context, ownFile, null)
          else
            _buttons([
              if (ownFile != null)
                FilledButton.tonal(
                  onPressed: _m.device.loading ? null : () => _m.load(ownFile),
                  child: Text(DeviceModelWords.load),
                ),
              OutlinedButton(
                onPressed: _m.device.loading ? null : _m.chooseFile,
                child: Text(DeviceModelWords.chooseFile),
              ),
            ]),
          if (ownFile != null && _m.errorOf(ownFile) != null) _error(context, _m.errorOf(ownFile)!),
        ]),
        if (problem != null)
          _error(context, problem == notGgufProblem ? DeviceModelWords.notGguf : problem),
        // What the models on the disk weigh together. (The engine's own notices are with the
        // app's other open-source licences: Settings → App and data.)
        if (total > 0)
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Text(labels.t('dm.total', {'size': formatModelBytes(total)}), style: small),
          ),
      ],
    );
  }

  Widget _card(BuildContext context, List<Widget> children) {
    final theme = Theme.of(context);
    return Container(
      margin: const EdgeInsets.only(top: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        border: Border.all(color: theme.colorScheme.outlineVariant),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
    );
  }

  /// A row of buttons under a card's words: 8 px below them, as every gap of the panel - a
  /// computer's buttons are taller than a line of text and would touch it otherwise - and 8 px
  /// between two rows when they wrap.
  Widget _buttons(List<Widget> children) => Padding(
    padding: const EdgeInsets.only(top: 8),
    child: Wrap(spacing: 8, runSpacing: 8, children: children),
  );

  Widget _error(BuildContext context, String text) => Padding(
    padding: const EdgeInsets.only(top: 8, bottom: 4),
    child: Text(text, style: TextStyle(color: Theme.of(context).colorScheme.error)),
  );

  /// The rows of a model that is loading or loaded: the bar with Stop, or the chat.
  List<Widget> _active(BuildContext context, String id, DeviceModelSpec? spec) {
    final labels = AgentLabels.of(context);
    final device = _m.device;
    if (_m.loadingId(id)) {
      // Nine tenths of the bar is the download (the engine's runtime says so), the rest the start.
      final share = device.progress;
      final text = spec != null && share > 0 && share < 0.9
          ? labels.t('dm.progressBytes', {
              'loaded': formatModelBytes((share / 0.9 * spec.bytes).round()),
              'total': formatModelBytes(spec.bytes),
            })
          : share >= 0.9
          ? DeviceModelWords.starting
          : device.text;
      return [
        const SizedBox(height: 8),
        ModelLoadBar(progress: share, text: text),
        const SizedBox(height: 8),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: TextButton(onPressed: _m.stop, child: Text(labels.t('dm.stop'))),
        ),
      ];
    }
    final window = device.contextWindow;
    final checking = _m.checkingId == id;
    return [
      const SizedBox(height: 4),
      Text(
        window == null ? DeviceModelWords.loaded : DeviceModelWords.loadedWindow(window),
        style: Theme.of(context).textTheme.bodySmall,
      ),
      if (checking) Text(DeviceModelWords.checking, style: Theme.of(context).textTheme.bodySmall),
      _buttons([
        FilledButton(
          onPressed: checking ? null : widget.onStart,
          child: Text(DeviceModelWords.start),
        ),
        TextButton(onPressed: _m.unload, child: Text(DeviceModelWords.unload)),
      ]),
    ];
  }

  List<Widget> _offered(BuildContext context, DeviceModelSpec spec) {
    final theme = Theme.of(context);
    final labels = AgentLabels.of(context);
    final small = theme.textTheme.bodySmall;
    final disk = _m.onDisk(spec);
    final size = formatModelBytes(spec.bytes);
    final busy = _m.device.loading;
    final active = _m.loadingId(spec.id) || _m.readyId(spec.id);
    final error = _m.errorOf(spec.id);
    return [
      Text(spec.name, style: theme.textTheme.titleSmall),
      // The model's own licence and what the download weighs, before anything is tapped.
      Text('${spec.licence} · $size', style: small),
      if (_m.fits(spec) == false)
        Text(
          DeviceModelWords.tooBig(modelMinimumGb(spec, _m.memory!.kind)),
          style: small?.copyWith(color: theme.colorScheme.error),
        ),
      if (_m.checkPassed(spec) == false)
        Text(DeviceModelWords.checkFailed, style: small?.copyWith(color: theme.colorScheme.error)),
      if (disk.presence == DeviceModelPresence.ready)
        Text(labels.t('dm.onDevice'), style: small)
      else if (disk.presence == DeviceModelPresence.partial)
        Text('${labels.t('dm.partial')}: ${formatModelBytes(disk.bytes)}', style: small),
      if (active)
        ..._active(context, spec.id, spec)
      else
        _buttons([
          switch (disk.presence) {
            DeviceModelPresence.ready => FilledButton.tonal(
              onPressed: busy ? null : () => _m.load(spec.id),
              child: Text(DeviceModelWords.load),
            ),
            DeviceModelPresence.partial => FilledButton.tonal(
              onPressed: busy ? null : () => _download(spec),
              child: Text(labels.t('dm.resume')),
            ),
            DeviceModelPresence.none => FilledButton.tonal(
              onPressed: busy ? null : () => _download(spec),
              child: Text(labels.t('dm.size', {'size': size})),
            ),
          },
          if (disk.presence != DeviceModelPresence.none)
            TextButton(
              onPressed: busy ? null : () => _delete(spec),
              child: Text(labels.t('dm.delete')),
            ),
        ]),
      if (_m.stoppedId == spec.id && !active)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Text(labels.t('dm.stopped'), style: small),
        ),
      if (error != null) _error(context, error),
    ];
  }
}

/// The consent's "Download" (the list behind it has a button with the same words).
const deviceModelConsentOk = ValueKey<String>('device-model-consent-ok');

/// The consent before a model is fetched: its size, the host it comes from, where it is kept,
/// how it goes away, and its licence. Pops true only on "Download".
/// The widest a dialog of this panel gets: the app's own dialogs' (`confirmDialog`, `.dialog`),
/// so that a consent's text is read in lines of a sane length on a wide window.
const double deviceModelDialogWidth = 440;

class DeviceModelConsent extends StatelessWidget {
  const DeviceModelConsent({super.key, required this.spec, this.onOpenLink});
  final DeviceModelSpec spec;
  final ValueChanged<String>? onOpenLink;

  @override
  Widget build(BuildContext context) {
    final labels = AgentLabels.of(context);
    final size = formatModelBytes(spec.bytes);
    final open = onOpenLink;
    return AlertDialog(
      constraints: const BoxConstraints(maxWidth: deviceModelDialogWidth),
      title: Text(labels.t('dm.consentTitle', {'model': spec.name})),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(DeviceModelWords.consent(size, deviceModelHost)),
            const SizedBox(height: 8),
            Text(labels.t('dm.consentFrom', {'hosts': deviceModelHost})),
            const SizedBox(height: 8),
            Text(DeviceModelWords.consentChecked),
            const SizedBox(height: 8),
            Text('${labels.t('dm.consentLicence')} ${spec.licence}'),
            if (open != null)
              TextButton(
                onPressed: () => open(spec.licenceUrl),
                child: Text(labels.t('dm.licenceOnCard')),
              ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(false),
          child: Text(labels.t('cancel')),
        ),
        FilledButton(
          key: deviceModelConsentOk,
          onPressed: () => Navigator.of(context).pop(true),
          child: Text(labels.t('dm.consentOk', {'size': size})),
        ),
      ],
    );
  }
}
