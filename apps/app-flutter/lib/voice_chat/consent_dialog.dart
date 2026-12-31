// The question before the first sound leaves the device (apps/app's consent of a conversation):
// where the microphone's sound goes and who reads the answers. "Allow" alone allows it: Cancel,
// Escape or a tap outside says no.

import 'package:dudko_agent_flutter/voice_screen.dart' show SettledPress;
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../app/i18n.dart';
import '../settings/controls.dart';
import '../settings/look.dart';

/// [to]: who gets the sound. [lines]: where it goes, then who reads the answers (none when empty).
Future<bool> askVoiceSound(
  BuildContext context, {
  required String to,
  required List<String> lines,
}) async {
  final look = DemoLook.read(context);
  final title = tr('talk.consentTitle', {'provider': to});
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
                    key: const ValueKey('voice-consent'),
                    padding: const EdgeInsets.all(20),
                    decoration: BoxDecoration(
                      color: look.panel,
                      border: Border.all(color: look.borderStrong),
                      borderRadius: BorderRadius.circular(16),
                    ),
                    // The words scroll; the buttons stay in view under them.
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Flexible(
                          child: SingleChildScrollView(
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
                                for (final line in lines)
                                  if (line.isNotEmpty)
                                    Text(line, style: bodyText(look, size: 15, color: look.muted)),
                                Text(
                                  tr('talk.consentKept'),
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
                              key: const ValueKey('voice-consent-cancel'),
                              label: tr('common.cancel'),
                              small: true,
                              onPressed: () => Navigator.of(dialogContext).pop(false),
                            ),
                            // It opens under the finger that pressed Start: the second
                            // tap of a double one allows nothing.
                            SettledPress(
                              child: AppButton(
                                key: const ValueKey('voice-consent-allow'),
                                label: tr('talk.consentAllow'),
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
