// The wave of voice turn by turn (agent-web-react's `TurnsWave.tsx`): a picture only, the state
// is said in words beside it.

import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

import '../../widgets/motion.dart';

/// Whose turn the wave shows: [person] - level bars of the microphone; [answer] - flowing lines
/// while an answer is read; [work] - running dots while the agent works.
enum TurnsWaveKind { person, answer, work }

/// The bars' pitch, and how often one is added.
const _pitch = 7.0;
const _barMs = 100.0;

/// Half the height of a bar in silence.
const _quiet = 2.5;

const _lines = [
  (k: 0.052, v: 5.2, a: 1.0, width: 2.6, alpha: 1.0),
  (k: 0.083, v: 6.6, a: 0.66, width: 1.8, alpha: 0.6),
  (k: 0.031, v: 3.9, a: 0.82, width: 1.6, alpha: 0.35),
];

/// The wave over its whole box. With reduced motion it is still: an even dotted line.
class TurnsWave extends StatefulWidget {
  const TurnsWave({super.key, required this.kind, required this.color, this.levels});
  final TurnsWaveKind kind;
  final Color color;

  /// The microphone's level, frame by frame (the bars): `VoiceTurns.subscribeLevel`.
  final VoidCallback Function(void Function(double level) listener)? levels;

  @override
  State<TurnsWave> createState() => TurnsWaveState();
}

@visibleForTesting
class TurnsWaveState extends State<TurnsWave> with SingleTickerProviderStateMixin {
  late final Ticker _ticker = createTicker(_tick);
  final _frame = ValueNotifier(0);
  VoidCallback? _unsubscribe;

  /// What was heard, newest last; it outlives a change of kind, so the bars do not start empty.
  final heard = <double>[];
  var _loud = 0.0;
  var now = 0.0;
  var _since = 0.0;
  var time = 0.0;
  var _width = 0.0;

  void _listen() => _unsubscribe = widget.levels?.call((level) {
    _loud = math.max(_loud, level);
  });

  @override
  void initState() {
    super.initState();
    _listen();
  }

  @override
  void didUpdateWidget(TurnsWave oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.levels != widget.levels) {
      _unsubscribe?.call();
      _listen();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final still = stillMotion(context);
    if (still && _ticker.isActive) {
      _ticker.stop();
    } else if (!still && !_ticker.isActive) {
      _since = 0;
      _ticker.start();
    }
  }

  void _tick(Duration elapsed) {
    time = elapsed.inMicroseconds / 1000;
    if (widget.kind == TurnsWaveKind.person) {
      if (time - _since >= _barMs) {
        heard.add(now);
        final keep = (_width / _pitch).ceil() + 1;
        if (heard.length > keep) heard.removeRange(0, heard.length - keep);
        _since = time;
        now = 0;
      }
      now = math.max(now, _loud);
      _loud *= 0.8;
    }
    _frame.value++;
  }

  @override
  void dispose() {
    _unsubscribe?.call();
    _ticker.dispose();
    _frame.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: LayoutBuilder(
      builder: (context, box) {
        _width = box.maxWidth;
        return CustomPaint(
          size: Size(box.maxWidth, box.maxHeight),
          painter: _WavePainter(
            this,
            kind: widget.kind,
            color: widget.color,
            still: stillMotion(context),
            frame: _frame,
          ),
        );
      },
    ),
  );
}

class _WavePainter extends CustomPainter {
  _WavePainter(
    this.wave, {
    required this.kind,
    required this.color,
    required this.still,
    required this.frame,
  }) : super(repaint: frame);
  final TurnsWaveState wave;
  final TurnsWaveKind kind;
  final Color color;
  final bool still;
  final ValueListenable<int> frame;

  Color _faded(double alpha) => color.withValues(alpha: color.a * alpha.clamp(0, 1));

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final mid = size.height / 2;
    void dot(double x, double r, double alpha) =>
        canvas.drawCircle(Offset(x, mid), r, Paint()..color = _faded(alpha));
    Paint line(double width, double alpha) => Paint()
      ..color = _faded(alpha)
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = width;
    final t = wave.time / 1000;
    if (still) {
      // An even dotted line: nothing runs.
      for (var x = 4.0; x < w; x += 9) {
        dot(x, 1.8, kind == TurnsWaveKind.work ? 0.45 : 0.85);
      }
      return;
    }
    switch (kind) {
      case TurnsWaveKind.person:
        final shift = math.min(1, (wave.time - wave._since) / _barMs) * _pitch;
        final heard = wave.heard;
        var x = w - 3;
        for (var i = 0; x > 0; x = w - 3 - (i++) * _pitch - shift) {
          final level = i == 0 ? wave.now : (heard.length - i >= 0 ? heard[heard.length - i] : 0.0);
          // A silent bar stays a short bar, never a dot: dots are the agent at work.
          final half = math.max(_quiet, level * (mid - 3));
          // The oldest fade out to the left.
          canvas.drawLine(
            Offset(x, mid - half),
            Offset(x, mid + half),
            line(3, 0.3 + 0.7 * math.min(1, x / (w * 0.55))),
          );
        }
      case TurnsWaveKind.work:
        final centre = ((t * 0.55) % 1) * (w + 120) - 60;
        for (var x = 4.0; x < w; x += 9) {
          final near = math.max(0.0, 1 - (x - centre).abs() / 55);
          dot(x, 1.6 + near * 2.2, 0.3 + near * 0.7);
        }
      case TurnsWaveKind.answer:
        // The voice that reads gives no level: the line's swell is made up.
        final swell = 0.55 + 0.45 * (math.sin(t * 2.3) * 0.7 + math.sin(t * 5.3) * 0.3).abs();
        for (final s in _lines) {
          final path = Path();
          for (var x = 2.0; x <= w - 2; x += 2) {
            final envelope = math.sin(math.pi * x / w);
            final y = mid + math.sin(x * s.k - t * s.v) * envelope * swell * s.a * (mid - 3);
            x == 2 ? path.moveTo(x, y) : path.lineTo(x, y);
          }
          canvas.drawPath(path, line(s.width, s.alpha));
        }
    }
  }

  @override
  bool shouldRepaint(_WavePainter old) =>
      old.kind != kind || old.color != color || old.still != still;
}
