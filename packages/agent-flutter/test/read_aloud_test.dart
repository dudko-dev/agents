// Reading answers aloud: the port of agent-web-ui's `voice/speak.ts` (its own tests, case for
// case), the two engines over FAKE seams (no speech plugin, no audio player), the controller (the
// React package's `useReadAloud`) and the Listen button under an answer.

import 'dart:async';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/web_targets.dart';

/// A device engine that records what it was asked to say; each piece waits for the test.
class FakeEngine implements DeviceSpeechEngine {
  FakeEngine({this.list = const [], this.pausesInPlace = true});
  final List<SpeechVoice> list;
  final bool pausesInPlace;
  final said = <(String, String?, String?)>[];
  var cancelled = 0;
  var paused = 0;
  var resumed = 0;
  Completer<void>? _piece;
  Object? failNext;

  @override
  Future<List<SpeechVoice>> voices() async => list;

  @override
  Future<void> say(
    String text, {
    String? lang,
    SpeechVoice? voice,
    double rate = 1,
    void Function()? onStart,
  }) {
    said.add((text, lang, voice?.id));
    final fail = failNext;
    if (fail != null) {
      failNext = null;
      return Future.error(fail);
    }
    onStart?.call();
    return (_piece = Completer<void>()).future;
  }

  /// The piece being read ends.
  void finish() {
    final p = _piece;
    _piece = null;
    p?.complete();
  }

  @override
  void cancel() {
    cancelled += 1;
    finish();
  }

  @override
  bool pause() {
    paused += 1;
    return pausesInPlace;
  }

  @override
  void resume() => resumed += 1;
}

/// A player that records what it played; the test ends each piece.
class _Gone extends FakePlayer {
  @override
  Future<void> stop() => throw StateError('the player is gone');
}

class FakePlayer extends SpeechAudioPlayer {
  final played = <SpeechAudio>[];
  void Function()? _ended;
  var stopped = 0;
  var paused = 0;
  var unlocked = 0;

  @override
  Future<void> play(
    SpeechAudio audio, {
    required void Function() onEnded,
    required void Function(Object error) onError,
  }) async {
    played.add(audio);
    _ended = onEnded;
  }

  void ended() => _ended?.call();

  @override
  void pause() => paused += 1;
  @override
  Future<void> resume() async {}
  @override
  Future<void> stop() async {
    stopped += 1;
    _ended = null;
  }

  @override
  void unlock() => unlocked += 1;
}

Future<void> _turns() async {
  for (var i = 0; i < 5; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

Json _fold(List<Json> events) {
  var s = createInitialAgentState();
  for (final e in events) {
    s = agentStateReducer(s, EventAction(e, at: 1000));
  }
  return s;
}

void main() {
  test('an answer is read as words: no markers, links as text, code blocks not read', () {
    final md = [
      '## Plan for **Friday**',
      '',
      '- Book a *table* at [Luigi](https://luigi.example/book)',
      '- Call `+1 555` before 6',
      '',
      '```js',
      'const x = { a: 1 } // never read',
      '```',
      '',
      '| Day | Time |',
      '| --- | ---- |',
      '| Fri | 19:00 |',
      '',
      '> See https://www.example.com/a/b',
      '',
      '---',
      '![a map](map.png)',
    ].join('\n');
    final said = speakableText(md, code: 'Code skipped.');
    expect(
      said,
      'Plan for Friday. Book a table at Luigi. Call +1 555 before 6. Code skipped. Day, Time. '
      'Fri, 19:00. See example.com. a map.',
    );
    expect(RegExp(r'[*#`|_]|const x|https?:').hasMatch(said), isFalse);
    expect(speakableText('Hi\n\n```\nrm -rf /\n```\nBye'), 'Hi. Bye.');
    expect(speakableText('Text\n~~~\nsecret code'), 'Text.');
  });

  test('speakableText: tags out in one scan, no < or > left to join into a new one', () {
    expect(speakableText('a <b>bold</b> <scr<i>ipt>x</scr</i>ipt> c'), 'a bold ipt xipt c.');
    expect(speakableText('1 < 2 > 0'), '1 2 0.');
    expect(speakableText('<<a>>b<</a>>').contains(RegExp('[<>]')), isFalse);
  });

  test('speakableText: links, pictures and autolinks as their words', () {
    expect(speakableText('[a [b](c) d](e)'), 'a [b d](e).');
    expect(speakableText('![](x.png) [](y) <https://www.a.example/p>'), '[](y) a.example.');
    expect(speakableText('[no end](x'), '[no end](x.');
  });

  test('speakableText: hostile shapes are read in time', () {
    // Each took seconds to hours from a few KB: a pattern that tried a run of blanks, or looked
    // for a closer, from every one of its starts.
    for (final (unit, tail) in [
      ('[a](', ''),
      (' ', 'x'),
      ('![', ''),
      ('![a](', ''),
      ('[a', ''),
      ('<https://a', ''),
      ('<a', ''),
      ('<', ''),
    ]) {
      for (final size in [4 * 1024, 100 * 1024]) {
        final text = '${unit * (size ~/ unit.length)}$tail';
        final sw = Stopwatch()..start();
        splitForSpeech(speakableText(text));
        splitForSpeech(speakableText('|--$text'));
        expect(sw.elapsedMilliseconds, lessThan(size > 4096 ? 4000 : 1500), reason: '$unit $size');
      }
    }
  });

  test('a long text goes in pieces cut after a sentence, each at most the limit', () {
    const text = 'One two three. Four five six seven! Eight nine ten eleven twelve thirteen.';
    final pieces = splitForSpeech(text, 40);
    expect(pieces.every((p) => p.length <= 40), isTrue, reason: pieces.join(' | '));
    expect(pieces.join(' '), text);
    expect(splitForSpeech('', 10), isEmpty);
    expect(splitForSpeech('x' * 25, 10), ['x' * 10, 'x' * 10, 'x' * 5]);
  });

  test("a voice of the language: the person's first, then the exact language, then its base", () {
    const voices = [
      SpeechVoice(id: 'net-pt', name: 'Net', lang: 'pt-PT', localService: false),
      SpeechVoice(id: 'loc-pt', name: 'Loc', lang: 'pt-PT', localService: true),
      SpeechVoice(id: 'br', name: 'Br', lang: 'pt-BR', localService: true),
      SpeechVoice(id: 'en', name: 'En', lang: 'en-US', localService: true, isDefault: true),
    ];
    expect(voiceFor(voices, 'pt-BR')?.id, 'br');
    expect(voiceFor(voices, 'pt')?.id, 'br');
    expect(voiceFor(voices, 'pt-PT')?.id, 'loc-pt');
    expect(voiceFor(voices, 'de'), isNull);
    expect(voiceFor(voices, 'pt-BR', 'en')?.id, 'en');
    // A chosen voice the device no longer has: the language decides.
    expect(voiceFor(voices, 'pt-BR', 'gone')?.id, 'br');
    expect(voicesOf(voices, 'pt').map((v) => v.id), ['net-pt', 'loc-pt', 'br']);
  });

  test("guard: an answer is read in ITS language - the letters' script decides", () {
    expect(languageOfText('Вот картинка: вы едете на динозавре.', ['en']), 'ru');
    expect(languageOfText('Вот картинка.', ['en', 'uk-UA']), 'uk-UA');
    expect(languageOfText('Here is the picture.', ['ru', 'en-GB']), 'en-GB');
    expect(languageOfText('Here is the picture.', ['ru']), 'en');
    expect(languageOfText('Voici la photo.', ['fr-FR', 'en']), 'fr-FR');
    expect(languageOfText('Используйте функцию fetch и метод JSON для этого.', ['en']), 'ru');
    expect(languageOfText('今日は良い天気です', ['en']), 'ja');
    expect(languageOfText('今天天气很好', ['en']), 'zh');
    expect(languageOfText('안녕하세요', ['en']), 'ko');
    expect(languageOfText('Γεια σου κόσμε', ['en']), 'el');
    expect(languageOfText('Zdravo svete', ['sr-Latn', 'sr']), 'sr-Latn');
    expect(languageOfText('Здраво свете', ['sr-Latn', 'sr']), 'sr');
    expect(languageOfText('12 + 30 = 42', ['de', 'en']), 'de');
    expect(languageOfText('12', []), isNull);
    expect(languageOfText('', [null, 'en']), 'en');
  });

  test('scripts: of a language and of a text', () {
    expect(scriptOfLanguage('ru-RU'), SpeechScript.cyrillic);
    expect(scriptOfLanguage('sr_Latn_RS'), SpeechScript.latin);
    expect(scriptOfLanguage('ja'), SpeechScript.kana);
    expect(scriptOfLanguage('pt-BR'), SpeechScript.latin);
    expect(scriptOfText('12 34 !?'), isNull);
    expect(scriptOfText('ab где'), SpeechScript.cyrillic);
    expect(scriptOfText('東京タワー'), SpeechScript.kana);
  });

  test("guard: the person's voice reads only texts of its script", () {
    const voices = [
      SpeechVoice(id: 'samantha', name: 'Samantha', lang: 'en-US', localService: true),
      SpeechVoice(id: 'milena', name: 'Milena', lang: 'ru-RU', localService: true),
    ];
    expect(voiceFor(voices, 'en-US', 'samantha')?.id, 'samantha');
    expect(voiceFor(voices, 'ru', 'samantha')?.id, 'milena');
    expect(voiceFor(voices, null, 'samantha')?.id, 'samantha');
  });

  test(
    "the device's voices: the text in pieces with a voice of the language; stop cancels",
    () async {
      final engine = FakeEngine(
        list: const [SpeechVoice(id: 'de-1', name: 'Anna', lang: 'de-DE', localService: true)],
      );
      final speak = createDeviceSpeaker(engine);
      final states = <ReadAloudState>[];
      final long = '${'Ein Satz hier. ' * 20}Ende.';
      final play = speak(long, lang: 'de', onState: states.add);
      await _turns();
      expect(engine.said, hasLength(1));
      expect(engine.said.first.$2, 'de-DE');
      expect(engine.said.first.$3, 'de-1');
      expect(states, [ReadAloudState.loading, ReadAloudState.playing]);
      engine.finish();
      await _turns();
      expect(engine.said, hasLength(2), reason: 'the next piece once one is read');
      play.pause();
      expect(engine.paused, 1);
      expect(states.last, ReadAloudState.paused);
      play.resume();
      expect(engine.resumed, 1);
      play.stop();
      await play.done;
      expect(engine.cancelled, greaterThanOrEqualTo(2), reason: 'cancelled before, and on stop');
    },
  );

  test('an engine that cannot pause in place reads the cut piece again on resume', () async {
    final engine = FakeEngine(pausesInPlace: false);
    final speak = createDeviceSpeaker(engine);
    final play = speak('One. ${'Two words. ' * 30}', onState: (_) {});
    await _turns();
    final first = engine.said.single.$1;
    play.pause();
    await _turns();
    expect(engine.said, hasLength(1), reason: 'nothing read while paused');
    play.resume();
    await _turns();
    expect(engine.said.map((s) => s.$1), [first, first]);
    play.stop();
    await play.done;
  });

  test('a reading the engine fails ends with a SpeechOutputError (the label is said)', () async {
    final engine = FakeEngine()..failNext = const SpeechOutputError('synthesis-failed');
    final play = createDeviceSpeaker(engine)('Hello.', onState: (_) {});
    await expectLater(play.done, throwsA(isA<SpeechOutputError>()));
  });

  test("a provider's voice: each piece made, played, the next made while one plays; stop "
      'aborts the call in flight', () async {
    final player = FakePlayer();
    final texts = <String>[];
    final signals = <AbortSignal>[];
    final speak = createAudioSpeaker(
      maxChars: 20,
      player: () => player,
      synthesize: (text, {lang, required signal}) async {
        texts.add(text);
        signals.add(signal);
        return SpeechAudio(Uint8List.fromList([texts.length]), 'audio/mpeg');
      },
    );
    final states = <ReadAloudState>[];
    final play = speak('First piece here. Second piece here.', onState: states.add);
    await _turns();
    expect(texts, ['First piece here.', 'Second piece here.']);
    expect(player.unlocked, 1, reason: 'inside the tap');
    expect(player.played.map((a) => a.bytes.first), [1]);
    player.ended();
    await _turns();
    expect(player.played.map((a) => a.bytes.first), [1, 2]);
    play.pause();
    expect(player.paused, 1);
    play.stop();
    await play.done;
    expect(player.stopped, 1);
    expect(signals.every((s) => s.aborted), isTrue, reason: 'the calls are aborted on stop');
    expect(states.first, ReadAloudState.loading);
    expect(states, contains(ReadAloudState.playing));
  });

  test('guard: a player whose stop throws ends the reading all the same', () async {
    AbortSignal? made;
    final speak = createAudioSpeaker(
      player: _Gone.new,
      synthesize: (text, {lang, required signal}) async {
        made = signal;
        return SpeechAudio(Uint8List.fromList([1]), 'audio/mpeg');
      },
    );
    final play = speak('Hello.', onState: (_) {});
    await _turns();
    expect(play.stop, returnsNormally);
    await play.done;
    expect(made!.aborted, isTrue);
  });

  test("a provider's voice that fails ends with the host's error (its words are shown)", () async {
    final speak = createAudioSpeaker(
      player: FakePlayer.new,
      synthesize: (text, {lang, required signal}) async =>
          throw const SpeechFailure('Reading aloud did not work: the key was refused (401).'),
    );
    final reader = ReadAloudController(speak, languages: () => const []);
    reader.start('m1', 'Hello.');
    await _turns();
    expect(reader.current, isNull);
    expect(reader.failed?.id, 'm1');
    expect(reader.failed?.message, 'Reading aloud did not work: the key was refused (401).');
    reader.dispose();
  });

  test('one reading at a time: a second start stops the first', () async {
    final engine = FakeEngine();
    final reader = ReadAloudController(createDeviceSpeaker(engine), languages: () => ['en']);
    reader.start('a', 'First answer.');
    await _turns();
    expect(reader.current, 'a');
    expect(reader.state, ReadAloudState.playing);
    reader.start('b', 'Second answer.');
    await _turns();
    expect(reader.current, 'b');
    engine.finish();
    await _turns();
    expect(reader.current, isNull, reason: 'read to its end');
    reader.dispose();
  });

  Widget chat(AgentUiState state, ReadAloudOptions? options, {double width = 390}) => MaterialApp(
    home: MediaQuery(
      data: MediaQueryData(size: Size(width, 800)),
      child: Scaffold(
        body: MessageList(state: state, readAloud: options),
      ),
    ),
  );

  testWidgets('Listen under a finished answer only; Pause / Stop while it reads', (tester) async {
    tester.view.physicalSize = const Size(390, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final engine = FakeEngine();
    final speak = createDeviceSpeaker(engine);
    final state = AgentUiState(
      _fold([
        {'type': 'run.start', 'goal': 'One'},
        {'type': 'final', 'text': 'All **done**.\n\n```\ncode\n```'},
        {'type': 'run.start', 'goal': 'Two'},
        {'type': 'error', 'phase': 'run', 'error': 'it failed'},
        {'type': 'run.start', 'goal': 'Three'},
      ]),
    );
    await tester.pumpWidget(chat(state, ReadAloudOptions(speak: speak, lang: 'en')));
    await tester.pump();
    // One answer is finished; the failed one and the one under way have no button.
    expect(find.text('Listen'), findsOneWidget);
    await expectLater(tester, meetsGuideline(webTapTargetGuideline));
    await expectLater(tester, meetsGuideline(textContrastGuideline));
    await tester.tap(find.text('Listen'));
    await tester.pump();
    await tester.pump();
    expect(engine.said.single.$1, 'All done. Here is a code block; it is not read out.');
    expect(find.text('Pause'), findsOneWidget);
    expect(find.text('Stop reading'), findsOneWidget);
    await tester.tap(find.text('Pause'));
    await tester.pump();
    expect(find.text('Resume'), findsOneWidget);
    await tester.tap(find.text('Stop reading'));
    await tester.pump();
    expect(find.text('Listen'), findsOneWidget);
    // Off: no button at all.
    await tester.pumpWidget(chat(state, null));
    await tester.pump();
    expect(find.text('Listen'), findsNothing);
  });

  testWidgets('a failed reading says the host\'s words under the button, at 320 px', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 700);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final made = Completer<SpeechAudio>();
    final speak = createAudioSpeaker(
      player: FakePlayer.new,
      synthesize: (text, {lang, required signal}) => made.future,
    );
    final state = AgentUiState(
      _fold([
        {'type': 'run.start', 'goal': 'One'},
        {'type': 'final', 'text': 'Done.'},
      ]),
    );
    await tester.pumpWidget(chat(state, ReadAloudOptions(speak: speak), width: 320));
    await tester.tap(find.text('Listen'));
    await tester.pump();
    expect(find.text('Preparing the audio…'), findsOneWidget);
    made.completeError(const SpeechFailure('Reading aloud did not work: no connection.'));
    await tester.pump();
    await tester.pump();
    expect(find.text('Reading aloud did not work: no connection.'), findsOneWidget);
    expect(find.text('Listen'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a new engine stops the reading under way', (tester) async {
    final engine = FakeEngine();
    final state = AgentUiState(
      _fold([
        {'type': 'run.start', 'goal': 'One'},
        {'type': 'final', 'text': 'Done.'},
      ]),
    );
    await tester.pumpWidget(chat(state, ReadAloudOptions(speak: createDeviceSpeaker(engine))));
    await tester.tap(find.text('Listen'));
    await tester.pump();
    await tester.pump();
    expect(find.text('Stop reading'), findsOneWidget);
    final cancelledBefore = engine.cancelled;
    await tester.pumpWidget(chat(state, ReadAloudOptions(speak: createDeviceSpeaker(engine))));
    await tester.pump();
    expect(engine.cancelled, greaterThan(cancelledBefore));
    expect(find.text('Listen'), findsOneWidget);
  });
}
