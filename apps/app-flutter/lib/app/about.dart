// "About AI Agent" (the Mac's menu): the app's icon, its name and version, whether there is a newer
// one, and the site's pages about it.

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../privacy/contact.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';
import 'i18n.dart';

/// The app's site, and its pages about the app.
const appSiteUrl = 'https://agent.dudko.dev/';
const helpUrl = 'https://agent.dudko.dev/help/';
const contactUrl = 'https://agent.dudko.dev/contact/';
const termsUrl = 'https://agent.dudko.dev/terms/';
const supportUrl = 'https://agent.dudko.dev/support/';

/// What the app is, in a line, the terms of use and - where the build may ask for it - support
/// for the project (the web app's `LegalLinks`): on the start screen and in App and data.
class LegalLinks extends StatelessWidget {
  const LegalLinks({super.key, required this.openLink, required this.support});
  final void Function(String href) openLink;

  /// Not in a store build: a store does not allow asking for support from inside the app.
  final bool support;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Text.rich(
      TextSpan(
        children: [
          TextSpan(text: '${tr('legal.note')} '),
          linkSpan(context, tr('legal.terms'), () => openLink(termsUrl)),
          if (support) ...[
            const TextSpan(text: '  '),
            linkSpan(context, tr('legal.support'), () => openLink(supportUrl)),
          ],
        ],
      ),
      key: const ValueKey('legal'),
      style: bodyText(look, size: 13, color: look.muted),
    );
  }
}

/// Shows [AboutCard] over [context]. [onCheck]: "Check for updates", in a build that updates
/// itself.
Future<void> showAbout(
  BuildContext context, {
  required String version,
  required void Function(String href) openLink,
  VoidCallback? onCheck,
}) {
  final look = DemoLook.read(context);
  return showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierLabel: tr('common.close'),
    barrierColor: const Color(0xb8020409),
    pageBuilder: (dialogContext, _, _) {
      void close() => Navigator.of(dialogContext).pop();
      return DemoLookScope(
        look: look,
        child: Shortcuts(
          shortcuts: const {SingleActivator(LogicalKeyboardKey.escape): DismissIntent()},
          child: Actions(
            actions: {DismissIntent: CallbackAction<DismissIntent>(onInvoke: (_) => close())},
            child: Focus(
              autofocus: true,
              child: Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(16),
                  child: AboutCard(
                    version: version,
                    openLink: openLink,
                    onClose: close,
                    onCheck: onCheck == null
                        ? null
                        : () {
                            close();
                            onCheck();
                          },
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    },
  );
}

class AboutCard extends StatelessWidget {
  const AboutCard({
    super.key,
    required this.version,
    required this.openLink,
    required this.onClose,
    this.onCheck,
  });

  final String version;
  final void Function(String href) openLink;
  final VoidCallback onClose;
  final VoidCallback? onCheck;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    // Words the settings end with an arrow: the arrow says "in the browser" there, once here.
    String bare(String words) => words.replaceAll('↗', '').trim();
    Widget link(String words, String href) => Text.rich(
      TextSpan(children: [linkSpan(context, words, () => openLink(href))]),
      style: bodyText(look, size: 13),
    );
    return Semantics(
      scopesRoute: true,
      namesRoute: true,
      explicitChildNodes: true,
      label: 'AI Agent',
      child: Container(
        key: const ValueKey('about'),
        width: 384,
        decoration: BoxDecoration(
          color: look.panel,
          border: Border.all(color: look.borderStrong),
          borderRadius: BorderRadius.circular(20),
          boxShadow: const [
            BoxShadow(color: Color(0x66000000), blurRadius: 48, offset: Offset(0, 20)),
          ],
        ),
        child: Stack(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(28, 36, 28, 24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  // The icon as in the Dock: the mark on its own dark tile, whatever the look.
                  Container(
                    width: 96,
                    height: 96,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: const Color(0xff04070f),
                      borderRadius: BorderRadius.circular(22),
                      border: Border.all(color: const Color(0x332f9fe0)),
                      boxShadow: const [BoxShadow(color: Color(0x402f9fe0), blurRadius: 36)],
                    ),
                    child: const AppMark(size: 92, color: Color(0xff2f9fe0)),
                  ),
                  const SizedBox(height: 22),
                  Semantics(
                    header: true,
                    child: Text(
                      'AI Agent',
                      style: bodyText(look, size: 24, weight: FontWeight.w700),
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text('by dudko.dev', style: bodyText(look, size: 14, color: look.muted)),
                  const SizedBox(height: 14),
                  Text(
                    tr('fl.appVersion', {'version': version}),
                    key: const ValueKey('about-version'),
                    style: bodyText(look, size: 14),
                  ),
                  if (onCheck case final check?) ...[
                    const SizedBox(height: 16),
                    AppButton(
                      key: const ValueKey('about-check'),
                      label: tr('fl.update.check'),
                      small: true,
                      onPressed: check,
                    ),
                  ],
                  const SizedBox(height: 24),
                  Divider(height: 1, thickness: 1, color: look.border),
                  const SizedBox(height: 16),
                  Wrap(
                    alignment: WrapAlignment.center,
                    spacing: 18,
                    runSpacing: 8,
                    children: [
                      link('agent.dudko.dev', appSiteUrl),
                      link(bare(tr('fl.priv.policy')), privacyPolicyUrl),
                      link(bare(tr('legal.terms')), termsUrl),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Text('© 2026 dudko.dev', style: bodyText(look, size: 12, color: look.muted)),
                ],
              ),
            ),
            PositionedDirectional(
              top: 8,
              end: 8,
              child: AppIconButton(
                key: const ValueKey('about-close'),
                icon: AppIcons.close,
                label: tr('common.close'),
                onPressed: onClose,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
