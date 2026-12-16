// The demo page's own look - the web demo's `app.css`: its palette and the geometry of its
// cards, fields and buttons. The CHAT's look is the package's (`AgentChatTheme`, the generated
// tokens); this file holds only what the web demo's stylesheet adds around the chat, with each
// value named after the rule it comes from.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/widgets.dart';

/// The web demo's dark palette (`:root` of apps/demo/src/app.css, the site's tokens) as the
/// chat's tokens - the same mapping that stylesheet makes (`--awr-bg: var(--panel)` ...), so the
/// chat and the page never part.
const webDemoChatTokens = <String, String>{
  '--awr-bg': '#0b101a',
  '--awr-fg': '#e8ecf3',
  '--awr-muted': '#9aa6b8',
  '--awr-border': '#1c2536',
  '--awr-subtle': '#111827',
  '--awr-accent': '#2f9fe0',
  '--awr-accent-fg': '#04121f',
  '--awr-assistant-bg': '#111827',
  '--awr-danger': '#f87171',
  '--awr-warn': '#fbbf24',
  '--awr-ok': '#4ade80',
  '--awr-radius': '14px',
};

/// The browser's `line-height: normal` for a text of [size] px in the chat's default face: the
/// font's ascent and descent, each rounded to a whole pixel (15px -> 18, 13px -> 15, 12px -> 14).
/// With it a card is as tall here as on the web, line for line.
double webLineHeight(double size) =>
    (size * 0.927734).roundToDouble() + (size * 0.244141).roundToDouble();

/// Whether the settings ask for the web demo's own look: dark, the default skin, no preset.
bool isWebDemoLook({
  required String preset,
  required String skin,
  required Brightness brightness,
}) => preset == 'default' && skin == 'default' && brightness == Brightness.dark;

/// The page's colours and sizes.
@immutable
class DemoLook {
  const DemoLook({
    required this.chat,
    required this.bg,
    required this.panel,
    required this.panel2,
    required this.fg,
    required this.muted,
    required this.border,
    required this.borderStrong,
    required this.accent,
    required this.accentStrong,
    required this.onAccent,
    required this.ok,
    required this.warn,
    required this.danger,
    required this.glow,
    this.radius = 14,
    this.radiusSm = 9,
    this.surface,
    this.accentSoft,
    this.faint,
  });

  /// The look for the chat's resolved theme: the web demo's palette for its own look, and for
  /// any other scheme, preset or skin the same roles read from the chat's tokens.
  factory DemoLook.of(AgentChatTheme chat, {required bool webDemo}) {
    if (webDemo) {
      return DemoLook(
        chat: chat,
        bg: const Color(0xff04070e), // --bg
        panel: chat.bg, // --panel
        panel2: chat.subtle, // --panel-2
        fg: chat.fg,
        muted: chat.muted,
        border: chat.border,
        borderStrong: const Color(0xff2a3650), // --border-strong
        accent: chat.accent,
        accentStrong: const Color(0xff5bb7ee), // --accent-strong
        onAccent: chat.accentFg,
        ok: chat.ok,
        warn: chat.warn,
        danger: chat.danger,
        glow: const Color(0x1a2f9fe0), // rgb(47 159 224 / 0.1)
      );
    }
    final dark = chat.brightness == Brightness.dark;
    return DemoLook(
      chat: chat,
      // The page sits one step behind its cards, as the web demo's does.
      bg: dark ? Color.lerp(chat.bg, const Color(0xff000000), 0.45)! : chat.subtle,
      panel: chat.bg,
      panel2: chat.subtle,
      fg: chat.fg,
      muted: chat.muted,
      border: chat.border,
      borderStrong: Color.lerp(chat.border, chat.muted, 0.3)!,
      accent: chat.accentFill,
      accentStrong: Color.lerp(chat.accent, chat.fg, dark ? 0.3 : 0.2)!,
      onAccent: chat.accentFg,
      ok: chat.ok,
      warn: chat.warn,
      danger: chat.danger,
      glow: chat.accent.withValues(alpha: 0.1),
    );
  }

  final AgentChatTheme chat;
  final Color bg;
  final Color panel;
  final Color panel2;
  final Color fg;
  final Color muted;
  final Color border;
  final Color borderStrong;
  final Color accent;
  final Color accentStrong;
  final Color onAccent;
  final Color ok;
  final Color warn;
  final Color danger;
  final Color glow;

  /// `--radius` and `--radius-sm` (the app's `--radius-md` / `--radius-sm`).
  final double radius;
  final double radiusSm;

  /// The app's `--c-surface` (cards), `--c-accent-soft` and `--c-text-faint`; the web demo's
  /// look has none of its own and reads [panel], the accent at 12 % and [muted].
  final Color? surface;
  final Color? accentSoft;
  final Color? faint;
  Color get card => surface ?? panel;
  Color get soft => accentSoft ?? accent.withValues(alpha: 0.12);
  Color get faintText => faint ?? muted;

  /// `body { font-size: 15px }`, in the chat's font.
  TextStyle text({double size = 15, FontWeight? weight, Color? color, bool mono = false}) {
    final f = mono ? chat.mono : chat.font;
    return TextStyle(
      // Nothing of Material's text theme (its letter spacing, its line height): the browser's
      // `normal` line height is the font's own.
      inherit: false,
      textBaseline: TextBaseline.alphabetic,
      height: webLineHeight(size) / size,
      leadingDistribution: TextLeadingDistribution.even,
      fontSize: size,
      fontWeight: weight ?? FontWeight.w400,
      color: color ?? fg,
      fontFamily: f.family ?? (mono ? 'monospace' : null),
      fontFamilyFallback: f.fallback.isEmpty ? null : f.fallback,
      decoration: TextDecoration.none,
    );
  }

  static DemoLook read(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<DemoLookScope>()!.look;
}

class DemoLookScope extends InheritedWidget {
  const DemoLookScope({super.key, required this.look, required super.child});
  final DemoLook look;
  @override
  bool updateShouldNotify(DemoLookScope old) => old.look != look;
}
