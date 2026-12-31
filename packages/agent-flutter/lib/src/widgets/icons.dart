// The web chat's icons (agent-web-react's `components/icons.tsx`): the same 24 × 24 path data,
// stroked 2 px with round caps and joins in the current colour, drawn by a painter - no icon font,
// so a glyph here is the web's own shape at the web's own size.

import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'svg_path.dart';

/// One icon: its paths (SVG path data in a 24 × 24 box).
class AwrIconData {
  const AwrIconData(this.paths);
  final List<String> paths;
}

String _rect(num x, num y, num w, num h, num r) =>
    'M${x + r} ${y}h${w - 2 * r}a$r $r 0 0 1 $r ${r}v${h - 2 * r}a$r $r 0 0 1 -$r $r'
    'h-${w - 2 * r}a$r $r 0 0 1 -$r -${r}v-${h - 2 * r}a$r $r 0 0 1 $r -${r}Z';
String _circle(num cx, num cy, num r) =>
    'M${cx - r} ${cy}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 -${2 * r} 0Z';

/// The icons by the web's names (`SendIcon` → [AwrIcons.send]).
abstract final class AwrIcons {
  static const send = AwrIconData(['M22 2 11 13', 'M22 2 15 22l-4-9-9-4Z']);
  static final stop = AwrIconData([_rect(6, 6, 12, 12, 2)]);
  static const spinner = AwrIconData(['M21 12a9 9 0 1 1-6.219-8.56']);

  /// Stop all: the stop square with a second one behind it.
  static final stopAll = AwrIconData([_rect(4, 8, 12, 12, 2), 'M9 4h9a2 2 0 0 1 2 2v9']);
  static const check = AwrIconData(['M20 6 9 17l-5-5']);
  static const alert = AwrIconData([
    'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z',
    'M12 9v4',
    'M12 17h.01',
  ]);
  static const arrowUp = AwrIconData(['M12 19V5', 'm5 12 7-7 7 7']);
  static const tool = AwrIconData([
    'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z',
  ]);
  static const chevron = AwrIconData(['m6 9 6 6 6-6']);
  static const chevronUp = AwrIconData(['m6 15 6-6 6 6']);
  static const chevronRight = AwrIconData(['m9 6 6 6-6 6']);
  static const chevronLeft = AwrIconData(['m15 6-6 6 6 6']);
  static const sliders = AwrIconData([
    'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
  ]);
  static const shield = AwrIconData(['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z']);
  static const brain = AwrIconData([
    'M9 3a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 1V4a3 3 0 0 0-3-1Z',
    'M15 3a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 1',
  ]);
  static final bot = AwrIconData([_rect(4, 8, 16, 12, 3), 'M12 8V4', 'M9 14h.01M15 14h.01']);
  static const plus = AwrIconData(['M12 5v14M5 12h14']);
  static final slash = AwrIconData([_rect(3, 3, 18, 18, 3), 'm15 7-6 10']);
  static final clock = AwrIconData([_circle(12, 12, 9), 'M12 7v5l3 2']);
  static final mic = AwrIconData([_rect(9, 3, 6, 11, 3), 'M5 11a7 7 0 0 0 14 0M12 18v3']);
  static const wave = AwrIconData(['M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4']);
  static const bolt = AwrIconData(['M13 2 4 14h7l-1 8 9-12h-7Z']);
  static final eye = AwrIconData([
    'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z',
    _circle(12, 12, 3),
  ]);
  static const eyeOff = AwrIconData([
    'M10.6 5.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3 3.8M6.5 6.6A16.6 16.6 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.3-1.6M3 3l18 18',
  ]);
  static const x = AwrIconData(['M18 6 6 18M6 6l12 12']);
  static const folder = AwrIconData([
    'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
  ]);
  static const trash = AwrIconData([
    'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6',
  ]);
  static final search = AwrIconData([_circle(11, 11, 7), 'm21 21-4.3-4.3']);
  static const file = AwrIconData([
    'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z',
    'M14 3v6h6',
  ]);
  static const fileText = AwrIconData([
    'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z',
    'M14 3v6h6M8 13h8M8 17h6',
  ]);
  static const history = AwrIconData(['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5M12 7v5l3 2']);
  static const book = AwrIconData(['M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2Z', 'M4 19V5M9 7h6']);
  static const bookmark = AwrIconData(['M6 3h12v18l-6-4-6 4Z']);
  static final globe = AwrIconData([
    _circle(12, 12, 9),
    'M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18',
  ]);
  static const download = AwrIconData(['M12 3v12m-5-5 5 5 5-5M5 21h14']);
  static const question = AwrIconData([
    'M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z',
    'M9.6 8a2.5 2.5 0 0 1 4.8.8c0 1.7-2.4 2-2.4 3.4',
    'M12 14.6h.01',
  ]);
  static const external = AwrIconData([
    'M15 3h6v6',
    'M10 14 21 3',
    'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  ]);
  static const code = AwrIconData(['m8 7-5 5 5 5M16 7l5 5-5 5']);
  static final table = AwrIconData([_rect(3, 4, 18, 16, 2), 'M3 10h18M3 15h18M9 4v16M15 4v16']);
  static final image = AwrIconData([
    _rect(3, 4, 18, 16, 2),
    _circle(9, 10, 1.6),
    'm4 18 5.5-5 4 3.5 2.5-2 4 3.5',
  ]);
  static final lock = AwrIconData([_rect(5, 11, 14, 9, 2), 'M8 11V8a4 4 0 0 1 8 0v3']);
  static const expand = AwrIconData(['M8 3H4v4M16 3h4v4M8 21H4v-4M16 21h4v-4']);
  static const shrink = AwrIconData(['M4 8h4V4M20 8h-4V4M4 16h4v4M20 16h-4v4']);
  static final app = AwrIconData([_rect(3, 3, 18, 18, 3), 'M3 9h18M8 6h.01']);
  static final more = AwrIconData([_circle(5, 12, 1), _circle(12, 12, 1), _circle(19, 12, 1)]);
  static const reload = AwrIconData([
    'M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5',
  ]);
  static final panel = AwrIconData([_rect(3, 4, 18, 16, 2), 'M14 4v16']);
  static const message = AwrIconData([
    'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  ]);
  static const play = AwrIconData(['M7 4.5v15l12-7.5Z']);
  static const pause = AwrIconData(['M9 5v14M15 5v14']);

  /// Read aloud: a speaker (`SpeakerIcon`).
  static const speaker = AwrIconData([
    'M4 9h4l5-4v14l-5-4H4Z',
    'M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12',
  ]);
}

final _paths = <String, Path>{};

class _IconPainter extends CustomPainter {
  _IconPainter(this.icon, this.color, this.turn);
  final AwrIconData icon;
  final Color color;
  final double turn;

  @override
  void paint(Canvas canvas, Size size) {
    final k = size.shortestSide / 24;
    canvas.save();
    if (turn != 0) {
      canvas.translate(size.width / 2, size.height / 2);
      canvas.rotate(turn * 2 * math.pi);
      canvas.translate(-size.width / 2, -size.height / 2);
    }
    canvas.scale(k);
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..color = color;
    for (final d in icon.paths) {
      canvas.drawPath(_paths[d] ??= svgPath(d), paint);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_IconPainter old) =>
      old.icon != icon || old.color != color || old.turn != turn;
}

/// An icon of the web chat at [size] px in [color] (default: the text colour in scope).
class AwrIcon extends StatelessWidget {
  const AwrIcon(this.icon, {super.key, this.size = 16, this.color});
  final AwrIconData icon;
  final double size;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final c = color ?? IconTheme.of(context).color ?? DefaultTextStyle.of(context).style.color;
    return SizedBox(
      width: size,
      height: size,
      child: CustomPaint(painter: _IconPainter(icon, c ?? const Color(0xff000000), 0)),
    );
  }
}

/// The web's spinner (`.awr-spin`: the open circle, one turn in 0.9 s). Still where the platform
/// asks for no animations.
class AwrSpinner extends StatefulWidget {
  const AwrSpinner({super.key, this.size = 14, this.color});
  final double size;
  final Color? color;

  @override
  State<AwrSpinner> createState() => _AwrSpinnerState();
}

class _AwrSpinnerState extends State<AwrSpinner> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 900),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final still = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    if (still) {
      _c.stop();
    } else if (!_c.isAnimating) {
      _c.repeat();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c =
        widget.color ?? IconTheme.of(context).color ?? DefaultTextStyle.of(context).style.color;
    return SizedBox(
      width: widget.size,
      height: widget.size,
      child: AnimatedBuilder(
        animation: _c,
        builder: (_, _) => CustomPaint(
          painter: _IconPainter(AwrIcons.spinner, c ?? const Color(0xff000000), _c.value),
        ),
      ),
    );
  }
}
