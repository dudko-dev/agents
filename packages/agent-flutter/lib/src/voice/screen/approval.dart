// A request for approval in a conversation (agent-web-react's `VoiceApproval.tsx`, `.awr-voiceask`).

import 'package:material_ui/material_ui.dart';

import '../../l10n/labels.dart';
import '../../theme/theme.dart';
import '../../widgets/direction.dart';
import '../../widgets/icons.dart';
import '../../widgets/motion.dart';
import '../../widgets/settled_press.dart';
import '../session/approvals.dart';
import '../session/view.dart';
import 'parts.dart';

/// What is quoted in the "Say ..." line, in the quotes of each language.
final _quoted = RegExp('(«[^«»]*»|„[^„“”]*[“”]|“[^“”]*”|‘[^‘’]*’|”[^”]*”)');

/// What is asked, what to say, and both buttons. In less room than it needs the words scroll and
/// the buttons stay; in hardly any, all of it scrolls.
class VoiceApprovalCard extends StatelessWidget {
  VoiceApprovalCard({
    required this.approval,
    required this.onAnswer,
    this.low = false,
    this.spoken = true,
  })
    // A tap begun on one request never answers the next.
    : super(key: ValueKey('voice-ask-${approval.id}'));
  final VoiceViewApproval approval;

  /// The person's own tap. What was said is decided by the session, never here.
  final void Function(String id, VoiceApprovalDecision decision) onAnswer;

  /// A low screen: less around the words.
  final bool low;

  /// False where the request is not being asked aloud (a task's row): no line says what to say.
  final bool spoken;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final em = emOf(context);
    final auto = approval.auto;
    final title = approval.title ?? l.t('voice.allowTitle');
    final quiet = t.text(size: t.fontSize * 0.93, color: t.muted);
    final gap = low ? 6.0 : 0.75 * em;

    final detail = approval.detail;
    final about = ConstrainedBox(
      constraints: BoxConstraints(maxHeight: (low ? 4 : 8) * em),
      child: detail == null
          ? ReachableScroll(
              child: Text(
                approval.question,
                textDirection: directionOf(approval.question),
                style: t.text(),
              ),
            )
          : Container(
              decoration: BoxDecoration(
                color: t.bg,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: t.border),
              ),
              child: ReachableScroll(
                padding: EdgeInsets.symmetric(vertical: 0.6 * em, horizontal: 0.75 * em),
                child: Text(
                  detail,
                  textDirection: directionOf(detail),
                  style: t.text(size: t.fontSize * 0.93, mono: true),
                ),
              ),
            ),
    );
    final say = auto?.line ?? voiceApprovalSayText(approval, l);
    final spans = <TextSpan>[];
    var at = 0;
    if (auto == null) {
      for (final m in _quoted.allMatches(say)) {
        spans
          ..add(TextSpan(text: say.substring(at, m.start)))
          ..add(
            TextSpan(
              text: m[0],
              style: TextStyle(color: t.fg, fontWeight: FontWeight.w700),
            ),
          );
        at = m.end;
      }
    }
    spans.add(TextSpan(text: say.substring(at)));

    final words = Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            AwrIcon(AwrIcons.shield, size: 18, color: t.accent),
            SizedBox(width: 0.55 * em),
            Expanded(
              child: Text(
                title,
                textDirection: directionOf(title),
                style: t.text(size: t.fontSize * 1.07, weight: FontWeight.w600),
              ),
            ),
          ],
        ),
        SizedBox(height: gap),
        if ((approval.task ?? '').isNotEmpty) ...[
          Text(
            // (Apart from the words around it, whatever its own direction.)
            l.t('voice.taskOf', {'title': '\u2068${approval.task}\u2069'}),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: quiet,
          ),
          SizedBox(height: gap),
        ],
        about,
        if (spoken) ...[SizedBox(height: gap), Text.rich(TextSpan(children: spans), style: quiet)],
      ],
    );
    final actions = Wrap(
      spacing: 0.65 * em,
      runSpacing: 0.65 * em,
      children: [
        // What runs by itself can only be stopped here.
        if (auto == null)
          // The next request's card takes this one's place at once: a second tap allows nothing.
          SettledPress(
            child: VoiceWordButton(
              key: const ValueKey('voice-allow'),
              label: l.t('voice.allow'),
              filled: true,
              onPressed: () => onAnswer(approval.id, VoiceApprovalDecision.allow),
            ),
          ),
        VoiceWordButton(
          key: const ValueKey('voice-deny'),
          label: auto?.stop ?? l.t('deny'),
          onPressed: () => onAnswer(approval.id, VoiceApprovalDecision.deny),
        ),
      ],
    );
    final top = low ? 10.0 : em;
    final under = low ? 10.0 : em;
    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: title,
      child: ChatRiseIn(
        enabled: !stillMotion(context),
        child: Container(
          clipBehavior: Clip.antiAlias,
          decoration: BoxDecoration(
            color: Color.lerp(t.bg, t.accent, 0.08),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: Color.lerp(t.border, t.accent, 0.5)!),
          ),
          child: LayoutBuilder(
            builder: (context, box) {
              final sides = EdgeInsets.symmetric(horizontal: em);
              // Room for the buttons and a line or two of the words.
              if (box.maxHeight < 60 + 5 * em) {
                return ReachableScroll(
                  padding: sides + EdgeInsets.only(top: top, bottom: under),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      words,
                      SizedBox(height: gap),
                      actions,
                    ],
                  ),
                );
              }
              return Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Flexible(
                    child: ReachableScroll(
                      padding: sides + EdgeInsets.only(top: top, bottom: low ? 4 : gap),
                      child: words,
                    ),
                  ),
                  Padding(
                    padding: sides + EdgeInsets.only(bottom: under),
                    child: actions,
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}
