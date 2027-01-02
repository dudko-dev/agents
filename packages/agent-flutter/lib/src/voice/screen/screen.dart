// The whole conversation on a phone, and on a phone on its side (agent-web-react's
// `VoiceScreen.tsx`, `.awr-voicescreen` of the stylesheet; its container queries are read here from
// the room the screen gets).

import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

import '../../l10n/labels.dart';
import '../../theme/theme.dart';
import '../../widgets/direction.dart';
import '../../widgets/giving_column.dart';
import '../../widgets/icons.dart';
import '../../widgets/motion.dart';
import '../../widgets/settled_press.dart';
import '../session/approvals.dart';
import '../session/view.dart';
import 'approval.dart';
import 'orb.dart';
import 'parts.dart';

class VoiceScreen extends StatefulWidget {
  const VoiceScreen({
    super.key,
    required this.state,
    required this.actions,
    required this.onAnswer,
    required this.onText,
    this.levels,
    this.tasks,
  });
  final VoiceViewState state;
  final VoiceActions actions;
  final void Function(String id, VoiceApprovalDecision decision) onAnswer;
  final VoidCallback onText;
  final ValueListenable<double>? levels;

  /// The list of background tasks (`VoiceTaskList`): in the room under the words; over a request
  /// and, on a phone on its side, a failure it gives way.
  final Widget? tasks;

  @override
  State<VoiceScreen> createState() => _VoiceScreenState();
}

class _VoiceScreenState extends State<VoiceScreen> {
  // The same circle in every layout: it moves on from where it was.
  final _orb = GlobalKey(debugLabel: 'voice orb');

  @override
  Widget build(BuildContext context) {
    final still = stillMotion(context);
    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: AgentLabels.of(context).t('voice.title'),
      // `awr-fade-in`.
      child: TweenAnimationBuilder<double>(
        tween: Tween(begin: still ? 1 : 0, end: 1),
        duration: still ? Duration.zero : ChatMotion.of(context).move,
        curve: AgentChatTheme.of(context).motionCurve,
        builder: (context, v, child) =>
            Opacity(opacity: v.clamp(0, 1), alwaysIncludeSemantics: true, child: child),
        child: LayoutBuilder(
          builder: (context, box) => box.maxWidth <= 0 || box.maxHeight <= 0
              ? const SizedBox.shrink()
              : _screen(context, box.maxWidth, box.maxHeight),
        ),
      ),
    );
  }

  Widget _screen(BuildContext context, double w, double h) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final em = emOf(context);
    final state = widget.state;
    final phase = voicePhaseOf(state);
    final failed = phase == VoicePhase.error;
    final approval = failed || phase == VoicePhase.closing ? null : state.approval;
    final card = approval != null;
    final tasks = card ? null : widget.tasks;
    // Words, a card or a list that take what they need leave the circle less room.
    final tall = card || failed || tasks != null;

    // The stylesheet's container queries: a phone on its side; low; very low.
    final side = w >= 34 * em && h <= 430;
    final low = h <= 430 || h <= 24 * em;
    final tiny = h <= 17 * em;
    final small = tiny || (card && low);

    Widget orb(double size) => VoiceOrbFlight(
      key: _orb,
      tall: tall,
      child: VoiceOrb(
        mode: orbModeOf(state),
        level: state.level,
        levels: widget.levels,
        size: size,
      ),
    );

    // ── the words ──
    final name = voiceAssistantName(state, l);
    Widget head({required bool named, required double size, bool start = false}) => Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: start ? CrossAxisAlignment.start : CrossAxisAlignment.center,
      children: [
        if (named && !failed)
          Tooltip(
            message: name,
            excludeFromSemantics: true,
            child: Text(
              name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: t.text(size: t.fontSize * 0.93, color: t.muted).copyWith(height: 1.3),
            ),
          ),
        WholeWords(
          voiceStatusText(state, l),
          align: start ? TextAlign.start : TextAlign.center,
          style: t.text(size: size, weight: FontWeight.w600).copyWith(height: 1.3),
        ),
      ],
    );
    // `min(1.43em, 8cqw)`: unscaled, as the text scale is applied when the words are drawn.
    final stateSize = math.min(t.fontSize * 1.43, 0.08 * w * t.fontSize / em);
    // A failure says how to put it right where the words stand: it is read whole.
    final why = failed ? voiceHintText(state, l) : '';
    final caption = failed ? _Why(why, start: side) : _caption(t, l, em, name, phase, start: side);
    final overheard = failed || card || phase == VoicePhase.closing ? null : state.overheard;

    /// The room of the words: the caption gives way first, then all of it scrolls.
    Widget copy(double height, {required double gap, required double size, bool start = false}) =>
        SizedBox(
          height: height,
          child: ReachableScroll(
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: start ? height : 0),
              child: Align(
                alignment: start ? AlignmentDirectional.centerStart : Alignment.topCenter,
                heightFactor: start ? null : 1,
                child: GivingColumn(
                  room: height,
                  gives: 1,
                  gap: gap,
                  align: start ? CrossAxisAlignment.start : CrossAxisAlignment.center,
                  children: [
                    head(named: true, size: size, start: start),
                    caption,
                    if (overheard != null)
                      VoiceOverheard(
                        words: overheard,
                        onSend: widget.actions.onSendOverheard,
                        lines: low ? 1 : 2,
                      ),
                  ],
                ),
              ),
            ),
          ),
        );

    // ── the buttons ──
    final wordless = w <= 16 * em || tiny || (side && w <= 46 * em) || (low && !side && card);
    final circle = small ? 44.0 : 56.0;
    final wordGap = side && card ? 2.0 : 6.0;
    Widget control(String word, AwrIconData icon, VoidCallback onPressed, {bool end = false}) =>
        VoiceControl(
          name: word,
          word: wordless ? null : word,
          gap: wordGap,
          onPressed: onPressed,
          circle: (focused) =>
              VoiceCircle(icon: icon, size: circle, iconSize: 24, end: end, focused: focused),
        );
    Widget after(String key, String word, VoidCallback onPressed, {bool filled = false}) =>
        VoiceWordButton(
          key: ValueKey(key),
          label: word,
          filled: filled,
          minHeight: 44,
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 4),
          onPressed: onPressed,
        );
    final buttons = failed
        ? [
            // It appears by itself, perhaps under a finger that meant another button: a press
            // at once opens no microphone.
            SettledPress(
              child: after('voice-retry', l.t('voice.retry'), widget.actions.onRetry, filled: true),
            ),
            after('voice-dismiss', l.t('close'), widget.actions.onDismiss),
          ]
        : [
            VoiceMic(
              state: state,
              onMute: widget.actions.onMute,
              size: circle,
              iconSize: 24,
              word: !wordless,
              gap: wordGap,
            ),
            control(l.t('voice.text'), VoiceIcons.keyboard, widget.onText),
            control(l.t('voice.end'), AwrIcons.x, widget.actions.onEnd, end: true),
          ];

    // ── on its side: the circle, the words (or the card) and the buttons in one row ──
    if (side) {
      final room = math.max(0.0, h - 16);
      final gap = (0.04 * w).clamp(12.0, 36.0);
      final size = card
          ? 64.0
          : failed
          ? (0.16 * h).clamp(64.0, 112.0)
          : math.min(0.38 * h, 0.17 * w).clamp(64.0, 120.0);
      final circleOf = Padding(padding: EdgeInsets.all(size * 0.1), child: orb(size));
      final column = card || failed;
      // A list goes under the row, which moves up for it and, if it must, gets less high.
      final listed = failed ? null : tasks;
      // Room for the list's line and two rows, where the height has it.
      final need = math.min(math.max(10 * em, 96.0), 0.45 * h);
      var words = math.min(11.75 * em, room);
      var rowHeight = h;
      var above = 0.0;
      if (listed != null) {
        rowHeight = math.max(size * 1.2, math.min(words, math.max(0.0, room - need)));
        words = math.min(words, rowHeight);
        above = math.max(0.0, math.min((h - rowHeight) / 2, h - rowHeight - need));
      }
      final row = Padding(
        padding: EdgeInsets.symmetric(horizontal: 16, vertical: listed == null ? 8 : 0),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            if (approval != null) ...[
              ConstrainedBox(
                constraints: BoxConstraints(maxWidth: math.min(12 * em, 0.28 * w)),
                child: ReachableScroll(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    spacing: 6,
                    children: [
                      circleOf,
                      head(named: true, size: t.fontSize * 1.14),
                    ],
                  ),
                ),
              ),
              SizedBox(width: gap),
              Flexible(
                child: ConstrainedBox(
                  constraints: BoxConstraints(maxWidth: 26 * em, maxHeight: room),
                  child: VoiceApprovalCard(
                    approval: approval,
                    onAnswer: widget.onAnswer,
                    low: true,
                  ),
                ),
              ),
            ] else ...[
              circleOf,
              SizedBox(width: gap),
              Flexible(
                child: SizedBox(
                  width: 15 * em,
                  child: failed
                      ? ReachableScroll(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            spacing: 0.5 * em,
                            children: [
                              head(named: false, size: t.fontSize * 1.2, start: true),
                              if (why.isNotEmpty) caption,
                            ],
                          ),
                        )
                      : copy(words, gap: 0.5 * em, size: t.fontSize * 1.2, start: true),
                ),
              ),
            ],
            SizedBox(width: gap),
            ConstrainedBox(
              constraints: BoxConstraints(maxWidth: failed ? 0.4 * w : double.infinity),
              child: SingleChildScrollView(
                primary: false,
                child: column
                    ? IntrinsicWidth(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: failed
                              ? CrossAxisAlignment.stretch
                              : CrossAxisAlignment.center,
                          spacing: failed ? 8 : 6,
                          children: buttons,
                        ),
                      )
                    : Row(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        spacing: (0.02 * w).clamp(8.0, 20.0),
                        children: buttons,
                      ),
              ),
            ),
          ],
        ),
      );
      if (listed == null) return row;
      return Padding(
        padding: EdgeInsets.only(top: above),
        child: Column(
          children: [
            SizedBox(height: rowHeight, child: row),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 6, 16, 6),
                child: Align(alignment: Alignment.topCenter, child: listed),
              ),
            ),
          ],
        ),
      );
    }

    // ── upright: the circle, the words, the card, what to do, the buttons ──
    final gap = low ? 8.0 : 14.0;
    final top = low ? 8.0 : 14.0;

    Widget stage(double room) {
      if (approval != null) {
        final size = (0.16 * h).clamp(64.0, 112.0);
        return ReachableScroll(
          // A new request on a screen that scrolls: its buttons come into reach.
          toEnd: approval.id,
          child: GivingColumn(
            room: room,
            gives: 1,
            grows: 0,
            gap: gap,
            least: math.min(7 * em, 0.4 * h),
            children: [
              Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (!low) ...[
                    Padding(
                      padding: EdgeInsets.only(top: size * 0.1, bottom: size * 0.05 + 12),
                      child: orb(size),
                    ),
                  ],
                  head(named: !low, size: tiny ? t.fontSize : stateSize),
                ],
              ),
              VoiceApprovalCard(approval: approval, onAnswer: widget.onAnswer, low: low),
            ],
          ),
        );
      }
      if (failed) {
        final size = (0.16 * h).clamp(64.0, 112.0);
        return ReachableScroll(
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: room),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                if (room > 9 * em)
                  Padding(
                    padding: EdgeInsets.only(top: size * 0.1, bottom: size * 0.05 + 12),
                    child: orb(size),
                  ),
                head(named: false, size: stateSize),
                if (why.isNotEmpty) ...[SizedBox(height: 0.9 * em), caption],
                // After a failure the tasks go on: they stay in view, and the screen scrolls.
                if (tasks != null) ...[const SizedBox(height: 12), tasks],
              ],
            ),
          ),
        );
      }
      if (tasks != null) {
        // A smaller circle at the top and shorter words: all under them is the list's, the same
        // room whatever it holds.
        final size = (0.17 * h).clamp(64.0, 140.0);
        final words = 9.6 * em;
        final height = math.max(room, size * 1.15 + 18 + words + 8 + 7.8 * em);
        return ReachableScroll(
          child: SizedBox(
            height: height,
            child: Column(
              children: [
                Padding(
                  padding: EdgeInsets.only(top: size * 0.1, bottom: size * 0.05 + 18),
                  child: orb(size),
                ),
                copy(words, gap: 0.9 * em, size: stateSize),
                const SizedBox(height: 8),
                Expanded(
                  child: Align(alignment: Alignment.topCenter, child: tasks),
                ),
              ],
            ),
          ),
        );
      }
      final words = (low ? 7.5 : 11.75) * em;
      if (low) {
        // The circle shrinks, then - no room for it beside the words - it is left out.
        final size = ((room - 8 - words) / 1.2).clamp(48.0, 168.0);
        final shown = room > 9 * em;
        final block = shown ? size * 1.2 + 8 : 0.0;
        return Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            if (shown)
              Padding(
                padding: EdgeInsets.only(top: size * 0.1, bottom: size * 0.1 + 8),
                child: orb(size),
              ),
            copy(math.max(0, math.min(words, room - block)), gap: 0.4 * em, size: stateSize),
          ],
        );
      }
      // The smallest circle and its words: under it the screen scrolls.
      final height = math.max(room, 134 + words);
      final size = ((height - 18 - words) / 1.2).clamp(96.0, 168.0);
      return ReachableScroll(
        child: SizedBox(
          height: height,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Padding(
                padding: EdgeInsets.only(top: size * 0.1, bottom: size * 0.05 + 18),
                child: orb(size),
              ),
              copy(words, gap: 0.9 * em, size: stateSize),
            ],
          ),
        ),
      );
    }

    return SingleChildScrollView(
      primary: false,
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, top, 16, 0),
        child: GivingColumn(
          room: math.max(0, h - top),
          gives: 0,
          gap: gap,
          children: [
            LayoutBuilder(
              builder: (context, box) =>
                  SizedBox(height: box.maxHeight, child: stage(box.maxHeight)),
            ),
            if (!low && !card)
              RoomForWords(
                center: true,
                words: [
                  for (final hint in const [
                    'hintOpening',
                    'hintListening',
                    'hintThinking',
                    'hintSpeaking',
                    'hintSpeakingNoVoice',
                    'hintReconnecting',
                  ])
                    l.t('voice.$hint'),
                ],
                style: t.text(size: t.fontSize * 0.93),
                child: Text(
                  failed ? '' : voiceHintText(state, l),
                  textAlign: TextAlign.center,
                  style: t.text(size: t.fontSize * 0.93, color: t.muted),
                ),
              ),
            Padding(
              padding: EdgeInsets.only(top: 4, bottom: low ? 8 : 16),
              child: Wrap(
                alignment: WrapAlignment.center,
                spacing: 20,
                runSpacing: 8,
                children: buttons,
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Whose words they are, on one line: a long name is cut.
  String _speaker(BuildContext context, AgentLabels l, String name, TextStyle style, double width) {
    // Isolated: the name may read the other way than the words.
    String line(String name) => l.t('voice.speakerLine', {'name': '\u2068$name\u2069'});
    final painter = TextPainter(
      textDirection: Directionality.of(context),
      textScaler: MediaQuery.textScalerOf(context),
    );
    bool fits(String name) {
      painter
        ..text = TextSpan(text: line(name), style: DefaultTextStyle.of(context).style.merge(style))
        ..layout();
      return painter.width <= width;
    }

    var letters = name.characters;
    var shown = name;
    while (letters.length > 1 && !fits(shown)) {
      letters = letters.skipLast(1);
      shown = '${letters.toString().trimRight()}…';
    }
    painter.dispose();
    return line(shown);
  }

  /// The newest words are the ones shown.
  Widget _caption(
    AgentChatTheme t,
    AgentLabels l,
    double em,
    String name,
    VoicePhase phase, {
    required bool start,
  }) {
    final caption = voiceCaption(widget.state);
    if (caption.text.isEmpty && caption.interim.isEmpty) return const SizedBox.shrink();
    final theirs = phase == VoicePhase.speaking || phase == VoicePhase.closing;
    final quiet = TextStyle(color: t.muted);
    final size = t.fontSize * 1.21;
    final bold = t.text(size: size, color: t.muted, weight: FontWeight.w600);
    return Semantics(
      container: true,
      label: l.t('voice.title'),
      child: ConstrainedBox(
        // `30ch`.
        constraints: BoxConstraints(maxWidth: 30 * 0.6 * 1.21 * em),
        child: ReachableScroll(
          newest: (caption, widget.state.approval?.id, widget.state.overheard?.id),
          child: LayoutBuilder(
            builder: (context, box) => Text.rich(
              TextSpan(
                children: [
                  if (theirs && caption.text.isNotEmpty)
                    TextSpan(
                      text: '${_speaker(context, l, name, bold, box.maxWidth)} ',
                      style: bold,
                    ),
                  TextSpan(text: caption.text),
                  if (caption.interim.isNotEmpty)
                    TextSpan(text: ' ${caption.interim}', style: quiet),
                ],
              ),
              textAlign: start ? TextAlign.start : TextAlign.center,
              textDirection: directionOf('${caption.text} ${caption.interim}'),
              style: t.text(size: size).copyWith(height: 1.45),
            ),
          ),
        ),
      ),
    );
  }
}

class _Why extends StatelessWidget {
  const _Why(this.text, {required this.start});
  final String text;
  final bool start;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Text(
      text,
      textAlign: start ? TextAlign.start : TextAlign.center,
      style: t.text(color: t.muted).copyWith(height: 1.45),
    );
  }
}
