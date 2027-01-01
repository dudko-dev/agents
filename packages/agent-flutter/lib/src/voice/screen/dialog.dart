// Before a conversation (agent-web-react's `VoiceStartDialog.tsx`, `.awr-voicedialog`): how to talk
// and what it costs, its limits, and the autopilot warning. The words scroll where they do not
// fit; the buttons stay in view.

import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../l10n/labels.dart';
import '../../theme/theme.dart';
import '../../widgets/giving_column.dart';
import '../../widgets/motion.dart';
import '../../widgets/parts.dart';
import '../../widgets/settled_press.dart';
import 'options.dart';
import 'parts.dart';

/// What the chat has in scope, carried to what is drawn over it (a route, an overlay).
class VoiceScopes {
  VoiceScopes.of(BuildContext context)
    : theme = AgentChatTheme.of(context),
      labels = AgentLabels.of(context),
      motion = ChatMotionScope.of(context),
      coarse = ChatPointerScope.coarseOf(context),
      direction = Directionality.of(context),
      scaler = MediaQuery.textScalerOf(context),
      still = stillMotion(context);
  final AgentChatTheme theme;
  final AgentLabels labels;
  final AgentMotion motion;
  final bool coarse;
  final TextDirection direction;
  final TextScaler scaler;
  final bool still;

  Widget wrap(Widget child) => Builder(
    builder: (context) => MediaQuery(
      data: MediaQuery.of(context).copyWith(
        textScaler: scaler,
        disableAnimations: still || MediaQuery.disableAnimationsOf(context),
      ),
      child: Directionality(
        textDirection: direction,
        child: AgentChatThemeScope(
          theme: theme,
          child: AgentLabelsScope(
            labels: labels,
            child: ChatMotionScope(
              motion: motion,
              child: ChatPointerScope(
                coarse: coarse,
                child: Material(
                  type: MaterialType.transparency,
                  child: DefaultTextStyle(style: theme.text(), child: child),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/// The dialog before a conversation.
Route<void> voiceStartRoute(
  VoiceScopes scopes, {
  required Listenable changes,
  required ValueGetter<VoiceScreenOptions> options,
  required ValueChanged<VoiceStartChoice> onStart,
  required VoidCallback onCancel,
  void Function(String id)? onWayChange,
}) => voiceDialogRoute(
  scopes,
  changes: changes,
  builder: (context) => VoiceStartDialog(
    options: options(),
    onStart: onStart,
    onCancel: onCancel,
    onWayChange: onWayChange,
  ),
);

/// A voice mode's dialog's route. Closed by its buttons, Escape and the system's "back", never by
/// a tap beside it.
Route<void> voiceDialogRoute(
  VoiceScopes scopes, {
  required Listenable changes,
  required WidgetBuilder builder,
}) {
  final motion = scopes.still ? Duration.zero : scopes.theme.motionBase;
  return RawDialogRoute<void>(
    barrierDismissible: false,
    barrierColor: scopes.theme.scrim,
    transitionDuration: motion,
    // `awr-pop-in`.
    transitionBuilder: (context, animation, _, child) {
      final v = CurvedAnimation(parent: animation, curve: scopes.theme.motionCurve);
      return FadeTransition(
        opacity: v,
        child: ScaleTransition(scale: Tween(begin: 0.98, end: 1.0).animate(v), child: child),
      );
    },
    pageBuilder: (context, _, _) => scopes.wrap(
      ListenableBuilder(listenable: changes, builder: (context, _) => builder(context)),
    ),
  );
}

class VoiceStartDialog extends StatefulWidget {
  const VoiceStartDialog({
    super.key,
    required this.options,
    required this.onStart,
    required this.onCancel,
    this.onWayChange,
  });
  final VoiceScreenOptions options;

  /// Called inside the tap: the microphone is opened from here.
  final ValueChanged<VoiceStartChoice> onStart;
  final VoidCallback onCancel;
  final void Function(String id)? onWayChange;

  @override
  State<VoiceStartDialog> createState() => _VoiceStartDialogState();
}

/// The sentences about the end of a conversation, or of another voice mode. [headphones]: with the
/// note that they help to interrupt.
String voiceLimitNotes(AgentLabels l, VoiceScreenLimits? limits, {bool headphones = true}) {
  final silence = switch (limits?.silenceMinutes) {
    final n? when n > 0 => l.n('voice.afterSilence', n),
    _ => '',
  };
  final time = switch (limits?.maxMinutes) {
    final n? when n > 0 => l.n('voice.afterTime', n),
    _ => '',
  };
  final both = silence.isNotEmpty && time.isNotEmpty;
  final one = '$silence$time';
  return [
    if (both)
      l.t('voice.endsBoth', {'silence': silence, 'time': time})
    else if (one.isNotEmpty)
      l.t('voice.endsOne', {'when': one}),
    if (one.isNotEmpty && limits!.inSettings)
      l.t(both ? 'voice.bothInSettings' : 'voice.oneInSettings'),
    if (headphones) l.t('voice.headphones'),
  ].join(' ');
}

/// The autopilot warning before a start.
class VoiceAutopilotWarning extends StatelessWidget {
  const VoiceAutopilotWarning({super.key, required this.title, required this.note});
  final String title;
  final String note;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final em = emOf(context);
    return Container(
      padding: EdgeInsets.symmetric(vertical: 0.8 * em, horizontal: 0.95 * em),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: tint(t.warn, 0.55)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            title,
            style: t.text(color: t.warn, weight: FontWeight.w700).copyWith(height: 1.45),
          ),
          Text(
            note,
            style: t.text(size: t.fontSize * 0.93, color: t.muted).copyWith(height: 1.45),
          ),
        ],
      ),
    );
  }
}

class _VoiceStartDialogState extends State<VoiceStartDialog> {
  String? _picked;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final em = emOf(context);
    final o = widget.options;
    final ways = o.ways;
    final chosen = o.way ?? _picked ?? ways.firstOrNull?.id;
    final choice = ways.length > 1;
    final quiet = t.text(size: t.fontSize * 0.93, color: t.muted).copyWith(height: 1.45);

    return VoiceDialogCard(
      name: l.t('voice.title'),
      onEscape: widget.onCancel,
      words: [
        Semantics(
          header: true,
          child: WholeWords(
            l.t('voice.title'),
            style: t.text(size: t.fontSize * 1.36, weight: FontWeight.w700).copyWith(height: 1.3),
          ),
        ),
        Text(l.t('voice.lead'), style: t.text().copyWith(height: 1.45)),
        if (ways.isNotEmpty)
          Semantics(
            container: true,
            explicitChildNodes: true,
            label: l.t('voice.ways'),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: 0.65 * em,
              children: [
                for (final (i, way) in ways.indexed)
                  _Way(
                    key: ValueKey('voice-way-${way.id}'),
                    way: way,
                    on: way.id == chosen,
                    choice: choice,
                    autofocus: choice && i == 0,
                    onPick: () {
                      setState(() => _picked = way.id);
                      widget.onWayChange?.call(way.id);
                    },
                  ),
              ],
            ),
          ),
        Text(voiceLimitNotes(l, o.limits), style: quiet),
        if (o.warnAutopilot)
          VoiceAutopilotWarning(
            key: const ValueKey('voice-autopilot-warning'),
            title: l.t('voice.autopilotWarning'),
            note: l.t('voice.autopilotWarningNote', {
              'mode': o.approvalModeName ?? l.t('mode.askWrites'),
            }),
          ),
      ],
      actions: (width, {required low}) => VoiceStartActions(
        width: width,
        low: low,
        warned: o.warnAutopilot,
        autofocus: !choice,
        onCancel: widget.onCancel,
        onStart: (autopilot) => widget.onStart(VoiceStartChoice(way: chosen, autopilot: autopilot)),
      ),
    );
  }
}

/// A dialog before a voice mode (`.awr-voicedialog`): a card whose words scroll where they do not
/// fit, its buttons in view under them.
class VoiceDialogCard extends StatefulWidget {
  const VoiceDialogCard({
    super.key,
    required this.name,
    required this.words,
    required this.actions,
    required this.onEscape,
  });

  /// What the dialog is called.
  final String name;
  final List<Widget> words;

  /// The buttons, for the card's width; [low]: a low window.
  final Widget Function(double width, {required bool low}) actions;
  final VoidCallback onEscape;

  @override
  State<VoiceDialogCard> createState() => _VoiceDialogCardState();
}

class _VoiceDialogCardState extends State<VoiceDialogCard> {
  var _more = false;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final em = emOf(context);
    final media = MediaQuery.of(context);
    // A low window (a phone on its side): less space around the words and in the buttons.
    final low = media.size.height <= 30 * em;
    final pad = low ? 12.0 : (0.05 * media.size.width).clamp(14.0, 22.0);
    final gap = low ? 0.5 * em : em;

    final words = Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: em,
      children: widget.words,
    );

    final radius = BorderRadius.circular(18);
    return CallbackShortcuts(
      bindings: {const SingleActivator(LogicalKeyboardKey.escape): widget.onEscape},
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(12) + EdgeInsets.only(bottom: media.viewInsets.bottom),
          child: Center(
            child: ConstrainedBox(
              constraints: BoxConstraints(maxWidth: 37 * em),
              child: Semantics(
                container: true,
                explicitChildNodes: true,
                scopesRoute: true,
                namesRoute: true,
                label: widget.name,
                child: Container(
                  key: const ValueKey('voice-dialog'),
                  clipBehavior: Clip.antiAlias,
                  decoration: BoxDecoration(
                    // The card's tint over the page: opaque also in a skin whose tints are not.
                    color: Color.alphaBlend(t.cardBg, t.bg.withValues(alpha: 1)),
                    borderRadius: radius,
                    border: Border.all(color: t.border),
                  ),
                  child: LayoutBuilder(
                    builder: (context, box) => SingleChildScrollView(
                      primary: false,
                      padding: EdgeInsets.all(pad),
                      child: GivingColumn(
                        room: math.max(0, box.maxHeight - 2 * pad),
                        gives: 0,
                        gap: gap,
                        least: (low ? 2.5 : 4) * em,
                        children: [
                          _Fading(
                            more: _more,
                            pad: pad,
                            child: ReachableScroll(
                              onMore: (more) {
                                if (mounted && more != _more) setState(() => _more = more);
                              },
                              child: words,
                            ),
                          ),
                          widget.actions(box.maxWidth, low: low),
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
  }
}

/// Cancel, "Start without autopilot" where the person is warned of it, and Start.
class VoiceStartActions extends StatelessWidget {
  const VoiceStartActions({
    super.key,
    required this.width,
    required this.low,
    required this.warned,
    required this.autofocus,
    required this.onCancel,
    required this.onStart,
    this.tone,
  });
  final double width;
  final bool low;
  final bool warned;

  /// Cancel takes the focus.
  final bool autofocus;
  final VoidCallback onCancel;

  /// With autopilot or without.
  final ValueChanged<bool> onStart;

  /// The colour of the Start button (default: the accent).
  final Color? tone;

  @override
  Widget build(BuildContext context) {
    final l = AgentLabels.of(context);
    final em = emOf(context);
    final narrow = width <= 30 * em;
    final single = width <= 16 * em;
    final gap = (low ? 0.35 : 0.65) * em;
    Widget button(
      String key,
      String word,
      VoidCallback onPressed, {
      bool filled = false,
      bool autofocus = false,
    }) => VoiceWordButton(
      key: ValueKey(key),
      label: word,
      filled: filled,
      tone: tone,
      autofocus: autofocus,
      weight: filled ? FontWeight.w600 : null,
      minHeight: narrow || ChatPointerScope.coarseOf(context) ? minTarget : 40,
      padding: low
          ? EdgeInsets.symmetric(vertical: 0.2 * em, horizontal: 0.6 * em)
          : EdgeInsets.symmetric(vertical: 4, horizontal: (single ? 0.4 : 1.15) * em),
      onPressed: onPressed,
    );
    final cancel = button('voice-cancel', l.t('cancel'), onCancel, autofocus: autofocus);
    final asking = warned
        ? SettledPress(
            child: button('voice-begin-asking', l.t('voice.beginAsking'), () => onStart(false)),
          )
        : null;
    // A button that starts takes no press at first: the dialog opens under the finger that
    // asked for it, and nothing said here may be accepted by a double tap.
    final begin = SettledPress(
      child: button(
        'voice-begin',
        l.t('voice.begin'),
        // On only when the person was told so just above.
        () => onStart(warned),
        filled: true,
      ),
    );
    if (!narrow) {
      return Wrap(
        alignment: WrapAlignment.end,
        spacing: gap,
        runSpacing: gap,
        children: [cancel, ?asking, begin],
      );
    }
    if (single) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: gap,
        children: [cancel, ?asking, begin],
      );
    }
    // Two in a row, equally wide and high; of three, the one that starts has a row of its own.
    Widget pair(Widget a, Widget b) => IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: gap,
        children: [
          Expanded(child: a),
          Expanded(child: b),
        ],
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: gap,
      children: asking == null ? [pair(cancel, begin)] : [pair(cancel, asking), begin],
    );
  }
}

/// There is more to read: the words fade out at a line over the buttons.
class _Fading extends StatelessWidget {
  const _Fading({required this.more, required this.pad, required this.child});
  final bool more;
  final double pad;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final fill = Color.alphaBlend(t.cardBg, t.bg.withValues(alpha: 1));
    return Stack(
      clipBehavior: Clip.none,
      children: [
        child,
        if (more)
          Positioned(
            left: -pad,
            right: -pad,
            bottom: 0,
            height: 2.5 * emOf(context),
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  border: Border(bottom: BorderSide(color: t.border)),
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [fill.withValues(alpha: 0), fill],
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

/// A way to talk (`.awr-voiceway`): a radio where there is a choice, else what it is.
class _Way extends StatefulWidget {
  const _Way({
    super.key,
    required this.way,
    required this.on,
    required this.choice,
    required this.autofocus,
    required this.onPick,
  });
  final VoiceScreenWay way;
  final bool on;
  final bool choice;
  final bool autofocus;
  final VoidCallback onPick;

  @override
  State<_Way> createState() => _WayState();
}

class _WayState extends State<_Way> {
  var _focused = false;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final em = emOf(context);
    final way = widget.way;
    final card = Container(
      constraints: const BoxConstraints(minHeight: minTarget),
      padding: EdgeInsets.symmetric(vertical: 0.85 * em, horizontal: 0.95 * em),
      foregroundDecoration: chatFocusRing(t, _focused, 12),
      decoration: BoxDecoration(
        color: widget.on ? tint(t.accent, 0.09) : null,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: widget.on ? t.accent : t.border),
      ),
      child: Row(
        children: [
          if (widget.choice) ...[
            Container(
              width: 18,
              height: 18,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                border: Border.all(color: widget.on ? t.accent : t.muted, width: widget.on ? 5 : 2),
              ),
            ),
            SizedBox(width: 0.8 * em),
          ],
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: 0.15 * em,
              children: [
                Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  spacing: 0.75 * em,
                  children: [
                    Text(way.title, style: t.text(weight: FontWeight.w600).copyWith(height: 1.45)),
                    if (way.price case final price?)
                      Text(
                        price,
                        style: t.text().copyWith(
                          height: 1.45,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                  ],
                ),
                if (way.note case final note?)
                  Text(
                    note,
                    style: t.text(size: t.fontSize * 0.93, color: t.muted).copyWith(height: 1.45),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
    if (!widget.choice) return MergeSemantics(child: card);
    return MergeSemantics(
      child: Semantics(
        inMutuallyExclusiveGroup: true,
        checked: widget.on,
        onTap: widget.onPick,
        child: FocusableActionDetector(
          autofocus: widget.autofocus,
          mouseCursor: SystemMouseCursors.click,
          onShowFocusHighlight: (v) => setState(() => _focused = v),
          actions: {
            ActivateIntent: CallbackAction<ActivateIntent>(onInvoke: (_) => widget.onPick()),
            ButtonActivateIntent: CallbackAction<ButtonActivateIntent>(
              onInvoke: (_) => widget.onPick(),
            ),
          },
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            excludeFromSemantics: true,
            onTap: widget.onPick,
            child: card,
          ),
        ),
      ),
    );
  }
}
