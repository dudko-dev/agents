// Settings → "Use a decision model" → "Answered by", as the app's Decisions role draws its device
// row: Google's small decision model (with its key) or "On this device · mDeBERTa-v3 XNLI" - its
// consent before a byte (the app's `od.consentDecisions`), its download with Stop, the note of what
// it does (`dec.sendsDevice`), Delete asked first (`od.deleteAskDecisions`). Keys: `decision-*`.

import 'package:material_ui/material_ui.dart';

import '../ondevice/device_option_picker.dart';
import '../search/device/device_ui.dart';
import '../settings/agent_config.dart' show decisionModelId;
import '../settings/controls.dart' show SelectOption;
import 'classifier.dart';

// ── the app's words ──

const decAnsweredBy = 'Answered by';
const decGoogle = 'Google · $decisionModelId';

/// The app's `dec.sendsDevice`.
const decSendsDevice =
    'Answered on this device: nothing is sent. A small classifier - it answers only when it is sure.';

/// The app's `od.consentDecisions`, with where the files are kept and where the runtime comes from
/// as this platform has them.
String odConsentDecisions(String size, {required String keptWhere, required String runtime}) =>
    '$size from Hugging Face (huggingface.co), $keptWhere. It runs here: what it reads is not sent '
    'anywhere for it. It answers the agent’s closed questions only when it is sure, and leaves the '
    'rest to the chat’s model. $runtime';

/// The app's `od.deleteAskDecisions`.
String odDeleteAskDecisions(String model, String size) =>
    'Delete $model ($size) from this device? Decisions on this device stop until you download it '
    'again.';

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
