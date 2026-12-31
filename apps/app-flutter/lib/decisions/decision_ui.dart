// Settings → "Use a decision model" → "Answered by", as the web app's Decisions role
// (`ui/DecisionRole.tsx`): each connected provider that has a decision model - a cloud one's
// Decisions API, or a model of one of the person's servers, picked under it - or "On this device ·
// mDeBERTa-v3 XNLI": its consent before a byte (the app's `od.consentDecisions`), its download with
// Stop, Delete asked first (`od.deleteAskDecisions`). Under each, what is sent. Keys: `decision-*`.

import 'package:dudko_agent/dudko_agent.dart' show isServerProvider;
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../app/i18n.dart';
import '../ondevice/device_option_picker.dart';
import '../search/device/device_ui.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'classifier.dart';

// ── the app's words ──

String get decAnsweredBy => tr('fl.dec.answeredBy');

/// The app's `dec.sendsDevice`.
String get decSendsDevice => tr('dec.sendsDevice');

/// The app's `dec.sends` / `dec.sendsServer`: what goes to the provider [id], named [name].
String decSends(String id, String name) => isServerProvider(id)
    ? tr('dec.sendsServer', {'provider': name})
    : tr('dec.sends', {'provider': name});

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
    this.device,
    required this.by,
    required this.name,
    required this.providers,
    required this.onBy,
    this.models = const [],
    this.model = '',
    this.onModel,
    required this.runtimeNote,
    required this.keptWhere,
    required this.onOpenLink,
  });

  /// The classifier on this device (null: no runtime for it here).
  final DeviceDecisionController? device;

  /// A provider's id, or 'device'; [name]: that provider's name.
  final String by;
  final String name;

  /// The connected providers that have a decision model.
  final List<SelectOption<String>> providers;
  final ValueChanged<String> onBy;

  /// Where [by] is one of the person's servers: its models that can answer, and the chosen one.
  final List<SelectOption<String>> models;
  final String model;
  final ValueChanged<String>? onModel;

  final String runtimeNote;
  final String keptWhere;
  final void Function(String href) onOpenLink;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final onDevice = by == 'device';
    // The one chosen stays listed while its provider is not connected.
    final options = [
      ...providers,
      if (!onDevice && !providers.any((o) => o.value == by)) SelectOption(by, name),
    ];
    return DeviceOptionPicker(
      id: 'decision',
      label: decAnsweredBy,
      value: onDevice ? (providers.firstOrNull?.value ?? '') : by,
      options: options,
      onChanged: onBy,
      attached: [
        if (models.isNotEmpty)
          Gapped(
            gap: 6,
            children: [
              Text(tr('pick.model'), style: look.text(weight: const FontWeight(550))),
              SelectBox<String>(
                key: const ValueKey('decision-model'),
                app: true,
                value: model,
                placeholder: tr('pick.choose'),
                semanticLabel: tr('pick.model'),
                options: models,
                onChanged: onModel,
              ),
            ],
          ),
        if (!onDevice && providers.any((o) => o.value == by))
          AppNote(decSends(by, name), key: const ValueKey('decision-sends-to')),
      ],
      device: switch (device) {
        final device? => DeviceOption(
          choice: DeviceChoice(
            controller: device,
            runtimeNote: runtimeNote,
            keptWhere: keptWhere,
            onOpenLink: onOpenLink,
            deleteAsk: odDeleteAskDecisions,
            consentWhat: odConsentDecisions,
          ),
          chosen: onDevice,
          onPick: () => onBy('device'),
          note: decSendsDevice,
        ),
        null => null,
      },
    );
  }
}
