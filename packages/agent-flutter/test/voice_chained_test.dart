// The chained transport under a real session - a fake microphone (frames and recordings), fake
// models, a fake loudspeaker, and a clock moved by the frames: agent-web-ui's
// `tests/voice-chained.test.ts`, case by case.
import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart' show FlutterError;
import 'package:flutter_test/flutter_test.dart';

import 'helpers/voice_chat.dart' show until;
import 'helpers/voice_clock.dart';
import 'helpers/voice_sound.dart';

typedef _Heard = ({String text, VoiceSource source, AbortSignal signal});

class _Setup {
  _Setup({
    List<VoiceInput>? inputs,
    TranscribeAudio? transcribe,
    VoiceRespond? respond,
    this.synthesize,
    ReadApprovalReply? read,
    num maxDurationMs = voiceMaxDurationMs,
    // Barge-in from the first word; the guard of the opening has its own tests.
    num openingGuardMs = 0,
  }) {
    session = VoiceSession(
      transport: transport = ChainedTransport(
        inputs: inputs ?? [mic.input, call.input],
        transcribe:
            transcribe ??
            (recorded, {required lang, required signal}) async {
              final text = wordsOf(recorded);
              this.read.add(text);
              return text == nothing ? '' : text;
            },
        respondTo: (text, {required source, required signal}) {
          heard.add((text: text, source: source, signal: signal));
          if (respond != null) return respond(text, source: source, signal: signal);
          return Stream.fromIterable(
            source == VoiceSource.other
                ? const []
                : const ['First sentence. Second ', 'sentence here. Third one.'],
          );
        },
        synthesize: (text, {lang, required signal}) async {
          synthesized.add(text);
          synthesize?.call(text);
          return soundOf(text);
        },
        createPlayer: sound.create,
        openingGuardMs: openingGuardMs,
        now: clock.now,
      ),
      now: clock.now,
      setTimer: clock.setTimer,
      onEvent: events.add,
      onPartial: partials.add,
      maxDurationMs: maxDurationMs,
      approvals: VoiceApprovalOptions(
        read:
            read ??
            ({required question, required reply, required signal}) async =>
                reply.contains('yes') ? VoiceApprovalVerdict.allow : VoiceApprovalVerdict.unclear,
      ),
    );
    addTearDown(session.dispose);
  }

  final mic = FakeMic(VoiceSource.owner);
  final call = FakeMic(VoiceSource.other);
  final sound = FakeSound();
  final clock = FakeClock();
  final events = <VoiceSessionEvent>[];
  final partials = <VoicePartial>[];
  final heard = <_Heard>[];
  final read = <String>[];
  final synthesized = <String>[];
  final void Function(String text)? synthesize;
  late final VoiceSession session;
  late final ChainedTransport transport;

  VoiceSessionSnapshot get now => session.value;
  List<T> of<T extends VoiceSessionEvent>() => events.whereType<T>().toList();

  Future<void> feed(FakeMic who, bool speech, int ms) async {
    for (final f in frames(speech, ms)) {
      await clock.advance(f.ms);
      who.frame(f);
      // The other microphone hears nothing - and says so.
      (who == mic ? call : mic).frame(VoiceFrame(speech: false, ms: f.ms));
    }
    await settled();
  }

  /// Somebody says [words], and falls silent.
  Future<void> say(String words, [FakeMic? by]) async {
    final who = by ?? mic;
    await feed(who, true, 200);
    who.say(words);
    await feed(who, true, 400);
    await feed(who, false, 800);
  }

  Future<VoiceApprovalResult> ask(String question) =>
      session.requestApproval(VoiceApprovalRequest(id: 'a', question: question));
}

/// A recorder that takes [startupMs] to run, and somebody who says "don't send it" word by word.
/// The detector notices speech [delayMs] after it began, and does not say so.
Future<({List<String> read, int? attempt, bool allowed, bool denied})> _refusal(
  int startupMs,
  int replyAfterMs, {
  int lagMs = 0,
  int delayMs = 0,
  String? first,
}) async {
  final h = _Setup(
    read: ({required question, required reply, required signal}) async => reply.contains("don't")
        ? VoiceApprovalVerdict.deny
        : reply.contains('send it')
        ? VoiceApprovalVerdict.allow
        : VoiceApprovalVerdict.unclear,
  );
  h.mic.starting = () {
    final runs = Completer<void>();
    h.clock.setTimer(runs.complete, startupMs);
    return runs.future;
  };
  final starting = h.session.start();
  await h.clock.advance(startupMs);
  await starting;
  final asking = h.ask('Send the report?');
  final late = <({bool speech, num at})>[];
  Future<void> hear(bool speech, int ms) async {
    for (var t = 0; t < ms; t += 10) {
      await h.clock.advance(10);
      late.add((speech: speech, at: h.clock.now()));
      while (late.isNotEmpty && late.first.at + lagMs <= h.clock.now()) {
        h.mic.frame(VoiceFrame(speech: late.removeAt(0).speech, ms: 10, lagMs: lagMs));
      }
    }
  }

  await hear(false, 1500);
  await h.sound.end();
  await hear(false, replyAfterMs);
  if (first != null) {
    await hear(true, 200);
    h.mic.say(first);
    // The pause that ends an utterance, and the next one begins at once.
    await hear(false, 720);
  }
  h.mic.say("don't");
  await hear(false, delayMs);
  await hear(true, 400 - delayMs);
  h.mic.say('send it');
  await hear(true, 200);
  await hear(false, 900 + lagMs);
  bool decided(VoiceApprovalDecision decision) =>
      h.of<VoiceApprovalDecided>().any((e) => e.result.decision == decision);
  final answer = (
    read: [...h.read],
    attempt: h.now.approval?.attempt,
    allowed: decided(VoiceApprovalDecision.allow),
    denied: decided(VoiceApprovalDecision.deny),
  );
  h.session.stop();
  await asking;
  return answer;
}

void main() {
  test('standing by: the detector goes on, and nothing heard then is ever taken', () async {
    final h = _Setup();
    await h.session.start();
    await h.feed(h.mic, true, 300);
    h.mic.say('half a phrase');
    await h.feed(h.mic, true, 300);
    // The phrase under way is dropped, with its recording.
    h.transport.standBy(true);
    await settled();
    expect(h.mic.recording, 0);
    await h.feed(h.mic, true, 600);
    await h.feed(h.mic, false, 1500);
    expect(h.read, isEmpty);
    // A mute lifted meanwhile does not start it again.
    await h.transport.mute(true);
    await h.transport.mute(false);
    expect(h.mic.recording, 0);
    await h.say('said while standing by');
    expect(h.read, isEmpty);
    expect(h.mic.listening, isTrue, reason: 'the detector goes on');
    h.transport.standBy(false);
    await settled();
    expect(h.mic.recording, 1);
    await h.say('and now');
    expect(h.read, ['and now']);
    h.session.stop();
  });

  test('a turn: heard, answered sentence by sentence, said, listening again', () async {
    final h = _Setup();
    await h.session.start();
    await h.say('What is new?');
    expect(
      [for (final e in h.of<VoiceUserSaid>()) wireEvent(e)],
      [
        {
          'type': 'user',
          'id': 'utterance-1',
          'source': 'owner',
          'text': 'What is new?',
          'at': 1000,
          'forApproval': false,
        },
      ],
    );
    expect(h.now.status, VoiceSessionStatus.speaking);
    // The first sentence plays while only the next one has been made.
    expect(h.synthesized, ['First sentence.', 'Second sentence here.']);
    for (var i = 0; i < 3; i++) {
      await h.sound.end();
    }
    expect(
      [for (final e in h.of<VoiceAgentSaid>()) wireEvent(e)],
      [
        {
          'type': 'agent',
          'id': 'turn-2',
          'text': 'First sentence. Second sentence here. Third one.',
          'spoken': 'First sentence. Second sentence here. Third one.',
          'interrupted': false,
        },
      ],
    );
    expect(h.now.status, VoiceSessionStatus.listening);
    h.session.stop();
    expect(h.mic.stopped && h.call.stopped, isTrue);
    await settled();
    expect(h.mic.recording + h.call.recording, 0);
    expect(h.sound.live, 0);
    expect(h.clock.pending, 0);
  });

  test('guard: barge-in stops the answer, and the transcript gets exactly what was said', () async {
    final h = _Setup();
    await h.session.start();
    await h.say('What is new?');
    await h.sound.end();
    h.sound.part = 0.5;
    await h.feed(h.mic, true, 350);
    expect(h.events.sublist(h.events.length - 2), [isA<VoiceAgentSaid>(), isA<VoiceBargeIn>()]);
    final answer = h.of<VoiceAgentSaid>().first.turn;
    expect(answer.interrupted, isTrue);
    expect(answer.spoken, 'First sentence. Second');
    expect(h.heard.first.signal.aborted, isTrue);
    // What the person said over it is the next turn.
    h.mic.say('Wait, only December');
    await h.feed(h.mic, false, 800);
    expect(h.heard.last.text, 'Wait, only December');
  });

  test('guard: the first sound of a conversation cannot be spoken over', () async {
    final h = _Setup(openingGuardMs: voiceOpeningGuardMs);
    await h.session.start();
    await h.say('What is new?');
    expect(h.now.status, VoiceSessionStatus.speaking);
    await h.feed(h.mic, true, 2400);
    expect(h.of<VoiceBargeIn>(), isEmpty, reason: 'its own voice, say, come back');
    expect(h.of<VoiceUserSaid>(), hasLength(1), reason: 'and no words are made of it');
    await h.feed(h.mic, true, 600);
    expect(h.of<VoiceBargeIn>(), hasLength(1), reason: 'after 2.5 s of it the person is heard');
    h.mic.say('Wait, only December');
    await h.feed(h.mic, false, 800);
    expect(h.heard.last.text, 'Wait, only December');
  });

  test('what is said right after the first sound is heard', () async {
    final h = _Setup(openingGuardMs: voiceOpeningGuardMs);
    await h.session.start();
    await h.say('What is new?');
    for (var i = 0; i < 3; i++) {
      await h.sound.end();
    }
    await h.feed(h.mic, false, 400);
    await h.say('And in December?');
    expect(h.heard.last.text, 'And in December?');
  });

  test('the transports guard the opening unless they are told not to', () {
    expect(voiceOpeningGuardMs, 2500);
    final h = _Setup();
    expect(
      ChainedTransport(
        inputs: [h.mic.input],
        transcribe: (recorded, {required lang, required signal}) async => '',
        respondTo: (text, {required source, required signal}) => const Stream.empty(),
      ).openingGuardMs,
      voiceOpeningGuardMs,
    );
    GeminiLiveAudio sound() => throw StateError('not opened');
    Future<GeminiLiveCredential> key() async => const GeminiLiveCredential.apiKey('k');
    expect([
      GeminiLiveTransport(credentials: key, lang: 'en', createAudio: sound).openingGuardMs,
      VoiceChatGeminiLive(credentials: key, lang: 'en', createAudio: sound).openingGuardMs,
      VoiceChatChain(
        inputs: [h.mic.input],
        transcribe: (recorded, {required lang, required signal}) async => '',
      ).openingGuardMs,
    ], everyElement(voiceOpeningGuardMs));
  });

  test('an "uh-huh" under the agent’s voice does not stop it, and is not sent anywhere', () async {
    final h = _Setup();
    await h.session.start();
    await h.say('What is new?');
    await h.feed(h.mic, true, 200);
    h.mic.say('uh-huh');
    await h.feed(h.mic, false, 800);
    expect(h.now.status, VoiceSessionStatus.speaking);
    expect(h.read, ['What is new?']);
    expect(h.heard, hasLength(1));
  });

  test('an answer that ignores its signal is left behind; a new question replaces it', () async {
    var closed = 0;
    final h = _Setup(
      respond: (text, {required source, required signal}) => text == 'slow'
          // Never an event, and its cancel never ends.
          ? StreamController<String>(
              onCancel: () {
                closed++;
                return Completer<void>().future;
              },
            ).stream
          : const Stream.empty(),
    );
    await h.session.start();
    await h.say('slow');
    expect(h.now.status, VoiceSessionStatus.thinking);
    await h.say('another');
    expect(closed, 1);
    expect(h.now.status, VoiceSessionStatus.listening);
    expect(
      [for (final a in h.of<VoiceAgentSaid>()) (a.turn.interrupted, a.turn.spoken)],
      [(true, ''), (false, '')],
    );
  });

  test('others in a call are heard and marked, and do not stop the agent', () async {
    final h = _Setup();
    await h.session.start();
    await h.say('What is new?');
    await h.feed(h.call, true, 1000);
    h.call.say('We talk about sales');
    expect(h.now.status, VoiceSessionStatus.speaking);
    await h.feed(h.call, false, 800);
    expect(
      [for (final u in h.of<VoiceUserSaid>()) (u.source, u.text)],
      [(VoiceSource.owner, 'What is new?'), (VoiceSource.other, 'We talk about sales')],
    );
    expect(h.heard, hasLength(1), reason: 'answered after the answer under way');
    for (var i = 0; i < 3; i++) {
      await h.sound.end();
    }
    expect(h.heard.last.source, VoiceSource.other);
    expect(h.now.status, VoiceSessionStatus.listening);
  });

  test(
    'an approval: the answer waits, the question is said whole, a yes after it allows',
    () async {
      final h = _Setup();
      await h.session.start();
      await h.say('Send the report');
      final result = h.ask('Send `report.pdf` to Ivan?');
      await settled();
      await h.sound.end();
      expect(
        h.synthesized,
        contains('Send `report.pdf` to Ivan?'),
        reason: 'not a word is left out',
      );
      // The person cannot stop the question by speaking over it.
      await h.feed(h.mic, true, 400);
      await h.feed(h.mic, false, 800);
      expect(h.now.approval?.waiting, isFalse);
      await h.sound.end();
      expect(h.now.approval?.waiting, isTrue);
      expect(h.now.status, VoiceSessionStatus.listening);
      await h.feed(h.mic, false, 700);
      await h.say('yes');
      expect((await result).decision, VoiceApprovalDecision.allow);
      expect(h.of<VoiceUserSaid>().last.forApproval, isTrue);
      expect(h.heard, hasLength(1), reason: 'the yes is not sent to the agent');
      await settled();
      expect(h.now.status, VoiceSessionStatus.speaking, reason: 'the answer goes on');
    },
  );

  test('guard: a reply is never read with what was said before the question ended', () async {
    final h = _Setup();
    await h.session.start();
    final result = h.ask('Delete everything?');
    await settled();
    // A "yes" too short to be an utterance, over the question: it is in the recording.
    await h.feed(h.mic, true, 100);
    h.mic.say('yes');
    await h.sound.end();
    await h.feed(h.mic, false, 1000);
    // Then a cough after the question.
    await h.feed(h.mic, true, 300);
    await h.feed(h.mic, false, 800);
    expect(h.read, [nothing]);
    expect(h.now.approval?.waiting, isTrue);
    h.session.stop();
    expect((await result).reason, VoiceApprovalReason.closed);
  });

  test('guard: another participant’s yes does not approve', () async {
    final h = _Setup();
    await h.session.start();
    final result = h.ask('Delete everything?');
    await settled();
    await h.sound.end();
    await h.feed(h.mic, false, 700);
    await h.say('yes', h.call);
    expect(h.of<VoiceUserSaid>().first.forApproval, isFalse);
    expect(h.now.approval?.waiting, isTrue);
    await h.clock.advance(30000);
    expect((await result).reason, VoiceApprovalReason.timeout);
  });

  test('quiet is not kept: the recording is started anew, two at a time at most', () async {
    final h = _Setup();
    await h.session.start();
    h.mic.say('something long ago');
    for (var i = 0; i < 100; i++) {
      await h.feed(h.mic, false, 100);
      expect(h.mic.recording, lessThanOrEqualTo(2));
    }
    await h.say('now');
    expect(h.read, ['now']);
  });

  test('a failed answer, sentence or recognition is told, and the session goes on', () async {
    final broken = _Setup(
      respond: (text, {required source, required signal}) => Stream.error(StateError('model')),
    );
    await broken.session.start();
    await broken.say('Hi');
    expect('${broken.of<VoiceAgentSaid>().first.turn.error}', contains('model'));
    expect(broken.now.status, VoiceSessionStatus.listening);

    final thrown = _Setup(
      respond: (text, {required source, required signal}) => throw StateError('at once'),
    );
    await thrown.session.start();
    await thrown.say('Hi');
    expect('${thrown.of<VoiceAgentSaid>().first.turn.error}', contains('at once'));

    final mute = _Setup(synthesize: (_) => throw StateError('tts'));
    await mute.session.start();
    await mute.say('Hi');
    expect('${mute.of<VoiceAgentSaid>().first.turn.error}', contains('tts'));
    expect(mute.of<VoiceAgentSaid>().first.turn.spoken, '');
    expect((await mute.ask('Send it?')).reason, VoiceApprovalReason.notSpoken);

    final deaf = _Setup(
      transcribe: (_, {required lang, required signal}) async => throw StateError('stt'),
    );
    await deaf.session.start();
    await deaf.say('Hi');
    expect('${deaf.of<VoiceProblem>().first.error}', contains('stt'));
    expect(deaf.now.status, VoiceSessionStatus.listening);
    expect(deaf.heard, isEmpty);
  });

  test('guard: refused, start fails and nothing is left; lost later, the session ends', () async {
    final h = _Setup();
    h.mic.failRecord = StateError('not-allowed');
    await expectLater(h.session.start(), throwsStateError);
    expect(h.now.microphone, VoiceMicrophone.off);
    expect(h.mic.stopped && h.call.stopped, isTrue);
    await settled();
    expect(h.call.recording, 0);
    h.mic.failRecord = null;
    await h.session.start();
    h.mic.fail(StateError('unplugged'));
    expect(h.now.microphone, VoiceMicrophone.off);
    expect('${h.now.error}', contains('unplugged'));
    expect(
      [for (final e in h.of<VoiceEnded>()) e.reason],
      [VoiceCloseReason.error, VoiceCloseReason.error],
    );
  });

  test('say waits for the person to finish; stop cuts the answer and still tells it', () async {
    final h = _Setup();
    await h.session.start();
    await h.feed(h.mic, true, 400);
    final said = h.session.say('The report is ready. Anything else?');
    await settled();
    expect(h.now.status, VoiceSessionStatus.listening);
    await h.feed(h.mic, false, 800);
    expect(h.now.status, VoiceSessionStatus.speaking);
    await h.sound.end();
    await h.sound.end();
    final whole = await said;
    expect((whole.completed, whole.spoken), (true, 'The report is ready. Anything else?'));

    await h.say('What is new?');
    await h.sound.end();
    h.session.stop();
    expect(h.events.sublist(h.events.length - 2), [isA<VoiceAgentSaid>(), isA<VoiceEnded>()]);
    expect(h.of<VoiceAgentSaid>().last.turn.spoken, 'First sentence.');
  });

  test('guard: sound inside the echo window is never read with a later reply', () async {
    // Too short to be an utterance; and one the detector never notices.
    for (final noticed in [true, false]) {
      final h = _Setup();
      await h.session.start();
      final result = h.ask('Delete everything?');
      await settled();
      await h.feed(h.mic, false, 1000);
      await h.sound.end();
      await h.feed(h.mic, false, 50);
      h.mic.say('yes');
      await h.feed(h.mic, noticed, 100);
      await h.feed(h.mic, false, noticed ? 1500 : 200);
      // A cough.
      await h.feed(h.mic, true, 300);
      await h.feed(h.mic, false, 800);
      expect(h.read, [nothing], reason: 'noticed: $noticed');
      expect(h.now.approval?.waiting, isTrue);
      h.session.stop();
      await result;
    }
  });

  test('guard: a discarded sound is not read with the next utterance', () async {
    final h = _Setup();
    await h.session.start();
    await h.feed(h.mic, true, 100);
    h.mic.say('yes');
    await h.feed(h.mic, false, 800);
    await h.say('go on');
    expect(h.read, ['go on']);
  });

  test('an utterance brings little of the quiet before it, and all of its own beginning', () async {
    final h = _Setup();
    await h.session.start();
    for (var quietMs = 2000; quietMs < 4000; quietMs += 50) {
      h.read.clear();
      h.mic.say('old');
      await h.feed(h.mic, false, quietMs + 1000);
      // The detector is late: the word begins before the first frame of speech.
      h.mic.say('begin');
      await h.feed(h.mic, false, 100);
      await h.say('end');
      expect(h.read, ['begin end'], reason: '$quietMs');
    }
  });

  test(
    'guard: a detector that runs behind says so; a yes said over the question is none',
    () async {
      final h = _Setup();
      await h.session.start();
      final result = h.ask('Delete everything?');
      await h.clock.advance(1000);
      await h.sound.end();
      // The frames come 600 ms late: the speech began 100 ms before the question ended.
      await h.clock.advance(550);
      for (final speech in [true, false]) {
        for (final f in frames(speech, speech ? 400 : 800)) {
          h.mic.frame(VoiceFrame(speech: speech, ms: f.ms, lagMs: 600));
          await h.clock.advance(50);
        }
        if (speech) h.mic.say('yes');
      }
      expect(h.of<VoiceUserSaid>().first.text, 'yes');
      expect(h.of<VoiceApprovalDecided>(), isEmpty);
      h.session.stop();
      expect((await result).decision, VoiceApprovalDecision.deny);
    },
  );

  test('a slow recognition: every utterance has its own words, in order', () async {
    final answers = <Completer<void>>[];
    final h = _Setup(
      transcribe: (recorded, {required lang, required signal}) async {
        final answer = Completer<void>();
        answers.add(answer);
        await answer.future;
        return wordsOf(recorded);
      },
    );
    await h.session.start();
    for (final word in ['one', 'two', 'three']) {
      await h.say(word);
      expect(h.mic.recording, lessThanOrEqualTo(2));
    }
    for (var i = 0; i < 3; i++) {
      answers[i].complete();
      await settled();
    }
    expect([for (final u in h.of<VoiceUserSaid>()) u.text], ['one', 'two', 'three']);
  });

  test('a recognition quicker than the one before does not overtake it', () async {
    final slow = Completer<void>();
    final h = _Setup(
      transcribe: (recorded, {required lang, required signal}) async {
        final text = wordsOf(recorded);
        if (text == 'one') await slow.future;
        return text;
      },
    );
    await h.session.start();
    await h.say('one');
    await h.say('two');
    expect(h.of<VoiceUserSaid>(), isEmpty);
    slow.complete();
    await settled();
    expect([for (final u in h.of<VoiceUserSaid>()) u.text], ['one', 'two']);
  });

  test('guard: after stop no recorder runs, whatever the recognition does', () async {
    final h = _Setup(
      transcribe: (_, {required lang, required signal}) => Completer<String>().future,
    );
    await h.session.start();
    await h.say('one');
    await h.say('two');
    await h.feed(h.mic, true, 400);
    h.session.stop();
    await settled();
    expect(h.mic.recording + h.call.recording, 0);
  });

  test('guard: a microphone that opens after stop is let go', () async {
    final mic = FakeMic();
    final give = Completer<void>();
    mic.starting = () => give.future;
    final h = _Setup(inputs: [mic.input]);
    final starting = h.session.start();
    final refused = expectLater(starting, throwsA(anything));
    h.session.stop();
    await refused;
    give.complete();
    await settled();
    expect(mic.recording, 0);
    expect(mic.cancelled, 1);
  });

  test('an "uh-huh" across the end of a sentence does not stop the answer', () async {
    final h = _Setup();
    await h.session.start();
    await h.say('What is new?');
    await h.feed(h.mic, true, 200);
    h.mic.say('uh-huh');
    await h.sound.end();
    await h.feed(h.mic, false, 800);
    expect(h.heard, hasLength(1));
    expect(h.now.status, VoiceSessionStatus.speaking);
    await h.sound.end();
    await h.sound.end();
    expect(h.of<VoiceAgentSaid>().first.turn.interrupted, isFalse);
  });

  test('a short word under the last words of an answer is a question of its own', () async {
    final h = _Setup();
    await h.session.start();
    await h.say('What is new?');
    await h.sound.end();
    await h.sound.end();
    await h.feed(h.mic, true, 200);
    h.mic.say('Why?');
    await h.sound.end();
    expect(h.of<VoiceAgentSaid>().single.turn.interrupted, isFalse);
    await h.feed(h.mic, false, 800);
    expect(h.heard.last.text, 'Why?');
  });

  test('a question begun under the last words of a sentence is heard', () async {
    final h = _Setup();
    await h.session.start();
    await h.say('What is new?');
    await h.feed(h.mic, true, 200);
    h.mic.say('And in December?');
    await h.sound.end();
    await h.feed(h.mic, true, 1000);
    await h.feed(h.mic, false, 800);
    expect(h.heard.last.text, 'And in December?');
    expect(h.of<VoiceAgentSaid>().first.turn.interrupted, isTrue);
  });

  test('guard: several inputs must each say whose they are', () {
    void Function() make(List<VoiceSource?> sources) =>
        () => ChainedTransport(
          inputs: [for (final s in sources) FakeMic(s).input],
          transcribe: (_, {required lang, required signal}) async => '',
          respondTo: (_, {required source, required signal}) => const Stream.empty(),
        );
    expect(make([VoiceSource.owner, null]), throwsArgumentError);
    expect(make([null, null]), throwsArgumentError);
    expect(make([]), throwsArgumentError);
    expect(make([null]), returnsNormally);
    expect(make([VoiceSource.owner, VoiceSource.other]), returnsNormally);
  });

  test('interrupt and the end of the session start no answer that waits', () async {
    final h = _Setup(maxDurationMs: 20000);
    await h.session.start();
    await h.say('What is new?');
    await h.say('We talk about sales', h.call);
    h.session.interrupt();
    await settled();
    expect(h.heard, hasLength(1));
    expect(h.now.status, VoiceSessionStatus.listening);

    await h.say('What is new?');
    await h.say('And about costs', h.call);
    final before = h.heard.length;
    await h.clock.advance(20000);
    expect(h.now.microphone, VoiceMicrophone.off);
    expect(h.heard, hasLength(before));
  });

  test('the audio of the second sentence fails: the first is said to its end', () async {
    final h = _Setup(
      synthesize: (text) {
        if (text.startsWith('Second')) throw StateError('tts');
      },
    );
    await h.session.start();
    await h.say('What is new?');
    expect(h.now.status, VoiceSessionStatus.speaking);
    expect(h.of<VoiceAgentSaid>(), isEmpty);
    await h.sound.end();
    expect(h.of<VoiceAgentSaid>().first.turn.spoken, 'First sentence.');
    expect('${h.of<VoiceAgentSaid>().first.turn.error}', contains('tts'));
  });

  test('a recorder slow to stop: neither it nor the next utterance loses a word', () async {
    final h = _Setup();
    await h.session.start();
    final stopped = Completer<void>();
    h.mic.stopping = stopped.future;
    await h.say('one');
    await h.say('two');
    await h.feed(h.mic, false, 5000);
    stopped.complete();
    await settled();
    await settled();
    expect(h.read, ['one', 'two']);
  });

  test('guard: stop lets go of a recorder that is still stopping', () async {
    final h = _Setup();
    await h.session.start();
    h.mic.stopping = Completer<void>().future;
    await h.say('one');
    final before = h.mic.cancelled;
    h.session.stop();
    await settled();
    // The one that listens on, and the one of the utterance.
    expect(h.mic.cancelled - before, 2);
  });

  test('guard: a reply right after the echo window is read without what it heard', () async {
    for (var quietMs = 100; quietMs <= 600; quietMs += 50) {
      final h = _Setup();
      await h.session.start();
      final result = h.ask('Delete everything?');
      await settled();
      await h.feed(h.mic, false, 1000);
      await h.sound.end();
      h.mic.say('yes');
      await h.feed(h.mic, false, quietMs);
      await h.feed(h.mic, true, 300);
      await h.feed(h.mic, false, 800);
      expect(h.of<VoiceApprovalDecided>(), isEmpty, reason: '$quietMs');
      h.session.stop();
      expect((await result).decision, VoiceApprovalDecision.deny);
    }
  });

  test('guard: "don’t send it" without its first word is never a yes', () async {
    var clipped = 0;
    for (final startupMs in [0, 80, 150, 400]) {
      for (final replyAfterMs in [250, 260, 300, 400, 600]) {
        for (final lagMs in [0, 600]) {
          final a = await _refusal(startupMs, replyAfterMs, lagMs: lagMs);
          final what = '$startupMs $replyAfterMs $lagMs $a';
          expect(a.allowed, isFalse, reason: what);
          if (a.read.any((r) => r.contains('send it') && !r.contains("don't"))) {
            clipped++;
            expect(a.attempt, 2, reason: 'asked again: $what');
          } else if (a.read.join().contains("don't")) {
            expect(a.denied, isTrue, reason: what);
          }
        }
      }
    }
    expect(clipped, greaterThan(5));
  }, timeout: const Timeout(Duration(minutes: 2)));

  test('guard: the same for a refusal right after another utterance', () async {
    var clipped = 0;
    for (final startupMs in [80, 150, 400]) {
      for (final lagMs in [0, 600]) {
        final a = await _refusal(startupMs, 600, lagMs: lagMs, first: 'hm');
        expect(a.allowed, isFalse, reason: '$startupMs $lagMs $a');
        if (a.read.contains('send it')) clipped++;
      }
    }
    expect(clipped, greaterThan(0));
  });

  test('guard: a detector up to 300 ms late never makes a yes of "don’t send it"', () async {
    var whole = 0;
    for (final delayMs in [100, 200, 250, 300]) {
      for (final startupMs in [0, 50, 100, 150]) {
        for (final replyAfterMs in [0, 100, 200, 250, 300, 350, 400, 500, 700]) {
          final a = await _refusal(startupMs, replyAfterMs, delayMs: delayMs);
          expect(a.allowed, isFalse, reason: '$delayMs $startupMs $replyAfterMs $a');
          if (a.denied) whole++;
        }
      }
    }
    expect(whole, greaterThan(16));
  }, timeout: const Timeout(Duration(minutes: 3)));

  test('a slow recorder and a reply in good time: a yes allows at the first try', () async {
    final h = _Setup();
    h.mic.starting = () {
      final runs = Completer<void>();
      h.clock.setTimer(runs.complete, 80);
      return runs.future;
    };
    final starting = h.session.start();
    await h.clock.advance(80);
    await starting;
    final asking = h.ask('Send the report?');
    await h.feed(h.mic, false, 1500);
    await h.sound.end();
    await h.feed(h.mic, false, 700);
    await h.say('yes');
    expect((await asking).decision, VoiceApprovalDecision.allow);
  });

  test(
    'guard: a "no" whose recognition failed does not leave the yes before it standing',
    () async {
      var broken = false;
      late final _Setup h;
      h = _Setup(
        transcribe: (recorded, {required lang, required signal}) async =>
            broken ? throw StateError('stt') : wordsOf(recorded),
        read: ({required question, required reply, required signal}) =>
            h.of<VoiceProblem>().isNotEmpty
            ? Future.value(VoiceApprovalVerdict.allow)
            : Completer<VoiceApprovalVerdict>().future,
      );
      await h.session.start();
      final asking = h.ask('Send the report?');
      await h.feed(h.mic, false, 1500);
      await h.sound.end();
      await h.feed(h.mic, false, 700);
      await h.say('yes');
      // Long enough for a recorder that has all of the next words: only the recognition fails.
      await h.feed(h.mic, false, 500);
      broken = true;
      await h.say('no, wait');
      await settled();
      expect(h.of<VoiceProblem>(), hasLength(1));
      expect(h.of<VoiceApprovalDecided>(), isEmpty);
      expect(h.now.approval?.attempt, 2);
      h.session.stop();
      await asking;
    },
  );

  test('the text of the answer is shown as it is written', () async {
    final h = _Setup();
    await h.session.start();
    await h.say('Hello');
    expect(
      [for (final p in h.partials) (p.fromUser, p.text)],
      [
        (false, 'First sentence. Second '),
        (false, 'First sentence. Second sentence here. Third one.'),
      ],
    );
  });

  test('the detector is started before the first recording is asked of it', () async {
    final mic = FakeMic();
    final order = <int>[];
    mic.starting = () async => order.add(mic.starts);
    final h = _Setup(inputs: [mic.input]);
    await h.session.start();
    expect(order, [1]);
  });

  test('partial words are handed on while an utterance is open and the transport is', () async {
    final mic = FakeMic();
    final clock = FakeClock();
    final order = <String>[];
    final shown = <String>[];
    late void Function(String text) words;
    final detector = _NotingDetector(mic, () => order.add('detector'));
    final session = VoiceSession(
      transport: ChainedTransport(
        inputs: [
          VoiceInput(
            detector: detector,
            record: mic.record,
            partials: (onWords) {
              order.add('partials');
              words = onWords;
            },
          ),
        ],
        transcribe: (_, {required lang, required signal}) async => '',
        respondTo: (_, {required source, required signal}) => const Stream.empty(),
        createPlayer: FakeSound().create,
        synthesize: (text, {lang, required signal}) async => soundOf(text),
        now: clock.now,
      ),
      now: clock.now,
      setTimer: clock.setTimer,
      onPartial: (p) => shown.add('${p.id} ${p.text}'),
    );
    addTearDown(session.dispose);
    Future<void> feed(bool speech, int ms) async {
      for (final f in frames(speech, ms)) {
        await clock.advance(f.ms);
        mic.frame(f);
      }
      await settled();
    }

    await session.start();
    expect(order, ['partials', 'detector']);
    words('before');
    await feed(true, 400);
    words('what is');
    words('what is new');
    await feed(false, 800);
    words('between');
    await feed(true, 400);
    words('and then');
    session.stop();
    words('after the end');
    expect(shown, ['utterance-1 what is', 'utterance-1 what is new', 'utterance-2 and then']);
  });

  test('guard: a sound or a detector that cannot be stopped keeps no microphone', () async {
    for (final speaking in [true, false]) {
      final told = <Object>[];
      final report = FlutterError.onError;
      FlutterError.onError = (d) => told.add(d.exception);
      addTearDown(() => FlutterError.onError = report);
      final s = _Setup();
      await s.session.start();
      if (speaking) {
        await s.say('hello');
        await until(() => s.sound.playing, 'the answer');
      }
      s.sound.refuse = StateError('no sound');
      s.mic.failStop = StateError('no detector');
      s.session.stop();
      await settled();
      expect(s.now.microphone, VoiceMicrophone.off);
      expect((s.mic.stops, s.call.stops), (1, 1));
      expect((s.mic.recording, s.call.recording), (0, 0));
      expect(told.map((e) => '$e'), ['Bad state: no detector']);
      FlutterError.onError = report;
      // And a new one begins.
      s.mic.failStop = null;
      await s.session.start();
      expect(s.mic.listening, isTrue);
      s.session.stop();
    }
  });
  test('guard: what fails to open is told, not what fails to close after it', () async {
    final mic = FakeMic()
      ..refuse = StateError('no microphone')
      ..failStop = StateError('no detector');
    final sound = FakeSound();
    final transport = ChainedTransport(
      inputs: [mic.input],
      transcribe: (recorded, {required lang, required signal}) async => '',
      respondTo: (text, {required source, required signal}) => const Stream.empty(),
      synthesize: (text, {lang, required signal}) async => soundOf(text),
      createPlayer: sound.create,
    );
    final failed = <Object>[];
    final session = VoiceSession(transport: transport);
    addTearDown(session.dispose);
    await session.start().catchError((Object e) => failed.add(e));
    expect('${session.value.error ?? failed.firstOrNull}', contains('no microphone'));
  });

  /// [ms] of loud sound with no voice in it: a breath, a whisper.
  Future<void> unvoiced(_Setup h, int ms) async {
    for (var t = 0; t < ms; t += 50) {
      await h.clock.advance(50);
      h.mic.frame(const VoiceFrame(speech: true, ms: 50, voiced: false));
      h.call.frame(const VoiceFrame(speech: false, ms: 50));
    }
    await settled();
  }

  test('a breath into the microphone does not stop the agent, and starts no turn', () async {
    final h = _Setup();
    await h.session.start();
    await h.say('What is new?');
    await unvoiced(h, 900);
    expect(h.of<VoiceBargeIn>(), isEmpty);
    await h.feed(h.mic, false, 800);
    expect(h.of<VoiceBargeIn>(), isEmpty, reason: 'the recognizer heard no words in it');
    expect(h.heard, hasLength(1));
    expect(h.now.status, VoiceSessionStatus.speaking);
    for (var i = 0; i < 3; i++) {
      await h.sound.end();
    }
    expect(h.of<VoiceAgentSaid>().first.turn.interrupted, isFalse);
  });

  test('words with no voice in them stop the agent once recognized, however short', () async {
    final h = _Setup();
    await h.session.start();
    await h.say('What is new?');
    await unvoiced(h, 400);
    h.mic.say('И');
    expect(h.of<VoiceBargeIn>(), isEmpty, reason: 'not before it is known to be words');
    await h.feed(h.mic, false, 800);
    expect(h.of<VoiceBargeIn>(), hasLength(1));
    expect(h.of<VoiceAgentSaid>().first.turn.interrupted, isTrue);
    expect(h.heard.last.text, 'И');
  });

  test('muted, the microphone hears and keeps nothing; opened again, it is guarded anew', () async {
    final log = <String>[];
    final mic = FakeMic(VoiceSource.owner);
    final detector = _PausingDetector(mic, log);
    final sound = FakeSound();
    final clock = FakeClock();
    final transport = ChainedTransport(
      inputs: [VoiceInput(detector: detector, record: mic.record)],
      transcribe: (recorded, {required lang, required signal}) async => wordsOf(recorded),
      respondTo: (_, {required source, required signal}) => const Stream.empty(),
      synthesize: (text, {lang, required signal}) async => soundOf(text),
      createPlayer: sound.create,
      now: clock.now,
    );
    addTearDown(transport.close);
    await transport.open(_Noting(log), echoGuardMs: 0);
    Future<void> feed(bool speech, int ms) async {
      for (final f in frames(speech, ms)) {
        await clock.advance(f.ms);
        mic.frame(f);
      }
      await settled();
    }

    await feed(true, 400);
    await transport.mute(true);
    await settled();
    expect(log, ['start', 'pause']);
    expect(mic.recording, 0);
    await feed(true, 2000);
    await feed(false, 2000);
    expect(log, ['start', 'pause'], reason: 'the dropped utterance never ends, nothing new starts');
    await transport.mute(false);
    expect(mic.recording, 1);
    await feed(false, 500);
    mic.say('hello');
    await feed(true, 400);
    await feed(false, 800);
    expect(log.skip(2), ['resume', 'start', 'end', 'heard hello']);
    // The first sound of the assistant cannot be spoken over; after a reopening, a shorter while.
    log.clear();
    unawaited(transport.say('A long sentence to say.'));
    await settled();
    await feed(true, 2000);
    expect(log, isNot(contains('barge-in')), reason: 'the opening guard');
    await feed(true, 1000);
    expect(log, contains('barge-in'));
    await feed(false, 2000);
    await transport.mute(true);
    await transport.mute(false);
    log.clear();
    unawaited(transport.say('Another one, said after it was opened again.'));
    await settled();
    await feed(true, 700);
    expect(log, isNot(contains('barge-in')), reason: 'the reopening guard');
    await feed(true, 600);
    expect(log, contains('barge-in'));
  });

  test('muted again before the microphone is back: nothing is recorded', () async {
    final log = <String>[];
    final mic = FakeMic(VoiceSource.owner);
    final detector = _PausingDetector(mic, log);
    final back = Completer<void>();
    final clock = FakeClock();
    final transport = ChainedTransport(
      inputs: [VoiceInput(detector: detector, record: mic.record)],
      transcribe: (recorded, {required lang, required signal}) async => wordsOf(recorded),
      respondTo: (_, {required source, required signal}) => const Stream.empty(),
      synthesize: (text, {lang, required signal}) async => soundOf(text),
      createPlayer: FakeSound().create,
      now: clock.now,
    );
    addTearDown(transport.close);
    await transport.open(_Noting(log), echoGuardMs: 0);
    await settled();
    await transport.mute(true);
    detector.back = back.future;
    final opening = transport.mute(false);
    await transport.mute(true);
    back.complete();
    await opening;
    await settled();
    expect(mic.recording, 0);
    expect(log, ['pause', 'resume', 'pause']);
  });
}

class _NotingDetector extends VoiceActivityDetector {
  _NotingDetector(this.inner, this.onStart);
  final VoiceActivityDetector inner;
  final void Function() onStart;
  @override
  FutureOr<void> start(
    void Function(VoiceFrame frame) onFrame,
    void Function(Object error) onError,
  ) {
    onStart();
    return inner.start(onFrame, onError);
  }

  @override
  void stop() => inner.stop();
}

/// The microphone of [_mic], which can be let go and taken again.
class _PausingDetector implements PausableVoiceDetector {
  _PausingDetector(this._mic, this._log);
  final FakeMic _mic;
  final List<String> _log;

  /// The next [resume] waits for it.
  Future<void>? back;

  @override
  void start(void Function(VoiceFrame frame) onFrame, void Function(Object error) onError) =>
      _mic.start(onFrame, onError);
  @override
  void stop() => _mic.stop();
  @override
  void pause() => _log.add('pause');
  @override
  Future<void> resume() async {
    _log.add('resume');
    await back;
  }
}

class _Noting extends VoiceTransportHandlers {
  _Noting(this.log);
  final List<String> log;

  @override
  void onUtteranceStart({required String id, required VoiceSource source, required num agoMs}) =>
      log.add('start');
  @override
  void onUtteranceEnd(String id) => log.add('end');
  @override
  void onPartialTranscript(String id, String text) {}
  @override
  void onTranscript(String id, String text, {bool incomplete = false, String? over}) =>
      log.add('heard $text');
  @override
  void onAgentSpeech(bool speaking) {}
  @override
  void onBargeIn() => log.add('barge-in');
  @override
  void onTurnStart(String id) {}
  @override
  void onTurnEnd(VoiceTurn turn) {}
  @override
  void onFunctionCall({required String id, required String name, required Object? arguments}) {}
  @override
  void onFunctionCallCancelled(String id) {}
  @override
  void onReconnecting(bool reconnecting) {}
  @override
  void onError(Object error, {required bool fatal, String? utterance}) => log.add('error $error');
}
