// The voice layer against the TypeScript it was ported from: the inputs and the answers
// `tool/gen_voice_fixtures.mjs` recorded (test/generated/voice_*.json) - the pure parts, and whole
// sessions over the Gemini Live transport, step by step.
@TestOn('vm')
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:dudko_agent_flutter/src/voice/session/gemini_live_reader.dart' show wordsOf;
import 'package:flutter_test/flutter_test.dart';

import 'helpers/gemini_live.dart';
import 'helpers/voice_clock.dart';

List<Object?> read(String name) =>
    jsonDecode(File('test/generated/$name').readAsStringSync()) as List<Object?>;

/// Whether the web the traces were recorded from said when an utterance began.
final _dated = RegExp(
  r'"type":"user"[^{}]*"at":',
).hasMatch(File('test/generated/voice_traces.json').readAsStringSync());

EndpointerOptions endpointerOptions(Json o) {
  const d = EndpointerOptions();
  num of(String key, num otherwise) => o[key] as num? ?? otherwise;
  return EndpointerOptions(
    minSpeechMs: of('minSpeechMs', d.minSpeechMs),
    silenceMs: of('silenceMs', d.silenceMs),
    minSilenceMs: of('minSilenceMs', d.minSilenceMs),
    shortenOverMs: of('shortenOverMs', d.shortenOverMs),
    maxUtteranceMs: of('maxUtteranceMs', d.maxUtteranceMs),
  );
}

Json endpointerEvent(EndpointerEvent event) => switch (event) {
  EndpointerStart(:final agoMs) => {'type': 'start', 'agoMs': agoMs},
  EndpointerEnd(:final cut, :final durationMs) => {
    'type': 'end',
    'reason': cut ? 'max-length' : 'silence',
    'durationMs': durationMs,
  },
  EndpointerDiscard() => {'type': 'discard'},
};

final functions = <String, Object? Function(List<Object?> args)>{
  'segments': (args) {
    final [text as String, chunks as List<Object?>, max as int] = args;
    final s = SentenceSegmenter(maxChars: max);
    var at = 0;
    String next(int n) {
      final from = at.clamp(0, text.length);
      at += n;
      return text.substring(from, at.clamp(0, text.length));
    }

    return [for (final n in chunks) s.push(next(n! as int)), s.push(next(text.length)), s.flush()];
  },
  'endpointer': (args) {
    final [options as Json, runs as List<Object?>] = args;
    final endpointer = Endpointer(endpointerOptions(options));
    final out = <Object?>[];
    var at = 0;
    for (final run in runs) {
      final [speech as bool, ms as num, lag as num?, count as int] = run! as List<Object?>;
      for (var n = 0; n < count; n++, at++) {
        final event = endpointer.push(VoiceFrame(speech: speech, ms: ms, lagMs: lag ?? 0));
        if (event != null) out.add([at, endpointerEvent(event), endpointer.state.name]);
      }
    }
    return out;
  },
  'silenceThreshold': (args) =>
      silenceThreshold(args[0]! as num, endpointerOptions(args[1]! as Json)),
  'saysCode': (args) => saysCode(args[0]! as String, args[1]! as String),
  'wordsOf': (args) => wordsOf(args[0]! as String),
};

/// What a person says to a question for approval, read without a model.
VoiceApprovalVerdict readReply(String reply) =>
    RegExp('не', caseSensitive: false, unicode: true).hasMatch(reply)
    ? VoiceApprovalVerdict.deny
    : RegExp('да|yes', caseSensitive: false, unicode: true).hasMatch(reply)
    ? VoiceApprovalVerdict.allow
    : VoiceApprovalVerdict.unclear;

/// A socket and a loudspeaker that write down what they are given.
class _LoggedSocket implements GeminiLiveSocket {
  _LoggedSocket(this._socket, this._index, this._log, this._kinds);
  final GeminiLiveSocket _socket;
  final int _index;
  final void Function(List<Object?> entry) _log;
  final Set<String> _kinds;

  @override
  void send(String data) {
    final message = jsonDecode(data) as Json;
    if (message['setup'] case final Json setup) {
      final resumption = setup['sessionResumption'] as Json?;
      final kind = resumption != null ? 'conversation' : 'reader';
      _log(['open', _index, kind, _kinds.add(kind) ? setup : resumption?['handle']]);
    } else if ((message['realtimeInput'] as Json?)?['audio'] == null) {
      _log(['send', _index, message]);
    }
    _socket.send(data);
  }

  @override
  void close([int? code]) {
    _log(['close', _index, code]);
    _socket.close(code);
  }
}

class _LoggedAudio extends GeminiLiveAudio implements FadingSound {
  _LoggedAudio(this._audio, this._log);
  final GeminiLiveAudio _audio;
  final void Function(List<Object?> entry) _log;

  @override
  Future<void> open({
    required void Function(Int16List pcm) onAudio,
    required void Function(Object error) onLost,
  }) => _audio.open(onAudio: onAudio, onLost: onLost);
  @override
  void play(Int16List pcm) {
    _log(['play', pcm.length]);
    _audio.play(pcm);
  }

  @override
  num playedMs() => _audio.playedMs();
  @override
  void silence() {
    _log(['silence']);
    _audio.silence();
  }

  @override
  Future<void>? fadeOut(num ms) {
    _log(['fade', ms]);
    return (_audio as FadingSound).fadeOut(ms);
  }

  @override
  Future<Int16List> decode(SpeechAudio audio) => _audio.decode(audio);
  @override
  void close() {
    _log(['mute']);
    _audio.close();
  }
}

class Trace {
  Trace(this.options) {
    final kinds = <String>{};
    void write(List<Object?> entry) => log.add(entry);
    transport = GeminiLiveTransport(
      credentials: () async => const GeminiLiveCredential.apiKey('the-key'),
      lang: 'ru-RU',
      functions: const [
        GeminiLiveFunction(name: 'find'),
        GeminiLiveFunction(name: 'wait', behavior: GeminiLiveBehavior.blocking),
        GeminiLiveFunction(
          name: 'alarm',
          scheduling: GeminiLiveScheduling.interrupt,
          description: 'Ring',
          parameters: {'type': 'OBJECT'},
        ),
        GeminiLiveFunction(name: 'log', scheduling: GeminiLiveScheduling.silent),
      ],
      connect: (url, {required onOpen, required onMessage, required onClose}) => _LoggedSocket(
        live.connect(url, onOpen: onOpen, onMessage: onMessage, onClose: onClose),
        live.sockets.length - 1,
        write,
        kinds,
      ),
      createAudio: () => _LoggedAudio(live.createAudio(), write),
      now: clock.now,
      setTimer: clock.setTimer,
      source: options['source'] == 'other' ? VoiceSource.other : VoiceSource.owner,
      thinkingLevel: options['thinkingLevel'] == null ? null : GeminiLiveThinking.low,
      turnDetection: GeminiLiveTurnDetection(prefixMs: options['prefixMs'] as int?),
      synthesize: options['synthesize'] == null
          ? null
          : (text, {lang, required signal}) async =>
                SpeechAudio(Uint8List(text.length * 60), 'audio/wav'),
    );
    var codes = 46;
    session = VoiceSession(
      transport: transport,
      approvals: VoiceApprovalOptions(
        strict: VoiceApprovalStrictness.values.firstWhere((s) => wireName(s) == options['strict']),
        createCode: () => '${++codes}',
        read: ({required question, required reply, required signal}) async {
          if (options['readMs'] case final num ms) {
            final done = Completer<void>();
            clock.setTimer(done.complete, ms);
            await done.future;
          }
          return readReply(reply);
        },
      ),
      silenceTimeoutMs: options['silenceTimeoutMs']! as num,
      maxDurationMs: options['maxDurationMs']! as num,
      now: clock.now,
      setTimer: clock.setTimer,
      onPartial: (p) => write(['partial', p.fromUser ? 'user' : 'agent', p.id, p.text]),
      onEvent: (event) {
        final wire = wireEvent(event);
        if (!_dated) wire.remove('at');
        write(['event', wire]);
        if (event is VoiceClosing && options['goodbye'] == true) event.say('Закрываю.');
      },
    );
    session.addListener(() {
      final s = session.value;
      final a = s.approval;
      write([
        'state',
        s.status.name,
        s.microphone.name,
        [
          if (s.working) 'working',
          if (s.hearing) 'hearing',
          if (s.reconnecting) 'reconnecting',
        ].join(' '),
        s.closing == null ? null : wireName(s.closing!),
        a == null ? null : [a.id, a.question, a.attempt, a.waiting],
      ]);
    });
  }

  final Json options;
  final clock = FakeClock();
  late final live = FakeLive(clock);
  late final GeminiLiveTransport transport;
  late final VoiceSession session;
  var log = <Object?>[];

  FakeSocket? _socket({required bool reader}) => live.sockets
      .where((s) => s.sent.isNotEmpty && !s.setup.containsKey('sessionResumption') == reader)
      .lastOrNull;

  Future<List<Object?>> step(String op, List<Object?> a) async {
    final s = _socket(reader: op.startsWith('reader.'));
    String text(int i) => a[i]! as String;
    VoiceApprovalDecision decision() => VoiceApprovalDecision.values.byName(text(1));
    switch (op) {
      case 'hear':
        await live.hear(a[0]! as num);
      case 'advance':
        await clock.advance(a[0]! as num);
      case 'start':
        if (s != null) s.start((s.audioMs - (a[0]! as num)).clamp(0, double.infinity));
      case 'words':
        s?.words(text(0));
      case 'end':
        s?.end(text(0));
      case 'speak' || 'reader.speak':
        s?.speak(text(0), a[1]! as int, loud: a.length < 3);
      case 'done' || 'reader.done':
        s?.done();
      case 'interrupted':
        s?.interrupted();
      case 'call':
        s?.call(text(0), text(1), a[2]! as Json);
      case 'cancelCall':
        s?.say({
          'toolCallCancellation': {'ids': a},
        });
      case 'handle':
        s?.say({
          'sessionResumptionUpdate': {'newHandle': a[0], 'resumable': true},
        });
      case 'goAway':
        s?.say({
          'goAway': {'timeLeft': a[0]},
        });
      case 'drop' || 'reader.drop':
        s?.drop(a[0]! as int, text(1));
      case 'refuse':
        live.refusals.add((a[0]! as int, text(1)));
      case 'interrupt':
        session.interrupt();
      case 'say':
        unawaited(session.say(text(0)).then((r) => log.add(['said', r.completed, r.spoken])));
      case 'working':
        session.setWorking(a[0]! as bool);
      case 'result':
        session.sendFunctionResult(text(0), a[1]);
      case 'ask':
        final request = options['strict'] == 'code'
            ? VoiceApprovalRequest.asking(
                id: text(0),
                question: ({required attempt, code}) => '${a[1]} $code',
              )
            : VoiceApprovalRequest(id: text(0), question: text(1));
        unawaited(
          session.requestApproval(request).then((r) => log.add(['answered', wireResult(r)])),
        );
      case 'answer':
        session.answerApproval(text(0), decision());
      case 'cancel':
        session.cancelApproval(text(0));
      case 'lose':
        live.lose(StateError('unplugged'));
      case 'stop':
        session.stop();
      case 'open':
        unawaited(
          session.start().then<void>(
            (_) => log.add(['running']),
            onError: (Object e) => log.add(['failed', messageOf(e)]),
          ),
        );
      default:
        throw StateError('no step $op');
    }
    await settled();
    final all = log;
    log = [];
    return all;
  }
}

void main() {
  final cases = read('voice_cases.json').cast<Json>();
  for (final MapEntry(key: name, value: run) in functions.entries) {
    test('$name answers as the TypeScript', () {
      final own = cases.where((c) => c['fn'] == name);
      expect(own, isNotEmpty);
      for (final c in own) {
        // Dart's lower case has no final sigma: both sides of a comparison are folded alike.
        final out = c['out'];
        expect(
          run(c['args']! as List<Object?>),
          out is String ? out.replaceAll('ς', 'σ') : out,
          reason: jsonEncode(c['args']),
        );
      }
    });
  }

  test('every case has a function', () {
    expect({for (final c in cases) c['fn']}, functions.keys.toSet());
  });

  for (final (i, trace) in read('voice_traces.json').cast<Json>().indexed) {
    test('session $i goes as the TypeScript’s', () async {
      final t = Trace(trace['options']! as Json);
      for (final (n, step) in (trace['steps']! as List<Object?>).indexed) {
        final [call as List<Object?>, log] = step! as List<Object?>;
        final [op as String, ...args] = call;
        expect(await t.step(op, args), log, reason: 'step $n: $op ${jsonEncode(args)}');
      }
      expect(t.clock.pending, 0);
    });
  }

  test('the fixtures are up to date (tool/gen_voice_fixtures.mjs --check)', () {
    final r = Process.runSync('node', ['tool/gen_voice_fixtures.mjs', '--check']);
    expect(r.exitCode, 0, reason: '${r.stdout}${r.stderr}');
  });
}
