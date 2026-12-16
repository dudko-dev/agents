// A picker whose options are providers (or anything else) and "On this device · <model>" - ONE
// model on the device (the Decisions role's classifier, pictures), as the app's `CapabilityPicker`
// draws a device row: a model not here yet picked downloads first - its consent (size, source,
// where it is kept, licence and what it forbids) attached to the picker, chosen once it is whole -,
// the model chosen and gone said with ONE click to download it again, a note of what happens while
// it is in use, and "Manage downloads" (Delete asked first). The words are the app's (`pick.*`).

import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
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
  });
  final DeviceChoice choice;

  /// The setting names this device (whether or not its model is here).
  final bool chosen;

  /// The model is whole on the device and picked: the setting becomes this device.
  final VoidCallback onPick;

  /// What happens while it is in use (said once the model is here and chosen).
  final String note;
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

  DeviceChoice? get _choice => widget.device?.choice;

  @override
  void initState() {
    super.initState();
    _listen(_choice);
  }

  @override
  void didUpdateWidget(DeviceOptionPicker old) {
    super.didUpdateWidget(old);
    if (old.device?.choice.controller != widget.device?.choice.controller) {
      old.device?.choice.controller.removeListener(_changed);
      _listen(_choice);
    }
  }

  @override
  void dispose() {
    _choice?.controller.removeListener(_changed);
    super.dispose();
  }

  void _listen(DeviceChoice? c) {
    if (c == null) return;
    c.controller.addListener(_changed);
    if (c.status.phase == 'unknown') c.controller.refresh();
  }

  /// The model changed: a pending one whole on the device becomes the selection.
  void _changed() {
    if (!mounted) return;
    final d = widget.device;
    if (d != null && _pending && d.choice.status.ready) {
      _pending = false;
      d.onPick();
    }
    setState(() {});
  }

  void _choose(String v) {
    final d = widget.device;
    if (v != deviceOptionValue || d == null) {
      setState(() => _pending = false);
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
    final c = d?.choice;
    final chosen = d != null && d.chosen;
    final shown = (chosen || _pending) ? deviceOptionValue : w.value;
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
                      '$odTitle · ${deviceRowText(c.model, c.status, chosen: chosen)}',
                    ),
                ],
                onChanged: _choose,
              ),
            ],
          ),
          if (shown != deviceOptionValue) ...w.attached,
          if (c != null && gone)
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
                    onCancel: () => setState(() => _pending = false),
                  ),
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: LinkLine(
                      pickKeep,
                      key: ValueKey('${w.id}-keep'),
                      onTap: () => setState(() => _pending = false),
                    ),
                  ),
                ],
              ),
            ]),
          if (d != null && chosen && !_pending && c!.status.ready)
            AppNote(d.note, key: ValueKey('${w.id}-sends')),
          if (c != null && c.status.ready && (chosen || _pending))
            DeviceManage(device: c, id: '${w.id}-manage'),
        ],
      ),
    );
  }
}
