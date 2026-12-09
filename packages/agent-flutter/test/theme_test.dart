// The look from the web chat's tokens: the cascade (light, dark, a skin, a preset, the host's),
// the seven presets (generated from agent-web-ui), every text colour readable over its surface.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  test('the seven presets, in their order', () {
    expect(chatPresetIds, [
      'graphite',
      'paper',
      'liquid',
      'frost',
      'terminal',
      'contrast',
      'orchid',
    ]);
    expect(chatPresetIdOf(' Paper '), 'paper');
    expect(chatPresetIdOf('nope'), isNull);
  });

  test('light and dark defaults are the stylesheet\'s', () {
    final light = AgentChatTheme.resolve();
    final dark = AgentChatTheme.resolve(platformBrightness: Brightness.dark);
    expect(light.bg, const Color(0xffffffff));
    expect(dark.bg, const Color(0xff0f1115));
    expect(light.icon, light.muted, reason: 'var(--awr-muted)');
    expect(light.radius, 12);
    expect(light.fontSize, 14);
  });

  test("a preset's scheme and skin, unless the host sets one", () {
    final paper = AgentChatTheme.resolve(preset: 'paper', platformBrightness: Brightness.dark);
    expect(paper.brightness, Brightness.light);
    expect(paper.bg, const Color(0xfffbf7ef));
    expect(paper.radius, 10);
    expect(paper.font.family, 'Iowan Old Style');
    final forced = AgentChatTheme.resolve(preset: 'paper', theme: 'dark');
    expect(forced.brightness, Brightness.dark);
    final liquid = AgentChatTheme.resolve(preset: 'liquid');
    expect(liquid.skin, 'glass');
    expect(liquid.fg, const Color(0xfff6f4ff), reason: 'the mapping: --awr-fg from the palette');
    expect(AgentChatTheme.resolve(preset: 'terminal').density, 0.8);
  });

  test("the host's tokens win", () {
    final t = AgentChatTheme.resolve(preset: 'graphite', extra: {'--awr-accent': '#ff0000'});
    expect(t.accent, const Color(0xffff0000));
  });

  test('CSS colours, shadows and fonts', () {
    expect(parseCssColor('#abc'), const Color(0xffaabbcc));
    expect(parseCssColor('rgb(255 0 0 / 0.5)')!.a, closeTo(0.5, 0.01));
    expect(parseCssColor('color-mix(in srgb, #000000 50%, transparent)')!.a, closeTo(0.5, 0.01));
    expect(parseCssShadows('none'), isEmpty);
    expect(
      parseCssShadows('0 1px 0 rgb(255 255 255 / 0.03), 0 8px 24px rgb(0 0 0 / 0.25)'),
      hasLength(2),
    );
    expect(parseFontStack("ui-monospace, 'SF Mono', Menlo").family, 'SF Mono');
  });

  for (final preset in [null, ...chatPresetIds]) {
    for (final b in Brightness.values) {
      test('readable: ${preset ?? 'default'} ${b.name}', () {
        final t = AgentChatTheme.resolve(preset: preset, platformBrightness: b);
        if (t.isGlass) return; // translucent panes: the web's skin test covers its backdrop
        for (final (name, fg, bg) in [
          ('fg/bg', t.fg, t.bg),
          ('fg/assistant', t.fg, t.assistantBg),
          ('user', t.userFg, t.userBg),
          ('accent button', t.accentFg, t.accentFill),
        ]) {
          expect(AgentChatTheme.contrast(fg, bg), greaterThanOrEqualTo(4.5), reason: name);
        }
        expect(AgentChatTheme.contrast(t.muted, t.bg), greaterThanOrEqualTo(4.0), reason: 'muted');
      });
    }
  }
}
