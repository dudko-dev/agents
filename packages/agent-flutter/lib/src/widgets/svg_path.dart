// SVG path data (`d`) as a Flutter [Path]: the web's inline icons (24 × 24, stroked) drawn from the
// same path data, so a node card's status icon is the web's own shape, not an icon font's glyph.
// The commands the icons use: M L H V C S Q T A Z, absolute and relative, implicit repeats.

import 'dart:ui';

final _token = RegExp(r'[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?');

/// The path of SVG path data [d] (in its own units).
Path svgPath(String d) {
  final path = Path();
  final tokens = [for (final m in _token.allMatches(d)) m[0]!];
  var i = 0;
  var cmd = 'M';
  var x = 0.0, y = 0.0, startX = 0.0, startY = 0.0;
  var cx = 0.0, cy = 0.0; // the last control point (for S / T)
  var lastCurve = '';
  bool isCmd(String t) => RegExp(r'^[A-Za-z]$').hasMatch(t);
  double next() => double.parse(tokens[i++]);
  // An arc's flag can be written without a separator ("a9 9 0 11..."): one digit.
  bool flag() {
    final t = tokens[i];
    if (t.length > 1 && (t[0] == '0' || t[0] == '1') && !t.startsWith('0.')) {
      tokens[i] = t.substring(1);
      return t[0] == '1';
    }
    i++;
    return t == '1';
  }

  while (i < tokens.length) {
    if (isCmd(tokens[i])) cmd = tokens[i++];
    final rel = cmd == cmd.toLowerCase() && cmd != 'z' ? true : false;
    final ox = rel ? x : 0.0, oy = rel ? y : 0.0;
    switch (cmd.toUpperCase()) {
      case 'M':
        x = ox + next();
        y = oy + next();
        path.moveTo(x, y);
        startX = x;
        startY = y;
        // Pairs after a moveto are linetos.
        cmd = rel ? 'l' : 'L';
        lastCurve = '';
      case 'L':
        x = ox + next();
        y = oy + next();
        path.lineTo(x, y);
        lastCurve = '';
      case 'H':
        x = ox + next();
        path.lineTo(x, y);
        lastCurve = '';
      case 'V':
        y = oy + next();
        path.lineTo(x, y);
        lastCurve = '';
      case 'C':
        final x1 = ox + next(), y1 = oy + next();
        cx = ox + next();
        cy = oy + next();
        x = ox + next();
        y = oy + next();
        path.cubicTo(x1, y1, cx, cy, x, y);
        lastCurve = 'C';
      case 'S':
        final x1 = lastCurve == 'C' ? 2 * x - cx : x;
        final y1 = lastCurve == 'C' ? 2 * y - cy : y;
        cx = ox + next();
        cy = oy + next();
        x = ox + next();
        y = oy + next();
        path.cubicTo(x1, y1, cx, cy, x, y);
        lastCurve = 'C';
      case 'Q':
        cx = ox + next();
        cy = oy + next();
        x = ox + next();
        y = oy + next();
        path.quadraticBezierTo(cx, cy, x, y);
        lastCurve = 'Q';
      case 'T':
        cx = lastCurve == 'Q' ? 2 * x - cx : x;
        cy = lastCurve == 'Q' ? 2 * y - cy : y;
        x = ox + next();
        y = oy + next();
        path.quadraticBezierTo(cx, cy, x, y);
        lastCurve = 'Q';
      case 'A':
        final rx = next(), ry = next(), rotation = next();
        final large = flag(), sweep = flag();
        x = ox + next();
        y = oy + next();
        path.arcToPoint(
          Offset(x, y),
          radius: Radius.elliptical(rx, ry),
          rotation: rotation,
          largeArc: large,
          clockwise: sweep,
        );
        lastCurve = '';
      case 'Z':
        path.close();
        x = startX;
        y = startY;
        lastCurve = '';
        // A number after Z starts a new implicit moveto: unusual; stop on it.
        if (i < tokens.length && !isCmd(tokens[i])) i = tokens.length;
    }
  }
  return path;
}

/// A 24 × 24 icon of the web (stroke 2, round caps and joins), drawn at [size] × [size] with its
/// top-left corner at [at].
void paintSvgIcon(
  Canvas canvas,
  List<String> paths,
  Offset at,
  double size,
  Color color, {
  List<(double cx, double cy, double r)> circles = const [],
  bool fill = false,
}) {
  final scale = size / 24;
  canvas.save();
  canvas.translate(at.dx, at.dy);
  canvas.scale(scale);
  final paint = Paint()
    ..color = color
    ..style = fill ? PaintingStyle.fill : PaintingStyle.stroke
    ..strokeWidth = 2
    ..strokeCap = StrokeCap.round
    ..strokeJoin = StrokeJoin.round
    ..isAntiAlias = true;
  for (final d in paths) {
    canvas.drawPath(svgPath(d), paint);
  }
  for (final (cx, cy, r) in circles) {
    canvas.drawCircle(Offset(cx, cy), r, paint);
  }
  canvas.restore();
}

/// The web's icons a node card shows (agent-web-react's `components/icons.tsx` and
/// `pipeline/icons.tsx`).
abstract final class WebIcons {
  static const spinner = ['M21 12a9 9 0 1 1-6.219-8.56'];
  static const check = ['M20 6 9 17l-5-5'];
  static const alert = [
    'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z',
    'M12 9v4',
    'M12 17h.01',
  ];
  static const skip = ['m6.5 17.5 11-11'];
  static const skipCircle = [(12.0, 12.0, 8.0)];
  static const tool = [
    'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 '
        '6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z',
  ];
  static const book = ['M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2Z', 'M4 19V5M9 7h6'];
  static const plug = ['M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4'];
}
