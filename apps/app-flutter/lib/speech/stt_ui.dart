// Settings → Voice → "Recognised by" as the app draws it (`VoiceSection` over `CapabilityPicker`
// with its `device` rows): the providers that turn speech into text and "On this device" with
// every speech model and its state (`device-models` rows: checking, downloaded, its size to
// download, how far a download is, needs a download), a model not here yet downloaded first - its
// consent (size, source, where it is kept, licence) attached to the picker, chosen once it is
// whole -, the model chosen and gone said with ONE click to download it again, the note of what
// happens to the voice, and "Manage downloads" (each model, Delete asked first). English as the
// app's `en.ts` (`od.stt*`, `pick.*`).
//
// Keys mirror the app's test ids: `stt-provider`, `stt-device-model`, `stt-pending`, `stt-keep`,
// `stt-needs`, `stt-redownload`, `stt-sends` (the note), `stt-manage`.

import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../search/device/catalog.dart' show formatModelSize;
import '../search/device/device_ui.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'stt_catalog.dart';
import 'stt_model.dart';

// ── the app's words ──

const odSttModel = 'Model on this device';
const _where = 'Settings → App and data';

/// The app's `od.sttNote` (Whisper, told the app's language).
String odSttNote(String language) =>
    'Your voice is turned into text by Whisper on this device: the recording is not sent, and it '
    'is free; the text then goes to the chat’s model like anything you type. Whisper is told the '
    'app’s language ($language) and does not detect another: to dictate in another language, '
    'switch the app’s language ($_where) or choose a provider. Whisper base is quicker; Whisper '
    'small makes fewer mistakes (in Russian about half as many) but is three times the download '
    'and the work.';
String odSttNoteEnglish(String model) =>
    'Your voice is turned into text by $model on this device: the recording is not sent, and it '
    'is free; the text then goes to the chat’s model like anything you type. $model understands '
    'English only: for another language, choose another model or a provider.';
String odSttNoteGiven(String model, String language) =>
    'Your voice is turned into text by $model on this device: the recording is not sent, and it '
    'is free; the text then goes to the chat’s model like anything you type. $model is told the '
    'app’s language ($language) and does not detect another: to dictate in another language, '
    'switch the app’s language ($_where) or choose a provider.';
String odSttNoteAuto(String model) =>
    'Your voice is turned into text by $model on this device: the recording is not sent, and it '
    'is free; the text then goes to the chat’s model like anything you type. $model finds the '
    'language by itself, among those its row lists.';
const odMessagesNote =
    'A voice message is kept as a file of your workspace and transcribed on this device before '
    'the assistant plans its answer: the recording stays here, its text goes to the chat’s model.';
String odDeleteAskVoice(String model, String size) =>
    'Delete $model ($size) from this device? Speech to text on this device stops until you '
    'download it again - no provider takes over.';

/// The languages a model understands, as its card says them (`od.englishOnly`,
/// `od.languagesMany`, `od.languages`).
String odLanguagesOf(DeviceSpeechModel m) {
  final l = m.languages;
  if (l == null) return 'About 100 languages';
  if (m.englishOnly) return 'English only';
  return 'Languages: ${listOf(l.map(languageName).toList())}';
}

/// A list as the app's English writes it (`Intl.ListFormat('en', {type: 'conjunction'})`):
/// "A", "A and B", "A, B, and C".
String listOf(List<String> items) => switch (items) {
  [] => '',
  [final a] => a,
  [final a, final b] => '$a and $b',
  _ => '${items.sublist(0, items.length - 1).join(', ')}, and ${items.last}',
};

/// A language's name as the app's English shows it (`Intl.DisplayNames('en')`), for the languages
/// this app's interface has and those the models' rows list; its code otherwise.
const _languageNames = {
  'en': 'English', 'ru': 'Russian', 'uk': 'Ukrainian', 'be': 'Belarusian', 'pl': 'Polish', //
  'cs': 'Czech', 'sk': 'Slovak', 'hr': 'Croatian', 'sr': 'Serbian', 'bg': 'Bulgarian',
  'ro': 'Romanian', 'hu': 'Hungarian', 'de': 'German', 'fr': 'French', 'it': 'Italian',
  'es': 'Spanish', 'pt': 'Portuguese', 'nl': 'Dutch', 'da': 'Danish', 'sv': 'Swedish',
  'no': 'Norwegian', 'fi': 'Finnish', 'el': 'Greek', 'sq': 'Albanian', 'ca': 'Catalan',
  'tr': 'Turkish', 'ht': 'Haitian Creole', 'et': 'Estonian', 'lv': 'Latvian',
  'lt': 'Lithuanian', 'mt': 'Maltese', 'sl': 'Slovenian', 'ar': 'Arabic', 'ja': 'Japanese',
  'ko': 'Korean', 'hi': 'Hindi', 'zh': 'Chinese', 'vi': 'Vietnamese', 'he': 'Hebrew', 'th': 'Thai',
  'id': 'Indonesian',
};
String languageName(String code) => _languageNames[code] ?? code;

/// What Settings says happens to the voice with [m] on this device, in [locale].
String deviceSttNote(DeviceSpeechModel m, String locale) {
  final hears = sttHears(m, locale);
  if (hears.kind == 'english') return odSttNoteEnglish(m.label);
  if (hears.kind == 'auto') return odSttNoteAuto(m.label);
  final language = languageName(hears.language);
  return m.arch == SttArch.whisper ? odSttNote(language) : odSttNoteGiven(m.label, language);
}

/// "On this device" as Voice's picker sees it.
class DeviceSttOptions {
  const DeviceSttOptions({
    required this.speech,
    required this.onDevice,
    required this.model,
    required this.onPick,
    required this.runtimeNote,
    required this.keptWhere,
    required this.onOpenLink,
  });
  final DeviceSpeech speech;

  /// Speech to text set to this device (the setting), and its model's id.
  final bool onDevice;
  final String model;

  /// A model whole on the device chosen: speech to text runs on it from now on.
  final ValueChanged<String> onPick;
  final String runtimeNote;
  final String keptWhere;
  final void Function(String href) onOpenLink;

  DeviceChoice choiceOf(DeviceSpeechController c) => DeviceChoice(
    controller: c,
    runtimeNote: runtimeNote,
    keptWhere: keptWhere,
    onOpenLink: onOpenLink,
    deleteAsk: odDeleteAskVoice,
    detail: odLanguagesOf(c.model),
  );
}

/// "Recognised by": the providers and "On this device", what is attached under the one shown.
class SttPicker extends StatefulWidget {
  const SttPicker({
    super.key,
    required this.label,
    required this.able,
    required this.nameOf,
    required this.provider,
    required this.onProvider,
    required this.providerParts,
    required this.device,
    required this.locale,
  });
  final String label;

  /// The connected providers that transcribe.
  final List<String> able;
  final String Function(String provider) nameOf;

  /// The provider in use (null: none).
  final String? provider;
  final ValueChanged<String> onProvider;

  /// What is attached under the provider (its model, what is sent, the cost).
  final List<Widget> providerParts;
  final DeviceSttOptions? device;
  final String locale;

  @override
  State<SttPicker> createState() => _SttPickerState();
}

class _SttPickerState extends State<SttPicker> {
  /// "On this device" shown while nothing of it is the selection yet.
  var _deviceShown = false;

  /// A model picked that is not here: its download (consent first) attached to the picker.
  String? _pending;

  Iterable<DeviceSpeechController> get _controllers =>
      widget.device?.speech.controllers.values ?? const [];

  @override
  void initState() {
    super.initState();
    _listen(widget.device);
  }

  @override
  void didUpdateWidget(SttPicker old) {
    super.didUpdateWidget(old);
    if (old.device?.speech != widget.device?.speech) {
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

  void _listen(DeviceSttOptions? d) {
    for (final c in d?.speech.controllers.values ?? const <DeviceSpeechController>[]) {
      c.addListener(_onDevice);
      if (c.status.phase == 'unknown') c.refresh();
    }
  }

  void _unlisten(DeviceSttOptions? d) {
    for (final c in d?.speech.controllers.values ?? const <DeviceSpeechController>[]) {
      c.removeListener(_onDevice);
    }
  }

  /// A model changed: a pending one whole on the device becomes the selection.
  void _onDevice() {
    if (!mounted) return;
    final d = widget.device;
    final pending = _pending;
    if (d != null && pending != null && d.speech.of(pending).status.ready) {
      _pending = null;
      d.onPick(pending);
    }
    setState(() {});
  }

  void _chooseProvider(String id) {
    final d = widget.device;
    setState(() => _pending = null);
    if (id != 'device' || d == null) {
      setState(() => _deviceShown = false);
      widget.onProvider(id);
      return;
    }
    // The model chosen before, if it is here; else the first one here; else only shown - the
    // person picks one (and downloads it) below.
    final chosen = d.speech.of(d.model);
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
    final c = d.speech.controllers[id];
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
    final shown = shownDevice ? 'device' : (w.provider ?? '');
    final chosen = onDevice ? d.speech.of(d.model) : null;
    final pending = _pending == null ? null : d?.speech.controllers[_pending];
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
    return KeyedSubtree(
      key: const ValueKey('stt-picker'),
      child: Gapped(
        gap: 8,
        children: [
          field(
            w.label,
            SelectBox<String>(
              key: const ValueKey('stt-provider'),
              app: true,
              value: shown,
              semanticLabel: w.label,
              options: [
                if (shown == '') const SelectOption('', '—'),
                for (final id in [
                  if (w.provider != null && !w.able.contains(w.provider)) w.provider!,
                  ...w.able,
                ])
                  SelectOption(id, w.nameOf(id)),
                if (d != null) const SelectOption('device', odTitle),
              ],
              onChanged: (id) {
                if (id.isNotEmpty) _chooseProvider(id);
              },
            ),
          ),
          if (!shownDevice && w.provider != null) ...w.providerParts,
          if (shownDevice) ...[
            attached([
              field(
                odSttModel,
                SelectBox<String>(
                  key: const ValueKey('stt-device-model'),
                  app: true,
                  value: _pending ?? chosen?.model.id ?? '',
                  semanticLabel: odSttModel,
                  options: [
                    if (chosen == null && _pending == null) const SelectOption('', pickChoose),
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
                  key: const ValueKey('stt-needs'),
                  gap: 8,
                  children: [
                    AppNote(pickNeedsNote(chosen.model.label)),
                    Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: AppButton(
                        key: const ValueKey('stt-redownload'),
                        label: pickRedownload(formatModelSize(chosen.model.bytes)),
                        primary: true,
                        onPressed: () => setState(() => _pending = chosen.model.id),
                      ),
                    ),
                  ],
                ),
              if (pending != null)
                Gapped(
                  key: const ValueKey('stt-pending'),
                  gap: 8,
                  children: [
                    DeviceDownloadCard(
                      key: ValueKey('stt-download-${pending.model.id}'),
                      device: d.choiceOf(pending),
                      onCancel: () => setState(() => _pending = null),
                    ),
                    Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: LinkLine(
                        pickKeep,
                        key: const ValueKey('stt-keep'),
                        onTap: () => setState(() => _pending = null),
                      ),
                    ),
                  ],
                ),
            ]),
            if (chosen != null && chosen.status.ready)
              AppNote(deviceSttNote(chosen.model, w.locale), key: const ValueKey('stt-sends'))
            else
              Text(pickDeviceLead, key: const ValueKey('stt-device-lead'), style: small),
          ],
          if (manage)
            DeviceManage.of(
              id: 'stt-manage',
              device: d.choiceOf(_controllers.first),
              others: [for (final c in _controllers.skip(1)) d.choiceOf(c)],
            ),
        ],
      ),
    );
  }
}
