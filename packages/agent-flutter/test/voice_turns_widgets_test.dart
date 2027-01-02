// Voice turn by turn in the chat: the box as the mode's face, Send's place, the header, the
// transcript's marks and the dialogs, over the real engine with a fake microphone and loudspeaker
// (agent-web-react's `e2e/voice-turns.spec.ts`, where it says what is on the screen).
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/voice/screen/turns_wave.dart' show TurnsWaveState;
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';
import 'helpers/voice_clock.dart' show frames;
import 'helpers/voice_rig.dart' show loadVoiceFonts, voiceOff, voiceOn;
import 'helpers/voice_sound.dart';
import 'helpers/web_targets.dart';

const _answer = 'North sold the most this month. South came second. West came last of all.';

/// The chat as a controller shows it: a run takes the message and is answered by the test.
class _Chat extends FakeController {
  final runs = <({String text, bool byVoice})>[];

  @override
  Future<ChatRunResult?> run(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    Map<String, Object?>? context,
    bool byVoice = false,
  }) async {
    runs.add((text: goal, byVoice: byVoice));
    apply(SubmittedAction(goal, byVoice: byVoice));
    status('running');
    return null;
  }

  @override
  void markHeard(String messageId, int? offset, {String? sessionId}) =>
      apply(HeardAction(messageId, offset));

  /// The writes are asked about: what lets the mode run with autopilot.
  @override
  void Function()? askAboutWrites() => () {};

  void answer([String text = _answer]) {
    events([
      {'type': 'run.start', 'runId': 'r${runs.length}'},
      {'type': 'final.text-delta', 'delta': text},
      {'type': 'final', 'text': text},
    ]);
    status('ready');
  }
}

/// A microphone that can be let go.
class _Mic extends FakeMic implements PausableVoiceDetector {
  var paused = false;

  @override
  void pause() => paused = true;
  @override
  Future<void> resume() async => paused = false;
}

class _Rig {
  _Rig(this.tester, {VoiceTurnsScreenOptions Function(VoiceTurnsScreenOptions)? options}) {
    final base = VoiceTurnsScreenOptions(
      create: _create,
      engines: const VoiceTurnsEngines(recognition: 'On this device', voice: 'Device voice'),
    );
    turns = VoiceTurnsController(options: options?.call(base) ?? base);
  }

  final WidgetTester tester;
  final chat = _Chat();
  var mic = _Mic();
  final sound = FakeSound();
  final choices = <VoiceTurnsChoice>[];
  VoiceTurns? engine;
  late final VoiceTurnsController turns;
  num? silenceTimeoutMs;

  VoiceTurns _create(VoiceTurnsChoice choice) {
    choices.add(choice);
    mic = _Mic();
    return engine = VoiceTurns(
      chat: chat,
      input: mic.input,
      transcribe: (recorded, {required lang, required signal}) async {
        final text = wordsOf(recorded);
        return text == nothing ? '' : text;
      },
      synthesize: (text, {lang, required signal}) async => soundOf(text),
      createPlayer: sound.create,
      openingGuardMs: 0,
      bargeInMs: 200,
      autopilot: choice.autopilot,
      bargeIn: choice.bargeIn,
      send: choice.send,
      silenceTimeoutMs: silenceTimeoutMs,
      wakeLock: () async => () {},
      now: () => tester.binding.clock.now().millisecondsSinceEpoch,
    );
  }

  VoiceTurnsStatus get status => turns.state.value.status;

  Future<void> pump({
    Size size = const Size(390, 844),
    double scale = 1,
    bool still = true,
    TextDirection? direction,
    String? locale,
    Future<bool> Function(String text)? beforeSend,
    ComposerSpeechOptions? speech,
    ComposerVoiceMessageOptions? voiceMessage,
    AgentChatVoice? voice,
  }) async {
    tester.view
      ..devicePixelRatio = 1
      ..physicalSize = size;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        debugShowCheckedModeBanner: false,
        builder: (context, child) {
          final page = MediaQuery(
            data: MediaQuery.of(context).copyWith(
              textScaler: TextScaler.linear(scale),
              disableAnimations: still,
              accessibleNavigation: false,
            ),
            child: child!,
          );
          return direction == null ? page : Directionality(textDirection: direction, child: page);
        },
        home: Scaffold(
          body: AgentChat(
            controller: chat,
            voiceTurns: turns,
            coarsePointer: size.shortestSide <= 500,
            locale: locale,
            beforeSend: beforeSend,
            speech: speech,
            voiceMessage: voiceMessage,
            attachmentOptions: const ComposerAttachmentOptions(),
            voice: voice,
          ),
        ),
      ),
    );
    await tester.pump();
  }

  Future<void> advance(int ms) async {
    for (var left = ms; left > 0; left -= 50) {
      await tester.pump(Duration(milliseconds: left < 50 ? left : 50));
    }
  }

  Future<void> feed(bool speech, int ms) async {
    for (final f in frames(speech, ms)) {
      await tester.pump(Duration(milliseconds: f.ms.toInt()));
      mic.frame(f);
    }
    await tester.pump();
  }

  /// Somebody says [words] and falls silent long enough for the phrase to end.
  Future<void> say(String words) async {
    await feed(true, 300);
    mic.say(words);
    await feed(true, 300);
    await feed(false, 1100);
  }

  Future<void> tap(String key) async {
    await tester.tap(find.byKey(ValueKey(key)));
    await tester.pump();
    await tester.pump();
  }

  /// A tap on a button that takes no press at first.
  Future<void> press(String key) async {
    await advance(800);
    await tap(key);
  }

  /// Switch the mode on as a person does, and let the microphone hear the room.
  Future<void> on({String start = 'voice-begin'}) async {
    await tap('composer-turns');
    await press(start);
    await feed(false, 200);
  }

  Future<void> toReading([String request = 'Sum up November']) async {
    await say(request);
    await advance(2100);
    chat.answer();
    await tester.pump();
    await feed(false, 200);
    expect(status, VoiceTurnsStatus.reading);
  }

  /// The sentence that plays has been said. (What waits for that waits on timers, which a
  /// widget test moves only with its pumps.)
  Future<void> heard() async {
    final done = sound.end();
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(milliseconds: 1));
    }
    await done;
  }

  /// Stop the reading where its second sentence plays.
  Future<void> cutReading() async {
    await heard();
    await tap('turns-stop-reading');
  }

  String text(String key) => tester.widget<Text>(find.byKey(ValueKey(key))).data!;

  String get field => tester.widget<TextField>(find.byType(TextField)).controller!.text;

  String get announced =>
      tester.widget<Semantics>(find.byKey(const ValueKey('turns-status'))).properties.label!;

  double get composerHeight => tester.getSize(find.byType(AgentComposer)).height;

  Future<void> end() async {
    await tester.pumpWidget(const SizedBox());
    turns.dispose();
    chat.dispose();
    await tester.pump(const Duration(seconds: 2));
  }
}

Finder _key(String key) => find.byKey(ValueKey(key));

/// A recognizer and a recorder that are never used: their buttons are what is looked at.
class _Recognizer extends SpeechRecognizerLike {
  @override
  void start() {}
  @override
  void stop() {}
}

AudioCaptureLike _noCapture() => throw StateError('not recorded here');

void _turnsTest(
  String description,
  Future<void> Function(_Rig r) body, {
  VoiceTurnsScreenOptions Function(VoiceTurnsScreenOptions)? options,
}) => testWidgets(description, (tester) async {
  final r = _Rig(tester, options: options);
  await body(r);
  await r.end();
});

void main() {
  setUpAll(loadVoiceFonts);

  group('the button and the dialogs', () {
    _turnsTest('the start dialog opens the mode; a chat is asked once', (r) async {
      await r.pump();
      await r.tap('composer-turns');
      expect(_key('voice-dialog'), findsOneWidget);
      expect(find.text('Recognition: On this device · Voice: Device voice'), findsOneWidget);
      expect(r.choices, isEmpty, reason: 'nothing before the person agreed');
      await r.press('voice-begin');
      await r.feed(false, 200);
      expect(_key('voice-dialog'), findsNothing);
      expect(r.status, VoiceTurnsStatus.listening);
      expect(r.mic.listening, isTrue);
      expect(r.choices.single.autopilot, isFalse, reason: 'nothing said of it');
      expect(r.text('turns-title'), 'Listening');
      expect(r.text('turns-hint'), 'Speak. I send it after a pause');
      // Off and on again: the same chat is not asked twice.
      await r.tap('composer-turns');
      expect(r.status, VoiceTurnsStatus.off);
      expect(r.mic.listening, isFalse);
      await r.tap('composer-turns');
      expect(_key('voice-dialog'), findsNothing);
      expect(r.choices, hasLength(2));
    });

    for (final bargeIn in [VoiceTurnsBargeIn.off, VoiceTurnsBargeIn.confirmed]) {
      final on = bargeIn != VoiceTurnsBargeIn.off;
      _turnsTest(
        'barge-in ${bargeIn.name}: the dialog and the reading say what ends it',
        options: (o) => o.copyWith(bargeIn: bargeIn),
        (r) async {
          await r.pump();
          await r.tap('composer-turns');
          expect(
            find.textContaining('Speak to interrupt the reading'),
            on ? findsOneWidget : findsNothing,
          );
          expect(
            find.textContaining('the stop button ends the reading'),
            on ? findsNothing : findsOneWidget,
          );
          expect(
            find.textContaining('more reliably with headphones'),
            on ? findsOneWidget : findsNothing,
          );
          await r.press('voice-begin');
          await r.feed(false, 200);
          expect(r.choices.single.bargeIn, bargeIn);
          await r.toReading();
          expect(r.text('turns-hint'), on ? 'Speak to interrupt' : 'Press stop to interrupt');
          expect(r.mic.paused, !on);
        },
      );
    }

    _turnsTest(
      'barge-in auto: the dialog says where the voice interrupts; with no reference it is off',
      options: (o) => o.copyWith(bargeIn: VoiceTurnsBargeIn.auto),
      (r) async {
        await r.pump();
        await r.tap('composer-turns');
        expect(find.textContaining('keep talking for a second or two to stop it'), findsOneWidget);
        expect(find.textContaining('more reliably with headphones'), findsOneWidget);
        await r.press('voice-begin');
        await r.feed(false, 200);
        expect(r.choices.single.bargeIn, VoiceTurnsBargeIn.auto);
        await r.toReading();
        // This microphone tells no speech bands and this voice is no audio to decode.
        expect(r.text('turns-hint'), 'Your voice cannot stop it here. Press stop to interrupt');
        expect(r.mic.paused, isTrue);
      },
    );

    testWidgets('the face says when auto gave up', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SizedBox(
              height: 240,
              child: VoiceTurnsFace(
                snapshot: const VoiceTurnsSnapshot(
                  status: VoiceTurnsStatus.reading,
                  bargeInFallback: true,
                ),
                onCancel: () {},
                onResume: () {},
              ),
            ),
          ),
        ),
      );
      expect(find.text('It heard itself. Press stop to interrupt'), findsOneWidget);
    });

    testWidgets('the face says what auto does: it stops the reading, then listens', (tester) async {
      Future<void> show(VoiceTurnsSnapshot snapshot) => tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SizedBox(
              height: 240,
              child: VoiceTurnsFace(snapshot: snapshot, onCancel: () {}, onResume: () {}),
            ),
          ),
        ),
      );
      await show(
        const VoiceTurnsSnapshot(status: VoiceTurnsStatus.reading, bargeIn: VoiceTurnsBargeIn.auto),
      );
      expect(find.text('Keep talking to stop it, or press stop'), findsOneWidget);
      await show(const VoiceTurnsSnapshot(status: VoiceTurnsStatus.listening, settling: true));
      expect(find.text('One moment…'), findsOneWidget);
      expect(find.text('Speak once I am listening'), findsOneWidget);
      await show(const VoiceTurnsSnapshot(status: VoiceTurnsStatus.listening));
      expect(find.text('One moment…'), findsNothing);
      expect(find.text('Speak once I am listening'), findsNothing);
    });

    // The answer's wave is drawn by the clock: nothing of the reading's sound, or a gap in it,
    // may stop it.
    testWidgets('the answer’s wave moves every 100 ms while a reading goes on', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SizedBox(
              height: 240,
              child: VoiceTurnsFace(
                snapshot: const VoiceTurnsSnapshot(status: VoiceTurnsStatus.reading),
                onCancel: () {},
                onResume: () {},
              ),
            ),
          ),
        ),
      );
      final wave = tester.state<TurnsWaveState>(find.byType(TurnsWave));
      var at = wave.time;
      for (var i = 0; i < 30; i++) {
        await tester.pump(const Duration(milliseconds: 100));
        expect(wave.time, greaterThan(at));
        expect(tester.binding.hasScheduledFrame, isTrue);
        at = wave.time;
      }
    });

    _turnsTest('another consent key asks again', (r) async {
      await r.pump();
      await r.on();
      await r.tap('composer-turns');
      r.turns.options = r.turns.options.copyWith(consentKey: 'another');
      await r.tap('composer-turns');
      expect(_key('voice-dialog'), findsOneWidget);
      expect(r.choices, hasLength(1));
    });

    _turnsTest('the Start button takes no press at first', (r) async {
      await r.pump();
      await r.tap('composer-turns');
      await r.tap('voice-begin');
      expect(r.choices, isEmpty);
      await r.tap('voice-cancel');
    });

    _turnsTest('cancel and back close the dialog and start nothing', (r) async {
      await r.pump();
      await r.tap('composer-turns');
      await r.tap('voice-cancel');
      await r.advance(500);
      expect(_key('voice-dialog'), findsNothing);
      await r.tap('composer-turns');
      await r.tester.binding.handlePopRoute();
      await r.advance(500);
      expect(_key('voice-dialog'), findsNothing);
      expect(r.choices, isEmpty);
    });

    _turnsTest(
      'the autopilot warning: Start turns it on, the other button starts without',
      options: (o) => o.copyWith(warnAutopilot: true, confirm: false),
      (r) async {
        await r.pump();
        await r.tap('composer-turns');
        expect(_key('voice-autopilot-warning'), findsOneWidget);
        await r.press('voice-begin-asking');
        expect(r.choices.single.autopilot, isFalse);
        expect(_key('turns-autopilot'), findsNothing);
        await r.tap('composer-turns');
        // Warned once in this chat: no dialog again, and still without.
        await r.tap('composer-turns');
        expect(_key('voice-dialog'), findsNothing);
        expect(r.choices.last.autopilot, isFalse);
        await r.tap('composer-turns');
        r.turns.options = r.turns.options.copyWith(consentKey: 'other');
        await r.tap('composer-turns');
        await r.press('voice-begin');
        await r.feed(false, 200);
        expect(r.choices.last.autopilot, isTrue);
        expect(_key('turns-autopilot'), findsOneWidget);
        await r.tester.tap(find.bySemanticsLabel('Switch autopilot off'));
        await r.tester.pump();
        expect(r.turns.state.value.autopilot, isFalse);
        expect(_key('turns-autopilot'), findsNothing);
      },
    );

    _turnsTest(
      'without a question before it, the button starts at once',
      options: (o) => o.copyWith(confirm: false),
      (r) async {
        await r.pump();
        await r.tap('composer-turns');
        expect(_key('voice-dialog'), findsNothing);
        expect(r.choices.single.autopilot, isFalse);
      },
    );

    testWidgets('nothing turns speech into text: what is missing, and the way to get it', (
      tester,
    ) async {
      var setUp = 0;
      final r = _Rig(tester, options: (_) => VoiceTurnsScreenOptions(onSetUp: () => setUp++));
      await r.pump();
      await r.tap('composer-turns');
      expect(find.text('Turn by turn'), findsOneWidget);
      expect(_key('turns-set-up'), findsOneWidget);
      await r.tap('turns-set-up');
      await r.advance(500);
      expect(setUp, 1);
      expect(_key('voice-dialog'), findsNothing);
      await r.end();
    });

    _turnsTest(
      'no button where the host says so, none that works while it cannot start',
      options: (o) => o.copyWith(disabled: true),
      (r) async {
        await r.pump();
        await r.tap('composer-turns');
        expect(_key('voice-dialog'), findsNothing);
        expect(r.turns.toggle(), '');
        await r.advance(100);
        expect(_key('voice-dialog'), findsNothing);
        expect(r.choices, isEmpty);
        r.turns.options = r.turns.options.copyWith(showButton: false);
        await r.tester.pump();
        expect(_key('composer-turns'), findsNothing);
      },
    );
  });

  group('a turn', () {
    _turnsTest('listen, countdown, send as spoken, work, read, listen: one height', (r) async {
      await r.pump();
      expect(find.byType(StatusDot), findsOneWidget);
      await r.on();
      final height = r.composerHeight;
      void same() => expect(r.composerHeight, height, reason: '${r.status}');

      expect(_key('turns-face'), findsOneWidget);
      expect(find.byType(StatusDot), findsNothing, reason: 'the clock says what it would');
      expect(_key('turns-timer'), findsOneWidget);
      expect(find.text('Turn by turn'), findsWidgets);
      await r.say('Sum up November');
      expect(r.status, VoiceTurnsStatus.countdown);
      expect(r.text('turns-title'), 'Sending in 2 s');
      expect(r.text('turns-words'), 'Sum up November');
      expect(_key('turns-ring'), findsOneWidget);
      expect(_key('turns-send'), findsOneWidget);
      expect(r.announced, 'Sending in 2 s');
      same();
      await r.advance(1100);
      expect(r.text('turns-title'), 'Sending in 1 s');
      expect(r.announced, 'Sending in 2 s', reason: 'said once, not every second');
      expect(r.chat.runs, isEmpty);
      await r.advance(1000);
      expect(r.chat.runs, [(text: 'Sum up November', byVoice: true)]);
      expect(r.status, VoiceTurnsStatus.working);
      expect(r.text('turns-title'), 'The agent is working');
      expect(r.text('turns-hint'), 'The microphone is closed until the answer');
      expect(r.mic.paused, isTrue);
      expect(_key('turns-send'), findsNothing);
      expect(find.bySemanticsLabel('Stop'), findsOneWidget);
      same();
      r.chat.answer();
      await r.tester.pump();
      await r.feed(false, 200);
      expect(r.status, VoiceTurnsStatus.reading);
      expect(r.text('turns-title'), 'Reading the answer');
      expect(r.text('turns-hint'), 'Press stop to interrupt');
      expect(r.announced, 'Reading the answer');
      expect(_key('turns-stop-reading'), findsOneWidget);
      same();
      for (var i = 0; i < 5 && r.status == VoiceTurnsStatus.reading; i++) {
        await r.heard();
      }
      expect(r.status, VoiceTurnsStatus.listening);
      same();
      await r.tap('composer-turns');
      expect(r.announced, 'Turn by turn is off');
      expect(_key('turns-face'), findsNothing);
      expect(_key('turns-timer'), findsNothing);
      expect(find.byType(StatusDot), findsOneWidget);
    });

    _turnsTest('Cancel keeps the words from going', (r) async {
      await r.pump();
      await r.on();
      await r.say('Not this');
      await r.tap('turns-cancel');
      expect(r.status, VoiceTurnsStatus.listening);
      await r.advance(2500);
      expect(r.chat.runs, isEmpty);
    });

    _turnsTest('"send now" does not wait, and a press under way is not one for it', (r) async {
      await r.pump();
      await r.on();
      await r.say('Go on');
      await r.tap('turns-send');
      expect(r.chat.runs, isEmpty, reason: 'it has just arrived where Send was');
      await r.press('turns-send');
      expect(r.chat.runs, [(text: 'Go on', byVoice: true)]);
    });

    _turnsTest('off during the countdown: the words are in the box, unsent', (r) async {
      await r.pump();
      await r.on();
      await r.say('Keep me');
      await r.tap('composer-turns');
      expect(r.field, 'Keep me');
      await r.advance(2500);
      expect(r.chat.runs, isEmpty);
    });

    _turnsTest('a tap on the box pauses; what is sent from it opens the microphone again', (
      r,
    ) async {
      await r.pump();
      await r.on();
      final height = r.composerHeight;
      await r.say('Half of');
      await r.tap('turns-face');
      expect(r.status, VoiceTurnsStatus.paused);
      expect(r.field, 'Half of');
      expect(find.text('Voice paused.'), findsOneWidget);
      expect(_key('turns-resume'), findsOneWidget);
      expect(r.composerHeight, height);
      await r.tester.enterText(find.byType(TextField), 'Half of a thought, typed');
      await r.tester.pump();
      await r.tester.tap(find.bySemanticsLabel('Send'));
      await r.tester.pump();
      await r.tester.pump();
      expect(r.chat.runs, [(text: 'Half of a thought, typed', byVoice: false)]);
      expect(r.status, VoiceTurnsStatus.working);
    });

    _turnsTest('"Continue" listens again', (r) async {
      await r.pump();
      await r.on();
      await r.tap('turns-face');
      await r.tap('turns-resume');
      await r.feed(false, 200);
      expect(r.status, VoiceTurnsStatus.listening);
      expect(_key('turns-face'), findsOneWidget);
    });

    _turnsTest('a key is a tap on the box, and Enter sends nothing unseen', (r) async {
      await r.pump(size: const Size(1280, 800));
      await r.on();
      final field = r.tester.widget<TextField>(find.byType(TextField));
      field.focusNode!.requestFocus();
      await r.tester.pump();
      expect(r.status, VoiceTurnsStatus.listening);
      await r.tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await r.tester.pump();
      expect(r.status, VoiceTurnsStatus.paused);
      expect(r.chat.runs, isEmpty);
    });

    _turnsTest('text an input method writes is typing too', (r) async {
      await r.pump();
      await r.on();
      await r.tester.enterText(find.byType(TextField, skipOffstage: false), 'x');
      await r.tester.pump();
      expect(r.status, VoiceTurnsStatus.paused);
    });

    _turnsTest('a message that may not go stays in the box', (r) async {
      await r.pump(beforeSend: (_) async => false);
      await r.on();
      await r.say('Not now');
      await r.advance(2100);
      await r.tester.pump();
      expect(r.chat.runs, isEmpty);
      await r.tap('composer-turns');
      expect(r.field, 'Not now');
    });

    _turnsTest('an agent that is being built takes no spoken message: the words stay', (r) async {
      await r.pump();
      await r.on();
      r.chat.status('initializing');
      await r.tester.pump();
      await r.say('Sum up November');
      await r.advance(2100);
      await r.tester.pump();
      expect(r.chat.runs, isEmpty);
      await r.tap('composer-turns');
      expect(r.field, 'Sum up November');
    });
  });

  group('the rest of the message box', () {
    _turnsTest('the keyboard goes when the box becomes the face', (r) async {
      await r.pump();
      await r.tester.tap(find.byType(TextField));
      await r.tester.pump();
      FocusNode focus() =>
          r.tester.widget<TextField>(find.byType(TextField, skipOffstage: false)).focusNode!;
      expect(focus().hasFocus, isTrue);
      r.turns.options = r.turns.options.copyWith(confirm: false);
      r.turns.toggle();
      await r.tester.pump();
      await r.tester.pump();
      expect(focus().hasFocus, isFalse);
      expect(r.status, isNot(VoiceTurnsStatus.paused));
    });

    _turnsTest('no other microphone beside the mode\'s', (r) async {
      final speech = ComposerSpeechOptions(createRecognizer: _Recognizer.new);
      final message = ComposerVoiceMessageOptions(capture: _noCapture);
      await r.pump(speech: speech, voiceMessage: message);
      expect(_key('composer-turns'), findsOneWidget);
      expect(_key('composer-mic'), findsOneWidget);
      // The mode's button is where "record a voice message" was.
      expect(_key('composer-voice'), findsNothing);
      await r.on();
      expect(_key('composer-mic'), findsNothing);
    });

    _turnsTest('a conversation by voice and the mode hide each other\'s button', (r) async {
      final state = ValueNotifier(voiceOff);
      final voice = VoiceScreenController(
        state: state,
        onStart: (_) {},
        onEnd: () {},
        onAnswer: (_, _) {},
      );
      await r.pump(voice: voice);
      expect(_key('voice-entry'), findsOneWidget);
      expect(_key('composer-turns'), findsOneWidget);
      await r.on();
      expect(_key('voice-entry'), findsNothing);
      await r.tap('composer-turns');
      await r.advance(100);
      expect(_key('voice-entry'), findsOneWidget);
      state.value = voiceOn();
      await r.advance(100);
      expect(_key('composer-turns'), findsNothing);
      state.value = voiceOff;
      await r.advance(1000);
      voice.dispose();
      state.dispose();
    });
  });

  group('the marks of a reading', () {
    _turnsTest('stopped: "read up to here", Finish reading reads on from there', (r) async {
      await r.pump();
      await r.on();
      await r.toReading();
      final id = r.chat.value.messages.last.id;
      expect(find.bySemanticsLabel('Stop reading'), findsWidgets);
      await r.cutReading();
      expect(r.chat.value.messages.last.heardUpTo, isNotNull);
      expect(_key('read-mark-$id'), findsOneWidget);
      expect(find.text('read up to here'), findsOneWidget);
      expect(find.text('Finish reading'), findsOneWidget);
      await r.tester.tap(find.text('Finish reading'));
      await r.tester.pump();
      await r.tester.pump();
      expect(r.status, VoiceTurnsStatus.reading);
      expect(r.text('turns-title'), 'Reading on');
      expect(find.text('continuing from here'), findsOneWidget);
    });

    _turnsTest(
      'each mark has its switch',
      options: (o) =>
          o.copyWith(showReadMark: false, showFinishReading: false, showPlayingMark: false),
      (r) async {
        await r.pump();
        await r.on();
        await r.toReading();
        final id = r.chat.value.messages.last.id;
        final outlined = find.descendant(
          of: _key('bubble-$id'),
          matching: find.byWidgetPredicate((w) => w is CustomPaint && w.foregroundPainter != null),
        );
        expect(outlined, findsNothing);
        await r.cutReading();
        expect(find.text('read up to here'), findsNothing);
        expect(find.text('Finish reading'), findsNothing);
      },
    );

    _turnsTest('the answer being read is outlined', (r) async {
      await r.pump();
      await r.on();
      await r.toReading();
      final id = r.chat.value.messages.last.id;
      final outlined = find.byWidgetPredicate(
        (w) => w is CustomPaint && w.foregroundPainter != null,
      );
      expect(
        find.descendant(of: _key('bubble-$id'), matching: outlined, matchRoot: true),
        findsWidgets,
      );
    });
  });

  group('what the face shows', () {
    _turnsTest('the mode\'s name stands at the end of the head', (r) async {
      await r.pump();
      await r.on();
      final name = find.descendant(
        of: _key('turns-face-built'),
        matching: find.text('Turn by turn'),
      );
      // The wave is as wide as the face.
      expect(
        r.tester.getTopRight(name).dx,
        moreOrLessEquals(r.tester.getTopRight(_key('turns-wave-person')).dx, epsilon: 0.5),
      );
    });

    _turnsTest('no wave where the host says so', options: (o) => o.copyWith(showWave: false), (
      r,
    ) async {
      await r.pump();
      await r.on();
      expect(find.byType(TurnsWave), findsNothing);
      expect(_key('turns-title'), findsOneWidget);
    });

    _turnsTest(
      'no face: the box stays a box, Send\'s place is the mode\'s',
      options: (o) => o.copyWith(showFace: false),
      (r) async {
        await r.pump();
        await r.on();
        expect(_key('turns-face'), findsNothing);
        await r.say('Send this');
        await r.press('turns-send');
        expect(r.chat.runs, [(text: 'Send this', byVoice: true)]);
      },
    );

    _turnsTest(
      'the face drawn the host\'s way',
      options: (o) => o.copyWith(
        faceBuilder: (context, snapshot, built) => Column(
          children: [
            Text('mine: ${snapshot.status.name}'),
            Expanded(child: built),
          ],
        ),
      ),
      (r) async {
        await r.pump();
        await r.on();
        expect(find.text('mine: listening'), findsOneWidget);
        expect(_key('turns-title'), findsOneWidget);
      },
    );

    _turnsTest(
      'no clock and no autopilot pill where the host says so',
      options: (o) => o.copyWith(showTimer: false, showAutopilot: false, warnAutopilot: true),
      (r) async {
        await r.pump();
        await r.on();
        expect(r.turns.state.value.autopilot, isTrue);
        expect(_key('turns-timer'), findsNothing);
        expect(_key('turns-autopilot'), findsNothing);
        expect(find.byType(StatusDot), findsOneWidget, reason: 'no clock to say it instead');
      },
    );

    _turnsTest('switched off by itself: why, until it is put away', (r) async {
      r.silenceTimeoutMs = 3000;
      await r.pump();
      await r.on();
      await r.feed(false, 3100);
      expect(r.status, VoiceTurnsStatus.off);
      expect(find.text('Turn by turn switched off: nothing was said'), findsOneWidget);
      await r.tap('turns-closed-dismiss');
      expect(_key('turns-closed'), findsNothing);
    });

    _turnsTest(
      'no such line where the host says so',
      options: (o) => o.copyWith(showClosed: false),
      (r) async {
        r.silenceTimeoutMs = 3000;
        await r.pump();
        await r.on();
        await r.feed(false, 3100);
        expect(r.status, VoiceTurnsStatus.off);
        expect(_key('turns-closed'), findsNothing);
      },
    );
  });

  group('motion', () {
    _turnsTest('the wave runs, and is still with reduced motion', (r) async {
      await r.pump(still: true);
      await r.on();
      await r.advance(1000);
      expect(r.tester.binding.transientCallbackCount, 0);
      await r.pump(still: false);
      await r.advance(100);
      expect(r.tester.binding.transientCallbackCount, greaterThan(0));
      await r.pump(still: true);
      await r.advance(1000);
      expect(r.tester.binding.transientCallbackCount, 0);
    });

    _turnsTest('the countdown ring stands still with reduced motion', (r) async {
      await r.pump(still: true);
      await r.on();
      await r.say('Wait');
      await r.advance(500);
      expect(r.status, VoiceTurnsStatus.countdown);
      expect(r.tester.binding.transientCallbackCount, 0);
    });
  });

  group('small windows, large text, both directions', () {
    const sizes = [Size(320, 568), Size(568, 320), Size(390, 844), Size(1280, 500), Size(320, 230)];
    for (final size in sizes) {
      for (final (scale, direction, locale) in const [
        (1.0, null, null),
        (2.0, null, null),
        (1.0, TextDirection.rtl, 'ar'),
        (1.3, null, 'de'),
      ]) {
        final name = '${size.width.round()}x${size.height.round()} x$scale ${locale ?? 'en'}';
        _turnsTest('nothing overflows: $name', (r) async {
          await r.pump(size: size, scale: scale, direction: direction, locale: locale);
          final semantics = r.tester.ensureSemantics();
          r.turns.toggle();
          await r.tester.pump();
          expect(r.tester.takeException(), isNull, reason: 'dialog');
          await r.press('voice-begin');
          await r.feed(false, 200);
          Future<void> check(String what) async {
            await r.advance(50);
            expect(r.tester.takeException(), isNull, reason: what);
            await expectLater(r.tester, meetsGuideline(webTapTargetGuideline), reason: what);
          }

          // (A very low window has no room for a chat at all; only nothing may break.)
          if (size.height < 300) {
            await r.say('A long request that runs over more lines than the box has room for');
            expect(r.tester.takeException(), isNull);
            semantics.dispose();
            return;
          }
          await check('listening');
          await r.say('A long request that runs over more lines than the box has room for, twice');
          await check('countdown');
          await r.advance(2100);
          await check('working');
          r.chat.answer();
          await r.tester.pump();
          await r.feed(false, 200);
          await check('reading');
          await r.cutReading();
          await check('stopped');
          await r.tap('turns-face');
          await check('paused');
          semantics.dispose();
        });
      }
    }
  });
}
