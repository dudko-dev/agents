// The conversation in the chat's header (agent-web-react's `VoiceHeader.tsx`, `VoiceButton.tsx`):
// the way in, then the indicator with its time and "Autopilot".

import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../../l10n/labels.dart';
import '../../theme/theme.dart';
import '../../widgets/icons.dart';
import '../../widgets/parts.dart';
import '../session/view.dart';
import 'parts.dart';

/// The header's text (`.awr-voicehead`: 0.93em), its line 1.2.
TextStyle _style(AgentChatTheme t, Color color, [FontWeight? weight]) =>
    t.text(size: t.fontSize * 0.93, color: color, weight: weight).copyWith(height: 1.2);

double _pill(BuildContext context) => 2.3 * 0.93 * emOf(context);

BoxDecoration _box(AgentChatTheme t, {Color? under, Color? tone}) {
  final color = tone ?? t.accent;
  return BoxDecoration(
    color: under == null
        ? tint(color, 0.12)
        : Color.alphaBlend(tint(color, 0.12), under.withValues(alpha: 1)),
    borderRadius: BorderRadius.circular(999),
    border: Border.all(color: color),
  );
}

/// The header's way into a conversation by voice.
class VoiceEntry extends StatelessWidget {
  const VoiceEntry({super.key, required this.onPressed, required this.focusNode});
  final VoidCallback? onPressed;
  final FocusNode focusNode;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final name = AgentLabels.of(context).t('voice.title');
    final size = ChatPointerScope.coarseOf(context) ? minTarget : 30.0;
    return ChatPressable(
      onPressed: onPressed,
      focusNode: focusNode,
      tooltip: name,
      semanticLabel: name,
      excludeSemantics: true,
      builder: (context, state) => Opacity(
        opacity: onPressed == null ? 0.45 : 1,
        child: Container(
          width: size,
          height: size,
          alignment: Alignment.center,
          foregroundDecoration: chatFocusRing(t, state.focused, t.radiusControl),
          decoration: BoxDecoration(
            color: state.hovered ? t.subtle : null,
            borderRadius: BorderRadius.circular(t.radiusControl),
          ),
          child: AwrIcon(VoiceIcons.headphones, size: 18, color: t.accent),
        ),
      ),
    );
  }
}

/// The indicator of a running conversation, with its time: shown while the microphone is not off.
class VoiceTimer extends StatelessWidget {
  const VoiceTimer({
    super.key,
    required this.seconds,
    this.compact = false,
    this.onPressed,
    this.action,
    this.over = false,
    this.name,
    this.tone,
  });
  final int seconds;

  /// The mode's name (default: a conversation's).
  final String? name;

  /// The pill's colour, its words in the text's (default: the accent for both).
  final Color? tone;

  /// The dot and the time alone, inside the header's one pill.
  final bool compact;

  /// A tap, and what it does. Without them it is a plain indicator.
  final VoidCallback? onPressed;
  final String? action;

  /// Drawn over something else: its own background under it.
  final bool over;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final em = 0.93 * emOf(context);
    final style = _style(
      t,
      tone == null ? t.accent : t.fg,
    ).copyWith(fontFeatures: const [FontFeature.tabularFigures()]);
    final face = Container(
      constraints: BoxConstraints(minHeight: compact ? 0 : _pill(context)),
      padding: EdgeInsets.symmetric(horizontal: (compact ? 0.7 : 0.95) * em),
      decoration: compact ? null : _box(t, under: over ? t.bg : null, tone: tone),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        spacing: 0.5 * em,
        children: [
          Container(
            width: 0.55 * em,
            height: 0.55 * em,
            decoration: BoxDecoration(color: tone ?? t.accent, shape: BoxShape.circle),
          ),
          if (!compact) ...[
            Flexible(
              child: Text(
                name ?? l.t('voice.conversation'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: style,
              ),
            ),
            Text('·', style: style),
          ],
          // A place of its own: the header does not move as the time grows.
          RoomForWords(
            words: const ['00:00'],
            style: style,
            center: true,
            child: Text(
              formatVoiceClock(seconds),
              textDirection: TextDirection.ltr,
              maxLines: 1,
              softWrap: false,
              style: style,
            ),
          ),
        ],
      ),
    );
    if (onPressed == null) {
      return Semantics(
        container: true,
        label: name ?? l.t('voice.title'),
        value: formatVoiceClock(seconds),
        child: ExcludeSemantics(child: face),
      );
    }
    final what = l.t('voice.conversation');
    return ChatPressable(
      onPressed: onPressed,
      tooltip: action,
      semanticLabel: action == null ? what : '$what: $action',
      excludeSemantics: true,
      builder: (context, state) => _Target(focused: state.focused, child: face),
    );
  }
}

/// "Autopilot" while a conversation runs actions without questions; a tap switches it off.
class VoiceAutopilotBadge extends StatelessWidget {
  const VoiceAutopilotBadge({super.key, required this.onOff, this.compact = false});
  final VoidCallback? onOff;

  /// The shield alone.
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final em = 0.93 * emOf(context);
    final face = Padding(
      padding: EdgeInsetsDirectional.only(start: compact ? 0.7 * em : 0),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        spacing: 0.35 * em,
        children: [
          AwrIcon(AwrIcons.shield, size: 14, color: t.warn),
          if (!compact)
            Text(l.t('voice.autopilot'), maxLines: 1, softWrap: false, style: _style(t, t.warn)),
        ],
      ),
    );
    if (onOff == null) {
      return Semantics(
        container: true,
        image: true,
        label: l.t('voice.autopilot'),
        child: ExcludeSemantics(child: face),
      );
    }
    final name = l.t('voice.autopilotOff');
    return ChatPressable(
      onPressed: onOff,
      tooltip: name,
      semanticLabel: name,
      excludeSemantics: true,
      builder: (context, state) => _Target(focused: state.focused, child: face),
    );
  }
}

/// A target of 44 px for a finger around a lower face.
class _Target extends StatelessWidget {
  const _Target({required this.focused, required this.child});
  final bool focused;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final least = ChatPointerScope.coarseOf(context) ? minTarget : 30.0;
    return Container(
      constraints: BoxConstraints(minWidth: least, minHeight: math.max(least, _pill(context))),
      foregroundDecoration: chatFocusRing(AgentChatTheme.of(context), focused, 999),
      child: Center(widthFactor: 1, heightFactor: 1, child: child),
    );
  }
}

/// A narrow or low chat: the shield, the dot and the time in one pill.
class VoicePill extends StatelessWidget {
  const VoicePill({super.key, required this.children, this.tone});
  final List<Widget> children;

  /// Its colour (default: the accent).
  final Color? tone;

  @override
  Widget build(BuildContext context) => Stack(
    alignment: Alignment.center,
    children: [
      Positioned.fill(
        child: Center(
          child: Container(
            height: _pill(context),
            decoration: _box(AgentChatTheme.of(context), tone: tone),
          ),
        ),
      ),
      ConstrainedBox(
        constraints: BoxConstraints(minHeight: _pill(context)),
        child: Row(mainAxisSize: MainAxisSize.min, children: children),
      ),
    ],
  );
}
