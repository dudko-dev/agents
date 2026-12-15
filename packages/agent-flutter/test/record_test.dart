// Recording: the microphone seam (`AudioCaptureLike`), `startRecording`, the recording recognizer
// (dictation through a model) and the composer's voice-message button, against a FAKE microphone -
// no plugin, no permission. What a person sees and does, at 320 and 390 px with the guidelines.

import 'dart:async';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';
import 'helpers/web_targets.dart';

/// A microphone a test drives: it counts what it was told; `start` waits for [permission] when
/// one is given.
class FakeCapture implements AudioCaptureLike {
  FakeCapture(this.mic);
  final FakeMic mic;
  var started = 0;
  var stopped = 0;
  var cancelled = 0;

  @override
  Future<void> start() async {
    final wait = mic.permission;
    if (wait != null) await wait.future;
    final fail = mic.startFails;
    if (fail != null) throw fail;
    started += 1;
  }

  @override
  Future<CapturedAudio> stop() async {
    stopped += 1;
    final fail = mic.stopFails;
    if (fail != null) throw fail;
    return CapturedAudio(bytes: mic.bytes, mediaType: mic.mediaType);
  }

  @override
  Future<void> cancel() async => cancelled += 1;

  /// The microphone is held: started, and neither stopped nor cancelled.
  bool get held => started > 0 && stopped == 0 && cancelled == 0;
}

class FakeMic {
  final built = <FakeCapture>[];
  Completer<void>? permission;
  Object? startFails;
  Object? stopFails;
  Uint8List bytes = Uint8List.fromList(List.filled(1000, 1));
  String mediaType = 'audio/wav';
  FakeCapture get last => built.last;
  AudioCaptureLike create() {
    final c = FakeCapture(this);
    built.add(c);
    return c;
  }
}

Future<void> pumpChat(WidgetTester tester, Widget chat, {Size size = const Size(390, 844)}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: SafeArea(child: chat)),
    ),
  );
  await tester.pump();
}

Finder get voice => find.byKey(const ValueKey('composer-voice'));
Finder get bar => find.byKey(const ValueKey('recording-bar'));
Finder get done => find.byKey(const ValueKey('recording-done'));
Finder get cancelBtn => find.byKey(const ValueKey('recording-cancel'));
Finder get send => find.byKey(const ValueKey('composer-send'));

bool enabled(WidgetTester tester, Finder f) =>
    tester
        .widget<ChatPressable>(find.descendant(of: f, matching: find.byType(ChatPressable)).first)
        .onPressed !=
    null;

Future<void> a11y(WidgetTester tester) async {
  await expectLater(tester, meetsGuideline(webTapTargetGuideline));
  await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
  await expectLater(tester, meetsGuideline(textContrastGuideline));
}

Future<void> settle() => Future<void>.delayed(Duration.zero);

void main() {
  group('record.ts', () {
    test('audioTypeOf / audioExtensionOf / voiceMessageName as the TypeScript', () {
      expect(audioTypeOf('audio/webm;codecs=opus'), 'audio/webm');
      expect(audioTypeOf('video/webm'), 'audio/webm');
      expect(audioTypeOf('audio/x-m4a'), 'audio/mp4');
      expect(audioTypeOf('video/mp4'), 'audio/mp4');
      expect(audioTypeOf('application/ogg'), 'audio/ogg');
      expect(audioTypeOf('audio/x-wav'), 'audio/wav');
      expect(audioTypeOf('AUDIO/WAVE'), 'audio/wav');
      expect(audioTypeOf('audio/mp3'), 'audio/mpeg');
      expect(audioTypeOf('audio/aac'), 'audio/aac');
      expect(audioTypeOf(''), 'audio/webm');
      expect(audioTypeOf(null), 'audio/webm');
      expect(audioExtensionOf('audio/wav'), 'wav');
      expect(audioExtensionOf('audio/mp4'), 'm4a');
      expect(audioExtensionOf('audio/ogg;codecs=opus'), 'ogg');
      expect(audioExtensionOf('audio/mpeg'), 'mp3');
      expect(audioExtensionOf('audio/aac'), 'aac');
      expect(audioExtensionOf('audio/flac'), 'webm');
      expect(
        voiceMessageName(DateTime(2026, 11, 9, 7, 5, 2), 'wav'),
        'voice-2026-11-09-070502.wav',
      );
      expect(micProblemOf(MicError('busy')), 'busy');
      expect(micProblemOf(StateError('x')), 'failed');
    });

    test('guard: a start that fails leaves nothing running, and says why', () async {
      final m = FakeMic()..startFails = MicError('not-allowed');
      await expectLater(
        startRecording(capture: m.create),
        throwsA(isA<MicError>().having((e) => e.code, 'code', 'not-allowed')),
      );
      expect(m.last.cancelled, 1, reason: 'what the capture got hold of is let go');
      m.startFails = Exception('plugin');
      await expectLater(
        startRecording(capture: m.create),
        throwsA(isA<MicError>().having((e) => e.code, 'code', 'failed')),
      );
      expect(m.last.cancelled, 1);
    });

    test('stop: the microphone let go, the audio typed and timed', () async {
      final m = FakeMic()..mediaType = 'audio/x-wav';
      var clock = 1000;
      final r = await startRecording(capture: m.create, now: () => clock);
      expect(r.startedAt, 1000);
      expect(m.last.held, isTrue);
      clock = 8500;
      final audio = await r.stop();
      expect(m.last.stopped, 1);
      expect(audio.mediaType, 'audio/wav');
      expect(audio.durationMs, 7500);
      expect(audio.bytes, m.bytes);
      await r.ended;
    });

    test('guard: cancel lets the microphone go and keeps nothing', () async {
      final m = FakeMic();
      final r = await startRecording(capture: m.create);
      r.cancel();
      await r.ended;
      expect(m.last.cancelled, 1);
      expect(m.last.stopped, 0);
      await expectLater(r.stop(), throwsA(isA<MicError>()));
    });

    test('guard: a stop that fails still lets the microphone go', () async {
      final m = FakeMic()..stopFails = Exception('device gone');
      final r = await startRecording(capture: m.create);
      await expectLater(r.stop(), throwsA(isA<MicError>()));
      expect(m.last.cancelled, 1);
      await r.ended;
    });

    test('guard: the longest recording is cut, told, and its audio kept', () async {
      final m = FakeMic();
      var limited = 0;
      final r = await startRecording(capture: m.create, maxMs: 60, onLimit: () => limited += 1);
      expect(m.last.held, isTrue);
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(m.last.stopped, 0);
      await Future<void>.delayed(const Duration(milliseconds: 80));
      expect(m.last.stopped, 1);
      expect(limited, 1);
      final audio = await r.stop();
      expect(audio.bytes.length, 1000);
      expect(m.last.stopped, 1, reason: 'stopped once');
    });
  });

  group('createRecordingRecognizer', () {
    late FakeMic m;
    late List<({RecordedAudio audio, String lang, AbortSignal signal})> asked;
    late List<String> heard;
    late List<SpeechErrorLike> errors;
    late int ends;
    Completer<String>? answer;

    SpeechRecognizerLike make({int? maxMs}) {
      final rec = createRecordingRecognizer(
        capture: m.create,
        maxMs: maxMs,
        transcribe: (audio, {required lang, required signal}) {
          asked.add((audio: audio, lang: lang, signal: signal));
          return (answer ??= Completer<String>()).future;
        },
      )();
      rec.lang = 'de-DE';
      rec.onresult = (ev) => heard.addAll([for (final r in ev.results) r.transcript]);
      rec.onerror = errors.add;
      rec.onend = () => ends += 1;
      return rec;
    }

    setUp(() {
      m = FakeMic();
      asked = [];
      heard = [];
      errors = [];
      ends = 0;
      answer = null;
    });

    test('guard: nothing is asked of the microphone before start', () async {
      make();
      await settle();
      expect(m.built, isEmpty);
    });

    test(
      'start, stop: the microphone let go first, one final result, whitespace collapsed',
      () async {
        final rec = make();
        rec.start();
        await settle();
        expect(m.last.held, isTrue);
        rec.stop();
        await settle();
        expect(m.last.stopped, 1, reason: 'the microphone goes before the model is asked');
        expect(asked.single.lang, 'de-DE');
        expect(asked.single.audio.bytes.length, 1000);
        expect(ends, 0, reason: 'finishing while the model answers');
        answer!.complete('  Hallo \n  Welt  ');
        await settle();
        expect(heard, ['Hallo Welt']);
        expect(ends, 1);
        expect(errors, isEmpty);
      },
    );

    test('a refused microphone: its code, the end, nothing transcribed', () async {
      m.startFails = MicError('not-allowed');
      final rec = make();
      rec.start();
      await settle();
      expect(errors.single.error, 'not-allowed');
      expect(ends, 1);
      expect(asked, isEmpty);
    });

    test('a failed transcription: `transcription` with the message as given', () async {
      final rec = make();
      rec.start();
      await settle();
      rec.stop();
      await settle();
      answer!.completeError(Exception('Dictation failed: OpenAI said no.'));
      await settle();
      expect(errors.single.error, 'transcription');
      expect(errors.single.message, 'Dictation failed: OpenAI said no.');
      expect(heard, isEmpty);
      expect(ends, 1);
    });

    test('guard: abort while the model answers - the call aborted, nothing delivered', () async {
      final rec = make();
      rec.start();
      await settle();
      rec.stop();
      await settle();
      rec.abort();
      expect(asked.single.signal.aborted, isTrue);
      answer!.complete('late words');
      await settle();
      expect(heard, isEmpty);
      expect(errors, isEmpty);
      expect(ends, 1);
    });

    test('guard: abort while recording lets the microphone go and sends nothing', () async {
      final rec = make();
      rec.start();
      await settle();
      rec.abort();
      await settle();
      expect(m.last.cancelled, 1);
      expect(asked, isEmpty);
      expect(ends, 1);
    });

    test(
      'guard: abort while the permission is asked - cancelled once granted, nothing sent',
      () async {
        m.permission = Completer<void>();
        final rec = make();
        rec.start();
        await settle();
        rec.abort();
        m.permission!.complete();
        await settle();
        await settle();
        expect(m.last.cancelled, 1);
        expect(asked, isEmpty);
        expect(ends, 1);
      },
    );

    test('stop while the permission is asked: transcribed once it records', () async {
      m.permission = Completer<void>();
      final rec = make();
      rec.start();
      rec.stop();
      m.permission!.complete();
      await settle();
      await settle();
      expect(m.last.stopped, 1);
      expect(asked, hasLength(1));
    });

    test('an empty recording is not sent', () async {
      m.bytes = Uint8List(0);
      final rec = make();
      rec.start();
      await settle();
      rec.stop();
      await settle();
      expect(asked, isEmpty);
      expect(ends, 1);
    });

    test('the longest dictation stops by itself and is transcribed', () async {
      final rec = make(maxMs: 40);
      rec.start();
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(m.last.stopped, 1);
      expect(asked, hasLength(1));
    });
  });

  group('AudioRecorderController', () {
    test('guard: cancelled while the permission is asked - nothing kept once granted', () async {
      final m = FakeMic()..permission = Completer<void>();
      final c = AudioRecorderController(capture: m.create);
      final starting = c.start();
      expect(c.state, 'starting');
      c.cancel();
      m.permission!.complete();
      await starting;
      expect(m.last.cancelled, 1);
      expect(c.state, 'idle');
      expect(await c.stop(), isNull);
    });

    test('guard: dispose throws the recording away - the microphone let go', () async {
      final m = FakeMic();
      final c = AudioRecorderController(capture: m.create);
      await c.start();
      expect(m.last.held, isTrue);
      c.dispose();
      await settle();
      expect(m.last.cancelled, 1);
    });

    test('no capture: not supported, start asks nothing', () async {
      final c = AudioRecorderController();
      expect(c.supported, isFalse);
      await c.start();
      expect(c.state, 'idle');
    });
  });

  group('the composer\'s voice message', () {
    Widget chat(FakeMic m, {bool textOnly = false, AttachmentBounds? bounds, int? maxMs}) =>
        AgentChat(
          controller: FakeController(),
          textOnly: textOnly,
          attachmentOptions: ComposerAttachmentOptions(bounds: bounds ?? const AttachmentBounds()),
          voiceMessage: ComposerVoiceMessageOptions(capture: m.create, maxMs: maxMs),
        );

    testWidgets('none without the option, with textOnly or without attachments', (tester) async {
      final m = FakeMic();
      await pumpChat(tester, AgentChat(controller: FakeController()));
      expect(voice, findsNothing);
      await pumpChat(tester, chat(m, textOnly: true));
      expect(voice, findsNothing);
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          attachmentOptions: null,
          voiceMessage: ComposerVoiceMessageOptions(capture: m.create),
        ),
      );
      expect(voice, findsNothing);
    });

    testWidgets('guard: the button is drawn, and the microphone is not asked before a tap', (
      tester,
    ) async {
      final m = FakeMic();
      await pumpChat(tester, chat(m));
      expect(voice, findsOneWidget);
      expect(find.byTooltip('Record a voice message'), findsOneWidget);
      await tester.pump(const Duration(seconds: 2));
      expect(m.built, isEmpty);
    });

    testWidgets('record, Done: attached as a voice message with its length; Send waits', (
      tester,
    ) async {
      final m = FakeMic();
      await pumpChat(tester, chat(m));
      await tester.enterText(find.byKey(const ValueKey('composer-input')), 'listen');
      await tester.pump();
      expect(enabled(tester, send), isTrue);
      await tester.tap(voice);
      await tester.pump();
      expect(bar, findsOneWidget);
      expect(m.last.held, isTrue);
      expect(enabled(tester, send), isFalse, reason: 'Send waits while recording');
      expect(enabled(tester, voice), isFalse);
      await tester.pump(const Duration(milliseconds: 7100));
      expect(find.text('Recording 0:07'), findsOneWidget);
      await tester.tap(done);
      await tester.pumpAndSettle();
      expect(m.last.stopped, 1);
      expect(bar, findsNothing);
      expect(find.textContaining(RegExp(r'^voice-\d{4}-\d\d-\d\d-\d{6}\.wav$')), findsOneWidget);
      expect(enabled(tester, send), isTrue);
    });

    testWidgets('guard: Cancel lets the microphone go and attaches nothing', (tester) async {
      final m = FakeMic();
      await pumpChat(tester, chat(m));
      await tester.tap(voice);
      await tester.pump();
      await tester.tap(cancelBtn);
      await tester.pumpAndSettle();
      expect(m.last.cancelled, 1);
      expect(m.last.stopped, 0);
      expect(bar, findsNothing);
      expect(find.textContaining('voice-'), findsNothing);
    });

    testWidgets('guard: leaving the chat throws the recording away', (tester) async {
      final m = FakeMic();
      await pumpChat(tester, chat(m));
      await tester.tap(voice);
      await tester.pump();
      await tester.pumpWidget(const SizedBox());
      await tester.pump();
      expect(m.last.cancelled, 1);
    });

    testWidgets('the longest recording: stopped, said, attached', (tester) async {
      final m = FakeMic();
      await pumpChat(tester, chat(m, maxMs: 2000));
      await tester.tap(voice);
      await tester.pump();
      await tester.pump(const Duration(seconds: 2));
      await tester.pump();
      expect(m.last.stopped, 1);
      expect(
        find.text('The recording reached its longest and was stopped; it is attached.'),
        findsOneWidget,
      );
      expect(find.textContaining(RegExp(r'^voice-.*\.wav$')), findsOneWidget);
    });

    testWidgets('over the bounds: refused in words, nothing attached', (tester) async {
      final m = FakeMic()..bytes = Uint8List(3 * 1024 * 1024);
      await pumpChat(tester, chat(m, bounds: const AttachmentBounds(maxBytes: 2 * 1024 * 1024)));
      await tester.tap(voice);
      await tester.pump();
      await tester.tap(done);
      await tester.pumpAndSettle();
      expect(find.textContaining('Voice message'), findsOneWidget);
      expect(find.textContaining(RegExp(r'^voice-')), findsNothing);
    });

    testWidgets('a refused microphone: the reason in words, dismissed', (tester) async {
      final m = FakeMic()..startFails = MicError('not-allowed');
      await pumpChat(tester, chat(m));
      await tester.tap(voice);
      await tester.pumpAndSettle();
      expect(bar, findsNothing);
      final problem = find.byKey(const ValueKey('recording-problem'));
      expect(problem, findsOneWidget);
      expect(m.last.cancelled, 1);
      await tester.tap(find.descendant(of: problem, matching: find.byTooltip('Dismiss')));
      await tester.pump();
      expect(problem, findsNothing);
    });

    testWidgets('the mic waits while recording, the voice button while dictating', (tester) async {
      final m = FakeMic();
      final rec = <SpeechRecognizerLike>[];
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          attachmentOptions: const ComposerAttachmentOptions(),
          speech: ComposerSpeechOptions(
            createRecognizer: () {
              final r = createRecordingRecognizer(
                capture: m.create,
                transcribe: (a, {required lang, required signal}) async => 'x',
              )();
              rec.add(r);
              return r;
            },
          ),
          voiceMessage: ComposerVoiceMessageOptions(capture: m.create),
        ),
      );
      final mic = find.byKey(const ValueKey('composer-mic'));
      await tester.tap(voice);
      await tester.pump();
      expect(tester.widget<ChatPressable>(mic).onPressed, isNull);
      await tester.tap(cancelBtn);
      await tester.pump();
      await tester.tap(mic);
      await tester.pump();
      expect(enabled(tester, voice), isFalse);
    });

    for (final width in [320.0, 390.0]) {
      testWidgets('$width px: idle and recording, no overflow - a11y', (tester) async {
        final m = FakeMic();
        final handle = tester.ensureSemantics();
        await pumpChat(tester, chat(m), size: Size(width, 640));
        await a11y(tester);
        await tester.tap(voice);
        await tester.pump(const Duration(seconds: 1));
        expect(tester.takeException(), isNull);
        expect(tester.getRect(bar).right, lessThanOrEqualTo(width));
        expect(tester.getRect(done).right, lessThanOrEqualTo(width));
        await a11y(tester);
        await tester.tap(cancelBtn);
        await tester.pump();
        handle.dispose();
      });
    }
  });
}
