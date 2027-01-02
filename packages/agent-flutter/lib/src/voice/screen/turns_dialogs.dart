// The dialogs of voice turn by turn (agent-web-react's `VoiceTurnsDialogs.tsx` and what it gives
// `VoiceStartDialog`): before the mode, and where nothing turns speech into text. The mode's own
// tint where the conversation's have the accent.

import 'package:material_ui/material_ui.dart';

import '../../l10n/labels.dart';
import '../../theme/theme.dart';
import '../../widgets/icons.dart';
import '../../widgets/parts.dart';
import '../session/turns.dart' show VoiceTurnsBargeIn;
import 'dialog.dart';
import 'parts.dart';
import 'turns_options.dart';

/// The mode's name with its button's picture, as the dialogs head themselves.
class _Heading extends StatelessWidget {
  const _Heading();

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Semantics(
      header: true,
      child: Row(
        spacing: 10,
        children: [
          Container(
            width: 36,
            height: 36,
            alignment: Alignment.center,
            decoration: BoxDecoration(shape: BoxShape.circle, color: tint(t.turn, 0.16)),
            child: AwrIcon(AwrIcons.wave, size: 20, color: t.turn),
          ),
          Expanded(
            child: Text(
              AgentLabels.of(context).t('turns.title'),
              style: t.text(size: t.fontSize * 1.36, weight: FontWeight.w700).copyWith(height: 1.3),
            ),
          ),
        ],
      ),
    );
  }
}

/// Before the mode: what recognises and reads, when it ends, and the autopilot warning.
class VoiceTurnsStartDialog extends StatelessWidget {
  const VoiceTurnsStartDialog({
    super.key,
    required this.options,
    required this.onStart,
    required this.onCancel,
    required this.onSettings,
  });
  final VoiceTurnsScreenOptions options;

  /// With autopilot or without. Called inside the tap: the microphone is opened from here.
  final ValueChanged<bool> onStart;
  final VoidCallback onCancel;

  /// "Change in settings": the dialog closes first.
  final VoidCallback? onSettings;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final em = emOf(context);
    final quiet = t.text(size: t.fontSize * 0.93, color: t.muted).copyWith(height: 1.45);
    return VoiceDialogCard(
      name: l.t('turns.title'),
      onEscape: onCancel,
      words: [
        const _Heading(),
        Text(
          l.t(switch (options.bargeIn) {
            VoiceTurnsBargeIn.off => 'turns.lead',
            VoiceTurnsBargeIn.auto => 'turns.leadAutoBargeIn',
            VoiceTurnsBargeIn.confirmed || VoiceTurnsBargeIn.instant => 'turns.leadBargeIn',
          }),
          style: t.text().copyWith(height: 1.45),
        ),
        if (options.engines case final engines?)
          Container(
            key: const ValueKey('turns-engines'),
            padding: EdgeInsets.symmetric(vertical: 0.85 * em, horizontal: 0.95 * em),
            decoration: BoxDecoration(
              color: tint(t.turn, 0.09),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: t.turn),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: 0.15 * em,
              children: [
                Text(
                  l.t('turns.engines', {
                    'recognition': engines.recognition,
                    'voice': engines.voice,
                  }),
                  style: t.text(weight: FontWeight.w600).copyWith(height: 1.45),
                ),
                if (engines.note case final note? when note.isNotEmpty) Text(note, style: quiet),
                if (onSettings case final settings?)
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: ChatPressable(
                      key: const ValueKey('turns-settings'),
                      onPressed: settings,
                      semanticLabel: l.t('turns.settings'),
                      excludeSemantics: true,
                      builder: (context, state) => Container(
                        constraints: const BoxConstraints(minHeight: minTarget),
                        foregroundDecoration: chatFocusRing(t, state.focused, t.radiusControl),
                        child: Align(
                          widthFactor: 1,
                          heightFactor: 1,
                          alignment: AlignmentDirectional.centerStart,
                          child: Text(
                            l.t('turns.settings'),
                            style: t
                                .text(size: t.fontSize * 0.93)
                                .copyWith(
                                  decoration: TextDecoration.underline,
                                  decorationColor: t.fg,
                                ),
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        Text(
          voiceLimitNotes(l, options.limits, headphones: options.bargeIn != VoiceTurnsBargeIn.off),
          style: quiet,
        ),
        if (options.warnAutopilot)
          VoiceAutopilotWarning(
            key: const ValueKey('voice-autopilot-warning'),
            title: l.t('turns.autopilotWarning'),
            note: l.t('turns.autopilotWarningNote', {
              'mode': options.approvalModeName ?? l.t('mode.askWrites'),
            }),
          ),
      ],
      actions: (width, {required low}) => VoiceStartActions(
        width: width,
        low: low,
        warned: options.warnAutopilot,
        autofocus: true,
        tone: t.turn,
        onCancel: onCancel,
        onStart: onStart,
      ),
    );
  }
}

/// Nothing here can turn speech into text: what is missing, and the way to get it.
class VoiceTurnsSetupDialog extends StatelessWidget {
  const VoiceTurnsSetupDialog({super.key, required this.onClose, this.onSetUp});
  final VoidCallback onClose;

  /// "Set up recognition": without it there is no such button.
  final VoidCallback? onSetUp;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final em = emOf(context);
    return VoiceDialogCard(
      name: l.t('turns.title'),
      onEscape: onClose,
      words: [
        const _Heading(),
        Text(l.t('turns.needsRecognition'), style: t.text().copyWith(height: 1.45)),
        Text(
          l.t('turns.needsRecognitionHint'),
          style: t.text(size: t.fontSize * 0.93, color: t.muted).copyWith(height: 1.45),
        ),
      ],
      actions: (width, {required low}) => Wrap(
        alignment: WrapAlignment.end,
        spacing: 0.65 * em,
        runSpacing: 0.65 * em,
        children: [
          VoiceWordButton(
            key: const ValueKey('turns-close'),
            label: l.t('close'),
            autofocus: true,
            minHeight: minTarget,
            onPressed: onClose,
          ),
          if (onSetUp case final setUp?)
            VoiceWordButton(
              key: const ValueKey('turns-set-up'),
              label: l.t('turns.setUp'),
              filled: true,
              tone: t.turn,
              weight: FontWeight.w600,
              minHeight: minTarget,
              onPressed: setUp,
            ),
        ],
      ),
    );
  }
}
