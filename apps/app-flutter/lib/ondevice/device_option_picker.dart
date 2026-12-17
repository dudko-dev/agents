// A picker whose options are providers (or anything else) and "On this device · <model>" - ONE
// model on the device (the Decisions role's classifier), or one of SEVERAL (pictures: "Model on
// this device" attached under it, every model listed, one this platform does not run with why -
// never dropped), as the app's `CapabilityPicker`
// draws a device row: a model not here yet picked downloads first - its consent (size, source,
// where it is kept, licence and what it forbids) attached to the picker, chosen once it is whole -,
// the model chosen and gone said with ONE click to download it again, a note of what happens while
// it is in use, and "Manage downloads" (Delete asked first). The words are the app's (`pick.*`).

import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../app/i18n.dart';
import '../search/device/catalog.dart' show formatModelSize;
import '../search/device/device_ui.dart';
import '../settings/controls.dart';
import '../settings/look.dart';

/// "On this device" as such a picker sees it.
class DeviceOption {
  const DeviceOption({
    required this.choice,
    required this.chosen,
    required this.onPick,
    required this.note,
    this.models = const [],
    this.onModel,
  });

  /// The model chosen (the setting's, whether or not it is here).
  final DeviceChoice choice;

  /// Every model of the capability (empty: [choice] only), each with its choice where it runs
  /// here, else why not.
  final List<DeviceModelRow> models;

  /// A model whole on the device picked: it becomes the setting's model ([onPick] follows).
  final ValueChanged<String>? onModel;

  /// The setting names this device (whether or not its model is here).
  final bool chosen;

  /// The model is whole on the device and picked: the setting becomes this device.
  final VoidCallback onPick;

  /// What happens while it is in use (said once the model is here and chosen).
  final String note;
}

/// A model in "Model on this device": its choice where it runs here, else why it does not (a
/// row's short words and the note said when it is picked).
class DeviceModelRow {
  const DeviceModelRow({
    required this.id,
    required this.label,
    this.choice,
    this.whyShort,
    this.whyNote,
  });
  final String id;
  final String label;
  final DeviceChoice? choice;
  final String? whyShort;
  final String? whyNote;
}

/// The option's value in the select.
const deviceOptionValue = 'device';

class DeviceOptionPicker extends StatefulWidget {
  const DeviceOptionPicker({
    super.key,
    required this.id,
    required this.label,
    required this.value,
    required this.options,
    required this.onChanged,
    required this.device,
    this.attached = const [],
  });

  /// The keys' prefix (`<id>-provider`, `<id>-pending`, `<id>-needs`, `<id>-redownload`,
  /// `<id>-keep`, `<id>-sends`, `<id>-manage`).
  final String id;
  final String label;

  /// The selection when it is not this device.
  final String value;
  final List<SelectOption<String>> options;
  final ValueChanged<String> onChanged;

  /// "On this device", where the runtime is offered.
  final DeviceOption? device;

  /// What is attached under the selection when it is not this device.
  final List<Widget> attached;

  @override
  State<DeviceOptionPicker> createState() => _DeviceOptionPickerState();
}

class _DeviceOptionPickerState extends State<DeviceOptionPicker> {
  /// The model picked while it is not here: its download (consent first) attached to the picker.
  var _pending = false;

  /// Of several: the model picked (null: the setting's), and one picked that does not run here.
  String? _pendingId;
  String? _notHere;

  /// The choice shown (the one picked to download, else the setting's).
  DeviceChoice? get _shownChoice {
    final d = widget.device;
    if (d == null) return null;
    final id = _pendingId;
    if (id == null) return d.choice;
    return d.models.where((r) => r.id == id).firstOrNull?.choice ?? d.choice;
  }

  Iterable<DeviceChoice> _all(DeviceOption? d) => [
    if (d != null) d.choice,
    for (final r in d?.models ?? const <DeviceModelRow>[])
      if (r.choice case final c? when c.controller != d!.choice.controller) c,
  ];

  @override
  void initState() {
    super.initState();
    _listenAll(widget.device);
  }

  @override
  void didUpdateWidget(DeviceOptionPicker old) {
    super.didUpdateWidget(old);
    final before = _all(old.device).map((c) => c.controller).toSet();
    final now = _all(widget.device).map((c) => c.controller).toSet();
    if (before.length != now.length || !before.containsAll(now)) {
      for (final c in before) {
        c.removeListener(_changed);
      }
      _listenAll(widget.device);
    }
  }

  @override
  void dispose() {
    for (final c in _all(widget.device)) {
      c.controller.removeListener(_changed);
    }
    super.dispose();
  }

  void _listenAll(DeviceOption? d) {
    for (final c in _all(d)) {
      c.controller.addListener(_changed);
      if (c.status.phase == 'unknown') c.controller.refresh();
    }
  }

  /// A model changed: a pending one whole on the device becomes the selection.
  void _changed() {
    if (!mounted) return;
    final d = widget.device;
    final shown = _shownChoice;
    if (d != null && _pending && shown != null && shown.status.ready) {
      _pending = false;
      final id = _pendingId;
      _pendingId = null;
      if (id != null && id != d.choice.model.id) d.onModel?.call(id);
      d.onPick();
    }
    setState(() {});
  }

  /// Of several: a model picked in "Model on this device".
  void _pickModel(String id) {
    final d = widget.device!;
    final row = d.models.where((r) => r.id == id).firstOrNull;
    if (row == null) return;
    final c = row.choice;
    if (c == null) {
      setState(() {
        _notHere = id;
        _pending = false;
        _pendingId = null;
      });
      return;
    }
    setState(() => _notHere = null);
    if (c.status.ready) {
      setState(() {
        _pending = false;
        _pendingId = null;
      });
      if (id != d.choice.model.id) d.onModel?.call(id);
      d.onPick();
    } else {
      setState(() {
        _pending = true;
        _pendingId = id;
      });
    }
  }

  void _choose(String v) {
    final d = widget.device;
    if (v != deviceOptionValue || d == null) {
      setState(() {
        _pending = false;
        _pendingId = null;
        _notHere = null;
      });
      widget.onChanged(v);
      return;
    }
    if (d.choice.status.ready) {
      setState(() => _pending = false);
      d.onPick();
    } else {
      setState(() => _pending = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final w = widget;
    final d = w.device;
    final c = _shownChoice;
    final chosen = d != null && d.chosen;
    final many = d != null && d.models.length > 1;
    final shown = (chosen || _pending || _notHere != null) ? deviceOptionValue : w.value;
    final notHere = _notHere == null ? null : d?.models.where((r) => r.id == _notHere).firstOrNull;
    Widget label(String text) =>
        Text(text, style: look.text(weight: const FontWeight(550)).copyWith(height: 1.55));
    Widget attached(List<Widget> children) => Container(
      margin: const EdgeInsetsDirectional.only(start: 12),
      padding: const EdgeInsetsDirectional.only(start: 12),
      decoration: BoxDecoration(
        border: BorderDirectional(start: BorderSide(color: look.borderStrong, width: 2)),
      ),
      child: Gapped(gap: 8, children: children),
    );
    final gone =
        c != null &&
        chosen &&
        !_pending &&
        !c.status.ready &&
        c.status.phase != 'unknown' &&
        c.status.phase != 'downloading';
    return KeyedSubtree(
      key: ValueKey('${w.id}-picker'),
      child: Gapped(
        gap: 8,
        children: [
          Gapped(
            gap: 6,
            children: [
              label(w.label),
              SelectBox<String>(
                key: ValueKey('${w.id}-provider'),
                app: true,
                value: shown,
                semanticLabel: w.label,
                options: [
                  ...w.options,
                  if (c != null)
                    SelectOption(
                      deviceOptionValue,
                      many
                          ? odTitle
                          : '$odTitle · ${deviceRowText(c.model, c.status, chosen: chosen)}',
                    ),
                ],
                onChanged: _choose,
              ),
            ],
          ),
          if (shown != deviceOptionValue) ...w.attached,
          if (many && shown == deviceOptionValue)
            attached([
              Gapped(
                gap: 6,
                children: [
                  label(tr('img.deviceModel')),
                  SelectBox<String>(
                    key: ValueKey('${w.id}-device-model'),
                    app: true,
                    value: _notHere ?? _pendingId ?? d.choice.model.id,
                    semanticLabel: tr('img.deviceModel'),
                    options: [
                      for (final r in d.models)
                        SelectOption(
                          r.id,
                          r.choice != null
                              ? deviceRowText(
                                  r.choice!.model,
                                  r.choice!.status,
                                  chosen: chosen && r.choice!.controller == d.choice.controller,
                                )
                              : '${r.label} · ${r.whyShort ?? ''}',
                        ),
                    ],
                    onChanged: _pickModel,
                  ),
                ],
              ),
              if (notHere != null)
                AppNote(notHere.whyNote ?? '', key: ValueKey('${w.id}-not-here')),
            ]),
          if (c != null && gone && notHere == null)
            // The model chosen went away: said, with ONE click to download it again.
            attached([
              Gapped(
                key: ValueKey('${w.id}-needs'),
                gap: 8,
                children: [
                  AppNote(pickNeedsNote(c.model.label)),
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: AppButton(
                      key: ValueKey('${w.id}-redownload'),
                      label: pickRedownload(formatModelSize(c.model.bytes)),
                      primary: true,
                      onPressed: () => setState(() => _pending = true),
                    ),
                  ),
                ],
              ),
            ]),
          if (c != null && _pending)
            attached([
              Gapped(
                key: ValueKey('${w.id}-pending'),
                gap: 8,
                children: [
                  DeviceDownloadCard(
                    key: ValueKey('${w.id}-download-${c.model.id}'),
                    device: c,
                    onCancel: () => setState(() {
                      _pending = false;
                      _pendingId = null;
                    }),
                  ),
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: LinkLine(
                      pickKeep,
                      key: ValueKey('${w.id}-keep'),
                      onTap: () => setState(() {
                        _pending = false;
                        _pendingId = null;
                      }),
                    ),
                  ),
                ],
              ),
            ]),
          if (d != null && chosen && !_pending && notHere == null && c!.status.ready)
            AppNote(d.note, key: ValueKey('${w.id}-sends')),
          if (many && (chosen || _pending || notHere != null))
            if (_all(d).where((x) => x.status.ready).toList() case final ready
                when ready.isNotEmpty)
              DeviceManage.of(
                id: '${w.id}-manage',
                device: ready.first,
                others: ready.skip(1).toList(),
              ),
          if (!many && c != null && c.status.ready && (chosen || _pending))
            DeviceManage(device: c, id: '${w.id}-manage'),
        ],
      ),
    );
  }
}
