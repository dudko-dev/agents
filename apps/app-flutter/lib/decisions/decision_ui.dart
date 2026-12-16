// Settings → "Use a decision model" → "Answered by", as the app's Decisions role draws its device
// row: Google's small decision model (with its key) or "On this device · mDeBERTa-v3 XNLI" - its
// consent before a byte (the app's `od.consentDecisions`), its download with Stop, the note of what
// it does (`dec.sendsDevice`), Delete asked first (`od.deleteAskDecisions`). Keys: `decision-*`.

import 'package:material_ui/material_ui.dart';

import '../ondevice/device_option_picker.dart';
import '../search/device/device_ui.dart';
import '../settings/agent_config.dart' show decisionModelId;
import '../app/i18n.dart';
import '../settings/controls.dart' show SelectOption;
import 'classifier.dart';

// ── the app's words ──

String get decAnsweredBy => tr('fl.dec.answeredBy');
const decGoogle = 'Google · $decisionModelId';

/// The app's `dec.sendsDevice`.
String get decSendsDevice => tr('dec.sendsDevice');

/// The app's `od.consentDecisions`, with where the files are kept and where the runtime comes from
/// as this platform has them.
String odConsentDecisions(String size, {required String keptWhere, required String runtime}) =>
    tr('fl.od.consentDecisions', {'size': size, 'kept': keptWhere, 'runtime': runtime});

/// The app's `od.deleteAskDecisions`.
String odDeleteAskDecisions(String model, String size) =>
    tr('od.deleteAskDecisions', {'model': model, 'size': size});

class DecisionPicker extends StatelessWidget {
  const DecisionPicker({
    super.key,
    required this.device,
    required this.by,
    required this.onBy,
    required this.runtimeNote,
    required this.keptWhere,
    required this.onOpenLink,
  });
  final DeviceDecisionController device;

  /// 'google' | 'device'.
  final String by;
  final ValueChanged<String> onBy;
  final String runtimeNote;
  final String keptWhere;
  final void Function(String href) onOpenLink;

  @override
  Widget build(BuildContext context) => DeviceOptionPicker(
    id: 'decision',
    label: decAnsweredBy,
    value: 'google',
    options: const [SelectOption('google', decGoogle)],
    onChanged: onBy,
    device: DeviceOption(
      choice: DeviceChoice(
        controller: device,
        runtimeNote: runtimeNote,
        keptWhere: keptWhere,
        onOpenLink: onOpenLink,
        deleteAsk: odDeleteAskDecisions,
        consentWhat: odConsentDecisions,
      ),
      chosen: by == 'device',
      onPick: () => onBy('device'),
      note: decSendsDevice,
    ),
  );
}
