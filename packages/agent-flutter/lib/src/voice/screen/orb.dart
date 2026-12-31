// The circle of the voice screen and the wave of its bar (agent-web-react's `VoiceOrb.tsx`,
// `.awr-voiceorb` / `.awr-voicewave` of the stylesheet): pictures only, the state is said in words
// beside them. The microphone's level moves them; where nothing may move, it shows as light and dark.

import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

import '../../theme/theme.dart';
import '../../widgets/icons.dart';
import '../../widgets/motion.dart';

enum VoiceOrbMode { listening, thinking, speaking, idle, error }

/// The colour of what is going on.
Color voiceModeColor(AgentChatTheme t, VoiceOrbMode mode) => switch (mode) {
  VoiceOrbMode.listening => t.accent,
  VoiceOrbMode.thinking => t.warn,
  VoiceOrbMode.speaking => t.ok,
  VoiceOrbMode.idle => t.muted,
  VoiceOrbMode.error => t.danger,
};

/// The bars' heights in the circle, of 168.
const _heights = <VoiceOrbMode, List<double>>{
  VoiceOrbMode.listening: [18, 42, 28, 50, 22],
  VoiceOrbMode.speaking: [30, 54, 40, 60, 26],
  VoiceOrbMode.thinking: [9, 9, 9],
  VoiceOrbMode.idle: [8, 14, 22, 14, 8],
  VoiceOrbMode.error: [],
};

/// A CSS `ease-in-out infinite alternate` animation at [seconds]: 0 to 1 and back.
double _swing(double seconds, double duration) {
  final p = (seconds / duration) % 2;
  return Curves.easeInOut.transform(p < 1 ? p : 2 - p);
}

double _mix(double from, double to, double at) => from + (to - from) * at;

/// What moves a picture: the level, eased, and the time while something repeats.
abstract class _Moving extends StatefulWidget {
  const _Moving({super.key, required this.mode, required this.level, this.levels});
  final VoiceOrbMode mode;
  final double level;
  final ValueListenable<double>? levels;
}

abstract class _MovingState<W extends _Moving> extends State<W> with TickerProviderStateMixin {
  late final AnimationController level = AnimationController(vsync: this, value: _wanted);
  final seconds = ValueNotifier<double>(0);
  late final Ticker _ticker = createTicker((d) => seconds.value = d.inMicroseconds / 1e6);
  var still = false;

  double get _wanted {
    final v = widget.levels?.value ?? widget.level;
    return v.isFinite ? (v.clamp(0, 1) * 100).round() / 100 : 0;
  }

  @override
  void initState() {
    super.initState();
    widget.levels?.addListener(_leveled);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    still = stillMotion(context);
    _run();
  }

  @override
  void didUpdateWidget(W old) {
    super.didUpdateWidget(old);
    if (old.levels != widget.levels) {
      old.levels?.removeListener(_leveled);
      widget.levels?.addListener(_leveled);
    }
    _leveled();
    _run();
  }

  void _leveled() {
    final to = _wanted;
    if (still) {
      level.value = to;
    } else if (to != level.value || level.isAnimating) {
      final t = AgentChatTheme.of(context);
      level.animateTo(to, duration: t.motionFast, curve: t.motionCurve);
    }
  }

  void _run() {
    final repeats =
        !still && (widget.mode == VoiceOrbMode.thinking || widget.mode == VoiceOrbMode.speaking);
    if (repeats == _ticker.isActive) return;
    if (repeats) {
      _ticker.start();
    } else {
      _ticker.stop();
      seconds.value = 0;
    }
  }

  @override
  void dispose() {
    widget.levels?.removeListener(_leveled);
    _ticker.dispose();
    level.dispose();
    seconds.dispose();
    super.dispose();
  }
}

/// The circle, [size] px; its halo reaches a tenth of that further on each side.
class VoiceOrb extends _Moving {
  const VoiceOrb({
    super.key,
    required super.mode,
    required super.level,
    super.levels,
    required this.size,
  });
  final double size;

  @override
  State<VoiceOrb> createState() => _VoiceOrbState();
}

class _VoiceOrbState extends _MovingState<VoiceOrb> {
  @override
  Widget build(BuildContext context) {
    final color = voiceModeColor(AgentChatTheme.of(context), widget.mode);
    return ExcludeSemantics(
      child: CustomPaint(
        size: Size.square(widget.size),
        painter: _OrbPainter(widget.mode, color, level, seconds, still),
        child: SizedBox.square(
          dimension: widget.size,
          child: widget.mode == VoiceOrbMode.error
              ? Center(
                  child: AwrIcon(AwrIcons.alert, size: widget.size * 0.68 * 0.4, color: color),
                )
              : null,
        ),
      ),
    );
  }
}

class _OrbPainter extends CustomPainter {
  _OrbPainter(this.mode, this.color, this.level, this.seconds, this.still)
    : super(repaint: Listenable.merge([level, seconds]));
  final VoiceOrbMode mode;
  final Color color;
  final Animation<double> level;
  final ValueNotifier<double> seconds;
  final bool still;

  @override
  void paint(Canvas canvas, Size size) {
    final s = size.shortestSide;
    final center = size.center(Offset.zero);
    final line = Paint()
      ..style = PaintingStyle.stroke
      ..color = color
      ..strokeWidth = 2;
    // `__ring`: dashed while it thinks, and turning.
    if (mode == VoiceOrbMode.thinking) {
      final n = math.max(12, (math.pi * s / 11).round());
      final turn = seconds.value / 14 * 2 * math.pi;
      for (var i = 0; i < n; i++) {
        canvas.drawArc(
          Rect.fromCircle(center: center, radius: s / 2 - 1),
          turn + i * 2 * math.pi / n,
          math.pi * 1.1 / n,
          false,
          line,
        );
      }
    } else {
      canvas.drawCircle(center, s / 2 - 1, line);
    }
    // `__halo`.
    canvas.drawCircle(
      center,
      (s * 0.6 - 0.5) * (still ? 1 : 1 + level.value * 0.07),
      Paint()
        ..style = PaintingStyle.stroke
        ..color = color.withValues(alpha: color.a * 0.3)
        ..strokeWidth = 1,
    );
    // `__core`.
    final core = Rect.fromCenter(center: center, width: s * 0.68, height: s * 0.68);
    if (still) {
      canvas.saveLayer(
        core.inflate(2),
        Paint()..color = Color.from(alpha: 0.55 + level.value * 0.45, red: 0, green: 0, blue: 0),
      );
    }
    canvas.drawOval(
      core,
      Paint()
        ..shader = RadialGradient(
          center: const Alignment(-0.3, -0.4),
          // To the farthest corner.
          radius: math.sqrt(0.65 * 0.65 + 0.7 * 0.7),
          colors: [
            color.withValues(alpha: color.a * 0.5),
            color.withValues(alpha: color.a * 0.12),
          ],
        ).createShader(core),
    );
    final bars = _heights[mode]!;
    final width = s * 5 / 168;
    final gap = core.width * 0.04;
    var x = center.dx - (bars.length * width + (bars.length - 1) * gap) / 2;
    for (var i = 0; i < bars.length; i++) {
      var high = 1.0;
      var alpha = 1.0;
      if (!still) {
        if (mode == VoiceOrbMode.listening) high = 0.7 + level.value * 0.6;
        if (mode == VoiceOrbMode.speaking) {
          high = _mix(0.55, 1.12, _swing(seconds.value + i * 0.17, 0.64));
        }
        if (mode == VoiceOrbMode.thinking) {
          alpha = _mix(0.35, 1, _swing(seconds.value + i * 0.23, 0.7));
        }
      }
      final h = bars[i] * s / 168 * high;
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromLTWH(x, center.dy - h / 2, width, h),
          Radius.circular(width / 2),
        ),
        Paint()..color = color.withValues(alpha: color.a * alpha),
      );
      x += width + gap;
    }
    if (still) canvas.restore();
  }

  @override
  bool shouldRepaint(_OrbPainter old) =>
      old.mode != mode || old.color != color || old.still != still || old.level != level;
}

/// The bar's wave, as wide as its room.
class VoiceWave extends _Moving {
  const VoiceWave({super.key, required super.mode, required super.level, super.levels});

  @override
  State<VoiceWave> createState() => _VoiceWaveState();
}

class _VoiceWaveState extends _MovingState<VoiceWave> {
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: CustomPaint(
      size: const Size(double.infinity, 28),
      painter: _WavePainter(
        widget.mode,
        voiceModeColor(AgentChatTheme.of(context), widget.mode),
        level,
        seconds,
        still,
        Directionality.of(context) == TextDirection.rtl,
      ),
    ),
  );
}

class _WavePainter extends CustomPainter {
  _WavePainter(this.mode, this.color, this.level, this.seconds, this.still, this.rtl)
    : super(repaint: Listenable.merge([level, seconds]));
  final VoiceOrbMode mode;
  final Color color;
  final Animation<double> level;
  final ValueNotifier<double> seconds;
  final bool still;
  final bool rtl;

  @override
  void paint(Canvas canvas, Size size) {
    var high = 1.0;
    var alpha = 1.0;
    if (still) {
      alpha = 0.55 + level.value * 0.45;
    } else {
      switch (mode) {
        case VoiceOrbMode.listening:
          high = 0.45 + level.value * 0.55;
        case VoiceOrbMode.speaking:
          high = _mix(0.55, 1.12, _swing(seconds.value, 0.52));
        case VoiceOrbMode.thinking:
          high = 0.3;
          alpha = _mix(0.35, 1, _swing(seconds.value, 0.7));
        case VoiceOrbMode.idle || VoiceOrbMode.error:
          high = 0.15;
      }
    }
    canvas.clipRect(Offset.zero & size);
    final paint = Paint()..color = color.withValues(alpha: color.a * alpha);
    for (var i = 0; i * 6 < size.width; i++) {
      final part = 0.18 + 0.82 * (math.sin(i * 0.9) * math.cos(i * 0.23)).abs();
      final h = size.height * part * high;
      final x = rtl ? size.width - i * 6 - 3 : i * 6.0;
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromLTWH(x, (size.height - h) / 2, 3, h),
          const Radius.circular(1.5),
        ),
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(_WavePainter old) =>
      old.mode != mode ||
      old.color != color ||
      old.still != still ||
      old.level != level ||
      old.rtl != rtl;
}

/// The circle where its place and size change with the layout (a card takes room from it): it
/// moves there, in paint alone. Where nothing may move, it is there at once.
class VoiceOrbFlight extends StatefulWidget {
  const VoiceOrbFlight({super.key, required this.tall, required this.child});

  /// The words or a card take what they need: a change of this is what moves the circle.
  final bool tall;
  final Widget child;

  @override
  State<VoiceOrbFlight> createState() => _VoiceOrbFlightState();
}

class _VoiceOrbFlightState extends State<VoiceOrbFlight> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, value: 1);

  @override
  void didUpdateWidget(VoiceOrbFlight old) {
    super.didUpdateWidget(old);
    final motion = ChatMotion.of(context);
    if (old.tall == widget.tall || motion.move == Duration.zero) return;
    _c
      ..duration = motion.move
      ..forward(from: 0);
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      _Flight(flight: _c, curve: AgentChatTheme.of(context).motionCurve, child: widget.child);
}

class _Flight extends SingleChildRenderObjectWidget {
  const _Flight({required this.flight, required this.curve, required super.child});
  final AnimationController flight;
  final Curve curve;

  @override
  RenderObject createRenderObject(BuildContext context) => _RenderFlight(flight, curve);

  @override
  void updateRenderObject(BuildContext context, RenderObject renderObject) =>
      (renderObject as _RenderFlight).curve = curve;
}

class _RenderFlight extends RenderProxyBox {
  _RenderFlight(this.flight, this.curve);
  final AnimationController flight;
  Curve curve;
  Rect? _was;

  @override
  void attach(PipelineOwner owner) {
    super.attach(owner);
    flight.addListener(markNeedsPaint);
  }

  @override
  void detach() {
    flight.removeListener(markNeedsPaint);
    super.detach();
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    final now = MatrixUtils.transformRect(getTransformTo(null), Offset.zero & size);
    final was = _was;
    if (flight.value >= 1 || was == null || now.isEmpty) {
      _was = now;
      super.paint(context, offset);
      return;
    }
    final left = 1 - curve.transform(flight.value);
    final by = (was.center - now.center) * left;
    final scale = 1 + (was.width / now.width - 1) * left;
    final center = offset + size.center(Offset.zero);
    context.pushTransform(
      needsCompositing,
      Offset.zero,
      Matrix4.identity()
        ..translateByDouble(center.dx + by.dx, center.dy + by.dy, 0, 1)
        ..scaleByDouble(scale, scale, 1, 1)
        ..translateByDouble(-center.dx, -center.dy, 0, 1),
      (context, _) => super.paint(context, offset),
    );
  }
}
