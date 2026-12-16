// The app's look - `apps/app/src/app.css` and `ui/appearance.ts`: its own dark palette (the
// site's tokens) for Standard and Glass, and for Paper and High contrast the app's tokens derived
// from the chat's preset (`appTokensOf`), so the start screen, Settings and the chat wear one
// look. The demo keeps the choice in the settings it had (`preset`, `skin`, `theme`): a look is
// a combination of them.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/widgets.dart';

import '../settings/demo_settings.dart';
import '../settings/look.dart';
import 'i18n.dart';

/// Settings → App and data → Appearance (`settings.appearance` of the app).
enum Appearance {
  standard,
  glass,
  paper,
  contrast;

  /// Its name, in the app's language.
  String get label => switch (this) {
    Appearance.standard => tr('set.appearanceStandard'),
    Appearance.glass => tr('set.appearanceGlass'),
    Appearance.paper => tr('set.appearancePaper'),
    Appearance.contrast => tr('set.appearanceContrast'),
  };

  /// The settings this look is.
  Map<String, Object?> get patch => switch (this) {
    Appearance.standard => {'preset': 'default', 'skin': 'default', 'theme': 'dark'},
    Appearance.glass => {'preset': 'default', 'skin': 'glass', 'theme': 'dark'},
    Appearance.paper => {'preset': 'paper', 'skin': 'default', 'theme': 'light'},
    Appearance.contrast => {'preset': 'contrast', 'skin': 'default', 'theme': 'light'},
  };

  /// The colours of its picture in Settings: page, bar, text, accent, answer (`appearanceChip`).
  ({Color bg, Color bar, Color text, Color accent, Color bubble}) chip(AgentChatTheme preset) =>
      switch (this) {
        Appearance.standard => (
          bg: _app.bg,
          bar: _app.surface,
          text: _app.text,
          accent: _app.accent,
          bubble: _app.surface2,
        ),
        Appearance.glass => (
          bg: _app.bg,
          bar: const Color(0x24ffffff),
          text: _app.text,
          accent: _app.accent,
          bubble: _app.surface2,
        ),
        _ => (
          bg: preset.bg,
          bar: preset.composerBg,
          text: preset.fg,
          accent: preset.accent,
          bubble: preset.assistantBg,
        ),
      };
}

/// The look the settings are in, or null when they are a combination no look is (a preset of
/// the chat's other than these two, a light Standard): then no card is chosen.
Appearance? appearanceOf(DemoSettings s) {
  for (final a in Appearance.values) {
    final p = a.patch;
    if (s.preset == p['preset'] && s.skin == p['skin'] && s.theme == p['theme']) return a;
  }
  return null;
}

/// `:root` of app.css: the app's own dark palette.
const _app = (
  bg: Color(0xff04070e),
  surface: Color(0xff0b101a),
  surface2: Color(0xff111827),
  border: Color(0xff1c2536),
  borderStrong: Color(0xff2a3650),
  text: Color(0xffe8ecf3),
  muted: Color(0xff9aa6b8),
  faint: Color(0xff8693a8),
  accent: Color(0xff2f9fe0),
  accentStrong: Color(0xff5bb7ee),
  onAccent: Color(0xff04121f),
  ok: Color(0xff4ade80),
  warn: Color(0xfffbbf24),
  danger: Color(0xfff87171),
);

/// The chat's tokens in the app's dark looks (app.css: `.app .awr-chat { --awr-bg: var(--c-bg) … }`).
const appChatTokens = <String, String>{
  '--awr-bg': '#04070e',
  '--awr-fg': '#e8ecf3',
  '--awr-muted': '#9aa6b8',
  '--awr-border': '#1c2536',
  '--awr-subtle': '#0b101a',
  '--awr-accent': '#2f9fe0',
  '--awr-accent-fg': '#04121f',
  '--awr-assistant-bg': '#111827',
  '--awr-danger': '#f87171',
  '--awr-danger-fg': '#04070e',
  '--awr-warn': '#fbbf24',
  '--awr-ok': '#4ade80',
  '--awr-radius': '12px',
  '--awr-sidebar-width': '280px',
};

/// Glass: the same palette, its muted text a step brighter and its danger lighter (it sits on
/// panes that let colour through).
final appGlassChatTokens = <String, String>{
  ...appChatTokens,
  '--awr-muted': '#b4bfd0',
  '--awr-danger': '#fca5a5',
};

/// The chat's tokens for a look (none for a preset look: the preset's own are the chat's).
Map<String, String> chatTokensOf(Appearance? a) => switch (a) {
  Appearance.standard => appChatTokens,
  Appearance.glass => appGlassChatTokens,
  _ => const {},
};

/// The page's colours for a look - the app's `--c-*`. Standard and Glass are app.css' own; a
/// preset look reads them from the chat's resolved preset ([chat]) as `appTokensOf` does; any
/// other combination falls back to the demo's derivation from the chat's tokens.
DemoLook appLookOf(Appearance? a, AgentChatTheme chat) {
  switch (a) {
    case Appearance.standard:
    case Appearance.glass:
      final glass = a == Appearance.glass;
      return DemoLook(
        chat: chat,
        bg: _app.bg,
        panel: _app.surface,
        panel2: _app.surface2,
        fg: _app.text,
        muted: glass ? const Color(0xffb4bfd0) : _app.muted,
        border: _app.border,
        borderStrong: _app.borderStrong,
        accent: _app.accent,
        accentStrong: _app.accentStrong,
        onAccent: _app.onAccent,
        ok: _app.ok,
        warn: _app.warn,
        danger: glass ? const Color(0xfffca5a5) : _app.danger,
        glow: const Color(0x1a2f9fe0),
        radius: 12,
        radiusSm: 6,
        surface: glass ? const Color(0xb80e1422) : _app.surface,
        accentSoft: const Color(0x1f2f9fe0),
        faint: _app.faint,
      );
    case Appearance.paper:
    case Appearance.contrast:
      return DemoLook(
        chat: chat,
        bg: chat.bg,
        panel: chat.composerBg,
        panel2: chat.cardBg,
        fg: chat.fg,
        muted: chat.muted,
        border: chat.border,
        borderStrong: chat.cardBorder,
        accent: chat.accent,
        accentStrong: chat.link,
        onAccent: chat.accentFg,
        ok: chat.ok,
        warn: chat.warn,
        danger: chat.danger,
        glow: const Color(0x00000000),
        radius: 12,
        radiusSm: 6,
        surface: chat.subtle,
        accentSoft: chat.accent.withValues(alpha: 0.12),
        faint: chat.muted,
      );
    case null:
      return DemoLook.of(chat, webDemo: false);
  }
}
