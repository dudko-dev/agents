// Every state of the screen, the bar, the card and the dialog, on small windows and with large
// text, from right to left and in every language: nothing overflows, no button is cut, covered or
// off the screen.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/voice/screen/parts.dart' show WholeWords;
import 'package:dudko_agent_flutter/voice_screen.dart' show pressSettles;
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/voice_rig.dart';

const _sizes = [Size(320, 568), Size(568, 320), Size(390, 844), Size(844, 390), Size(1280, 500)];

/// The parts looked at.
Finder get _parts => find.byWidgetPredicate(
  (w) =>
      w.key is ValueKey<String> &&
      const [
        'voice-screen',
        'voice-dock',
        'voice-tasks-dock',
        'voice-side',
        'voice-dialog',
        'voice-timer',
        'voice-autopilot',
        'voice-entry',
      ].contains((w.key! as ValueKey<String>).value),
);

/// What is cut, covered or off the screen, in words.
Future<List<String>> _faults(WidgetTester tester) async {
  final out = <String>[];
  final window = Offset.zero & tester.view.physicalSize;
  if (tester.takeException() case final error?) out.add('$error'.split('\n').first);
  // The state in large letters: no word of it is broken.
  for (final p in tester.renderObjectList<RenderParagraph>(
    find.descendant(of: find.byType(WholeWords), matching: find.byType(RichText)),
  )) {
    if (p.getMinIntrinsicWidth(double.infinity) > p.constraints.maxWidth + 0.5) {
      out.add('"${p.text.toPlainText()}" is broken inside a word');
    }
  }
  final dialog = voiceKey('dialog').evaluate().isNotEmpty;
  for (final part in (dialog ? voiceKey('dialog') : _parts).evaluate().toList()) {
    final one = find.byElementPredicate((e) => e == part);
    final box = tester.getRect(one);
    final name = '${part.widget.key}';
    if (box.left < -0.5 || box.right > window.right + 0.5) out.add('$name: off the side $box');
    // Words: inside their part, and whole but for the names and what was overheard.
    for (final e in find.descendant(of: one, matching: find.byType(RichText)).evaluate().toList()) {
      final p = e.renderObject! as RenderParagraph;
      final words = p.text.toPlainText();
      final r = tester.getRect(find.byElementPredicate((x) => x == e));
      if (r.left < box.left - 1 || r.right > box.right + 1) out.add('$name: "$words" sticks out');
      if (p.overflow != TextOverflow.ellipsis && p.didExceedMaxLines) out.add('"$words" is cut');
    }
    for (final e
        in find
            .descendant(
              of: one,
              matching: find.byWidgetPredicate(
                (w) => w is Semantics && w.properties.button == true,
              ),
              matchRoot: true,
            )
            .evaluate()
            .toList()) {
      final button = find.byElementPredicate((x) => x == e);
      bool whole(Rect r) =>
          window.inflate(0.5).contains(r.topLeft) && window.inflate(0.5).contains(r.bottomRight);
      if (button.hitTestable().evaluate().isEmpty || !whole(tester.getRect(button))) {
        await Scrollable.ensureVisible(e, alignment: 0.5);
        await tester.pump();
      }
      final r = tester.getRect(button);
      final what = '$name: ${(e.widget as Semantics).properties.label ?? ''} $r';
      if (button.hitTestable().evaluate().isEmpty) out.add('$what is covered');
      if (!whole(r)) {
        out.add('$what is off the screen');
      }
    }
  }
  return out;
}

void main() {
  setUpAll(loadVoiceFonts);

  Future<List<String>> look(
    VoiceRig r,
    Size size, {
    double scale = 1,
    TextDirection? direction,
    String? locale,
    Iterable<String>? states,
  }) async {
    final out = <String>[];
    r.voice.options = voiceFull;
    r.state.value = voiceOff;
    await r.pump(
      size: size,
      scale: scale,
      direction: direction,
      locale: locale,
      coarse: size.shortestSide < 500,
    );
    Future<void> check(String what) async {
      for (final fault in await _faults(r.tester)) {
        out.add('${size.width.round()}x${size.height.round()} x$scale $what: $fault');
      }
    }

    for (final key in states ?? voiceStates.keys) {
      r.state.value = voiceStates[key]!;
      await r.tester.pump();
      // What appears by itself takes no press at first.
      await r.tester.pump(pressSettles);
      // The way out needs no scrolling.
      final end = named(r.labels.t(key == 'error' ? 'voice.retry' : 'voice.end'));
      if (end.hitTestable().evaluate().isEmpty) out.add('$size x$scale $key: no way out in view');
      await check(key);
    }
    // The same beside the message box.
    r.state.value = voiceStates['waiting']!;
    await r.tester.pump();
    await r.tap(named(r.labels.t('voice.text')).first);
    await check('text');
    r.state.value = voiceOff;
    // A conversation just ended: its button takes no press at first.
    await r.settle();
    // With background tasks: on the screen, beside the message box and after the conversation.
    for (final key in ['listening', 'speaking', 'waiting', 'closing', 'error', 'off']) {
      r.state.value = voiceOff;
      await r.settle();
      r.tasks.value = voiceTasksSome();
      r.state.value = voiceStates[key] ?? voiceOff;
      await r.tester.pump();
      await r.tester.pump(pressSettles);
      await check('tasks, $key');
      if (key == 'listening' && voiceKey('screen').evaluate().isNotEmpty) {
        await r.tap(named(r.labels.t('voice.text')).first);
        await check('tasks, text');
      }
      if (voiceKey('tasks-line').evaluate().isNotEmpty) {
        await r.tap(voiceKey('tasks-line'));
        await check('tasks, $key, opened');
        await r.tap(voiceKey('tasks-line'));
      }
      r.tasks.value = const [];
    }
    r.state.value = voiceOff;
    await r.settle();
    for (final warn in [true, false]) {
      r.voice.options = voiceFull.copyWith(warnAutopilot: warn);
      await r.tester.pump();
      await r.tap(voiceKey('entry'));
      for (final key in ['begin', 'cancel', if (warn) 'begin-asking']) {
        if (voiceKey(key).hitTestable().evaluate().isEmpty) out.add('$size x$scale: no $key');
      }
      await check('dialog');
      await r.tap(voiceKey('cancel'));
    }
    return out;
  }

  testWidgets('a state in one long word is smaller, not broken', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Material(
          child: Center(
            child: SizedBox(
              width: 150,
              child: WholeWords('Wiederherstellungsversuch', style: TextStyle(fontSize: 20)),
            ),
          ),
        ),
      ),
    );
    expect(await _faults(tester), isEmpty);
    expect(tester.getSize(find.byType(RichText)).height, lessThan(30));
  });

  for (final size in _sizes) {
    for (final scale in [1.0, 2.0]) {
      testWidgets('${size.width.round()}x${size.height.round()}, text x$scale', (tester) async {
        final r = VoiceRig(tester);
        expect(await look(r, size, scale: scale), isEmpty);
        expect(
          await look(r, size, scale: scale, direction: TextDirection.rtl, locale: 'ar'),
          isEmpty,
        );
      });
    }
  }

  for (final tag in agentLabelLocales) {
    testWidgets('in $tag', (tester) async {
      final r = VoiceRig(tester);
      final out = <String>[];
      for (final (size, scale) in [
        (const Size(320, 568), 1.0),
        (const Size(568, 320), 1.0),
        (const Size(320, 568), 2.0),
        (const Size(568, 320), 2.0),
        (const Size(1100, 700), 1.0),
      ]) {
        out.addAll(await look(r, size, scale: scale, locale: tag));
      }
      expect(out, isEmpty);
    });
  }
}
