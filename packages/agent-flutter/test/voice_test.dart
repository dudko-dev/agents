// Dictation: the recognizer seam (`SpeechRecognizerLike`), its controller (the React package's
// `useSpeechToText`) and the composer's mic, against a FAKE recognizer - no microphone, no
// platform speech service. What a person sees and does, at 320 and 390 px with the guidelines.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/web_targets.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

/// A recognizer a test drives: it records what it was told and says what the test makes it say.
class FakeRecognizer extends SpeechRecognizerLike {
  var started = 0;
  var stopped = 0;
  var aborted = 0;
  Object? startFails;

  /// End by itself at `stop` (the browser's does, once it has delivered what it heard).
  bool endOnStop = true;

  @override
  void start() {
    final fail = startFails;
    if (fail != null) throw fail;
    started += 1;
  }

  @override
  void stop() {
    stopped += 1;
    if (endOnStop) onend?.call();
  }

  @override
  void abort() => aborted += 1;

  void hear(List<(String, bool)> phrases, {int from = 0}) => onresult?.call(
    SpeechResultEventLike(
      resultIndex: from,
      results: [for (final (text, isFinal) in phrases) SpeechResultLike(text, isFinal: isFinal)],
    ),
  );
  void fail(String code, [String? message]) =>
      onerror?.call(SpeechErrorLike(error: code, message: message));
  void end() => onend?.call();
}

/// The factory a host gives, counting what it built.
class Mic {
  final built = <FakeRecognizer>[];
  FakeRecognizer get last => built.last;
  SpeechRecognizerLike create() {
    final r = FakeRecognizer();
    built.add(r);
    return r;
  }
}

Future<void> pumpChat(
  WidgetTester tester,
  Widget chat, {
  Size size = const Size(390, 844),
  Brightness brightness = Brightness.light,
}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  tester.platformDispatcher.platformBrightnessTestValue = brightness;
  addTearDown(tester.view.reset);
  addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: SafeArea(child: chat)),
    ),
  );
  await tester.pump();
}

Finder get input => find.byKey(const ValueKey('composer-input'));
Finder get mic => find.byKey(const ValueKey('composer-mic'));
String get box => (input.evaluate().single.widget as TextField).controller!.text;
String? get hint => (input.evaluate().single.widget as TextField).decoration!.hintText;

Future<void> a11y(WidgetTester tester) async {
  await expectLater(tester, meetsGuideline(webTapTargetGuideline));
  await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
  await expectLater(tester, meetsGuideline(textContrastGuideline));
}

/// One of the web's icons, wherever it is drawn.
Finder awrIcon(AwrIconData icon) =>
    find.byWidgetPredicate((w) => w is AwrIcon && identical(w.icon, icon));

void main() {
  final en = AgentLabels.forLocale('en');

  group('SpeechToTextController', () {
    test('guard: no recognizer is built, and no microphone asked for, until start()', () {
      final m = Mic();
      final stt = SpeechToTextController(createRecognizer: m.create);
      addTearDown(stt.dispose);
      expect(stt.supported, isTrue);
      expect(m.built, isEmpty);
      expect(stt.listening, isFalse);
    });

    test('off the web there is no recognizer unless the host gives one', () {
      final stt = SpeechToTextController();
      addTearDown(stt.dispose);
      expect(browserRecognizer(), isNull);
      expect(stt.supported, isFalse);
      stt.start();
      stt.toggle();
      expect(stt.listening, isFalse);
      expect(stt.error, isNull);
    });

    test('start: the language, continuous and interim results set, then listening', () {
      final m = Mic();
      final stt = SpeechToTextController(lang: 'ru-RU', createRecognizer: m.create);
      addTearDown(stt.dispose);
      stt.start();
      expect(m.last.started, 1);
      expect(m.last.lang, 'ru-RU');
      expect(m.last.continuous, isTrue);
      expect(m.last.interimResults, isTrue);
      expect(stt.listening, isTrue);
      // A second start while it listens does nothing.
      stt.start();
      expect(m.built, hasLength(1));
      // Without a language of its own: the device's, never empty.
      final other = SpeechToTextController(continuous: false, createRecognizer: m.create)..start();
      addTearDown(other.dispose);
      expect(m.last.lang, isNotEmpty);
      expect(m.last.continuous, isFalse);
    });

    test('results: final phrases to onFinal (trimmed), the rest is the interim preview', () {
      final m = Mic();
      final heard = <String>[];
      final stt = SpeechToTextController(createRecognizer: m.create, onFinal: heard.add)..start();
      addTearDown(stt.dispose);
      m.last.hear([('hello wor', false)]);
      expect(stt.interim, 'hello wor');
      expect(heard, isEmpty);
      m.last.hear([(' hello world ', true), ('and', false), (' more', false)]);
      expect(heard, ['hello world']);
      expect(stt.interim, 'and more');
      // Only the phrases from resultIndex on are read again.
      m.last.hear([('hello world', true), ('and more', true)], from: 1);
      expect(heard, ['hello world', 'and more']);
      expect(stt.interim, '');
    });

    test('stop: finishing until the recognizer ends, the last words still delivered', () {
      final m = Mic();
      final heard = <String>[];
      final stt = SpeechToTextController(createRecognizer: m.create, onFinal: heard.add)..start();
      addTearDown(stt.dispose);
      m.last.endOnStop = false;
      m.last.hear([('half', false)]);
      stt.stop();
      expect(m.last.stopped, 1);
      expect(stt.finishing, isTrue);
      expect(stt.listening, isTrue);
      m.last.hear([('the whole phrase', true)]);
      expect(heard, ['the whole phrase']);
      m.last.end();
      expect(stt.finishing, isFalse);
      expect(stt.listening, isFalse);
      expect(stt.interim, '');
      // toggle: off -> on (a new recognizer) -> off.
      stt.toggle();
      expect(m.built, hasLength(2));
      expect(stt.listening, isTrue);
      stt.toggle();
      expect(m.last.stopped, 1);
      expect(stt.listening, isFalse);
    });

    test(
      'errors: "no-speech" and "aborted" are routine; the rest is kept until the next start',
      () {
        final m = Mic();
        final stt = SpeechToTextController(createRecognizer: m.create)..start();
        addTearDown(stt.dispose);
        m.last.fail('no-speech');
        m.last.fail('aborted');
        expect(stt.error, isNull);
        m.last.fail('not-allowed');
        m.last.end();
        expect(stt.error, 'not-allowed');
        expect(stt.listening, isFalse);
        stt.start();
        expect(stt.error, isNull);
        m.last.fail('transcription', 'Quota at the provider');
        expect(stt.error, 'transcription');
        expect(stt.errorMessage, 'Quota at the provider');
      },
    );

    test(
      'a recognizer that throws at start: an error, not listening, and the next tap tries again',
      () {
        final built = <FakeRecognizer>[];
        final stt = SpeechToTextController(
          createRecognizer: () {
            final r = FakeRecognizer()
              ..startFails = built.isEmpty ? StateError('no service') : null;
            built.add(r);
            return r;
          },
        );
        addTearDown(stt.dispose);
        stt.start();
        expect(stt.listening, isFalse);
        expect(stt.error, contains('no service'));
        stt.start();
        expect(stt.listening, isTrue);
        expect(stt.error, isNull);
      },
    );

    test('guard: dispose aborts the recognizer - the microphone is let go - and says no more', () {
      final m = Mic();
      final heard = <String>[];
      final stt = SpeechToTextController(createRecognizer: m.create, onFinal: heard.add)..start();
      var notified = 0;
      stt.addListener(() => notified += 1);
      stt.dispose();
      expect(m.last.aborted, 1);
      // A late event of the dropped recognizer reaches nobody.
      m.last.hear([('late words', true)]);
      m.last.fail('network');
      m.last.end();
      expect(heard, isEmpty);
      expect(notified, 0);
    });

    test('an old recognizer\'s late end does not end the new dictation', () {
      final m = Mic();
      final stt = SpeechToTextController(createRecognizer: m.create)..start();
      addTearDown(stt.dispose);
      final first = m.last..endOnStop = false;
      stt.stop();
      first.end();
      stt.start();
      first.end();
      first.hear([('stale', false)]);
      expect(stt.listening, isTrue);
      expect(stt.interim, '');
    });
  });

  test(
    'micProblemText: the catalog\'s sentence for a known code, the host\'s words, a generic one',
    () {
      expect(micProblemText('not-allowed', null, en), en.t('micDenied'));
      expect(micProblemText('service-not-allowed', null, en), en.t('micDenied'));
      expect(en.t('micDenied'), contains('settings'));
      expect(micProblemText('audio-capture', null, en), en.t('micMissing'));
      expect(micProblemText('busy', null, en), en.t('micBusy'));
      expect(micProblemText('unsupported', 'ignored', en), en.t('micUnsupported'));
      // A host's words win over the generic label.
      expect(micProblemText('transcription', 'Quota at OpenAI', en), 'Quota at OpenAI');
      expect(micProblemText('transcription', null, en), en.t('dictationFailed'));
      expect(micProblemText('failed', '', en), en.t('dictationFailed'));
      expect(micProblemText('network', null, en), '${en.t('dictationFailed')} (network)');
      expect(micProblemText(null, null, en), en.t('dictationFailed'));
    },
  );

  group('the composer\'s mic', () {
    testWidgets('no recognizer (a device without the host\'s engine): no mic at all', (
      tester,
    ) async {
      await pumpChat(tester, AgentChat(controller: FakeController()));
      expect(mic, findsNothing);
      expect(awrIcon(AwrIcons.mic), findsNothing);
    });

    testWidgets('guard: the mic is drawn, and nothing is asked of the recognizer before a tap', (
      tester,
    ) async {
      final m = Mic();
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          speech: ComposerSpeechOptions(createRecognizer: m.create),
        ),
      );
      expect(mic, findsOneWidget);
      expect(find.byTooltip('Dictate: speak, then edit the words before sending'), findsOneWidget);
      await tester.pump(const Duration(seconds: 2));
      expect(m.built, isEmpty, reason: 'the microphone is asked for on the tap, never on mount');
    });

    testWidgets('showMic: false and textOnly hide it, whatever the recognizer', (tester) async {
      final m = Mic();
      final speech = ComposerSpeechOptions(createRecognizer: m.create);
      await pumpChat(
        tester,
        AgentChat(controller: FakeController(), showMic: false, speech: speech),
      );
      expect(mic, findsNothing);
      await pumpChat(
        tester,
        AgentChat(controller: FakeController(), textOnly: true, speech: speech),
      );
      expect(mic, findsNothing);
      expect(m.built, isEmpty);
    });

    testWidgets('dictate: listening with a clock and a preview, the words into the box, stop', (
      tester,
    ) async {
      final m = Mic();
      final handle = tester.ensureSemantics();
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          speech: ComposerSpeechOptions(lang: 'en-GB', createRecognizer: m.create),
        ),
      );
      expect(tester.getSemantics(mic).label, 'Dictate');
      await tester.tap(mic);
      await tester.pump();
      expect(m.last.started, 1);
      expect(m.last.lang, 'en-GB');
      expect(tester.getSemantics(mic).label, 'Listening — tap to finish');
      expect(find.byTooltip('Stop dictation'), findsOneWidget);
      expect(find.descendant(of: mic, matching: awrIcon(AwrIcons.stop)), findsOneWidget);
      expect(hint, 'Listening… tap the microphone again to finish');
      expect(find.text('0:00'), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 2600));
      expect(find.text('0:02'), findsOneWidget);

      m.last.hear([('what is the', false)]);
      await tester.pump();
      expect(find.byKey(const ValueKey('dictation-interim')), findsOneWidget);
      expect(find.text('what is the'), findsOneWidget);
      expect(box, '', reason: 'words that are not final are a preview, not the message');

      m.last.hear([('What is the weather', true)]);
      await tester.pump();
      expect(box, 'What is the weather');
      expect(find.byKey(const ValueKey('dictation-interim')), findsNothing);
      // The next phrase is appended after one space, whatever the box ends with.
      m.last.hear([('What is the weather', true), ('in Paris', true)], from: 1);
      await tester.pump();
      expect(box, 'What is the weather in Paris');

      m.last.endOnStop = false;
      await tester.tap(mic);
      await tester.pump();
      expect(m.last.stopped, 1);
      expect(tester.getSemantics(mic).label, 'Transcribing…');
      expect(find.byKey(const ValueKey('dictation-finishing')), findsOneWidget);
      expect(find.byKey(const ValueKey('dictation-clock')), findsNothing);
      expect(hint, 'Transcribing…');
      // Busy: a tap does nothing.
      await tester.tap(mic, warnIfMissed: false);
      await tester.pump();
      expect(m.built, hasLength(1));
      m.last.end();
      await tester.pump();
      expect(tester.getSemantics(mic).label, 'Dictate');
      expect(find.byKey(const ValueKey('dictation-finishing')), findsNothing);
      expect(box, 'What is the weather in Paris', reason: 'the person edits, then sends');
      handle.dispose();
    });

    testWidgets('two phrases in one event both land', (tester) async {
      final m = Mic();
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          speech: ComposerSpeechOptions(createRecognizer: m.create),
        ),
      );
      await tester.tap(mic);
      await tester.pump();
      m.last.hear([('one', true), ('two', true)]);
      await tester.pump();
      expect(box, 'one two');
    });

    testWidgets('sending stops the mic; the message is what the box held', (tester) async {
      final m = Mic();
      final c = FakeController();
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          speech: ComposerSpeechOptions(createRecognizer: m.create),
        ),
      );
      await tester.tap(mic);
      await tester.pump();
      m.last.hear([('send this', true)]);
      await tester.pump();
      await tester.tap(find.byTooltip('Send'));
      await tester.pump();
      expect(c.calls, contains('run:send this'));
      expect(m.last.stopped, 1);
    });

    testWidgets('a dictation under way is a draft: a host does not close over it', (tester) async {
      final m = Mic();
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          speech: ComposerSpeechOptions(createRecognizer: m.create),
        ),
      );
      final composer = tester.state<AgentComposerState>(find.byType(AgentComposer));
      expect(composer.hasDraft, isFalse);
      await tester.tap(mic);
      await tester.pump();
      expect(composer.hasDraft, isTrue);
      await tester.tap(mic);
      await tester.pump();
      expect(composer.hasDraft, isFalse);
    });

    testWidgets('guard: leaving the chat aborts the dictation - the microphone is let go', (
      tester,
    ) async {
      final m = Mic();
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          speech: ComposerSpeechOptions(createRecognizer: m.create),
        ),
      );
      await tester.tap(mic);
      await tester.pump();
      expect(m.last.aborted, 0);
      await tester.pumpWidget(const MaterialApp(home: SizedBox()));
      expect(m.last.aborted, 1);
    });

    testWidgets('guard: turning the mic off while it listens aborts the dictation', (tester) async {
      final m = Mic();
      final c = FakeController();
      final speech = ComposerSpeechOptions(createRecognizer: m.create);
      await pumpChat(tester, AgentChat(controller: c, speech: speech));
      await tester.tap(mic);
      await tester.pump();
      await pumpChat(tester, AgentChat(controller: c, speech: speech, textOnly: true));
      expect(m.last.aborted, 1);
      expect(mic, findsNothing);
    });

    testWidgets('a refused microphone: the reason in words, dismissed, gone on the next try', (
      tester,
    ) async {
      final m = Mic();
      await pumpChat(
        tester,
        AgentChat(
          controller: FakeController(),
          speech: ComposerSpeechOptions(createRecognizer: m.create),
        ),
      );
      await tester.tap(mic);
      await tester.pump();
      m.last.fail('not-allowed');
      m.last.end();
      await tester.pump();
      expect(find.byKey(const ValueKey('mic-problem')), findsOneWidget);
      expect(find.text(en.t('micDenied')), findsOneWidget);
      await tester.tap(find.byTooltip('Dismiss'));
      await tester.pump();
      expect(find.byKey(const ValueKey('mic-problem')), findsNothing);
      // The same refusal again is said again.
      await tester.tap(mic);
      await tester.pump();
      m.last.fail('not-allowed');
      m.last.end();
      await tester.pump();
      expect(find.byKey(const ValueKey('mic-problem')), findsOneWidget);
      // A new try clears it.
      await tester.tap(mic);
      await tester.pump();
      expect(find.byKey(const ValueKey('mic-problem')), findsNothing);
      // The recognizer's own words are shown as given.
      m.last.fail('transcription', 'The speech model is not downloaded yet.');
      await tester.pump();
      expect(find.text('The speech model is not downloaded yet.'), findsOneWidget);
    });

    testWidgets('a dictation over the box\'s limit is attached whole, never cut', (tester) async {
      final m = Mic();
      final c = FakeController();
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          speech: ComposerSpeechOptions(createRecognizer: m.create),
          longText: const ComposerLongText(maxInputChars: 20),
          attachmentOptions: const ComposerAttachmentOptions(),
        ),
      );
      await tester.tap(mic);
      await tester.pump();
      m.last.hear([('short', true)]);
      await tester.pump();
      expect(box, 'short');
      final long = 'a very long dictated sentence that does not fit';
      m.last.hear([(long, true)]);
      await tester.pump();
      expect(box, 'short', reason: 'the box is not cut and not overfilled');
      expect(find.textContaining('dictation-'), findsOneWidget);
      expect(find.text(en.n('dictatedAsFile', long.length)), findsOneWidget);
    });

    testWidgets('without attachments a dictation over the limit is refused in words', (
      tester,
    ) async {
      final m = Mic();
      await pumpChat(
        tester,
        AgentComposer(
          running: false,
          onSend: (_, _) => null,
          speech: ComposerSpeechOptions(createRecognizer: m.create),
          longText: const ComposerLongText(maxInputChars: 10),
        ),
      );
      await tester.tap(mic);
      await tester.pump();
      m.last.hear([('far too many words for this box', true)]);
      await tester.pump();
      expect(box, '');
      expect(find.text(en.n('longTextRefused', 10)), findsOneWidget);
    });

    testWidgets('a disabled composer: the mic is there and does nothing', (tester) async {
      final m = Mic();
      await pumpChat(
        tester,
        AgentComposer(
          running: false,
          enabled: false,
          onSend: (_, _) => null,
          speech: ComposerSpeechOptions(createRecognizer: m.create),
        ),
      );
      await tester.tap(mic, warnIfMissed: false);
      await tester.pump();
      expect(m.built, isEmpty);
    });

    for (final width in [320.0, 390.0]) {
      for (final brightness in Brightness.values) {
        testWidgets('$width px, ${brightness.name}: idle, listening, finishing, an error - a11y', (
          tester,
        ) async {
          final m = Mic();
          final c = FakeController(thinking: 'high', thinkingLevels: const ['low', 'high']);
          final handle = tester.ensureSemantics();
          await pumpChat(
            tester,
            AgentChat(
              controller: c,
              showThinking: true,
              speech: ComposerSpeechOptions(createRecognizer: m.create),
              attachmentOptions: const ComposerAttachmentOptions(),
            ),
            size: Size(width, 640),
            brightness: brightness,
          );
          expect(tester.takeException(), isNull);
          await a11y(tester);
          final idle = tester.getRect(mic);
          // `.awr-iconbtn` under a finger (`pointer: coarse`): 38 px, as on the web.
          expect(idle.width, greaterThanOrEqualTo(38));
          expect(idle.height, greaterThanOrEqualTo(38));
          expect(idle.right, lessThanOrEqualTo(width));

          await tester.tap(mic);
          await tester.pump();
          m.last.hear([
            ('a long preview of words that are not final yet and would not fit on one line', false),
          ]);
          await tester.pump();
          expect(tester.takeException(), isNull);
          // Starting dictation never narrows the mic or moves it sideways. It is beside the
          // message box, as on the web: the words heard so far go under that row.
          expect(tester.getRect(mic).size, idle.size);
          expect(tester.getRect(mic).left, idle.left);
          expect(tester.getRect(find.byTooltip('Send')).right, lessThanOrEqualTo(width));
          await a11y(tester);

          m.last.endOnStop = false;
          await tester.tap(mic);
          await tester.pump();
          expect(tester.takeException(), isNull);
          await a11y(tester);

          m.last.fail('not-allowed');
          m.last.end();
          await tester.pump();
          expect(tester.takeException(), isNull);
          expect(
            tester.getRect(find.byKey(const ValueKey('mic-problem'))).right,
            lessThanOrEqualTo(width),
          );
          await a11y(tester);
          handle.dispose();
        });
      }
    }
  });
}
