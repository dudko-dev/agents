// The chat's look from the web chat's TOKENS (agent-web-ui's styles.css `--awr-*` and its seven
// presets, GENERATED into tokens.g.dart): the same palette, corners, type size, density and
// shadow, resolved the way the stylesheet cascades them - the default light tokens, the dark
// ones over them, a skin's palette and mapping (glass), then a preset's own tokens - with `var()`
// references and `color-mix(in srgb, …)` worked out here.

import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'tokens.g.dart';

/// The ids of the presets, in their order (`CHAT_PRESET_IDS`).
final List<String> chatPresetIds = [for (final p in chatPresetData) p.id];

/// A preset's id from what a host gave (any case, blanks ignored), or null (`chatPresetIdOf`).
String? chatPresetIdOf(Object? value) {
  if (value is! String) return null;
  final id = value.trim().toLowerCase();
  return chatPresetIds.contains(id) ? id : null;
}

/// One preset's data (`ChatPreset`).
typedef ChatPreset = ({
  String id,
  String name,
  String mood,
  String skin,
  String theme,
  Map<String, String> tokens,
});

/// The preset of an id, or null.
ChatPreset? chatPresetOf(String? id) {
  for (final p in chatPresetData) {
    if (p.id == id) return p;
  }
  return null;
}

final _var = RegExp(r'var\((--[\w-]+)(?:\s*,\s*([^)]+))?\)');

/// The tokens a chat draws with: the cascade of the stylesheet for [brightness] and [skin],
/// then [preset]'s tokens, then [extra] (a host's own `--awr-*`), every `var()` resolved.
Map<String, String> resolveChatTokens({
  required Brightness brightness,
  String skin = 'default',
  String? preset,
  Map<String, String> extra = const {},
}) {
  final dark = brightness == Brightness.dark;
  final raw = <String, String>{
    ...defaultLightTokens,
    if (dark) ...defaultDarkTokens,
    if (skin == 'glass') ...glassLightTokens,
    if (skin == 'glass' && dark) ...glassDarkTokens,
    if (skin == 'glass') ...glassMappingTokens,
    ...?chatPresetOf(preset)?.tokens,
    ...extra,
  };
  String resolve(String value, int depth) {
    if (depth > 12) return value;
    return value.replaceAllMapped(_var, (m) {
      final v = raw[m[1]];
      if (v != null) return resolve(v, depth + 1);
      return m[2] != null ? resolve(m[2]!.trim(), depth + 1) : '';
    });
  }

  return {for (final e in raw.entries) e.key: resolve(e.value, 0)};
}

/// A CSS colour as the stylesheet writes them: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(r g b / a)`,
/// `rgba(r, g, b, a)`, `transparent`, `color-mix(in srgb, X p%, Y)`. Null when it is none of
/// these.
Color? parseCssColor(String? css) {
  if (css == null) return null;
  final s = css.trim().toLowerCase();
  if (s == 'transparent') return const Color(0x00000000);
  if (s.startsWith('#')) {
    var h = s.substring(1);
    if (h.length == 3 || h.length == 4) h = h.split('').map((c) => '$c$c').join();
    if (h.length == 6) h = '${h}ff';
    if (h.length != 8) return null;
    final v = int.tryParse(h, radix: 16);
    if (v == null) return null;
    return Color(((v & 0xff) << 24) | (v >> 8));
  }
  final rgb = RegExp(
    r'^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)$',
  ).firstMatch(s);
  if (rgb != null) {
    double alpha = 1;
    final a = rgb[4];
    if (a != null) {
      alpha = a.endsWith('%') ? double.parse(a.substring(0, a.length - 1)) / 100 : double.parse(a);
    }
    return Color.fromRGBO(
      double.parse(rgb[1]!).round(),
      double.parse(rgb[2]!).round(),
      double.parse(rgb[3]!).round(),
      alpha,
    );
  }
  final mix = RegExp(r'^color-mix\(in srgb,\s*(.+?)\s+([\d.]+)%\s*,\s*(.+)\)$').firstMatch(s);
  if (mix != null) {
    final a = parseCssColor(mix[1]);
    final b = parseCssColor(mix[3]);
    if (a == null || b == null) return null;
    final p = double.parse(mix[2]!) / 100;
    // Premultiplied mixing, as CSS does.
    final aa = a.a * p;
    final ba = b.a * (1 - p);
    final alpha = aa + ba;
    if (alpha == 0) return const Color(0x00000000);
    double ch(double x, double y) => (x * aa + y * ba) / alpha;
    return Color.from(alpha: alpha, red: ch(a.r, b.r), green: ch(a.g, b.g), blue: ch(a.b, b.b));
  }
  return null;
}

/// `12px` → 12. Null when it is not a length in px.
double? parsePx(String? css) {
  final m = RegExp(r'^\s*(-?[\d.]+)px\s*$').firstMatch(css ?? '');
  return m == null ? null : double.parse(m[1]!);
}

/// `220ms` / `0.22s` as a duration. Null when it is neither.
Duration? parseCssDuration(String? css) {
  final m = RegExp(r'^\s*([\d.]+)(ms|s)\s*$').firstMatch(css ?? '');
  if (m == null) return null;
  final v = double.tryParse(m[1]!);
  if (v == null) return null;
  return Duration(microseconds: (v * (m[2] == 'ms' ? 1000 : 1000000)).round());
}

/// `cubic-bezier(a, b, c, d)` as a curve. Null when it is not one.
Cubic? parseCssCubic(String? css) {
  final m = RegExp(
    r'^\s*cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)\s*$',
  ).firstMatch(css ?? '');
  if (m == null) return null;
  final v = [for (var i = 1; i <= 4; i++) double.tryParse(m[i]!)];
  if (v.contains(null)) return null;
  return Cubic(v[0]!, v[1]!, v[2]!, v[3]!);
}

/// A CSS `box-shadow` list as Flutter shadows (`none`: none).
List<BoxShadow> parseCssShadows(String? css) {
  final s = css?.trim() ?? 'none';
  if (s.isEmpty || s == 'none') return const [];
  final out = <BoxShadow>[];
  for (final part in s.split(RegExp(r',(?![^(]*\))'))) {
    final colorMatch = RegExp(r'(rgba?\([^)]*\)|#[0-9a-fA-F]{3,8})').firstMatch(part);
    final color = parseCssColor(colorMatch?[0]) ?? const Color(0x33000000);
    final nums = RegExp(r'(-?[\d.]+)px|(?<![\w.])0(?![\w.])')
        .allMatches(part.replaceAll(colorMatch?[0] ?? '\u0000', ''))
        .map((m) => m[1] == null ? 0.0 : double.parse(m[1]!))
        .toList();
    if (nums.length < 2) continue;
    out.add(
      BoxShadow(
        color: color,
        offset: Offset(nums[0], nums[1]),
        blurRadius: nums.length > 2 ? nums[2] : 0,
        spreadRadius: nums.length > 3 ? nums[3] : 0,
      ),
    );
  }
  return out;
}

const _generic = {
  'system-ui',
  '-apple-system',
  'sans-serif',
  'serif',
  'monospace',
  'ui-monospace',
  'ui-rounded',
  'ui-serif',
  'ui-sans-serif',
  'cursive',
  'fantasy',
};

/// A CSS font stack as Flutter's family + fallbacks (generic names dropped: the platform's).
({String? family, List<String> fallback}) parseFontStack(String? css) {
  final names = [
    for (final n in (css ?? '').split(','))
      if (n.trim().isNotEmpty) n.trim().replaceAll(RegExp(r'''^['"]|['"]$'''), ''),
  ].where((n) => !_generic.contains(n.toLowerCase())).toList();
  if (names.isEmpty) return (family: null, fallback: const []);
  return (family: names.first, fallback: names.skip(1).toList());
}

/// The chat's look, resolved (the stylesheet's tokens as Flutter values).
@immutable
class AgentChatTheme {
  const AgentChatTheme._({
    required this.tokens,
    required this.brightness,
    required this.skin,
    required this.preset,
  });

  /// The look for [brightness] (`theme: auto` follows the platform), a [skin] (`default` |
  /// `glass`) and a [preset]: a preset's own scheme and skin win unless the host set one
  /// explicitly ([theme], [skin]) - `chatPresetLook`.
  factory AgentChatTheme.resolve({
    Brightness platformBrightness = Brightness.light,
    String? preset,
    String? theme,
    String? skin,
    Map<String, String> extra = const {},
  }) {
    final p = chatPresetOf(preset);
    final scheme = theme ?? p?.theme ?? 'auto';
    final brightness = scheme == 'dark'
        ? Brightness.dark
        : scheme == 'light'
        ? Brightness.light
        : platformBrightness;
    final s = skin ?? p?.skin ?? 'default';
    return AgentChatTheme._(
      tokens: resolveChatTokens(brightness: brightness, skin: s, preset: p?.id, extra: extra),
      brightness: brightness,
      skin: s,
      preset: p?.id,
    );
  }

  /// The resolved `--awr-*` tokens.
  final Map<String, String> tokens;
  final Brightness brightness;
  final String skin;
  final String? preset;

  Color _c(String name, Color fallback) => parseCssColor(tokens[name]) ?? fallback;
  double _px(String name, double fallback) => parsePx(tokens[name]) ?? fallback;

  bool get isGlass => skin == 'glass';

  Color get bg => isGlass
      ? _c('--awr-glass-canvas', _c('--awr-bg', const Color(0xffffffff)))
      : _c('--awr-bg', const Color(0xffffffff));
  Color get fg => _c('--awr-fg', const Color(0xff1a1a1a));
  Color get muted => _c('--awr-muted', const Color(0xff636a77));
  Color get icon => _c('--awr-icon', muted);
  Color get border => _c('--awr-border', const Color(0xffe5e7eb));
  Color get subtle => _c('--awr-subtle', const Color(0xfff6f7f9));
  Color get accent => _c('--awr-accent', const Color(0xff4f46e5));

  /// The accent as a FILL under [accentFg] (a filled button), at least 4.5:1 against it.
  Color get accentFill => readableFill(accent, accentFg);
  Color get accentFg => _c('--awr-accent-fg', const Color(0xffffffff));
  Color get assistantBg => _c('--awr-assistant-bg', subtle);
  Color get danger => _c('--awr-danger', const Color(0xffdc2626));
  Color get dangerFg => _c('--awr-danger-fg', const Color(0xffffffff));
  Color get warn => _c('--awr-warn', const Color(0xffb45309));
  Color get ok => _c('--awr-ok', const Color(0xff16a34a));

  /// Voice turn by turn: the person's turn, and the answer being read.
  Color get turn => _c('--awr-turn', Color.lerp(bg, fg, 0.82)!);
  Color get turnAnswer => _c('--awr-turn-answer', const Color(0xff1d6f60));
  Color get cardBg => isGlass ? _c('--awr-glass-fill', subtle) : _c('--awr-card-bg', subtle);
  Color get cardBorder => _c('--awr-card-border', border);
  Color get composerBg => isGlass ? _c('--awr-glass-fill-strong', bg) : _c('--awr-composer-bg', bg);
  Color get userBg => readableFill(_c('--awr-user-bg', accent), userFg);
  Color get userFg => _c('--awr-user-fg', accentFg);
  Color get codeBg => _c('--awr-code-bg', subtle);

  /// The colour of a link's words, at least 4.5:1 on each opaque surface a link is drawn on -
  /// the panel, a notice, an answer (the stylesheet's dark accent as a link is 3.9:1 on a notice).
  Color get link => [
    bg,
    subtle,
    assistantBg,
  ].fold(_c('--awr-link', accent), (text, on) => readableText(text, on));
  Color get focus => _c('--awr-focus', accent);
  Color get scrim => _c('--awr-scrim', const Color(0x52000000));
  double get radius => _px('--awr-radius', 12);
  double get radiusCard => _px('--awr-radius-card', 10);
  double get radiusBubble => _px('--awr-radius-bubble', 14);
  double get radiusControl => _px('--awr-radius-control', 8);
  double get fontSize => _px('--awr-font-size', 14);

  /// The saved chats' panel beside a wide chat (`--awr-sidebar-width`), without its line.
  double get sidebarWidth => _px('--awr-sidebar-width', 240);

  /// The files panel beside a wide chat (`--awr-files-width`), without its line.
  double get filesWidth => _px('--awr-files-width', 300);

  /// The bounds a dragged side panel keeps to, and the narrowest the chat's column gets beside
  /// the panels (the web's tokens of the same names; a theme's default narrower than the smallest
  /// is itself the smallest).
  double get sidebarMinWidth => math.min(_px('--awr-sidebar-min-width', 200), sidebarWidth);
  double get sidebarMaxWidth => _px('--awr-sidebar-max-width', 480);
  double get filesMinWidth => math.min(_px('--awr-files-min-width', 240), filesWidth);
  double get filesMaxWidth => _px('--awr-files-max-width', 640);
  double get chatMinWidth => _px('--awr-chat-min-width', 360);
  double get density => double.tryParse(tokens['--awr-density']?.trim() ?? '') ?? 1;

  /// How long a part takes to open, move or change size (`--awr-motion-duration-base`).
  Duration get motionBase =>
      parseCssDuration(tokens['--awr-motion-duration-base']) ?? const Duration(milliseconds: 220);

  /// How long a fade takes (`--awr-motion-duration-fast`).
  Duration get motionFast =>
      parseCssDuration(tokens['--awr-motion-duration-fast']) ?? const Duration(milliseconds: 150);

  /// How long a part takes to leave (`--awr-motion-duration-exit`).
  Duration get motionExit =>
      parseCssDuration(tokens['--awr-motion-duration-exit']) ?? const Duration(milliseconds: 160);

  /// How far a part travels as it arrives (`--awr-motion-rise`).
  double get motionRise => _px('--awr-motion-rise', 6);

  /// The curve of what moves (`--awr-motion-ease-out`).
  Curve get motionCurve =>
      parseCssCubic(tokens['--awr-motion-ease-out']) ?? const Cubic(0.22, 1, 0.36, 1);
  List<BoxShadow> get shadow => parseCssShadows(tokens['--awr-shadow']);
  ({String? family, List<String> fallback}) get font => parseFontStack(tokens['--awr-font']);
  ({String? family, List<String> fallback}) get mono => parseFontStack(tokens['--awr-mono']);

  /// Glass: the blur of a pane (px) and the backdrop's two tints over its canvas.
  double get glassBlur => _px('--awr-glass-blur', 22);
  Color get glassTint1 => _c('--awr-glass-tint-1', const Color(0x00000000));
  Color get glassTint2 => _c('--awr-glass-tint-2', const Color(0x00000000));
  Color get glassEdge => _c('--awr-glass-edge', border);

  /// A spacing of the stylesheet (`calc(n * var(--awr-density))`).
  double gap(double n) => n * density;

  /// The chat's text style at [size] (default the token's) - its font, its colour.
  TextStyle text({double? size, FontWeight? weight, Color? color, bool mono = false}) {
    final f = mono ? this.mono : font;
    return TextStyle(
      fontSize: size ?? fontSize,
      fontWeight: weight,
      color: color ?? fg,
      height: 1.5,
      // CSS's `letter-spacing: normal`: never Material's tracking of the text theme around.
      letterSpacing: 0,
      fontFamily: f.family ?? (mono ? 'monospace' : null),
      fontFamilyFallback: f.fallback.isEmpty ? null : f.fallback,
    );
  }

  /// The look in scope: an [AgentChatThemeScope] above, or the default for the platform's
  /// brightness.
  static AgentChatTheme of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<AgentChatThemeScope>();
    if (scope != null) return scope.theme;
    return AgentChatTheme.resolve(
      platformBrightness: MediaQuery.maybePlatformBrightnessOf(context) ?? Brightness.light,
    );
  }

  /// [fill], moved toward the opposite of [text] just enough for 4.5:1 (WCAG AA for body text)
  /// - the stylesheet's default dark accent under white is 4.47:1; an opaque fill only.
  static Color readableFill(Color fill, Color text) {
    if (fill.a < 1 || contrast(fill, text) >= 4.5) return fill;
    final towardBlack =
        contrast(text, const Color(0xff000000)) > contrast(text, const Color(0xffffffff));
    final target = towardBlack ? const Color(0xff000000) : const Color(0xffffffff);
    for (var k = 1; k <= 40; k++) {
      final c = Color.lerp(fill, target, k / 40)!;
      if (contrast(c, text) >= 4.5) return c;
    }
    return fill;
  }

  /// [text], moved away from the opaque [on] just enough for 4.5:1.
  static Color readableText(Color text, Color on) {
    if (on.a < 1 || text.a < 1 || contrast(text, on) >= 4.5) return text;
    final towardWhite =
        contrast(on, const Color(0xffffffff)) > contrast(on, const Color(0xff000000));
    final target = towardWhite ? const Color(0xffffffff) : const Color(0xff000000);
    for (var k = 1; k <= 40; k++) {
      final c = Color.lerp(text, target, k / 40)!;
      if (contrast(c, on) >= 4.5) return c;
    }
    return text;
  }

  /// The WCAG contrast ratio of two opaque colours.
  static double contrast(Color a, Color b) {
    double lum(Color c) {
      double ch(double v) =>
          v <= 0.03928 ? v / 12.92 : math.pow((v + 0.055) / 1.055, 2.4).toDouble();
      return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
    }

    final la = lum(a);
    final lb = lum(b);
    return (math.max(la, lb) + 0.05) / (math.min(la, lb) + 0.05);
  }

  @override
  bool operator ==(Object other) =>
      other is AgentChatTheme &&
      other.brightness == brightness &&
      other.skin == skin &&
      other.preset == preset &&
      _sameTokens(other.tokens, tokens);

  static bool _sameTokens(Map<String, String> a, Map<String, String> b) {
    if (a.length != b.length) return false;
    for (final e in a.entries) {
      if (b[e.key] != e.value) return false;
    }
    return true;
  }

  @override
  int get hashCode => Object.hash(brightness, skin, preset, tokens.length);
}

/// Puts [theme] in scope for every chat widget below.
class AgentChatThemeScope extends InheritedWidget {
  const AgentChatThemeScope({super.key, required this.theme, required super.child});
  final AgentChatTheme theme;

  @override
  bool updateShouldNotify(AgentChatThemeScope oldWidget) => oldWidget.theme != theme;
}
