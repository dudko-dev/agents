// The screen of a conversation by voice in the chat: what stands where, what a tap does and what
// never happens without one. The cases of agent-web-react's `e2e/voice-screen.spec.ts`.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/voice/screen/orb.dart';
import 'package:dudko_agent_flutter/src/voice/screen/parts.dart';
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'helpers/voice_rig.dart';

const _phone = Size(390, 844);
const _side = Size(844, 390);
const _desktop = Size(1100, 700);
const _instant = VoiceScreenOptions(confirm: false, ways: twoWays);

final _box = find.byKey(const ValueKey('composer-input'));

/// The indicator is drawn, on the screen and over everything: whatever lies there is not on it.
void expectIndicator(WidgetTester tester, String at) {
  final shown = [
    for (final key in ['timer', 'float'])
      for (final e in voiceKey(key).evaluate())
        if (tester.view.physicalSize.contains(
          tester.getCenter(find.byElementPredicate((x) => x == e)),
        ))
          (key, e),
  ];
  expect(shown, isNotEmpty, reason: '$at: no indicator');
}

FocusNode? get _focus => FocusManager.instance.primaryFocus;

/// Whether the focus is inside [what].
bool focusIn(Finder what) {
  final at = _focus?.context;
  if (at == null) return false;
  final views = what.evaluate().toSet();
  var inside = views.contains(at);
  at.visitAncestorElements((e) {
    inside = inside || views.contains(e);
    return !inside;
  });
  return inside;
}

/// A tap whole in one call: what follows sees only what ran inside it, no microtask and no frame.
void tapNow(WidgetTester tester, Finder what) {
  final pointer = TestPointer(77);
  final at = tester.getCenter(what);
  tester.binding.handlePointerEvent(pointer.down(at));
  tester.binding.handlePointerEvent(pointer.up());
}

void main() {
  setUpAll(loadVoiceFonts);

  group('the chat with it', () {
    testWidgets('without the option there is no way in and nothing of it', (tester) async {
      final r = VoiceRig(tester);
      await r.pump(build: (r) => AgentChat(controller: r.chat));
      for (final key in ['entry', 'timer', 'screen', 'dock', 'status', 'float']) {
        expect(voiceKey(key), findsNothing, reason: key);
      }
      expect(_box, findsOneWidget);
    });

    testWidgets('a phone: the screen in place of the chat, the draft kept under it', (
      tester,
    ) async {
      final r = VoiceRig(tester);
      await r.pump();
      await tester.enterText(_box, 'half a thought');
      await r.show(voiceOn());
      expect(voiceKey('screen'), findsOneWidget);
      expect(_box, findsNothing, reason: 'not drawn, not in reach');
      expect(find.text('Listening'), findsOneWidget);
      // "Text": the box beside the conversation, then back.
      await r.tap(named('Text'));
      expect(voiceKey('screen'), findsNothing);
      expect(voiceKey('dock'), findsOneWidget);
      expect(tester.widget<TextField>(_box).controller!.text, 'half a thought');
      await r.tap(named(r.labels.t('voice.backToVoice')));
      expect(voiceKey('screen'), findsOneWidget);
      await r.show(voiceOff);
      expect(voiceKey('screen'), findsNothing);
      expect(tester.widget<TextField>(_box).controller!.text, 'half a thought');
      expect(r.starts, isEmpty);
    });

    testWidgets('a desktop: the bar in the message box’s place', (tester) async {
      final r = VoiceRig(tester);
      await r.pump(size: _desktop);
      await tester.enterText(_box, 'a draft');
      await r.show(voiceOn());
      expect(voiceKey('dock'), findsOneWidget);
      expect(voiceKey('screen'), findsNothing);
      expect(_box, findsNothing);
      await r.tap(named('Text'));
      expect(tester.widget<TextField>(_box).controller!.text, 'a draft');
      expect(voiceKey('dock'), findsOneWidget);
      await r.tap(named(r.labels.t('voice.backToVoice')));
      expect(_box, findsNothing);
      await r.tap(named('End'));
      expect(r.calls, ['end']);
    });

    testWidgets('the header’s indicator goes to the chat and back', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      await r.pump();
      await r.tap(voiceKey('timer'));
      expect(voiceKey('screen'), findsNothing);
      expect(voiceKey('dock'), findsOneWidget);
      await r.tap(voiceKey('timer'));
      expect(voiceKey('screen'), findsOneWidget);
    });

    testWidgets('what the screen cannot show brings the chat forward', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      await r.pump();
      r.voice.options = const VoiceScreenOptions(needsChat: true);
      await r.settle();
      expect(voiceKey('screen'), findsNothing);
      expect(voiceKey('dock'), findsOneWidget);
      r.voice.options = const VoiceScreenOptions();
      await r.settle();
      expect(voiceKey('screen'), findsOneWidget);
    });

    testWidgets('the message box’s own microphone and voice button are away in a conversation', (
      tester,
    ) async {
      final asked = <({bool? mic, bool? message})>[];
      final r = VoiceRig(tester);
      await r.pump(
        size: _desktop,
        build: (r) => AgentChat(
          controller: r.chat,
          voice: r.voice,
          voiceMessage: _message,
          composerBuilder: (context, _, composer) {
            final c = composer as AgentComposer;
            asked.add((mic: c.showMic, message: c.voiceMessage != null));
            return composer;
          },
        ),
      );
      expect(asked.last, (mic: true, message: true));
      await r.show(voiceOn());
      expect(asked.last, (mic: false, message: false));
      await r.show(voiceOff);
      expect(asked.last, (mic: true, message: true));
    });

    testWidgets('a request asked here is not asked a second time by the chat', (tester) async {
      final r = VoiceRig(tester);
      await r.pump(size: _desktop);
      r.chat.events([
        {'type': 'run.start', 'goal': 'go'},
        {
          'type': 'tool.approval-requested',
          'id': 'a1',
          'name': 'write_file',
          'input': {'path': 'reports/sales-december.md'},
          'readOnly': false,
        },
      ]);
      await r.settle();
      final card = find.byType(ToolApprovalPrompt);
      expect(card, findsOneWidget);
      await r.show(voiceOn(approval: voiceRequest));
      expect(card, findsNothing);
      expect(voiceKey('ask-a1'), findsOneWidget);
      await r.show(voiceOn());
      expect(card, findsOneWidget);
    });
  });

  group('guard: the microphone’s indicator', () {
    testWidgets('while the microphone is not off, in every layout and view', (tester) async {
      final r = VoiceRig(tester);
      for (final size in [_phone, _side, _desktop, const Size(320, 568), const Size(568, 320)]) {
        await r.pump(size: size);
        for (final MapEntry(:key, :value) in voiceStates.entries) {
          await r.show(value);
          final at = '$size $key';
          if (value.microphone == VoiceMicrophone.off) {
            expect(voiceKey('timer'), findsNothing, reason: at);
          } else {
            expectIndicator(tester, at);
          }
        }
        await r.show(voiceOn(muted: true));
        expectIndicator(tester, '$size muted');
        await r.tap(named('Text'));
        expectIndicator(tester, '$size text');
        await r.show(voiceOff);
        expect(voiceKey('timer'), findsNothing);
      }
    });

    testWidgets('a tablet with both panels: a row of its own, and the header fits', (tester) async {
      final r = VoiceRig(tester);
      late ChatStore store;
      await tester.runAsync(() async {
        store = ChatStore(await newDatabaseFactoryMemory().openDatabase('tablet'));
      });
      Widget build(VoiceRig r) => AgentChat(
        key: const ValueKey('chat'),
        controller: r.chat,
        voice: r.voice,
        history: store,
        defaultHistoryOpen: true,
        files: VirtualFileSystem(),
        // Panels as wide as these leave a tablet's column about 230 px, as the app's do.
        historyWidth: 270,
        filesWidth: 270,
        coarsePointer: true,
        locale: 'it',
        headerStart: const SizedBox(width: 40, height: 24),
        headerEnd: const SizedBox(width: 44, height: 44),
        headerStyle: const ChatHeaderStyle(margin: EdgeInsets.symmetric(horizontal: 20)),
      );
      final title = find.byKey(const ValueKey('files-open'));
      // The row is under the header: lower than the header's own buttons.
      bool below(Finder what) => tester.getTopLeft(what).dy >= tester.getBottomLeft(title).dy;
      for (final (width, scale) in const [(768.0, 1.0), (900.0, 1.0), (1024.0, 2.0)]) {
        final at = '$width x$scale';
        await r.show(voiceOff);
        await r.pump(size: Size(width, 1024), scale: scale, build: build);
        if (find.byKey(const ValueKey('files-add')).evaluate().isEmpty) await r.tap(title);
        expect(find.byKey(const ValueKey('files-add')), findsOneWidget, reason: at);
        expect(tester.takeException(), isNull, reason: '$at offer');
        expect(voiceKey('entry'), findsOneWidget, reason: at);
        expect(voiceKey('entry').hitTestable(), findsOneWidget, reason: at);
        if (width == 768) expect(below(voiceKey('entry')), isTrue, reason: '$at: in the header');
        await r.show(voiceOn(autopilot: true));
        expect(tester.takeException(), isNull, reason: '$at on');
        expect(below(voiceKey('timer')), isTrue, reason: '$at on: in the header');
        expectIndicator(tester, at);
      }
      // A wide window has room for it among the header's buttons.
      await r.pump(size: const Size(1600, 1000), build: build);
      expect(below(voiceKey('timer')), isFalse);
    });

    testWidgets('without a header, and with one of the host’s own', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      for (final size in [_phone, _desktop]) {
        await r.pump(
          size: size,
          build: (r) => AgentChat(controller: r.chat, voice: r.voice, showHeader: false),
        );
        expect(voiceKey('timer'), findsOneWidget);
        expectIndicator(tester, 'no header $size');
        await r.pump(
          size: size,
          build: (r) => AgentChat(
            controller: r.chat,
            voice: r.voice,
            headerBuilder: (_, _, _) => const SizedBox(height: 40, child: Text('mine')),
          ),
        );
        expect(voiceKey('timer'), findsNothing);
        expect(voiceKey('float'), findsOneWidget);
        expectIndicator(tester, 'own header $size');
        await r.show(voiceOff);
        expect(voiceKey('float'), findsNothing);
        await r.show(voiceOn());
      }
    });

    testWidgets('over a side panel that covers a narrow chat', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      late ChatStore store;
      await tester.runAsync(() async {
        store = ChatStore(await newDatabaseFactoryMemory().openDatabase('voice'));
      });
      await r.pump(
        build: (r) =>
            AgentChat(controller: r.chat, voice: r.voice, history: store, defaultHistoryOpen: true),
      );
      expect(voiceKey('float'), findsOneWidget);
      expectIndicator(tester, 'panel');
    });

    testWidgets('over a sheet, over a dialog on it, and gone with them', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      await r.pump();
      final context = tester.element(find.byType(AgentChat));
      expect(voiceKey('float'), findsNothing);
      showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        builder: (_) => const SizedBox.expand(child: Text('sheet')),
      );
      await r.settle();
      expect(voiceKey('float'), findsOneWidget);
      showDialog<void>(
        context: context,
        builder: (_) => const Dialog.fullscreen(child: Text('dialog')),
      );
      await r.settle();
      // Above the last of them: the overlay draws its entries in this order.
      final painted = find.byWidgetPredicate(
        (w) => w.key == const ValueKey('voice-float') || (w is Text && w.data == 'dialog'),
      );
      expect(painted, findsNWidgets(2));
      expect(tester.widget(painted.last).key, const ValueKey('voice-float'));
      // It tells the time, and never takes a tap.
      await r.show(voiceOn(elapsedSeconds: 765));
      expect(find.descendant(of: voiceKey('float'), matching: find.text('12:45')), findsOneWidget);
      final hit = tester.hitTestOnBinding(tester.getCenter(voiceKey('float')));
      final face = tester.renderObject(voiceKey('float'));
      expect(hit.path.any((e) => e.target == face), isFalse);
      // The microphone goes off under them.
      await r.show(voiceOff);
      expect(voiceKey('float'), findsNothing);
      await r.show(voiceOn());
      expect(voiceKey('float'), findsOneWidget);
      Navigator.of(context).pop();
      Navigator.of(context).pop();
      await r.settle();
      expect(voiceKey('float'), findsNothing);
      expect(voiceKey('timer'), findsOneWidget);
    });

    testWidgets('over a page of the outer navigator, and with the chat kept out of sight', (
      tester,
    ) async {
      final r = VoiceRig(tester, start: voiceOn());
      final root = GlobalKey<NavigatorState>();
      await r.pump(
        around: (chat) => Navigator(
          key: root,
          onGenerateRoute: (_) => MaterialPageRoute<void>(
            builder: (_) => Navigator(
              onGenerateRoute: (_) =>
                  MaterialPageRoute<void>(builder: (_) => Material(child: chat)),
            ),
          ),
        ),
      );
      expect(voiceKey('float'), findsNothing);
      root.currentState!.push(
        MaterialPageRoute<void>(builder: (_) => const Material(child: Text('page'))),
      );
      await r.settle();
      expect(voiceKey('float'), findsOneWidget);
      root.currentState!.pop();
      await r.settle();
      expect(voiceKey('float'), findsNothing);
      await r.pump(
        around: (chat) => IndexedStack(index: 1, children: [chat, const Text('settings')]),
      );
      expect(voiceKey('float'), findsOneWidget);
    });

    testWidgets('gone with the chat', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      await r.pump(around: (c) => IndexedStack(index: 1, children: [c, const Text('settings')]));
      expect(voiceKey('float'), findsOneWidget);
      await r.pump(build: (_) => const Text('nothing'));
      expect(voiceKey('float'), findsNothing);
      expect(tester.takeException(), isNull);
    });
  });

  group('guard: a start is the person’s tap', () {
    testWidgets('nothing starts by building, by a new state or by new options', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      for (final size in [_phone, _desktop]) {
        await r.pump(size: size);
        for (final state in voiceStates.values) {
          await r.show(state);
        }
        await r.show(voiceOff);
        r.voice.options = r.voice.options.copyWith(way: 'steps');
        await r.settle();
      }
      r.voice.options = voiceFull;
      await r.settle();
      expect(r.starts, isEmpty);
      expect(voiceKey('dialog'), findsNothing);
    });

    testWidgets('no dialog wanted: onStart runs inside the tap', (tester) async {
      final r = VoiceRig(tester, options: _instant);
      await r.pump();
      tapNow(tester, voiceKey('entry'));
      expect(r.starts, [const VoiceStartChoice(way: 'live')]);
    });

    testWidgets('the dialog: opening it starts nothing, Start does inside its tap', (tester) async {
      final r = VoiceRig(tester, options: const VoiceScreenOptions(ways: twoWays));
      await r.pump();
      await r.tap(voiceKey('entry'));
      expect(voiceKey('dialog'), findsOneWidget);
      expect(voiceKey('autopilot-warning'), findsNothing);
      expect(voiceKey('begin-asking'), findsNothing);
      expect(r.starts, isEmpty);
      await r.tap(voiceKey('way-steps'));
      expect(r.calls, ['way:steps']);
      expect(r.starts, isEmpty);
      tapNow(tester, voiceKey('begin'));
      expect(r.starts, [const VoiceStartChoice(way: 'steps')]);
      // Its buttons are done with, though they are still on the screen: a screen reader's second
      // press comes this way.
      tester.widget<VoiceWordButton>(voiceKey('begin')).onPressed();
      await r.settle();
      expect(r.starts, hasLength(1));
      expect(voiceKey('dialog'), findsNothing);
    });

    testWidgets(
      'Cancel, Escape and the system’s back start nothing; a tap beside it does nothing',
      (tester) async {
        final r = VoiceRig(tester, options: voiceFull);
        await r.pump(size: _desktop);
        for (final (name, close) in <(String, Future<void> Function())>[
          ('cancel', () => tester.tap(voiceKey('cancel'))),
          ('escape', () => tester.sendKeyEvent(LogicalKeyboardKey.escape)),
          ('back', () => tester.binding.handlePopRoute()),
        ]) {
          await r.tap(voiceKey('entry'));
          await tester.tapAt(const Offset(5, 300));
          await r.settle();
          expect(voiceKey('dialog'), findsOneWidget, reason: name);
          await close();
          await r.settle();
          expect(voiceKey('dialog'), findsNothing, reason: name);
        }
        expect(r.starts, isEmpty);
      },
    );

    testWidgets('Retry starts with the last choice, inside its tap', (tester) async {
      final r = VoiceRig(tester, options: voiceFull);
      for (final size in [_phone, _desktop]) {
        r.starts.clear();
        await r.pump(size: size);
        await r.tap(voiceKey('entry'));
        await r.tap(voiceKey('way-steps'));
        await r.tap(voiceKey('begin'));
        await r.show(voiceFailed);
        tapNow(tester, voiceKey('retry'));
        expect(r.starts, const [
          VoiceStartChoice(way: 'steps', autopilot: true),
          VoiceStartChoice(way: 'steps', autopilot: true),
        ]);
        await r.show(voiceOff);
      }
    });

    testWidgets('a host’s own retry takes its place', (tester) async {
      var retries = 0;
      final r = VoiceRig(tester, start: voiceFailed, retry: () => retries++);
      await r.pump();
      await tester.tap(voiceKey('retry'));
      expect(retries, 1);
      expect(r.starts, isEmpty);
    });

    testWidgets('disabled, or already on: open does nothing', (tester) async {
      final r = VoiceRig(tester, options: const VoiceScreenOptions(disabled: true, confirm: false));
      await r.pump();
      await tester.tap(voiceKey('entry'), warnIfMissed: false);
      r.voice.open(tester.element(find.byType(AgentChat)));
      r.voice.options = _instant;
      await r.show(voiceOn());
      r.voice.open(tester.element(find.byType(AgentChat)));
      await r.settle();
      expect(r.starts, isEmpty);
    });

    testWidgets('a dialog open when a conversation begins by other means does not come back', (
      tester,
    ) async {
      final r = VoiceRig(tester, options: voiceFull);
      await r.pump();
      await r.tap(voiceKey('entry'));
      expect(voiceKey('dialog'), findsOneWidget);
      await r.show(voiceOn());
      expect(voiceKey('dialog'), findsNothing);
      await r.show(voiceOff);
      expect(voiceKey('dialog'), findsNothing);
      expect(r.starts, isEmpty);
    });
  });

  group('guard: autopilot only after its warning', () {
    testWidgets('the plain Start with the warning shown', (tester) async {
      final r = VoiceRig(tester, options: voiceFull);
      await r.pump();
      await r.tap(voiceKey('entry'));
      expect(voiceKey('autopilot-warning'), findsOneWidget);
      expect(find.textContaining('“Ask”'), findsOneWidget);
      await tester.tap(voiceKey('begin'));
      expect(r.starts, [const VoiceStartChoice(way: 'live', autopilot: true)]);
    });

    testWidgets('not by "Start without autopilot", nor without the warning', (tester) async {
      final r = VoiceRig(tester, options: voiceFull);
      await r.pump();
      await r.tap(voiceKey('entry'));
      await r.tap(voiceKey('begin-asking'));
      r.voice.options = voiceFull.copyWith(warnAutopilot: false);
      await r.settle();
      await r.tap(voiceKey('entry'));
      await r.tap(voiceKey('begin'));
      r.voice.options = _instant;
      await r.settle();
      await r.tap(voiceKey('entry'));
      expect(r.starts, List.filled(3, const VoiceStartChoice(way: 'live')));
    });

    testWidgets('it is asked even with no dialog wanted', (tester) async {
      final r = VoiceRig(
        tester,
        options: const VoiceScreenOptions(
          confirm: false,
          warnAutopilot: true,
          approvalModeName: 'Careful',
        ),
      );
      await r.pump();
      await r.tap(voiceKey('entry'));
      expect(r.starts, isEmpty);
      expect(voiceKey('autopilot-warning'), findsOneWidget);
      expect(find.textContaining('“Careful”'), findsOneWidget);
    });

    testWidgets('the badge switches it off; without a way it only says so', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      for (final size in [_phone, _desktop]) {
        r.calls.clear();
        await r.pump(size: size);
        await r.tap(voiceKey('autopilot'));
        expect(r.calls, ['autopilot-off']);
      }
      await r.show(voiceOn(autopilot: false));
      expect(voiceKey('autopilot'), findsNothing);
      final plain = VoiceRig(tester, start: voiceOn(), autopilotOff: false, mute: false);
      await plain.pump(size: _desktop);
      expect(named(plain.labels.t('voice.autopilotOff')), findsNothing);
      expect(find.text('Autopilot'), findsOneWidget);
      expect(named('Microphone'), findsNothing);
    });
  });

  group('guard: an approval is a tap on Allow', () {
    for (final size in [_phone, _side, _desktop]) {
      testWidgets('its own buttons answer, $size', (tester) async {
        final r = VoiceRig(tester, start: voiceOn(approval: voiceRequest));
        await r.pump(size: size);
        expect(find.textContaining('“yes, create it”', findRichText: true), findsOneWidget);
        // Everything else there is: none of it allows.
        await r.tap(find.text('Create the file?'));
        await r.tap(named('Microphone'));
        await r.tap(voiceKey('timer'));
        await r.show(voiceOn(approval: voiceRequest, heard: 'yes, create it'));
        expect(r.calls.where((c) => c.startsWith('answer')), isEmpty);
        if (voiceKey('allow').evaluate().isEmpty) await r.tap(voiceKey('timer'));
        await r.tap(voiceKey('deny'));
        await r.tap(voiceKey('allow'));
        expect(r.calls.where((c) => c.startsWith('answer')), ['answer:a1:deny', 'answer:a1:allow']);
      });

      testWidgets('an announced action has only Stop, $size', (tester) async {
        final r = VoiceRig(tester, start: voiceOn(approval: voiceAnnounced));
        await r.pump(size: size);
        expect(voiceKey('allow'), findsNothing);
        expect(find.text('Sending in 5 seconds.', findRichText: true), findsOneWidget);
        await r.tap(find.text('Stop'));
        expect(r.calls, ['answer:a2:deny']);
      });
    }

    testWidgets('a tap begun on one request never answers the next', (tester) async {
      final r = VoiceRig(tester, start: voiceOn(approval: voiceRequest));
      await r.pump();
      final press = await tester.startGesture(tester.getCenter(voiceKey('allow')));
      await r.show(
        voiceOn(
          approval: const VoiceViewApproval(
            id: 'b',
            question: 'Delete the file reports/sales-december.md?',
            attempt: 0,
            waiting: true,
            title: 'Create the file?',
            detail: 'reports/sales-december.md · 2.1 kB',
            say: (allow: 'yes, create it', deny: 'no'),
          ),
        ),
      );
      await press.up();
      await r.settle();
      expect(r.calls, isEmpty);
    });

    for (final inBar in [false, true]) {
      final view = inBar ? 'the bar' : 'the screen';

      testWidgets('the next request’s Allow takes no press at first, $view', (tester) async {
        final r = VoiceRig(tester, start: voiceOn());
        await r.pump();
        if (inBar) await r.tap(named('Text'));
        await r.show(voiceOn(approval: voiceRequest));
        await r.tap(voiceKey('allow'));
        // The next one takes its place at once: the second of a double tap lands on it.
        r.state.value = voiceOn(
          approval: const VoiceViewApproval(
            id: 'b',
            question: 'Delete the file reports/sales-december.md?',
            attempt: 0,
            waiting: true,
            title: 'Create the file?',
            detail: 'reports/sales-december.md · 2.1 kB',
            say: (allow: 'yes, create it', deny: 'no'),
          ),
        );
        await tester.pump(const Duration(milliseconds: 100));
        await tester.tap(voiceKey('allow'), warnIfMissed: false);
        expect(r.calls, ['answer:a1:allow']);
        await tester.pump(pressSettles);
        await tester.tap(voiceKey('allow'));
        expect(r.calls, ['answer:a1:allow', 'answer:b:allow']);
      });

      testWidgets('saying no is never held, $view', (tester) async {
        final r = VoiceRig(tester, start: voiceOn());
        await r.pump();
        if (inBar) await r.tap(named('Text'));
        r.state.value = voiceOn(approval: voiceRequest);
        await tester.pump(const Duration(milliseconds: 100));
        await tester.tap(voiceKey('deny'));
        expect(r.calls, ['answer:a1:deny']);
      });

      testWidgets('Retry takes no press as it appears, $view', (tester) async {
        var retries = 0;
        final r = VoiceRig(tester, start: voiceOn(), retry: () => retries++);
        await r.pump();
        if (inBar) await r.tap(named('Text'));
        r.state.value = voiceFailed;
        await tester.pump(const Duration(milliseconds: 100));
        await tester.tap(voiceKey('retry'), warnIfMissed: false);
        expect(retries, 0);
        await tester.pump(pressSettles);
        await tester.tap(voiceKey('retry'));
        expect(retries, 1);
      });

      testWidgets('an overheard line’s Send takes no press as it appears, $view', (tester) async {
        final r = VoiceRig(
          tester,
          start: voiceOn(heard: '', heardInterim: ''),
        );
        await r.pump();
        if (inBar) await r.tap(named('Text'));
        r.state.value = voiceStates['overheard']!;
        await tester.pump(const Duration(milliseconds: 100));
        await tester.tap(voiceKey('send-o1'), warnIfMissed: false);
        expect(r.calls, isEmpty);
        await tester.pump(pressSettles);
        await tester.tap(voiceKey('send-o1'));
        expect(r.calls, ['send:o1']);
        // Another line is another button.
        r.state.value = voiceOn(
          heard: '',
          heardInterim: '',
          overheard: (id: 'o2', text: 'and the second one'),
        );
        await tester.pump(const Duration(milliseconds: 100));
        await tester.tap(voiceKey('send-o2'), warnIfMissed: false);
        expect(r.calls, ['send:o1']);
      });
    }

    testWidgets('the background task that asks is named on the card', (tester) async {
      final r = VoiceRig(tester, start: voiceOn(approval: voiceRequest));
      await r.pump();
      expect(find.textContaining('Trip to Rome'), findsNothing);
      await r.show(voiceOn(approval: voiceRequest.withTask('Trip to Rome')));
      expect(
        find.text(r.labels.t('voice.taskOf', {'title': '\u2068Trip to Rome\u2069'})),
        findsOneWidget,
      );
    });

    testWidgets('a long request scrolls in its card, the buttons and End in view', (tester) async {
      final r = VoiceRig(
        tester,
        start: voiceOn(approval: voiceRequest.withDetail('a line of the letter\n' * 80)),
      );
      for (final size in [const Size(320, 568), _phone, _side, _desktop]) {
        await r.pump(size: size);
        expect(tester.takeException(), isNull);
        for (final button in [voiceKey('allow'), voiceKey('deny'), named('End')]) {
          expect(button.hitTestable(), findsOneWidget, reason: '$size $button');
        }
      }
    });
  });

  group('guard: a failure', () {
    testWidgets('says why, how to put it right and Retry', (tester) async {
      final r = VoiceRig(tester, start: voiceFailed);
      for (final size in [_phone, _side, _desktop]) {
        await r.pump(size: size);
        final l = r.labels;
        expect(find.text(voiceStatusText(voiceFailed, l)), findsOneWidget);
        expect(find.text(voiceHintText(voiceFailed, l)), findsOneWidget);
        expect(voiceKey('retry'), findsOneWidget);
        // The failure's screen or bar stands where the message box is: Retry is the way on, and
        // the message box's button is back once the failure is put away.
        expect(voiceKey('entry'), findsNothing);
        expect(voiceKey('dismiss'), findsOneWidget);
      }
    });

    for (final size in [_phone, _desktop]) {
      testWidgets('put away, it stays away until the next start, $size', (tester) async {
        final r = VoiceRig(tester, start: voiceFailed, options: _instant);
        await r.pump(size: size);
        await r.tap(voiceKey('dismiss'));
        expect(r.calls, ['dismiss']);
        expect(voiceKey('entry'), findsOneWidget, reason: 'the way in is back');
        Finder shown() => find.byWidgetPredicate(
          (w) => w.key == const ValueKey('voice-screen') || w.key == const ValueKey('voice-dock'),
        );
        expect(shown(), findsNothing);
        expect(_box, findsOneWidget);
        // The same failure told again, and the chat built again.
        await r.show(
          voiceOn(
            microphone: VoiceMicrophone.off,
            status: VoiceSessionStatus.idle,
            problem: VoiceViewProblem.notAllowed,
            elapsedSeconds: 1,
          ),
        );
        r.voice.options = _instant.copyWith(way: 'steps');
        await r.settle();
        expect(shown(), findsNothing);
        // The next start, refused again with the state never changed: it is told.
        await r.tap(voiceKey('entry'));
        expect(r.starts, hasLength(1));
        expect(shown(), findsOneWidget);
        await r.tap(voiceKey('dismiss'));
        await r.show(voiceOn());
        await r.show(voiceFailed);
        expect(shown(), findsOneWidget, reason: 'of a conversation started since');
      });
    }
  });

  group('guard: a screen reader', () {
    testWidgets('is told the state and the request, never the words', (tester) async {
      final r = VoiceRig(tester);
      await r.pump();
      expect(r.told, '');
      final said = <String>{};
      for (final MapEntry(:key, :value) in voiceStates.entries) {
        await r.show(value);
        expect(r.told, isNotEmpty, reason: key);
        for (final words in ['Collect', 'compare', 'Two steps', 'Done', 'parcel', 'not heard']) {
          expect(r.told, isNot(contains(words)), reason: key);
        }
        said.add(r.told);
      }
      expect(said, contains('Listening'));
      expect(said, contains('Waiting for your answer. Create the file? ${voiceRequest.question}'));
      await r.show(voiceFailed);
      expect(r.told, contains(voiceHintText(voiceFailed, r.labels)));
      final before = (await _on(r, 'a')).toString();
      expect((await _on(r, 'a b c')).toString(), before);
      await r.show(voiceOff);
      expect(r.told, r.labels.t('voice.ended'));
    });

    testWidgets('the state is a live region, and every button has a name', (tester) async {
      final semantics = tester.ensureSemantics();
      final r = VoiceRig(tester);
      for (final size in [_phone, _side, _desktop]) {
        await r.pump(size: size);
        for (final MapEntry(:key, :value) in voiceStates.entries) {
          await r.show(value);
          expect(
            tester.getSemantics(voiceKey('status')),
            isSemantics(isLiveRegion: true, label: r.told),
          );
          for (final view in [voiceKey('screen'), voiceKey('dock')]) {
            for (final e
                in find
                    .descendant(of: view, matching: find.byWidgetPredicate(_isButton))
                    .evaluate()) {
              final node = tester.getSemantics(find.byElementPredicate((x) => x == e));
              expect(node.label.trim(), isNotEmpty, reason: '$size $key ${e.widget}');
            }
          }
        }
      }
      semantics.dispose();
    });
  });

  group('guard: the focus', () {
    Future<void> press(VoiceRig r, Finder what) async {
      // To the button by Tab, and Enter on it.
      for (var i = 0; i < 40 && !focusIn(what); i++) {
        await r.tester.sendKeyEvent(LogicalKeyboardKey.tab);
        await r.tester.pump();
      }
      expect(focusIn(what), isTrue, reason: 'no way to $what by the keyboard');
      await r.tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await r.settle();
    }

    testWidgets('goes from the view that went away to the one in its place', (tester) async {
      final r = VoiceRig(tester, options: _instant, startsAtOnce: true);
      await r.pump();
      await press(r, voiceKey('entry'));
      expect(focusIn(voiceKey('screen')), isTrue, reason: 'the entry gave way to the screen');
      await press(r, named('Text'));
      expect(focusIn(voiceKey('dock')), isTrue);
      expect(focusIn(_box), isFalse, reason: 'never into the message box by itself');
      await press(r, named(r.labels.t('voice.backToVoice')));
      expect(focusIn(voiceKey('screen')), isTrue);
      await r.show(voiceOff);
      expect(focusIn(voiceKey('entry')), isTrue);
    });

    testWidgets('opened by the keyboard, through the dialog', (tester) async {
      final r = VoiceRig(tester, options: voiceFull, startsAtOnce: true);
      await r.pump(size: _desktop);
      await press(r, voiceKey('entry'));
      expect(focusIn(voiceKey('dialog')), isTrue);
      await press(r, voiceKey('begin'));
      expect(r.starts, hasLength(1));
      expect(focusIn(voiceKey('dock')), isTrue);
    });

    testWidgets('elsewhere, it is left alone', (tester) async {
      final r = VoiceRig(tester);
      await r.pump(size: _desktop);
      await r.show(voiceOn());
      expect(focusIn(voiceKey('dock')), isFalse);
      await r.tap(named('Text'));
      await tester.tap(_box);
      await tester.pump();
      expect(focusIn(_box), isTrue);
      await r.show(voiceOn(status: VoiceSessionStatus.thinking));
      expect(focusIn(_box), isTrue);
      await r.show(voiceOff);
      expect(focusIn(_box), isTrue);
    });

    testWidgets('moved to the message box as the state changes, it stays there', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      await r.pump(size: _desktop);
      await r.tap(named('Text'));
      for (var i = 0; i < 40 && !focusIn(voiceKey('dock')); i++) {
        await tester.sendKeyEvent(LogicalKeyboardKey.tab);
        await tester.pump();
      }
      expect(focusIn(voiceKey('dock')), isTrue);
      r.state.value = voiceOn(status: VoiceSessionStatus.thinking);
      tester.widget<TextField>(_box).focusNode!.requestFocus();
      await r.settle();
      expect(focusIn(_box), isTrue);
    });

    testWidgets('what stands under the screen is not reached by Tab', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      await r.pump();
      for (var i = 0; i < 20; i++) {
        await tester.sendKeyEvent(LogicalKeyboardKey.tab);
        await tester.pump();
        expect(focusIn(find.byType(AgentComposer, skipOffstage: false)), isFalse);
      }
    });

    testWidgets('Escape never ends or hides a running conversation', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      await r.pump();
      await press(r, named('Microphone'));
      r.calls.clear();
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await r.settle();
      expect(r.calls, isEmpty);
      expect(voiceKey('screen'), findsOneWidget);
    });
  });

  group('guard: reduced motion', () {
    testWidgets('nothing animates, in any state', (tester) async {
      final r = VoiceRig(tester);
      for (final size in [_phone, _side, _desktop]) {
        await r.pump(size: size);
        for (final MapEntry(:key, :value) in voiceStates.entries) {
          r.state.value = value;
          // No time passes in these frames: what is animated would be animated still.
          for (var i = 0; i < 5; i++) {
            await tester.pump();
          }
          expect(tester.hasRunningAnimations, isFalse, reason: '$size $key');
        }
        await r.show(voiceOff);
      }
      r.voice.options = voiceFull;
      await r.settle();
      await tester.tap(voiceKey('entry'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 1));
      expect(tester.hasRunningAnimations, isFalse, reason: 'dialog');
    });

    testWidgets('the level shows as light and dark, at once', (tester) async {
      final levels = ValueNotifier(0.0);
      addTearDown(levels.dispose);
      final r = VoiceRig(tester, start: voiceOn(), levels: levels);
      for (final size in [_phone, _desktop]) {
        await r.pump(size: size);
        levels.value = levels.value == 0 ? 1 : 0;
        for (var i = 0; i < 3; i++) {
          await tester.pump();
        }
        expect(tester.hasRunningAnimations, isFalse);
      }
    });

    testWidgets('otherwise the circle moves while it speaks and thinks, and rests after', (
      tester,
    ) async {
      final r = VoiceRig(tester);
      for (final size in [_phone, _desktop]) {
        await r.pump(size: size, still: false);
        for (final (state, moves) in [
          ('speaking', true),
          ('thinking', true),
          ('listening', false),
        ]) {
          await r.show(voiceStates[state]!);
          await tester.pump(const Duration(seconds: 1));
          expect(tester.hasRunningAnimations, moves, reason: '$size $state');
        }
      }
    });

    testWidgets('the level moves the picture alone', (tester) async {
      final levels = ValueNotifier(0.0);
      addTearDown(levels.dispose);
      final r = VoiceRig(tester, start: voiceOn(), levels: levels);
      await r.pump(still: false);
      final screen = tester.widget(find.byType(VoiceOrb));
      levels.value = 1;
      await tester.pump();
      expect(tester.hasRunningAnimations, isTrue);
      await tester.pump(const Duration(seconds: 1));
      expect(tester.hasRunningAnimations, isFalse);
      expect(tester.widget(find.byType(VoiceOrb)), same(screen));
    });
  });

  group('what stays where it is', () {
    testWidgets('the circle and the buttons, whatever is going on', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      for (final size in [_phone, _side, const Size(320, 568), const Size(568, 320)]) {
        await r.pump(size: size);
        Rect? orb;
        Rect? end;
        for (final MapEntry(:key, :value) in voiceStates.entries) {
          if (value.approval != null || value.microphone == VoiceMicrophone.off) continue;
          await r.show(value);
          final now = tester.getRect(find.byType(VoiceOrb));
          final button = tester.getRect(named('End'));
          orb ??= now;
          end ??= button;
          expect(now, rectMoreOrLessEquals(orb, epsilon: 0.6), reason: '$size $key');
          expect(button, rectMoreOrLessEquals(end, epsilon: 0.6), reason: '$size $key');
        }
      }
    });

    testWidgets('the header and the bar, as the time grows and the state changes', (tester) async {
      final r = VoiceRig(tester, start: voiceOn());
      await r.pump(size: _desktop);
      final timer = tester.getRect(voiceKey('timer'));
      final wave = tester.getRect(find.byType(VoiceWave));
      for (final seconds in [0, 9, 599, 760]) {
        await r.show(voiceOn(elapsedSeconds: seconds));
        expect(tester.getRect(voiceKey('timer')), timer, reason: '$seconds');
      }
      for (final status in [VoiceSessionStatus.thinking, VoiceSessionStatus.speaking]) {
        await r.show(voiceOn(status: status));
        expect(tester.getRect(find.byType(VoiceWave)), wave, reason: '$status');
      }
    });
  });

  testWidgets('words it did not take as said to it: one line with Send', (tester) async {
    final r = VoiceRig(tester, start: voiceStates['overheard']!);
    for (final size in [_phone, _desktop]) {
      r.calls.clear();
      await r.pump(size: size);
      await r.tap(voiceKey('send-o1'));
      expect(r.calls, ['send:o1']);
    }
    final quiet = VoiceRig(tester, start: voiceStates['overheard']!, send: false);
    await quiet.pump();
    expect(find.byType(VoiceOverheard), findsOneWidget);
    expect(voiceKey('send-o1'), findsNothing);
  });

  testWidgets('the microphone: a button that says whether it is on', (tester) async {
    final r = VoiceRig(tester, start: voiceOn());
    await r.pump();
    await r.tap(named('Microphone'));
    expect(r.calls, ['mute']);
    bool? on() => tester.widget<Semantics>(named('Microphone')).properties.toggled;
    expect(on(), isTrue);
    await r.show(voiceOn(muted: true));
    expect(on(), isFalse);
  });

  testWidgets('the assistant’s name: by the state and before its words', (tester) async {
    final r = VoiceRig(
      tester,
      start: voiceOn(status: VoiceSessionStatus.speaking, said: 'Done.', assistantName: 'Vera'),
    );
    await r.pump();
    expect(find.text('Vera'), findsOneWidget);
    expect(find.textContaining('\u2068Vera\u2069', findRichText: true), findsOneWidget);
  });

  testWidgets('a controller put away under a dialog, and one put in place of another', (
    tester,
  ) async {
    final a = VoiceRig(tester, options: voiceFull);
    final b = VoiceRig(tester, start: voiceOn());
    await a.pump();
    await a.tap(voiceKey('entry'));
    await a.pump(
      build: (_) => AgentChat(controller: a.chat, voice: b.voice),
    );
    expect(voiceKey('screen'), findsOneWidget);
    expect(b.told, 'Listening');
    a.voice.options = const VoiceScreenOptions();
    await a.settle();
    expect(tester.takeException(), isNull);
  });
}

Future<String> _on(VoiceRig r, String heard) async {
  await r.show(voiceOn(heard: heard, heardInterim: ''));
  return r.told;
}

bool _isButton(Widget w) => w is Semantics && w.properties.button == true;

final _message = ComposerVoiceMessageOptions(capture: () => throw UnimplementedError());
