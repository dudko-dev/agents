// The picker of a model on this device (`device_models.dart`), on the Connect screen: the
// package's `DeviceModels` (the offered models with their licence and size, a consent before a byte
// is fetched, the download's progress with Stop, the failure in words, Delete), handed what the
// app's picker knows - the order and the marks by this device's memory, the self-check's failure,
// the consent's words (this app's storage, not a browser's), the load / unload / chat of a model
// on the disk - and "a file on this device" as a row of the same look. The words the chat's
// catalogs have come from them (`dm.*`, in 33 languages); the rest are the app's (`fl.dmw.*`).

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';

import 'app/i18n.dart';
import 'device_models.dart';

/// The app's own words of the picker (the catalogs' `dm.*` say the rest).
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

/// The rows of the package's list for the app's picker: each offered model as the package
/// describes one ([DeviceModelInfo]), its licence, its fit by this device's memory and its
/// self-check.
List<DeviceModelInfo> deviceModelInfos(DeviceModelPicker m) => [
  for (final spec in m.models)
    DeviceModelInfo(
      id: spec.id,
      name: spec.name,
      bytes: spec.bytes,
      licence: DeviceModelLicence(name: spec.licence, url: spec.licenceUrl),
      fit: m.fits(spec) == false ? DeviceModelFit.tooBig : DeviceModelFit.ok,
      fitNote: m.fits(spec) == false
          ? DeviceModelWords.tooBig(modelMinimumGb(spec, m.memory!.kind))
          : null,
      warnings: [if (m.checkPassed(spec) == false) DeviceModelWords.checkFailed],
    ),
];

/// What the app's picker knows of an offered model, as the package's row state: on the disk (a
/// part, whole), the load in flight (nine tenths of the bar is the download - the engine's
/// runtime says so -, the rest the start), loaded, stopped, failed.
DeviceModelRowState deviceModelStateOf(DeviceModelPicker m, DeviceModelSpec spec) {
  final disk = m.onDisk(spec);
  final error = m.errorOf(spec.id);
  if (m.loadingId(spec.id)) {
    final share = m.device.progress;
    final downloading = share > 0 && share < 0.9;
    return DeviceModelRowState(
      phase: DeviceModelRowPhase.downloading,
      progress: share,
      loaded: downloading ? (share / 0.9 * spec.bytes).round() : null,
      total: downloading ? spec.bytes : null,
      progressText: share >= 0.9 ? DeviceModelWords.starting : m.device.text,
    );
  }
  final phase = switch (disk.presence) {
    DeviceModelPresence.ready => DeviceModelRowPhase.ready,
    _ when m.stoppedId == spec.id => DeviceModelRowPhase.stopped,
    DeviceModelPresence.partial => DeviceModelRowPhase.partial,
    DeviceModelPresence.none => DeviceModelRowPhase.absent,
  };
  return DeviceModelRowState(
    phase: phase,
    loaded: disk.presence == DeviceModelPresence.partial ? disk.bytes : null,
    error: error,
    inUse: m.readyId(spec.id),
  );
}

class DeviceModelsPanel extends StatefulWidget {
  const DeviceModelsPanel({
    super.key,
    required this.models,
    required this.onStart,
    this.onOpenLink,
  });

  final DeviceModelPicker models;

  /// The loaded model goes to the chat.
  final VoidCallback onStart;

  /// Opens a model's licence page (null: the licence is named, not linked).
  final ValueChanged<String>? onOpenLink;

  @override
  State<DeviceModelsPanel> createState() => _DeviceModelsPanelState();
}

class _DeviceModelsPanelState extends State<DeviceModelsPanel> {
  DeviceModelPicker get _m => widget.models;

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

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    if (!_m.device.supported) {
      return Padding(
        padding: const EdgeInsets.only(top: 16),
        child: Text(
          _m.device.engine.unsupportedMessage ?? DeviceModelWords.unsupported,
          style: t.text(color: t.danger),
        ),
      );
    }
    final problem = _m.problem;
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: DeviceModels(
        models: deviceModelInfos(_m),
        states: {for (final spec in _m.models) spec.id: deviceModelStateOf(_m, spec)},
        busy: _m.device.loading,
        hosts: const [deviceModelHost],
        formatBytes: formatModelBytes,
        // Only from the consent's "Download": the download is allowed for this model, once.
        onDownload: (id) => _m.load(id, download: true),
        onStop: (_) => unawaited(_m.stop()),
        onDelete: (id) async {
          final spec = _m.specOf(id);
          if (spec != null) await _m.delete(spec);
        },
        onOpenLink: widget.onOpenLink,
        lead: Text(DeviceModelWords.intro),
        consentText: (_, size) => DeviceModelWords.consent(size, deviceModelHost),
        consentExtraBuilder: (context, _) => [
          Text(DeviceModelWords.consentChecked, style: t.text(size: 14, color: t.fg)),
        ],
        rowExtraBuilder: (context, row) =>
            row.state.inUse ? _loadedLines(context, row.model.id) : const [],
        rowActionsBuilder: (context, row) => row.state.inUse
            ? _chatButtons(row.model.id)
            : [
                if (row.onDevice)
                  DeviceModelButton(
                    key: ValueKey('device-load-${row.model.id}'),
                    label: DeviceModelWords.load,
                    filled: true,
                    onPressed: _m.device.loading ? null : () => unawaited(_m.load(row.model.id)),
                  ),
              ],
        footer: [
          _ownFile(context),
          if (problem != null)
            Text(
              problem == notGgufProblem ? DeviceModelWords.notGguf : problem,
              style: t.text(size: 13, color: t.danger),
            ),
        ],
      ),
    );
  }

  /// A model loaded: its window, and the self-check while it runs.
  List<Widget> _loadedLines(BuildContext context, String id) {
    final t = AgentChatTheme.of(context);
    final small = t.text(size: 13, color: t.muted);
    final window = _m.device.contextWindow;
    return [
      Text(
        window == null ? DeviceModelWords.loaded : DeviceModelWords.loadedWindow(window),
        style: small,
      ),
      if (_m.checkingId == id) Text(DeviceModelWords.checking, style: small),
    ];
  }

  /// A model loaded: to the chat (not while its self-check runs), or out of memory.
  List<Widget> _chatButtons(String id) => [
    DeviceModelButton(
      label: DeviceModelWords.start,
      filled: true,
      onPressed: _m.checkingId == id ? null : widget.onStart,
    ),
    DeviceModelButton(label: DeviceModelWords.unload, onPressed: () => unawaited(_m.unload())),
  ];

  /// "A file on this device": a row of the list's look, its file chosen with the system's picker.
  Widget _ownFile(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final small = t.text(size: 13, color: t.muted);
    final ownFile = _m.ownFile;
    final loading = ownFile != null && _m.loadingId(ownFile);
    final ready = ownFile != null && _m.readyId(ownFile);
    final error = ownFile == null ? null : _m.errorOf(ownFile);
    return DeviceModelCard(
      key: const ValueKey('device-model-own-file'),
      children: [
        Text(DeviceModelWords.ownFile, style: t.text(weight: FontWeight.w600)),
        Text(ownFile == null ? DeviceModelWords.ownFileHint : modelFileName(ownFile), style: small),
        if (loading) ...[
          const SizedBox(height: 4),
          ModelLoadBar(
            progress: _m.device.progress,
            text: _m.device.progress >= 0.9 ? DeviceModelWords.starting : _m.device.text,
          ),
          DeviceModelActions(
            children: [
              DeviceModelButton(label: l.t('dm.stop'), onPressed: () => unawaited(_m.stop())),
            ],
          ),
        ] else if (ready) ...[
          ..._loadedLines(context, ownFile),
          DeviceModelActions(children: _chatButtons(ownFile)),
        ] else
          DeviceModelActions(
            children: [
              if (ownFile != null)
                DeviceModelButton(
                  key: const ValueKey('device-load-own-file'),
                  label: DeviceModelWords.load,
                  filled: true,
                  onPressed: _m.device.loading ? null : () => unawaited(_m.load(ownFile)),
                ),
              DeviceModelButton(
                label: DeviceModelWords.chooseFile,
                onPressed: _m.device.loading ? null : () => unawaited(_m.chooseFile()),
              ),
            ],
          ),
        if (error != null) Text(error, style: small.copyWith(color: t.danger)),
      ],
    );
  }
}
