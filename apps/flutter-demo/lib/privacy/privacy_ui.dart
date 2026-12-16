// What the person sees of the privacy work: the consent dialog before a third party first
// receives a message (`consent.dart`), and Settings → App and data → Your data - what the app
// keeps and sends, the privacy policy, and the consents given with a way to withdraw each.

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'consent.dart';
import 'contact.dart';

/// The dialog's title for [r].
String consentTitle(Recipient r) => 'Send to ${r.name}?';

/// What goes to [r], and under whose terms.
String consentText(Recipient r) => switch (r.kind) {
  RecipientKind.provider =>
    'To answer, the app sends your messages, their attachments and the results of the tools the '
        'assistant uses (files it reads, notes it keeps, pages it fetches) to ${r.name}, under '
        'your own key. ${r.name}’s privacy policy applies to them. This app has no server of its '
        'own: nothing goes to us.',
  RecipientKind.server =>
    'To answer, the app sends your messages, their attachments and the results of the tools the '
        'assistant uses to your server at ${r.host}. Whoever runs that server decides what '
        'happens to them. This app has no server of its own: nothing goes to us.',
  RecipientKind.mcp =>
    'When the assistant uses a tool of ${r.name} (${r.host}), the tool’s arguments - which can '
        'quote your messages and files - go to that server, and its answer comes back to the '
        'assistant. That server’s own terms apply.',
};

/// Asks about [r] once: true = Continue. Cancel, Escape or a tap outside = false.
Future<bool> askConsent(
  BuildContext context,
  Recipient r, {
  required void Function(String href) openLink,
}) async {
  final look = DemoLook.read(context);
  final title = consentTitle(r);
  final answer = await showGeneralDialog<bool>(
    context: context,
    barrierDismissible: true,
    barrierLabel: 'Cancel',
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
                                            '${r.name}’s privacy policy ↗',
                                            () => openLink(policy),
                                          ),
                                        ],
                                      ),
                                      key: const ValueKey('consent-policy'),
                                      style: bodyText(look, size: 15),
                                    ),
                                  ),
                                Text(
                                  'You are asked once for each. Settings → App and data → Your '
                                  'data lists what you allowed, and can take it back.',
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
                              label: 'Cancel',
                              small: true,
                              onPressed: () => Navigator.of(dialogContext).pop(false),
                            ),
                            AppButton(
                              key: const ValueKey('consent-continue'),
                              label: 'Continue',
                              small: true,
                              primary: true,
                              onPressed: () => Navigator.of(dialogContext).pop(true),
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
const yourDataText =
    'This app has no server of its own. Everything runs on this device, and it is kept here: your '
    'keys (encrypted), the settings, the chats, the files, the notes and lessons. What you write '
    'goes only to the providers and servers you connect, with your own key, and only after you '
    'allow each one. A model on this device sends nothing. Dictation uses your system’s speech '
    'recognition, which may process the audio on Apple’s or Google’s servers.';

/// Settings → App and data → Your data: the facts, the privacy policy, the consents given.
class PrivacyParts extends StatelessWidget {
  const PrivacyParts({super.key, required this.consent, required this.openLink});
  final ConsentStore consent;
  final void Function(String href) openLink;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return ListenableBuilder(
      listenable: consent,
      builder: (context, _) => Gapped(
        gap: 12,
        children: [
          const Lead(yourDataText, key: ValueKey('your-data')),
          Text.rich(
            TextSpan(
              children: [linkSpan(context, 'Privacy policy ↗', () => openLink(privacyPolicyUrl))],
            ),
            key: const ValueKey('privacy-policy'),
            style: bodyText(look, size: 14),
          ),
          Text(
            'Allowed to receive your messages',
            style: bodyText(look, size: 14, weight: FontWeight.w600),
          ),
          if (consent.given.isEmpty)
            const Lead('Nobody yet: you are asked before the first message to each.')
          else
            for (final g in consent.given)
              Row(
                key: ValueKey('consent-${g.key}'),
                children: [
                  Expanded(child: Text(g.name, style: bodyText(look, size: 14))),
                  const SizedBox(width: 8),
                  Semantics(
                    label: 'Withdraw the consent for ${g.name}',
                    excludeSemantics: true,
                    button: true,
                    child: AppButton(
                      key: ValueKey('withdraw-${g.key}'),
                      label: 'Withdraw',
                      small: true,
                      onPressed: () => consent.withdraw(g.key),
                    ),
                  ),
                ],
              ),
        ],
      ),
    );
  }
}
