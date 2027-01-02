// The message box while voice turn by turn is on (agent-web-react's `VoiceTurnsFace.tsx`): whose
// turn it is, the wave, and the person's words or what they may do; paused, a line with
// "Continue" under the box's own text; and what stands in Send's place.

import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../../l10n/labels.dart';
import '../../theme/theme.dart';
import '../../widgets/icons.dart';
import '../../widgets/motion.dart';
import '../../widgets/parts.dart';
import '../../widgets/room.dart';
import '../../widgets/settled_press.dart';
import '../session/turns.dart';
import 'parts.dart';
import 'turns_wave.dart';

/// Whose turn it is, in words.
String voiceTurnsTitle(VoiceTurnsSnapshot snapshot, AgentLabels l) => switch (snapshot.status) {
  VoiceTurnsStatus.opening => l.t('voice.opening'),
  VoiceTurnsStatus.listening => l.t(snapshot.settling ? 'turns.settling' : 'voice.listening'),
  VoiceTurnsStatus.countdown => l.t('turns.sendingIn', {
    'seconds': snapshot.countdown?.secondsLeft ?? 0,
  }),
  VoiceTurnsStatus.working => l.t('turns.working'),
  VoiceTurnsStatus.asking => l.t('voice.sayYesOrNo'),
  VoiceTurnsStatus.reading => l.t(
    (snapshot.reading?.from ?? 0) > 0 ? 'turns.readingOn' : 'turns.reading',
  ),
  VoiceTurnsStatus.paused => l.t('turns.paused'),
  VoiceTurnsStatus.off => '',
};

/// What the person may do now, while there are no words of theirs to show.
String _hint(VoiceTurnsSnapshot snapshot, AgentLabels l) {
  if (snapshot.problem == VoiceTurnsProblem.transcribe) return l.t('turns.problemTranscribe');
  if (snapshot.problem == VoiceTurnsProblem.speech) return l.t('turns.problemSpeech');
  return switch (snapshot.status) {
    VoiceTurnsStatus.opening => l.t('voice.hintOpening'),
    VoiceTurnsStatus.listening => l.t(
      snapshot.settling
          ? 'turns.hintSettling'
          : snapshot.unfinished
          ? 'turns.hintUnfinished'
          : 'turns.hintListening',
    ),
    VoiceTurnsStatus.working => l.t(switch (snapshot.waiting) {
      VoiceTurnsWaiting.question => 'turns.hintQuestion',
      VoiceTurnsWaiting.card => 'turns.hintCard',
      null => 'turns.hintWorking',
    }),
    VoiceTurnsStatus.asking => l.t('turns.hintAsking'),
    VoiceTurnsStatus.reading => l.t(
      (snapshot.reading?.byVoice ?? false) && (snapshot.reading?.from ?? 0) > 0
          ? 'turns.hintResumed'
          : snapshot.bargeInFallback
          ? 'turns.hintReadingFallback'
          : snapshot.bargeInUnavailable != null
          ? 'turns.hintReadingNoVoice'
          // `auto` only stops the reading: what they say then is not taken.
          : snapshot.bargeIn == VoiceTurnsBargeIn.auto
          ? 'turns.hintReadingStop'
          : snapshot.bargeIn != null
          ? 'turns.hintReadingBargeIn'
          : 'turns.hintReading',
    ),
    _ => '',
  };
}

/// The mode's face in the message box. It takes the height it is given; in a low chat a shorter
/// wave and one line under it, in a tiny one no wave.
class VoiceTurnsFace extends StatelessWidget {
  const VoiceTurnsFace({
    super.key,
    required this.snapshot,
    required this.onCancel,
    required this.onResume,
    this.levels,
    this.showWave = true,
  });
  final VoiceTurnsSnapshot snapshot;

  /// The countdown's Cancel.
  final VoidCallback onCancel;

  /// "Continue" of a paused mode.
  final VoidCallback onResume;

  /// The microphone's level, for the bars (`VoiceTurns.subscribeLevel`).
  final VoidCallback Function(void Function(double level) listener)? levels;
  final bool showWave;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final status = snapshot.status;
    if (status == VoiceTurnsStatus.off) return const SizedBox.shrink();
    final low = ChatRoom.lowOf(context);
    final tiny = ChatRoom.tinyOf(context);
    if (status == VoiceTurnsStatus.paused) return _paused(context, t, l, tiny: tiny);
    final working = status == VoiceTurnsStatus.working;
    final reading = status == VoiceTurnsStatus.reading;
    final counting = status == VoiceTurnsStatus.countdown;
    final ink = working ? t.muted : t.fg;
    final words = status == VoiceTurnsStatus.listening || counting ? snapshot.words : '';
    final line = math.max(21.0, MediaQuery.textScalerOf(context).scale(t.fontSize) * 1.5);
    final head = math.max(22.0, line);
    final wave = low ? 22.0 : 52.0;
    final below = line * (low ? 1 : 2);
    Widget cancel() => Text(
      l.t('cancel'),
      maxLines: 1,
      softWrap: false,
      style: t.text().copyWith(decoration: TextDecoration.underline, decorationColor: t.fg),
    );
    final face = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(
          height: head,
          child: LayoutBuilder(
            builder: (context, box) => Row(
              spacing: 8,
              children: [
                AwrIcon(
                  working
                      ? VoiceIcons.micOff
                      : reading
                      ? AwrIcons.speaker
                      : AwrIcons.mic,
                  size: 16,
                  color: reading ? t.turnAnswer : ink,
                ),
                Expanded(
                  child: Text(
                    voiceTurnsTitle(snapshot, l),
                    key: const ValueKey('turns-title'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: t.text(color: ink, weight: FontWeight.w600),
                  ),
                ),
                // In the head, not the toolbar: the toolbar keeps its buttons in every state.
                if (counting)
                  Visibility(
                    visible: false,
                    maintainSize: true,
                    maintainAnimation: true,
                    maintainState: true,
                    child: cancel(),
                  )
                else
                  // Its own width, at the end; never more than half.
                  ConstrainedBox(
                    constraints: BoxConstraints(maxWidth: box.maxWidth / 2),
                    child: Text(
                      l.t('turns.title'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: t.text(size: t.fontSize * 0.86, color: t.muted),
                    ),
                  ),
              ],
            ),
          ),
        ),
        if (!tiny) const SizedBox(height: 4),
        if (showWave && !tiny) ...[
          // (The two give way together where the box is given less.)
          Flexible(
            flex: wave.round(),
            child: SizedBox(
              key: ValueKey('turns-wave-${_kind.name}'),
              height: wave,
              child: TurnsWave(
                kind: _kind,
                levels: levels,
                color: working
                    ? t.muted
                    : reading
                    ? t.turnAnswer
                    : t.turn,
              ),
            ),
          ),
          const SizedBox(height: 4),
        ],
        Expanded(
          flex: below.round(),
          child: LayoutBuilder(
            // (A very low chat at a large text size has room for the head only.)
            builder: (context, box) => box.maxHeight < line / 2
                ? const SizedBox.shrink()
                : Align(
                    alignment: Alignment.topCenter,
                    child: words.isNotEmpty
                        // The latest words stay in view: what does not fit leaves at the top.
                        ? ConstrainedBox(
                            constraints: BoxConstraints(maxHeight: below),
                            child: SingleChildScrollView(
                              reverse: true,
                              primary: false,
                              physics: const NeverScrollableScrollPhysics(),
                              child: SizedBox(
                                width: double.infinity,
                                child: Text(
                                  words,
                                  key: const ValueKey('turns-words'),
                                  style: t.text(),
                                ),
                              ),
                            ),
                          )
                        : Text(
                            _hint(snapshot, l),
                            key: const ValueKey('turns-hint'),
                            maxLines: low ? 1 : 2,
                            overflow: TextOverflow.ellipsis,
                            textAlign: TextAlign.center,
                            style: t.text(size: t.fontSize * 0.93, color: t.muted),
                          ),
                  ),
          ),
        ),
      ],
    );
    return ClipRect(
      child: Stack(
        fit: StackFit.expand,
        children: [
          Padding(padding: const EdgeInsets.fromLTRB(6, 2, 6, 0), child: face),
          // A 44 px target that takes no more height than the line it stands in.
          if (counting)
            PositionedDirectional(
              top: 0,
              end: 2,
              height: minTarget,
              child: ChatPressable(
                key: const ValueKey('turns-cancel'),
                onPressed: onCancel,
                semanticLabel: l.t('cancel'),
                excludeSemantics: true,
                builder: (context, state) => Container(
                  constraints: const BoxConstraints(minWidth: 64),
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  foregroundDecoration: chatFocusRing(t, state.focused, t.radiusControl),
                  alignment: AlignmentDirectional.centerEnd,
                  child: Padding(
                    // Over the words kept for it in the head.
                    padding: EdgeInsets.only(bottom: math.max(0, minTarget - head - 4)),
                    child: cancel(),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }

  TurnsWaveKind get _kind => switch (snapshot.status) {
    VoiceTurnsStatus.working => TurnsWaveKind.work,
    VoiceTurnsStatus.reading => TurnsWaveKind.answer,
    _ => TurnsWaveKind.person,
  };

  Widget _paused(BuildContext context, AgentChatTheme t, AgentLabels l, {required bool tiny}) {
    final style = t.text(size: t.fontSize * 0.86, color: t.muted).copyWith(height: 1.3);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 6),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.end,
        spacing: 10,
        children: [
          if (!tiny)
            Expanded(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    l.t('turns.paused'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: style.copyWith(color: t.fg, fontWeight: FontWeight.w700),
                  ),
                  Text(
                    l.t('turns.pausedHint'),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: style,
                  ),
                ],
              ),
            ),
          VoiceWordButton(
            key: const ValueKey('turns-resume'),
            label: l.t('turns.resume'),
            minHeight: minTarget,
            radius: 999,
            onPressed: onResume,
          ),
        ],
      ),
    );
  }
}

/// What stands in Send's place while voice turn by turn is on: "send now" (ringed by the
/// countdown), "stop reading", or an empty place of the same size. While the agent works the
/// message box's own Stop is there, and paused its own Send.
class VoiceTurnsSlot extends StatelessWidget {
  const VoiceTurnsSlot({
    super.key,
    required this.snapshot,
    required this.onSendNow,
    required this.onStopReading,
  });
  final VoiceTurnsSnapshot snapshot;
  final VoidCallback onSendNow;
  final VoidCallback onStopReading;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final status = snapshot.status;
    final countdown = snapshot.countdown;
    final send =
        status == VoiceTurnsStatus.countdown ||
        (status == VoiceTurnsStatus.listening && snapshot.words.isNotEmpty);
    final coarse = ChatPointerScope.coarseOf(context);
    final size = coarse ? 38.0 : 32.0;
    Widget round(Key key, AwrIconData icon, String label, VoidCallback onPressed, bool stop) =>
        ChatPressable(
          key: key,
          onPressed: onPressed,
          tooltip: label,
          semanticLabel: label,
          excludeSemantics: true,
          builder: (context, state) => Container(
            width: size,
            height: size,
            alignment: Alignment.center,
            foregroundDecoration: state.focused
                ? BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(color: t.focus, width: 2),
                  )
                : const BoxDecoration(),
            decoration: BoxDecoration(shape: BoxShape.circle, color: stop ? t.fg : t.accentFill),
            child: AwrIcon(icon, size: 16, color: stop ? t.bg : t.accentFg),
          ),
        );
    return SizedBox(
      width: 46,
      height: 46,
      child: Stack(
        alignment: Alignment.center,
        children: [
          if (status == VoiceTurnsStatus.countdown && countdown != null)
            IgnorePointer(
              child: _Ring(
                key: const ValueKey('turns-ring'),
                ms: countdown.ms,
                size: coarse ? 46 : 42,
                track: t.border,
                run: t.turn,
              ),
            ),
          if (send)
            // It arrives where Send was: a press under way is not one for it.
            SettledPress(
              key: const ValueKey('turns-send-settle'),
              child: round(
                const ValueKey('turns-send'),
                AwrIcons.send,
                l.t('turns.sendNow'),
                onSendNow,
                false,
              ),
            ),
          if (status == VoiceTurnsStatus.reading)
            round(
              const ValueKey('turns-stop-reading'),
              AwrIcons.stop,
              l.t('readAloudStop'),
              onStopReading,
              true,
            ),
        ],
      ),
    );
  }
}

/// The countdown around the send button: a clock, not a motion - it lasts as long as the
/// countdown and runs evenly. Full and still with reduced motion.
class _Ring extends StatefulWidget {
  const _Ring({
    super.key,
    required this.ms,
    required this.size,
    required this.track,
    required this.run,
  });
  final int ms;
  final double size;
  final Color track;
  final Color run;

  @override
  State<_Ring> createState() => _RingState();
}

class _RingState extends State<_Ring> with SingleTickerProviderStateMixin {
  late final _clock = AnimationController(
    vsync: this,
    duration: Duration(milliseconds: widget.ms),
    animationBehavior: AnimationBehavior.preserve,
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (stillMotion(context)) {
      _clock.value = 0;
    } else if (!_clock.isAnimating && _clock.value == 0) {
      _clock.forward();
    }
  }

  @override
  void dispose() {
    _clock.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => CustomPaint(
    size: Size.square(widget.size),
    painter: _RingPainter(_clock, track: widget.track, run: widget.run),
  );
}

class _RingPainter extends CustomPainter {
  _RingPainter(this.clock, {required this.track, required this.run}) : super(repaint: clock);
  final Animation<double> clock;
  final Color track;
  final Color run;

  @override
  void paint(Canvas canvas, Size size) {
    final box = (Offset.zero & size).deflate(1.5);
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 3;
    canvas.drawOval(box, paint..color = track);
    canvas.drawArc(
      box,
      -math.pi / 2,
      2 * math.pi * (1 - clock.value),
      false,
      paint
        ..color = run
        ..strokeCap = StrokeCap.round,
    );
  }

  @override
  bool shouldRepaint(_RingPainter old) => old.track != track || old.run != run;
}
