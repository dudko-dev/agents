// The queue of what the agent says: agent-web-ui's `tests/voice-speech-queue.test.ts`, case by case.
import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/voice_clock.dart';
import 'helpers/voice_sound.dart';

VoiceFrame _speech(num ms) => VoiceFrame(speech: true, ms: ms);
VoiceFrame _quiet(num ms) => VoiceFrame(speech: false, ms: ms);

class _Playback implements SpeechPlayback {
  _Playback(this.done, [this.onStop]);
  @override
  final Future<void> done;
  final void Function()? onStop;
  @override
  void pause() {}
  @override
  void resume() {}
  @override
  void stop() => onStop?.call();
}

/// A player whose sound can be turned down: the fade ends when the test says so.
class _Fading extends FakePlayer implements FadingSound {
  _Fading(super.sound);
  final fades = <num>[];
  final faded = Completer<void>();
  @override
  Future<void>? fadeOut(num ms) {
    fades.add(ms);
    return faded.future;
  }
}

/// A player with a volume that says where it is.
class _Loud extends FakePlayer implements DuckableSound, TimedSound {
  _Loud(super.sound);
  double volume = 1;
  @override
  var volumeSettable = true;
  @override
  Duration? position;

  @override
  void setVolume(double value) => volume = value;
}

/// One that takes its time to begin.
class _Slow extends _Loud {
  _Slow(super.sound);
  final begin = Completer<void>();

  @override
  Future<void> play(
    SpeechAudio audio, {
    required void Function() onEnded,
    required void Function(Object error) onError,
  }) async {
    await begin.future;
    await super.play(audio, onEnded: onEnded, onError: onError);
  }
}

/// Loud, with or without the tone of a voice.
VoiceFrame _sound(int ms, {required bool voiced}) =>
    VoiceFrame(speech: true, ms: ms, voiced: voiced);

RecordedAudio _recorded(SpeechAudio audio) =>
    RecordedAudio(bytes: audio.bytes, mediaType: audio.mediaType, durationMs: 1);

void main() {
  late FakeSound sound;
  late List<({String text, AbortSignal signal})> made;
  late List<String> log;
  setUp(() {
    sound = FakeSound();
    made = [];
    log = [];
  });

  SpeechQueue queueOf({
    num bargeInMs = bargeInAfterMs,
    num bargeInVoicedMs = bargeInAfterVoicedMs,
    bool Function()? may,
    SpeakText? speak,
    SpeechAudioPlayer Function()? player,
    num fadeOutMs = voiceFadeOutMs,
  }) {
    final queue = SpeechQueue(
      synthesize: speak != null
          ? null
          : (text, {lang, required signal}) async {
              made.add((text: text, signal: signal));
              if (text == 'Bad.') throw StateError('429');
              return soundOf(text);
            },
      createPlayer: player ?? sound.create,
      speak: speak,
      bargeInMs: bargeInMs,
      bargeInVoicedMs: bargeInVoicedMs,
      fadeOutMs: fadeOutMs,
      canStart: ({required urgent}) => may?.call() ?? true,
      onSpeaking: (on) => log.add(on ? 'speaking' : 'quiet'),
      onBargeIn: () => log.add('barge-in'),
      onFailed: (item, _) => log.add('failed ${item.text}'),
    );
    addTearDown(queue.dispose);
    return queue;
  }

  test('sentences are said in order, the next one made while one plays', () async {
    final queue = queueOf();
    final items = [
      for (final t in ['One.', 'Two.', 'Three.']) queue.enqueue(t),
    ];
    await settled();
    expect([for (final i in items) i.status.name], ['playing', 'waiting', 'waiting']);
    expect([for (final m in made) m.text], ['One.', 'Two.']);
    await sound.end();
    expect(items[0].status, SpeechItemStatus.spoken);
    expect(items[1].status, SpeechItemStatus.playing);
    await sound.end();
    await sound.end();
    await items[2].done;
    expect([for (final i in items) i.heard], ['One.', 'Two.', 'Three.']);
    expect(log, ['speaking', 'quiet']);
    expect(sound.playing, isFalse);
  });

  test('guard: barge-in stops the agent, drops the rest and says what was heard', () async {
    final queue = queueOf();
    final items = [
      for (final t in ['One is done. ', 'Two is about ten words. ', 'Three.']) queue.enqueue(t),
    ];
    await settled();
    await sound.end();
    sound.part = 0.5;
    expect(queue.hear(_speech(250)), isFalse);
    expect(queue.hear(_speech(50)), isTrue);
    expect(
      [for (final i in items) (i.status.name, i.heard)],
      [('spoken', 'One is done. '), ('cut', 'Two is about'), ('dropped', '')],
    );
    expect(sound.playing, isFalse);
    expect(made.every((m) => m.signal.aborted), isTrue);
    expect(log, ['speaking', 'quiet', 'barge-in']);
    expect(queue.hear(_speech(500)), isFalse, reason: 'nothing to stop any more');
  });

  test('barge-in: the sentence spoken over dies away; nothing starts until it has', () async {
    final players = <_Fading>[];
    SpeechAudioPlayer fading() {
      final player = _Fading(sound);
      players.add(player);
      sound.players.add(player);
      return player;
    }

    final queue = queueOf(player: fading);
    final item = queue.enqueue('Two is about ten words. ');
    final next = queue.enqueue('Three.');
    await settled();
    sound.part = 0.5;
    expect(queue.hear(_speech(300)), isTrue);
    // Cut where it was when the person spoke over it, and said so at once.
    expect([item.status.name, item.heard, next.status.name], ['cut', 'Two is about', 'dropped']);
    final spoken = players.first;
    expect(spoken.fades, [voiceFadeOutMs]);
    expect(spoken.stops, 0, reason: 'it still sounds');
    expect(queue.speaking, isTrue);
    final after = queue.enqueue('After.');
    await settled();
    expect(after.status, SpeechItemStatus.waiting, reason: 'nothing starts over it');
    spoken.faded.complete();
    await settled();
    expect(spoken.stops, 1);
    expect(after.status, SpeechItemStatus.playing);

    // 0: cut at once.
    players.clear();
    final hard = queueOf(player: fading, fadeOutMs: 0);
    queue.dispose();
    await settled();
    hard.enqueue('One long sentence.');
    await settled();
    expect(hard.hear(_speech(300)), isTrue);
    expect(players.first.fades, isEmpty);
    expect(players.first.stops, 1);
    expect(hard.speaking, isFalse);
  });

  test(
    'duck: turned down over the fade, through the next sentence, back once it is silent',
    () async {
      final clock = FakeClock();
      final players = <_Loud>[];
      final queue = SpeechQueue(
        synthesize: (text, {lang, required signal}) async => soundOf(text),
        createPlayer: () {
          final player = _Loud(sound);
          players.add(player);
          return player;
        },
        now: clock.now,
        setTimer: clock.setTimer,
      );
      queue
        ..enqueue('One two three.')
        ..enqueue('Four five six.');
      await settled();
      await clock.advance(1500);
      players.last.position = const Duration(milliseconds: 1500);
      // Dated a little ahead of the position the player tells.
      expect(wordsOf(_recorded(queue.sounding!.audio)), 'One two three.');
      expect((queue.sounding!.ms, queue.sounding!.volume), (1540, 1));
      queue.duck(0.25);
      await clock.advance(75);
      expect(players.last.volume, inExclusiveRange(0.25, 1));
      await clock.advance(100);
      expect(players.last.volume, 0.25);
      expect(queue.sounding!.volume, 0.25);
      await sound.end();
      expect(players, hasLength(2));
      expect(players.last.volume, 0.25, reason: 'the next sentence too');
      queue.duck(1);
      await clock.advance(200);
      expect(players.last.volume, 1);
      queue.duck(0.25);
      await clock.advance(200);
      await sound.end();
      expect(queue.sounding, isNull);
      queue.enqueue('Seven.');
      await settled();
      expect(players.last.volume, 1, reason: 'its own again once the agent was silent');
      queue.dispose();
      expect(clock.pending, 0);
    },
  );

  test('sounding: where the sound is, as far as the player tells it', () async {
    final clock = FakeClock();
    final players = <_Loud>[];
    final queue = SpeechQueue(
      synthesize: (text, {lang, required signal}) async => soundOf(text),
      createPlayer: () {
        final player = _Loud(sound);
        players.add(player);
        return player;
      },
      now: clock.now,
      setTimer: clock.setTimer,
    );
    addTearDown(queue.dispose);
    expect(queue.timed, isNull, reason: 'no player was made yet');
    queue
      ..enqueue('One two three.')
      ..enqueue('Four five six.');
    await settled();
    expect(queue.timed, isTrue);
    // A player that tells nothing yet is at its start.
    expect(queue.sounding!.ms, 40);
    await clock.advance(200);
    players.last.position = const Duration(milliseconds: 180);
    expect(queue.sounding!.ms, 220);
    // A player that stopped telling that it moves is not known to be anywhere: paused by the
    // system, it must not teach anyone that nothing comes back.
    await clock.advance(250);
    expect(queue.sounding!.ms, 220);
    await clock.advance(20);
    expect(queue.sounding!.ms, isNull);
    players.last.position = const Duration(milliseconds: 400);
    expect(queue.sounding!.ms, 440);
    // The next sentence starts from its own start.
    await clock.advance(1000);
    await sound.end();
    expect(queue.sounding!.ms, 40);
  });

  test('sounding: nothing to tell before the sentence has begun', () async {
    final players = <_Slow>[];
    final queue = SpeechQueue(
      synthesize: (text, {lang, required signal}) async => soundOf(text),
      createPlayer: () {
        final player = _Slow(sound);
        players.add(player);
        return player;
      },
    );
    addTearDown(queue.dispose);
    queue.enqueue('One two three.');
    await settled();
    // Asked to play, and not yet heard.
    expect(queue.sounding, isNull);
    players.single.begin.complete();
    await settled();
    expect(queue.sounding, isNotNull);
  });

  test('sounding: a player that tells no position has none', () async {
    final queue = queueOf()..enqueue('One two three.');
    await settled();
    expect(queue.timed, isFalse);
    expect(queue.sounding!.ms, isNull);
  });

  test('duck: a player that is used again gets its own volume back', () async {
    final clock = FakeClock();
    final one = _Loud(sound);
    final queue = SpeechQueue(
      synthesize: (text, {lang, required signal}) async => soundOf(text),
      createPlayer: () => one,
      now: clock.now,
      setTimer: clock.setTimer,
    );
    addTearDown(queue.dispose);
    queue.enqueue('One two three.');
    await settled();
    queue.duck(0.25);
    await clock.advance(200);
    expect(one.volume, 0.25);
    await sound.end();
    // Silent: nothing is turned down any more, the player's own volume included.
    expect(one.volume, 1);
    queue.enqueue('Four.');
    await settled();
    expect((one.volume, queue.sounding!.volume), (1, 1));
  });

  test('duck: a volume that cannot be set is not claimed to be turned down', () async {
    final clock = FakeClock();
    final one = _Loud(sound)..volumeSettable = false;
    final queue = SpeechQueue(
      synthesize: (text, {lang, required signal}) async => soundOf(text),
      createPlayer: () => one,
      now: clock.now,
      setTimer: clock.setTimer,
    );
    addTearDown(queue.dispose);
    expect(queue.duckable, isNull);
    queue.enqueue('One two three.');
    await settled();
    expect(queue.duckable, isFalse);
    queue.duck(0.25);
    await clock.advance(200);
    expect((one.volume, queue.sounding!.volume), (1, 1));
  });

  test('duck: a player with no volume is left alone', () async {
    final clock = FakeClock();
    final queue = queueOf()..enqueue('One two three.');
    await settled();
    queue.duck(0.25);
    await clock.advance(200);
    expect(queue.sounding!.volume, 1);
  });

  test('rampVolume turns to a volume of its own, and a cut ramp stays where it was', () async {
    final clock = FakeClock();
    final volumes = <double>[];
    var done = 0;
    rampVolume(
      from: 0.25,
      to: 1,
      ms: 150,
      setVolume: volumes.add,
      done: () => done++,
      setTimer: clock.setTimer,
    );
    await clock.advance(160);
    expect((volumes.last, done), (1, 1));
    volumes.clear();
    final end = rampVolume(
      from: 1,
      to: 0.25,
      ms: 150,
      setVolume: volumes.add,
      done: () => done++,
      setTimer: clock.setTimer,
    );
    await clock.advance(75);
    end();
    expect((volumes.last > 0.25, done, clock.pending), (true, 2, 0));
  });

  test('rampVolume turns down step by step, then is done, once', () async {
    final clock = FakeClock();
    final volumes = <double>[];
    var done = 0;
    final end = rampVolume(
      from: 1,
      ms: 150,
      setVolume: volumes.add,
      done: () => done++,
      setTimer: clock.setTimer,
    );
    await clock.advance(75);
    expect(done, 0);
    await clock.advance(80);
    expect(volumes.length, greaterThan(5));
    expect(volumes, [...volumes]..sort((a, b) => b.compareTo(a)));
    expect(volumes.last, lessThan(0.2));
    expect(done, 1);
    end();
    expect(done, 1);
    expect(clock.pending, 0);
  });

  test('barge-in: loud sound with no voice in it does not stop it, the voice after does', () async {
    final queue = queueOf()..enqueue('A long sentence.');
    await settled();
    for (var i = 0; i < 40; i++) {
      expect(queue.hear(_sound(50, voiced: false)), isFalse);
    }
    expect(queue.doubted, isTrue, reason: 'long enough, and not a voice');
    expect(queue.hear(_sound(50, voiced: true)), isFalse);
    expect(queue.hear(_sound(50, voiced: true)), isTrue);
    expect(log, ['speaking', 'quiet', 'barge-in']);
    expect(queue.doubted, isFalse);
  });

  test('barge-in: a noise that sounds like a voice for a moment does not add up to one', () async {
    final queue = queueOf()..enqueue('A long sentence.');
    await settled();
    for (var i = 0; i < 100; i++) {
      expect(queue.hear(_sound(20, voiced: i % 4 == 0)), isFalse);
    }
    expect(queue.speaking, isTrue);
  });

  test('barge-in: bargeInVoicedMs 0, or a detector that does not tell, goes by loudness', () async {
    for (final (voicedMs, frame) in [
      (0, _sound(300, voiced: false)),
      (bargeInAfterVoicedMs, _speech(300)),
    ]) {
      final queue = queueOf(bargeInVoicedMs: voicedMs)..enqueue('A long sentence.');
      await settled();
      expect(queue.hear(frame), isTrue);
    }
  });

  test('barge-in: short noises do not add up to one', () async {
    final queue = queueOf()..enqueue('A long sentence.');
    await settled();
    for (var i = 0; i < 20; i++) {
      expect(queue.hear(_speech(100)), isFalse);
      expect(queue.hear(_quiet(100)), isFalse);
    }
    expect(queue.speaking, isTrue);
  });

  test('barge-in: speech before the agent began does not count, bargeInMs is the host’s', () async {
    final queue = queueOf(bargeInMs: 100);
    expect(queue.hear(_speech(1000)), isFalse);
    queue.enqueue('Hello.');
    await settled();
    expect(queue.hear(_speech(50)), isFalse);
    expect(queue.hear(_speech(50)), isTrue);
  });

  test(
    'guard: a question is said first, whole: neither the person nor interrupt stops it',
    () async {
      final queue = queueOf();
      final order = <String>[];
      final one = queue.enqueue('One.');
      await settled();
      final two = queue.enqueue('Two.');
      final ask = queue.enqueue(
        'Send it?',
        urgent: true,
        interruptible: false,
        onStart: () => order.add('asked'),
      );
      await settled();
      await sound.end();
      expect(one.status, SpeechItemStatus.spoken);
      expect(ask.status, SpeechItemStatus.playing);
      expect(order, ['asked']);
      expect(frames(true, 1000).any(queue.hear), isFalse);
      queue.interrupt();
      expect(ask.status, SpeechItemStatus.playing);
      expect(two.status, SpeechItemStatus.dropped);
      queue.remove([ask]);
      expect(ask.status, SpeechItemStatus.cut);
    },
  );

  test('barge-in: what was heard over one answer does not count against the next', () async {
    final queue = queueOf()..enqueue('One.');
    await settled();
    expect(queue.hear(_speech(250)), isFalse);
    await sound.end();
    queue.enqueue('Two.');
    await settled();
    expect(queue.hear(_speech(100)), isFalse);
  });

  test('guard: a question that waits its turn is not dropped by an interruption', () async {
    final queue = queueOf()..enqueue('One.');
    await settled();
    final ask = queue.enqueue('Send it?', urgent: true, interruptible: false);
    queue.interrupt();
    await settled();
    expect(ask.status, SpeechItemStatus.playing);
  });

  test('nothing starts while canStart says no; a text with nothing to read passes', () async {
    var may = false;
    final queue = queueOf(may: () => may);
    const code = '```\nx\n```\n';
    final silent = queue.enqueue(code, speech: '');
    final item = queue.enqueue('After.');
    await settled();
    expect(silent.status, SpeechItemStatus.waiting);
    expect(item.status, SpeechItemStatus.waiting);
    may = true;
    queue.kick();
    await settled();
    expect(silent.heard, code);
    expect(item.status, SpeechItemStatus.playing);
    expect([for (final m in made) m.text], ['After.']);
  });

  test('a sentence whose audio cannot be made fails and the next is said', () async {
    final queue = queueOf();
    final bad = queue.enqueue('Bad.');
    final good = queue.enqueue('Good.');
    await settled();
    expect((bad.status.name, bad.heard, good.status.name), ('failed', '', 'playing'));
    expect(log, ['failed Bad.', 'speaking']);
  });

  test('guard: a player without a position claims nothing of a cut sentence', () async {
    var stopped = 0;
    final queue = queueOf(
      speak: (text, {lang, required onState}) =>
          _Playback(Future.delayed(const Duration(days: 1)), () => stopped++),
    );
    final item = queue.enqueue('Hello there.');
    expect(item.status, SpeechItemStatus.playing);
    queue.interrupt();
    expect((item.status.name, item.heard, stopped), ('cut', '', 1));

    sound.part = null;
    final made = queueOf();
    final other = made.enqueue('Hello there.');
    await settled();
    sound.part = null;
    made.interrupt();
    expect((other.status.name, other.heard), ('cut', ''));
  }, timeout: const Timeout(Duration(seconds: 20)));

  test('unlock readies the first player in the tap, and dispose leaves nothing playing', () async {
    final queue = queueOf()..unlock();
    expect(sound.players.single.unlocked, 1);
    final item = queue.enqueue('One.');
    final next = queue.enqueue('Two.');
    await settled();
    expect(sound.players.single.played, 1, reason: 'the unlocked one plays the first sentence');
    await sound.end();
    expect([for (final p in sound.players) p.played], [1, 1], reason: 'and only that one');
    queue.dispose();
    expect([item.status.name, next.status.name], ['spoken', 'cut']);
    expect(sound.live, 0);
    expect(queue.enqueue('Late.').status, SpeechItemStatus.dropped);
    expect(SpeechQueue.new, throwsArgumentError);
  });

  test('a player for each sentence: a stopped one is not used again', () async {
    final queue = queueOf()..enqueue('One.');
    await settled();
    queue.interrupt();
    queue.enqueue('Two.');
    await settled();
    expect([for (final p in sound.players) p.played], [1, 1]);
  });

  test('an engine that throws at once fails that sentence, and the next is said', () async {
    final queue = queueOf(
      speak: (text, {lang, required onState}) =>
          text == 'Bad.' ? throw StateError('no voice') : _Playback(Future.value()),
    );
    final bad = queue.enqueue('Bad.');
    final good = queue.enqueue('Good.');
    await settled();
    expect([bad.status.name, good.status.name], ['failed', 'spoken']);
    expect(queue.speaking, isFalse);
    expect(log.last, 'quiet');
  });

  test('guard: a readied player nothing was said with is stopped, and one that throws', () {
    queueOf()
      ..unlock()
      ..dispose();
    expect(sound.players.single.stops, 1);
    sound.refuse = StateError('the player is gone');
    final queue = queueOf()..unlock();
    expect(queue.dispose, returnsNormally);
  });

  test('guard: a voice that cannot be stopped still ends, and what waits is dropped', () async {
    final done = Completer<void>();
    final queue = queueOf(
      speak: (text, {required onState, lang}) {
        onState(ReadAloudState.playing);
        return _Playback(done.future, () => throw StateError('no voice'));
      },
    );
    final first = queue.enqueue('One.');
    final second = queue.enqueue('Two.');
    await settled();
    expect(queue.interrupt, returnsNormally);
    expect([first.status.name, second.status.name], ['cut', 'dropped']);
    expect(queue.speaking, isFalse);
    done.complete();
  });
}
