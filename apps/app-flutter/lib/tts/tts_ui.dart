// Settings → Voice → Read aloud → "Read by" as the app draws it (`VoiceSection`'s `tts`
// `CapabilityPicker` with its `device` rows): this device's voices, the providers' voices and "On
// this device" with every voice model and its state - a model not here yet downloaded first (its
// consent - size, source, where it is kept, licence - attached to the picker), chosen once it is
// whole -, the model chosen and gone said with ONE click to download it again, the note of what
// happens to the text, the model's voices, and "Manage downloads" (each model, Delete asked
// first). English as the app's `en.ts` (`voice.*`, `od.*`, `pick.*`).
//
// Keys mirror the app's test ids: `tts-provider`, `read-model`, `read-pending`, `read-keep`,
// `read-needs`, `read-redownload`, `read-model-note`, `read-model-voice`, `read-manage`.

import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../search/device/catalog.dart' show formatModelSize;
import '../search/device/device_ui.dart';
import '../settings/controls.dart';
import '../speech/stt_ui.dart' show languageName;
import '../settings/look.dart';
import 'tts_catalog.dart';
import 'tts_model.dart';
import '../app/i18n.dart';

// ── the app's words ──

String get odReadModel => tr('img.deviceModel');
String voiceModelNote(String model) => tr('voice.modelNote', {'model': model});
String odDeleteAskReader(String model, String size) =>
    tr('od.deleteAskReader', {'model': model, 'size': size});
String get odEnglishOnly => tr('od.englishOnly');

/// The app's `od.ttsLicence`: what a voice model's licence forbids (OpenRAIL-M's Attachment A).
String odTtsLicence(String license) => tr('od.ttsLicence', {'license': license});

/// The languages a voice model reads, as its row says them (`od.englishOnly`, `od.languages`).
String odTtsLanguagesOf(DeviceTtsModel m) => m.languages.length == 1 && m.languages.first == 'en'
    ? odEnglishOnly
    : tr('od.languages', {'list': m.languages.map(languageName).join(', ')});

/// "On this device" as the "Read by" picker sees it.
class DeviceTtsOptions {
  const DeviceTtsOptions({
    required this.tts,
    required this.onDevice,
    required this.model,
    required this.voice,
    required this.onPick,
    required this.onVoice,
    required this.runtimeNote,
    required this.keptWhere,
    required this.onOpenLink,
  });
  final DeviceTts tts;

  /// Reading aloud set to a model on this device (the setting), its id and its voice.
  final bool onDevice;
  final String model;
  final String voice;

  /// A model whole on the device chosen: it reads from now on.
  final ValueChanged<String> onPick;
  final ValueChanged<String> onVoice;
  final String runtimeNote;
  final String keptWhere;
  final void Function(String href) onOpenLink;

  DeviceChoice choiceOf(DeviceTtsController c) => DeviceChoice(
    controller: c,
    runtimeNote: runtimeNote,
    keptWhere: keptWhere,
    onOpenLink: onOpenLink,
    deleteAsk: odDeleteAskReader,
    detail: odTtsLanguagesOf(c.model),
    consentWhat: odConsentReader,
    useRestrictions: c.model.useRestrictions ? odTtsLicence(c.model.license) : null,
  );
}

/// "Read by": the device's voices, the providers' and "On this device".
class ReadByPicker extends StatefulWidget {
  const ReadByPicker({
    super.key,
    required this.label,
    required this.options,
    required this.value,
    required this.onChoose,
    required this.partsOf,
    required this.device,
  });
  final String label;

  /// The choices before "On this device" (value, words).
  final List<SelectOption<String>> options;

  /// What reads now, of [options] ('' : nothing).
  final String value;
  final ValueChanged<String> onChoose;

  /// What is attached under a choice of [options].
  final List<Widget> Function(String value) partsOf;
  final DeviceTtsOptions? device;

  @override
  State<ReadByPicker> createState() => _ReadByPickerState();
}

class _ReadByPickerState extends State<ReadByPicker> {
  /// "On this device" shown while nothing of it is the selection yet.
  var _deviceShown = false;

  /// A model picked that is not here: its download (consent first) attached to the picker.
  String? _pending;

  Iterable<DeviceTtsController> get _controllers =>
      widget.device?.tts.controllers.values ?? const [];

  @override
  void initState() {
    super.initState();
    _listen(widget.device);
  }

  @override
  void didUpdateWidget(ReadByPicker old) {
    super.didUpdateWidget(old);
    if (old.device?.tts != widget.device?.tts) {
      _unlisten(old.device);
      _listen(widget.device);
    }
    if (widget.device?.onDevice ?? false) _deviceShown = false;
  }

  @override
  void dispose() {
    _unlisten(widget.device);
    super.dispose();
  }

  void _listen(DeviceTtsOptions? d) {
    for (final c in d?.tts.controllers.values ?? const <DeviceTtsController>[]) {
      c.addListener(_onDevice);
      if (c.status.phase == 'unknown') c.refresh();
    }
  }

  void _unlisten(DeviceTtsOptions? d) {
    for (final c in d?.tts.controllers.values ?? const <DeviceTtsController>[]) {
      c.removeListener(_onDevice);
    }
  }

  /// A model changed: a pending one whole on the device becomes the selection.
  void _onDevice() {
    if (!mounted) return;
    final d = widget.device;
    final pending = _pending;
    if (d != null && pending != null && d.tts.of(pending).status.ready) {
      _pending = null;
      d.onPick(pending);
    }
    setState(() {});
  }

  void _choose(String id) {
    final d = widget.device;
    setState(() => _pending = null);
    if (id != 'model' || d == null) {
      setState(() => _deviceShown = false);
      widget.onChoose(id);
      return;
    }
    // The model chosen before, if it is here; else the first one here; else only shown - the
    // person picks one (and downloads it) below.
    final chosen = d.tts.of(d.model);
    final here = chosen.status.ready
        ? chosen
        : _controllers.where((c) => c.status.ready).firstOrNull;
    if (here != null) {
      setState(() => _deviceShown = false);
      d.onPick(here.model.id);
    } else {
      setState(() => _deviceShown = true);
    }
  }

  void _pickModel(String id) {
    final d = widget.device!;
    final c = d.tts.controllers[id];
    if (c == null) return;
    if (c.status.ready) {
      setState(() => _pending = null);
      d.onPick(id);
    } else {
      setState(() => _pending = id);
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final w = widget;
    final d = w.device;
    final onDevice = d != null && d.onDevice;
    final shownDevice = d != null && (onDevice || _deviceShown);
    final shown = shownDevice ? 'model' : w.value;
    final chosen = onDevice ? d.tts.of(d.model) : null;
    final pending = _pending == null ? null : d?.tts.controllers[_pending];
    final small = look.text(size: 14, color: look.muted).copyWith(height: 1.55);
    Widget label(String text) =>
        Text(text, style: look.text(weight: const FontWeight(550)).copyWith(height: 1.55));
    Widget field(String text, Widget child) => Gapped(gap: 6, children: [label(text), child]);
    Widget attached(List<Widget> children) => Container(
      margin: const EdgeInsetsDirectional.only(start: 12),
      padding: const EdgeInsetsDirectional.only(start: 12),
      decoration: BoxDecoration(
        border: BorderDirectional(start: BorderSide(color: look.borderStrong, width: 2)),
      ),
      child: Gapped(gap: 8, children: children),
    );
    final manage =
        d != null && (shownDevice || onDevice) && _controllers.any((c) => c.status.ready);
    final reads = chosen != null && chosen.status.ready ? chosen : null;
    return KeyedSubtree(
      key: const ValueKey('read-picker'),
      child: Gapped(
        gap: 8,
        children: [
          field(
            w.label,
            SelectBox<String>(
              key: const ValueKey('tts-provider'),
              app: true,
              value: shown,
              semanticLabel: w.label,
              options: [
                if (shown == '') const SelectOption('', '—'),
                ...w.options,
                if (d != null) SelectOption('model', odTitle),
              ],
              onChanged: (id) {
                if (id.isNotEmpty) _choose(id);
              },
            ),
          ),
          if (!shownDevice) ...w.partsOf(w.value),
          if (shownDevice) ...[
            attached([
              field(
                odReadModel,
                SelectBox<String>(
                  key: const ValueKey('read-model'),
                  app: true,
                  value: _pending ?? chosen?.model.id ?? '',
                  semanticLabel: odReadModel,
                  options: [
                    if (chosen == null && _pending == null) SelectOption('', pickChoose),
                    for (final c in _controllers)
                      SelectOption(
                        c.model.id,
                        deviceRowText(c.model, c.status, chosen: c == chosen),
                      ),
                  ],
                  onChanged: (id) {
                    if (id.isNotEmpty) _pickModel(id);
                  },
                ),
              ),
              if (chosen != null &&
                  _pending == null &&
                  !chosen.status.ready &&
                  chosen.status.phase != 'unknown' &&
                  chosen.status.phase != 'downloading')
                // The model chosen went away: said, with ONE click to download it again.
                Gapped(
                  key: const ValueKey('read-needs'),
                  gap: 8,
                  children: [
                    AppNote(pickNeedsNote(chosen.model.label)),
                    Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: AppButton(
                        key: const ValueKey('read-redownload'),
                        label: pickRedownload(formatModelSize(chosen.model.bytes)),
                        primary: true,
                        onPressed: () => setState(() => _pending = chosen.model.id),
                      ),
                    ),
                  ],
                ),
              if (pending != null)
                Gapped(
                  key: const ValueKey('read-pending'),
                  gap: 8,
                  children: [
                    DeviceDownloadCard(
                      key: ValueKey('read-download-${pending.model.id}'),
                      device: d.choiceOf(pending),
                      onCancel: () => setState(() => _pending = null),
                    ),
                    Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: LinkLine(
                        pickKeep,
                        key: const ValueKey('read-keep'),
                        onTap: () => setState(() => _pending = null),
                      ),
                    ),
                  ],
                ),
            ]),
            if (reads != null)
              AppNote(voiceModelNote(reads.model.label), key: const ValueKey('read-model-note'))
            else
              Text(pickDeviceLead, key: const ValueKey('read-device-lead'), style: small),
            if (reads != null)
              field(
                tr('voice.title'),
                SelectBox<String>(
                  key: const ValueKey('read-model-voice'),
                  app: true,
                  value: reads.model.voiceOf(d.voice),
                  semanticLabel: tr('voice.title'),
                  options: [
                    for (final v in reads.model.voices)
                      SelectOption(v, presetVoiceLabel(reads.model, v)),
                  ],
                  onChanged: d.onVoice,
                ),
              ),
          ],
          if (manage)
            DeviceManage.of(
              id: 'read-manage',
              device: d.choiceOf(_controllers.first),
              others: [for (final c in _controllers.skip(1)) d.choiceOf(c)],
            ),
        ],
      ),
    );
  }
}

/// The bar above the composer when a piece was read by the device's voice because the model on
/// this device does not speak its language (the app's `read-other-language` notice), until
/// dismissed.
class ReadOtherNotice extends StatelessWidget {
  const ReadOtherNotice({super.key, required this.model, required this.onDismiss});
  final String model;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) => ComposerNotice(
    boxKey: const ValueKey('read-other-language'),
    dismissKey: const ValueKey('read-other-dismiss'),
    text: voiceModelOther(model),
    onDismiss: onDismiss,
  );
}

/// An answer read by another voice because [provider] has none now (the app's `read-replaced`).
class ReadReplacedNotice extends StatelessWidget {
  const ReadReplacedNotice({super.key, required this.provider, required this.onDismiss});
  final String provider;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) => ComposerNotice(
    boxKey: const ValueKey('read-replaced'),
    dismissKey: const ValueKey('read-replaced-dismiss'),
    text: tr('voice.readReplaced', {'provider': provider}),
    onDismiss: onDismiss,
  );
}

/// A line about what happened, above the composer until dismissed.
class ComposerNotice extends StatelessWidget {
  const ComposerNotice({
    super.key,
    required this.boxKey,
    required this.dismissKey,
    required this.text,
    required this.onDismiss,
  });
  final Key boxKey;
  final Key dismissKey;
  final String text;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Semantics(
      liveRegion: true,
      container: true,
      child: Container(
        key: boxKey,
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: look.soft,
          borderRadius: BorderRadius.circular(look.radiusSm),
          border: Border.all(color: look.border),
        ),
        child: Wrap(
          spacing: 12,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(text, style: look.text(size: 14).copyWith(height: 1.5)),
            AppButton(key: dismissKey, label: tr('common.dismiss'), onPressed: onDismiss),
          ],
        ),
      ),
    );
  }
}
