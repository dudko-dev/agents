// What the person sees of the privacy work: the consent dialog before a third party first
// receives a message (`consent.dart`), and Settings → App and data → Your data - what the app
// keeps and sends, the privacy policy, and the consents given with a way to withdraw each.

import 'dart:async';

import 'package:dudko_agent_flutter/voice_screen.dart' show SettledPress;
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'consent.dart';
import 'contact.dart';
import '../app/i18n.dart';

/// The dialog's title for [r].
String consentTitle(Recipient r) => tr('fl.priv.title', {'name': r.name});

/// What goes to [r], and under whose terms.
String consentText(Recipient r) => switch (r.kind) {
  RecipientKind.provider => tr('fl.priv.provider', {'name': r.name}),
  RecipientKind.server => tr('fl.priv.server', {'host': r.host}),
  RecipientKind.mcp => tr('fl.priv.mcp', {'name': r.name, 'host': r.host}),
};

/// A question asked from a conversation's Start opens under the finger that pressed it: its
/// Continue takes no press for a moment.
Widget _held(bool held, Widget button) => held ? SettledPress(child: button) : button;

/// Asks about [r] once: true = Continue. Cancel, Escape or a tap outside = false.
Future<bool> askConsent(
  BuildContext context,
  Recipient r, {
  required void Function(String href) openLink,
  bool held = false,
}) async {
  final look = DemoLook.read(context);
  final title = consentTitle(r);
  final answer = await showGeneralDialog<bool>(
    context: context,
    barrierDismissible: true,
    barrierLabel: tr('common.cancel'),
    barrierColor: const Color(0xb8020409),
    pageBuilder: (dialogContext, _, _) => DemoLookScope(
      look: look,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: Shortcuts(
              shortcuts: const {SingleActivator(LogicalKeyboardKey.escape): DismissIntent()},
              child: Actions(
                actions: {
                  DismissIntent: CallbackAction<DismissIntent>(
                    onInvoke: (_) => Navigator.of(dialogContext).pop(false),
                  ),
                },
                child: Semantics(
                  scopesRoute: true,
                  namesRoute: true,
                  explicitChildNodes: true,
                  label: title,
                  child: Container(
                    key: const ValueKey('consent-dialog'),
                    padding: const EdgeInsets.all(20),
                    decoration: BoxDecoration(
                      color: look.panel,
                      border: Border.all(color: look.borderStrong),
                      borderRadius: BorderRadius.circular(16),
                    ),
                    // The words scroll; the buttons stay in view under them, so Continue and
                    // Cancel are always on the screen - at 320 x 640 and with larger text too.
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Flexible(
                          child: SingleChildScrollView(
                            key: const ValueKey('consent-words'),
                            child: Gapped(
                              gap: 14,
                              children: [
                                Semantics(
                                  header: true,
                                  child: Text(
                                    title,
                                    style: bodyText(look, size: 18, weight: FontWeight.w600),
                                  ),
                                ),
                                Text(
                                  consentText(r),
                                  style: bodyText(look, size: 15, color: look.muted),
                                ),
                                if (r.policy case final policy?)
                                  Builder(
                                    builder: (context) => Text.rich(
                                      TextSpan(
                                        children: [
                                          linkSpan(
                                            context,
                                            tr('fl.priv.policyOf', {'name': r.name}),
                                            () => openLink(policy),
                                          ),
                                        ],
                                      ),
                                      key: const ValueKey('consent-policy'),
                                      style: bodyText(look, size: 15),
                                    ),
                                  ),
                                Text(
                                  tr('fl.priv.once'),
                                  style: bodyText(look, size: 13, color: look.muted),
                                ),
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(height: 14),
                        Wrap(
                          alignment: WrapAlignment.end,
                          spacing: 10,
                          runSpacing: 10,
                          children: [
                            AppButton(
                              key: const ValueKey('consent-cancel'),
                              label: tr('common.cancel'),
                              small: true,
                              onPressed: () => Navigator.of(dialogContext).pop(false),
                            ),
                            _held(
                              held,
                              AppButton(
                                key: const ValueKey('consent-continue'),
                                label: tr('device.continue'),
                                small: true,
                                primary: true,
                                onPressed: () => Navigator.of(dialogContext).pop(true),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
  return answer ?? false;
}

/// The "Your data" facts: no server of ours, what goes where.
String get yourDataText => tr('fl.priv.yourData');

/// Settings → App and data → Your data: the facts, the privacy policy, the consents given.
class PrivacyParts extends StatelessWidget {
  const PrivacyParts({super.key, required this.consent, required this.openLink, this.onWithdraw});
  final ConsentStore consent;

  /// What else goes when a consent is withdrawn.
  final void Function(String key)? onWithdraw;
  final void Function(String href) openLink;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return ListenableBuilder(
      listenable: consent,
      builder: (context, _) => Gapped(
        gap: 12,
        children: [
          Lead(yourDataText, key: const ValueKey('your-data')),
          Text.rich(
            TextSpan(
              children: [linkSpan(context, tr('fl.priv.policy'), () => openLink(privacyPolicyUrl))],
            ),
            key: const ValueKey('privacy-policy'),
            style: bodyText(look, size: 14),
          ),
          Text(tr('fl.priv.allowed'), style: bodyText(look, size: 14, weight: FontWeight.w600)),
          if (consent.given.isEmpty)
            Lead(tr('fl.priv.nobody'))
          else
            for (final g in consent.given)
              Row(
                key: ValueKey('consent-${g.key}'),
                children: [
                  Expanded(child: Text(g.name, style: bodyText(look, size: 14))),
                  const SizedBox(width: 8),
                  AppButton(
                    key: ValueKey('withdraw-${g.key}'),
                    label: tr('fl.priv.withdraw'),
                    semanticLabel: tr('fl.priv.withdrawFor', {'name': g.name}),
                    small: true,
                    onPressed: () {
                      onWithdraw?.call(g.key);
                      unawaited(consent.withdraw(g.key));
                    },
                  ),
                ],
              ),
        ],
      ),
    );
  }
}
