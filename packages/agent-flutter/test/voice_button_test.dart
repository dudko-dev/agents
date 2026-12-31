// The button into a conversation in the message box (Send's place while there is nothing to send),
// "/voice", and the header where there is no message box. The guards: a press meant for Stop or
// Send never opens the microphone, nor does a key held down.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:flutter/gestures.dart' show PointerDeviceKind;
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/voice_rig.dart';

const _phone = Size(390, 844);
const _desktop = Size(1100, 700);
const _instant = VoiceScreenOptions(confirm: false);

final _box = find.byKey(const ValueKey('composer-input'));
final _send = find.byKey(const ValueKey('composer-send'));
final _stop = find.byKey(const ValueKey('composer-stop'));

Finder get _entry => voiceKey('entry');

bool _enabled(WidgetTester tester, Finder button) =>
    tester
        .widget<Semantics>(find.descendant(of: button, matching: find.byType(Semantics)).first)
        .properties
        .enabled !=
    false;

Future<void> _tabTo(WidgetTester tester, Finder what) async {
  for (var i = 0; i < 40; i++) {
    final at = FocusManager.instance.primaryFocus?.context;
    final found = what.evaluate();
    if (at != null && found.isNotEmpty) {
      var inside = false;
      final target = found.single;
      at.visitAncestorElements((e) {
        if (e == target) inside = true;
        return !inside;
      });
      if (inside) return;
    }
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pump();
  }
  fail('no way to $what by the keyboard');
}

void main() {
  group('the button in the message box', () {
    testWidgets('stands where Send stands while there is nothing to send', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      for (final size in [_phone, _desktop]) {
        await r.pump(size: size);
        expect(_entry, findsOneWidget);
        expect(_send, findsNothing);
        expect(find.byTooltip(r.labels.t('voice.title')), findsOneWidget);
        await tester.enterText(_box, 'a question');
        await r.settle();
        expect(_entry, findsNothing);
        expect(_send, findsOneWidget);
        await tester.enterText(_box, '');
        await r.settle();
        expect(_entry, findsOneWidget);
        expect(_send, findsNothing);
      }
    });

    testWidgets('a tap starts, or opens the dialog when something is to be asked', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump(size: _phone);
      await r.tap(_entry);
      expect(r.starts, hasLength(1));

      final asked = VoiceRig(tester, options: voiceFull);
      await asked.pump(size: _desktop);
      await asked.tap(_entry);
      expect(voiceKey('dialog'), findsOneWidget);
      expect(asked.starts, isEmpty);
    });

    testWidgets('while a conversation is on there is none, the header says it is', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      await r.pump(size: _desktop);
      expect(_entry, findsNothing);
      expect(voiceKey('timer'), findsOneWidget);
    });

    testWidgets('a chat without the message box, or asked so, has it in the header', (
      tester,
    ) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump(
        size: _desktop,
        build: (r) => AgentChat(controller: r.chat, voice: r.voice, showComposer: false),
      );
      expect(_box, findsNothing);
      expect(_entry, findsOneWidget);
      await r.tap(_entry);
      expect(r.starts, hasLength(1));

      final header = VoiceRig(
        tester,
        options: const VoiceScreenOptions(confirm: false, buttonPlace: VoiceButtonPlace.header),
      );
      await header.pump(size: _desktop);
      expect(_entry, findsOneWidget);
      expect(_send, findsOneWidget);
    });

    testWidgets('turned off, it starts nothing, and there is no /voice', (tester) async {
      final r = VoiceRig(tester, options: const VoiceScreenOptions(confirm: false, disabled: true));
      await r.pump(size: _desktop);
      expect(_enabled(tester, _entry), isFalse);
      await r.tap(_entry);
      expect(r.starts, isEmpty);
      await tester.enterText(_box, '/voice');
      await r.settle();
      expect(find.text('/voice'), findsOneWidget, reason: 'only what was typed');
    });
  });

  group('/voice', () {
    for (final running in [false, true]) {
      testWidgets('starts from the box, agent ${running ? 'working' : 'idle'}', (tester) async {
        final r = VoiceRig(tester, options: _instant);
        await r.pump(size: _desktop);
        if (running) {
          r.chat.status('running');
          await r.settle();
        }
        await tester.enterText(_box, '/voice ');
        await tester.sendKeyEvent(LogicalKeyboardKey.enter);
        await r.settle();
        expect(r.starts, hasLength(1));
        expect(r.chat.calls, isEmpty, reason: 'no message');
        expect(tester.widget<TextField>(_box).controller!.text, '');
      });
    }

    testWidgets('picked from the palette', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump(size: _desktop);
      await tester.tap(_box);
      await tester.enterText(_box, '/voi');
      await r.settle();
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await r.settle();
      expect(r.starts, hasLength(1));
      expect(r.chat.calls, isEmpty);
    });
  });

  group('guard: a press meant for Stop or Send opens no microphone', () {
    testWidgets('begun on Stop, the run over before the finger is up', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump(size: _phone);
      r.chat.status('running');
      await r.settle();
      final press = await tester.startGesture(tester.getCenter(_stop));
      r.chat.status('ready');
      await tester.pump();
      expect(_entry, findsOneWidget);
      await press.up();
      await r.settle();
      expect(r.starts, isEmpty);
    });

    testWidgets('begun on Send, the box emptied before the finger is up', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump(size: _phone);
      await tester.enterText(_box, 'a question');
      await r.settle();
      final press = await tester.startGesture(tester.getCenter(_send));
      await tester.enterText(_box, '');
      await tester.pump(const Duration(milliseconds: 100));
      await press.up();
      await r.settle();
      expect(r.starts, isEmpty);
      expect(r.chat.calls, isEmpty);
    });

    testWidgets('a tap within 700 ms of the change, then one after it', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump(size: _phone);
      r.chat.status('running');
      await r.settle();
      r.chat.status('ready');
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));
      await tester.tap(_entry);
      await tester.pump();
      expect(r.starts, isEmpty);
      await tester.pump(const Duration(milliseconds: 200));
      await tester.tap(_entry);
      await tester.pump();
      expect(r.starts, hasLength(1));
    });

    testWidgets('a press begun within it and let go after it', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump(size: _phone);
      r.chat.status('running');
      await r.settle();
      r.chat.status('ready');
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));
      final press = await tester.startGesture(tester.getCenter(_entry));
      await tester.pump(const Duration(milliseconds: 150));
      await press.up();
      await tester.pump();
      expect(r.starts, isEmpty);
    });

    testWidgets('Enter within 700 ms of the change', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump(size: _desktop);
      r.chat.status('running');
      await r.settle();
      r.chat.status('ready');
      await tester.pump();
      await _tabTo(tester, _entry);
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      expect(r.starts, isEmpty);
      await tester.pump(const Duration(milliseconds: 800));
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      expect(r.starts, hasLength(1));
    });

    testWidgets('the second tap of a double one on End', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump(size: _desktop);
      await r.show(voiceOn());
      r.state.value = voiceOff;
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 150));
      await tester.tap(_entry);
      await tester.pump();
      expect(r.starts, isEmpty);
      await tester.pump(const Duration(milliseconds: 600));
      await tester.tap(_entry);
      await tester.pump();
      expect(r.starts, hasLength(1));
    });

    testWidgets('the second tap of a double one on Close, after a conversation failed', (
      tester,
    ) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump(size: _desktop);
      r.state.value = VoiceViewState(error: StateError('no'));
      await tester.pump();
      // Long after it failed: the button waited under the bar.
      await tester.pump(const Duration(seconds: 2));
      await tester.tap(find.byKey(const ValueKey('voice-dismiss')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 150));
      await tester.tap(_entry);
      await tester.pump();
      expect(r.starts, isEmpty);
      await tester.pump(const Duration(milliseconds: 600));
      await tester.tap(_entry);
      await tester.pump();
      expect(r.starts, hasLength(1));
    });

    testWidgets('a box first built while a conversation is on holds the button after it too', (
      tester,
    ) async {
      final r = VoiceRig(tester, start: voiceOn(), options: _instant);
      await r.pump(size: _desktop);
      r.state.value = voiceOff;
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 150));
      await tester.tap(_entry);
      await tester.pump();
      expect(r.starts, isEmpty);
      await tester.pump(const Duration(milliseconds: 600));
      await tester.tap(_entry);
      await tester.pump();
      expect(r.starts, hasLength(1));
    });

    testWidgets('a conversation first offered while Stop stands there', (tester) async {
      final offered = ValueNotifier(false);
      final r = VoiceRig(tester, options: _instant);
      await r.pump(
        size: _desktop,
        build: (r) => ValueListenableBuilder(
          valueListenable: offered,
          builder: (context, on, _) => AgentChat(controller: r.chat, voice: on ? r.voice : null),
        ),
      );
      r.chat.status('running');
      await r.settle();
      offered.value = true;
      await tester.pump();
      r.chat.status('ready');
      await tester.pump();
      await tester.tap(_entry);
      await tester.pump();
      expect(r.starts, isEmpty);
      await tester.pump(const Duration(seconds: 1));
    });

    testWidgets('the box moved by the host keeps what it holds', (tester) async {
      final wrapped = ValueNotifier(false);
      final r = VoiceRig(tester, options: _instant);
      await r.pump(
        size: _desktop,
        build: (r) => ValueListenableBuilder(
          valueListenable: wrapped,
          builder: (context, moved, _) => AgentChat(
            controller: r.chat,
            voice: r.voice,
            composerBuilder: moved
                ? (context, s, box) => Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [const Text('a notice'), box],
                  )
                : null,
          ),
        ),
      );
      await tester.enterText(_box, 'typed');
      await r.settle();
      await tester.enterText(_box, '');
      await tester.pump();
      wrapped.value = true;
      await tester.pump();
      expect(find.text('a notice'), findsOneWidget);
      await tester.tap(_entry);
      await tester.pump();
      expect(r.starts, isEmpty);
      await tester.pump(const Duration(seconds: 1));
    });

    testWidgets('a run stopped during a conversation that then ends', (tester) async {
      final r = VoiceRig(tester, options: _instant, start: voiceOn());
      await r.pump(size: _desktop);
      await r.tap(named('Text'));
      r.chat.status('running');
      await r.settle();
      r.chat.status('ready');
      r.state.value = voiceOff;
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      await tester.tap(_entry);
      await tester.pump();
      expect(r.starts, isEmpty);
    });
  });

  group('guard: the start dialog opens under the finger and takes no press at first', () {
    Future<VoiceRig> opened(WidgetTester tester) async {
      final r = VoiceRig(tester, options: const VoiceScreenOptions(warnAutopilot: true));
      await r.pump(size: _phone);
      await tester.tap(_entry);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      return r;
    }

    testWidgets('neither button that starts, the one that cancels does', (tester) async {
      final r = await opened(tester);
      for (final button in ['begin', 'begin-asking']) {
        await tester.tap(voiceKey(button), warnIfMissed: false);
        await tester.pump();
      }
      expect(r.starts, isEmpty);
      expect(voiceKey('dialog'), findsOneWidget);
      await r.tap(voiceKey('cancel'));
      expect(voiceKey('dialog'), findsNothing);
    });

    testWidgets('a press begun then and let go later is not one', (tester) async {
      final r = await opened(tester);
      final finger = await tester.startGesture(
        tester.getCenter(voiceKey('begin')),
        kind: PointerDeviceKind.touch,
      );
      await tester.pump(const Duration(seconds: 1));
      await finger.up();
      await r.settle();
      expect(r.starts, isEmpty);
      await r.tap(voiceKey('begin'));
      expect(r.starts.single.autopilot, isTrue);
    });
  });

  group('guard: a key held down is one press', () {
    testWidgets('repeats on the button start nothing more', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump(size: _desktop);
      await _tabTo(tester, _entry);
      await tester.sendKeyDownEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      for (var i = 0; i < 3; i++) {
        await tester.sendKeyRepeatEvent(LogicalKeyboardKey.enter);
        await tester.pump();
      }
      await tester.sendKeyUpEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      expect(r.starts, hasLength(1));
    });
  });
}
