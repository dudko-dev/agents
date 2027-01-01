// The small parts the bar and the screen of a voice conversation share (agent-web-react's
// `voice/controls.tsx`, `Reserved.tsx`, `icons.tsx`), drawn to agent-web-ui's stylesheet.

import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:material_ui/material_ui.dart';

import '../../l10n/labels.dart';
import '../../theme/theme.dart';
import '../../widgets/icons.dart';
import '../../widgets/parts.dart';
import '../../widgets/settled_press.dart';
import '../session/session.dart';
import '../session/view.dart';
import 'orb.dart';

/// The voice views' own icons (the rest are the chat's).
abstract final class VoiceIcons {
  static const headphones = AwrIconData([
    'M4 14v-2a8 8 0 0 1 16 0v2',
    'M4.8 14h.9a1.8 1.8 0 0 1 1.8 1.8v2.9a1.8 1.8 0 0 1 -1.8 1.8h-.9a1.8 1.8 0 0 1 -1.8 -1.8v-2.9'
        'a1.8 1.8 0 0 1 1.8 -1.8Z',
    'M18.3 14h.9a1.8 1.8 0 0 1 1.8 1.8v2.9a1.8 1.8 0 0 1 -1.8 1.8h-.9a1.8 1.8 0 0 1 -1.8 -1.8v-2.9'
        'a1.8 1.8 0 0 1 1.8 -1.8Z',
  ]);
  static const keyboard = AwrIconData([
    'M5 6h14a2.5 2.5 0 0 1 2.5 2.5v7a2.5 2.5 0 0 1 -2.5 2.5h-14a2.5 2.5 0 0 1 -2.5 -2.5v-7'
        'a2.5 2.5 0 0 1 2.5 -2.5Z',
    'M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8',
  ]);
  static const micOff = AwrIconData([
    'M9 9v2a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.9-.8',
    'M5 11a7 7 0 0 0 11.6 5.3M19 11a7 7 0 0 1-.4 2.3M12 18v3M3 3l18 18',
  ]);
}

/// What the bar and the screen do.
@immutable
class VoiceActions {
  const VoiceActions({
    required this.onEnd,
    required this.onRetry,
    required this.onDismiss,
    this.onMute,
    this.onSendOverheard,
  });
  final VoidCallback onEnd;
  final VoidCallback onRetry;
  final VoidCallback onDismiss;
  final VoidCallback? onMute;
  final void Function(String id)? onSendOverheard;
}

/// The size of the chat's text here, in px (the stylesheet's `em`).
double emOf(BuildContext context) =>
    MediaQuery.textScalerOf(context).scale(AgentChatTheme.of(context).fontSize);

/// `color-mix(in srgb, color p%, transparent)`.
Color tint(Color color, double p) => color.withValues(alpha: color.a * p);

/// Whether the microphone is open and listening to the person.
bool micOpen(VoiceViewState s) => s.microphone == VoiceMicrophone.on && !s.muted;

VoiceOrbMode orbModeOf(VoiceViewState s) {
  final phase = voicePhaseOf(s);
  return switch (phase) {
    VoicePhase.error => VoiceOrbMode.error,
    VoicePhase.thinking => VoiceOrbMode.thinking,
    VoicePhase.speaking => VoiceOrbMode.speaking,
    VoicePhase.closing when s.status == VoiceSessionStatus.speaking => VoiceOrbMode.speaking,
    VoicePhase.waiting => VoiceOrbMode.listening,
    VoicePhase.listening when !s.muted => VoiceOrbMode.listening,
    _ => VoiceOrbMode.idle,
  };
}

/// [child] in the room the longest of [words] takes, so that nothing beside it moves when the
/// words change (`.awr-voicereserve`). The others are measured, never drawn or read out.
class RoomForWords extends SingleChildRenderObjectWidget {
  const RoomForWords({
    super.key,
    required this.words,
    required this.style,
    this.center = false,
    required super.child,
  });
  final List<String> words;
  final TextStyle style;
  final bool center;

  _RenderRoom _set(BuildContext context, _RenderRoom r) => r
    ..words = words
    ..style = DefaultTextStyle.of(context).style.merge(style)
    ..scaler = MediaQuery.textScalerOf(context)
    ..direction = Directionality.of(context)
    ..center = center
    ..markNeedsLayout();

  @override
  RenderObject createRenderObject(BuildContext context) => _set(context, _RenderRoom());

  @override
  void updateRenderObject(BuildContext context, RenderObject renderObject) =>
      _set(context, renderObject as _RenderRoom);
}

class _RenderRoom extends RenderShiftedBox {
  _RenderRoom() : super(null);
  var words = const <String>[];
  var style = const TextStyle();
  TextScaler scaler = TextScaler.noScaling;
  var direction = TextDirection.ltr;
  var center = false;

  Size _room(double maxWidth) {
    var out = Size.zero;
    final painter = TextPainter(textDirection: direction, textScaler: scaler);
    for (final word in words) {
      painter
        ..text = TextSpan(text: word, style: style)
        ..layout(maxWidth: maxWidth);
      out = Size(math.max(out.width, painter.width), math.max(out.height, painter.height));
    }
    painter.dispose();
    return out;
  }

  Size _size(BoxConstraints c, Size child) {
    final room = _room(c.maxWidth);
    return c.constrain(
      Size(math.max(room.width, child.width), math.max(room.height, child.height)),
    );
  }

  @override
  void performLayout() {
    child!.layout(constraints.loosen(), parentUsesSize: true);
    size = _size(constraints, child!.size);
    final free = size.width - child!.size.width;
    (child!.parentData! as BoxParentData).offset = Offset(
      center
          ? free / 2
          : direction == TextDirection.rtl
          ? free
          : 0,
      0,
    );
  }

  @override
  Size computeDryLayout(BoxConstraints constraints) =>
      _size(constraints, child!.getDryLayout(constraints.loosen()));
}

/// Words that stay whole: where the longest of them is wider than the room, all are smaller.
class WholeWords extends StatelessWidget {
  const WholeWords(this.text, {super.key, required this.style, this.align = TextAlign.start});
  final String text;
  final TextStyle style;
  final TextAlign align;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final whole = DefaultTextStyle.of(context).style.merge(style);
      final painter = TextPainter(
        text: TextSpan(text: text, style: whole),
        textDirection: Directionality.of(context),
        textScaler: MediaQuery.textScalerOf(context),
      )..layout();
      // One unbreakable word of the platform's own is never this long: a floor, not a rule.
      final part = painter.minIntrinsicWidth <= box.maxWidth
          ? 1.0
          : math.max(0.5, (box.maxWidth - 1) / painter.minIntrinsicWidth);
      painter.dispose();
      return Text(
        text,
        textAlign: align,
        style: style.copyWith(
          fontSize: style.fontSize! * part,
          letterSpacing: (whole.letterSpacing ?? 0) * part,
        ),
      );
    },
  );
}

/// A part that scrolls in the room it gets, and is reached by the keyboard when there is something
/// to scroll (the arrows scroll it then).
class ReachableScroll extends StatefulWidget {
  const ReachableScroll({
    super.key,
    required this.child,
    this.newest,
    this.toEnd,
    this.onMore,
    this.padding,
  });
  final Widget child;
  final EdgeInsetsGeometry? padding;

  /// Given, the end is what shows (the newest words), again whenever this changes.
  final Object? newest;

  /// When this changes, the end comes into view; the start is what shows otherwise.
  final Object? toEnd;

  /// Whether there is more under what shows.
  final ValueChanged<bool>? onMore;

  @override
  State<ReachableScroll> createState() => _ReachableScrollState();
}

class _ReachableScrollState extends State<ReachableScroll> {
  final _scroll = ScrollController();
  final _focus = FocusNode(debugLabel: 'voice scroll');
  var _scrolls = false;
  var _focused = false;

  @override
  void initState() {
    super.initState();
    if (widget.toEnd != null) _end();
  }

  @override
  void didUpdateWidget(ReachableScroll old) {
    super.didUpdateWidget(old);
    if (widget.newest != old.newest && widget.newest != null) _go(() => 0);
    if (widget.toEnd != old.toEnd && widget.toEnd != null) _end();
  }

  void _end() => _go(() => _scroll.position.maxScrollExtent);

  void _go(double Function() to) => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (mounted && _scroll.hasClients) _scroll.jumpTo(to());
  });

  bool _metrics(ScrollMetrics m) {
    final scrolls = m.maxScrollExtent > 1;
    if (scrolls != _scrolls && mounted) setState(() => _scrolls = scrolls);
    widget.onMore?.call(m.extentAfter > 1);
    return false;
  }

  @override
  void dispose() {
    _scroll.dispose();
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Container(
    foregroundDecoration: chatFocusRing(AgentChatTheme.of(context), _focused, 2),
    child: NotificationListener<ScrollMetricsNotification>(
      onNotification: (n) => n.depth == 0 && _metrics(n.metrics),
      child: NotificationListener<ScrollUpdateNotification>(
        onNotification: (n) => n.depth == 0 && _metrics(n.metrics),
        child: SingleChildScrollView(
          controller: _scroll,
          primary: false,
          reverse: widget.newest != null,
          padding: widget.padding,
          child: FocusableActionDetector(
            enabled: _scrolls,
            focusNode: _focus,
            onShowFocusHighlight: (v) => setState(() => _focused = v),
            child: widget.child,
          ),
        ),
      ),
    ),
  );
}

/// A button in words that wrap (`.awr-btn` with `overflow-wrap: anywhere`).
class VoiceWordButton extends StatelessWidget {
  const VoiceWordButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.filled = false,
    this.danger = false,
    this.minHeight,
    this.padding = const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
    this.radius,
    this.color,
    this.tone,
    this.weight,
    this.autofocus = false,
  });
  final String label;
  final VoidCallback onPressed;
  final bool filled;
  final bool danger;

  /// Default: 36, 44 under a finger.
  final double? minHeight;
  final EdgeInsetsGeometry padding;
  final double? radius;

  /// The box's fill (default: the chat's background).
  final Color? color;

  /// The fill of a [filled] button, its words in the background's colour (default: the accent).
  final Color? tone;
  final FontWeight? weight;
  final bool autofocus;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final corner = radius ?? t.radiusControl;
    final words = filled
        ? (tone == null ? t.accentFg : t.bg)
        : danger
        ? t.danger
        : t.fg;
    return ChatPressable(
      onPressed: onPressed,
      autofocus: autofocus,
      builder: (context, state) => Container(
        constraints: BoxConstraints(
          minWidth: 44,
          minHeight: minHeight ?? (ChatPointerScope.coarseOf(context) ? minTarget : 36),
        ),
        foregroundDecoration: chatFocusRing(t, state.focused, corner),
        decoration: BoxDecoration(
          color: filled ? (tone ?? t.accentFill) : (color ?? t.bg),
          borderRadius: BorderRadius.circular(corner),
          border: Border.all(
            color: filled
                ? (tone ?? t.accentFill)
                : danger
                ? t.danger
                : t.border,
          ),
        ),
        padding: padding,
        child: Center(
          widthFactor: 1,
          heightFactor: 1,
          child: Text(
            label,
            textAlign: TextAlign.center,
            style: t.text(color: words, weight: weight).copyWith(height: 1.3),
          ),
        ),
      ),
    );
  }
}

/// A round control with its icon (`.awr-voicectl__circle`).
class VoiceCircle extends StatelessWidget {
  const VoiceCircle({
    super.key,
    required this.icon,
    required this.size,
    required this.iconSize,
    this.lit = false,
    this.busy = false,
    this.end = false,
    this.focused = false,
  });
  final AwrIconData icon;
  final double size;
  final double iconSize;

  /// In the accent: the microphone is open.
  final bool lit;
  final bool busy;

  /// The end of the conversation, in the danger colour.
  final bool end;
  final bool focused;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final endFill = AgentChatTheme.readableFill(t.danger, t.dangerFg);
    return Opacity(
      opacity: busy ? 0.6 : 1,
      child: Container(
        width: size,
        height: size,
        alignment: Alignment.center,
        foregroundDecoration: chatFocusRing(t, focused, size / 2),
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: end
              ? endFill
              : lit
              ? tint(t.accent, 0.14)
              : t.subtle,
          border: Border.all(
            color: end
                ? endFill
                : lit
                ? t.accent
                : t.border,
          ),
        ),
        child: AwrIcon(
          icon,
          size: iconSize,
          color: end
              ? t.dangerFg
              : lit
              ? t.accent
              : t.fg,
        ),
      ),
    );
  }
}

/// A control of the screen: the circle and its word under it (`.awr-voicectl`).
class VoiceControl extends StatelessWidget {
  const VoiceControl({
    super.key,
    required this.name,
    required this.circle,
    this.word,
    this.gap = 6,
    this.onPressed,
    this.toggled,
  });

  /// What a screen reader calls it.
  final String name;
  final Widget Function(bool focused) circle;

  /// The word under it; null: the circle alone.
  final String? word;
  final double gap;

  /// Null: an indicator, no button.
  final VoidCallback? onPressed;
  final bool? toggled;

  Widget _face(BuildContext context, bool focused) {
    final t = AgentChatTheme.of(context);
    if (word == null) return circle(focused);
    return ConstrainedBox(
      constraints: BoxConstraints(minWidth: 64, maxWidth: math.max(64, 10 * emOf(context))),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          circle(focused),
          SizedBox(height: gap),
          Text(
            word!,
            textAlign: TextAlign.center,
            style: t.text(size: t.fontSize * 0.86, color: t.muted).copyWith(height: 1.2),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => onPressed == null
      ? Semantics(
          container: true,
          image: true,
          label: name,
          child: ExcludeSemantics(child: _face(context, false)),
        )
      : ChatPressable(
          onPressed: onPressed,
          tooltip: name,
          semanticLabel: name,
          excludeSemantics: true,
          toggled: toggled,
          builder: (context, state) => _face(context, state.focused),
        );
}

/// The microphone: lit while it is open - never dark while `microphone` is not `off`, unless the
/// person muted it. A button when the host can mute, else an indicator.
class VoiceMic extends StatelessWidget {
  const VoiceMic({
    super.key,
    required this.state,
    required this.onMute,
    required this.size,
    required this.iconSize,
    this.word = false,
    this.gap = 6,
  });
  final VoiceViewState state;
  final VoidCallback? onMute;
  final double size;
  final double iconSize;
  final bool word;
  final double gap;

  @override
  Widget build(BuildContext context) {
    final l = AgentLabels.of(context);
    final off = state.muted || state.microphone == VoiceMicrophone.off;
    final button = onMute != null && state.microphone == VoiceMicrophone.on;
    return VoiceControl(
      name: l.t(off && !button ? 'voice.muted' : 'microphone'),
      word: word ? l.t('microphone') : null,
      gap: gap,
      onPressed: button ? onMute : null,
      toggled: button ? !state.muted : null,
      circle: (focused) => VoiceCircle(
        icon: off ? VoiceIcons.micOff : AwrIcons.mic,
        size: size,
        iconSize: iconSize,
        lit: micOpen(state),
        busy: state.microphone == VoiceMicrophone.opening,
        focused: focused,
      ),
    );
  }
}

/// What it heard and did not take as said to it: one quiet line, with a way to send it.
class VoiceOverheard extends StatelessWidget {
  const VoiceOverheard({
    super.key,
    required this.words,
    required this.onSend,
    this.lines = 2,
    this.spread = false,
  });
  final ({String id, String text}) words;
  final void Function(String id)? onSend;
  final int lines;

  /// The words at the start, the button at the end (the bar).
  final bool spread;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final text = Text(
      // Isolated: the words may read the other way than the label.
      l.t('voice.notSent', {'words': '\u2068${words.text}\u2069'}),
      maxLines: lines,
      overflow: TextOverflow.ellipsis,
      style: t.text(size: t.fontSize * 0.93, color: t.muted).copyWith(height: 1.4),
    );
    return Row(
      mainAxisSize: spread ? MainAxisSize.max : MainAxisSize.min,
      mainAxisAlignment: spread ? MainAxisAlignment.spaceBetween : MainAxisAlignment.center,
      children: [
        Flexible(flex: 3, child: text),
        if (onSend case final send?) ...[
          const SizedBox(width: 8),
          Flexible(
            flex: 2,
            // Another line under the finger is another button, and it appears by itself: a
            // press at once sends nothing.
            child: SettledPress(
              key: ValueKey('voice-held-${words.id}'),
              child: VoiceWordButton(
                key: ValueKey('voice-send-${words.id}'),
                label: l.t('send'),
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                minHeight: ChatPointerScope.coarseOf(context) ? minTarget : 30,
                onPressed: () => send(words.id),
              ),
            ),
          ),
        ],
      ],
    );
  }
}
