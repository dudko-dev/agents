// Google's Live API at the other end of every socket the transport opens, and the sound, driven by
// a test: a port of agent-web-ui's `tests/helpers/gemini-live.ts`.
import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart';

import 'voice_clock.dart';

typedef Json = Map<String, Object?>;

class FakeSocket implements GeminiLiveSocket {
  FakeSocket(this._live, this.url, this._onOpen, this.onMessage, this.onClose) {
    scheduleMicrotask(_onOpen);
  }
  final FakeLive _live;
  final String url;
  final void Function() _onOpen;
  final void Function(Object data) onMessage;
  final void Function(int code, String reason) onClose;
  final sent = <Json>[];
  int? closed;

  @override
  void send(String data) {
    final message = jsonDecode(data) as Json;
    sent.add(message);
    if (!message.containsKey('setup') || _live.mute) return;
    final refusal = _live.refusals.isEmpty ? null : _live.refusals.removeAt(0);
    scheduleMicrotask(
      () => refusal == null
          ? say({'setupComplete': <String, Object?>{}})
          : drop(refusal.$1, refusal.$2),
    );
  }

  @override
  void close([int? code]) => closed = code ?? 1005;

  /// A message of the server's, in a binary frame as Google sends them.
  void say(Json message) => onMessage(utf8.encode(jsonEncode(message)));

  /// The server closes it.
  void drop(int code, [String reason = '']) => onClose(code, reason);

  Json get setup => sent.first['setup']! as Json;

  /// How much of the sound it was sent was not silence, in ms.
  num get loudMs => [
    for (final m in sent)
      if ((m['realtimeInput'] as Map?)?['audio'] case {'data': final String data})
        if (base64.decode(data) case final bytes when bytes.any((b) => b != 0)) bytes.length / 32,
  ].fold(0, (ms, piece) => ms + piece);

  /// What was sent besides the setup and the microphone's sound.
  List<Json> get messages => [...sent.skip(1).where((m) => _audioOf(m) == null)];
  num get audioMs => sent
      .map(_audioOf)
      .nonNulls
      .fold(0, (ms, data) => ms + base64.decode(data).length / 2 / 16000 * 1000);

  static String? _audioOf(Json message) =>
      ((message['realtimeInput'] as Json?)?['audio'] as Json?)?['data'] as String?;

  /// Whether a call was answered with "Not run".
  bool refused(String id) => messages.any(
    (m) =>
        jsonEncode(m['toolResponse']).contains('"id":"$id"') && jsonEncode(m).contains('Not run'),
  );

  // What Gemini Live sends, in the order it was seen to send it.
  void start(num offsetMs) => say({
    'voiceActivity': {'type': 'ACTIVITY_START', 'audioOffset': '${offsetMs / 1000}s'},
  });
  void words(String text) => _content({
    'inputTranscription': {'text': text},
  });
  void end(String text) {
    if (text.isNotEmpty) words(text);
    say({
      'voiceActivity': {'type': 'ACTIVITY_END', 'audioOffset': '0s'},
    });
  }

  void speak(String text, int ms, {bool loud = true}) {
    if (text.isNotEmpty) {
      _content({
        'outputTranscription': {'text': text},
      });
    }
    final pcm = Int16List(ms * 24)..fillRange(0, ms * 24, loud ? 9000 : 0);
    _content({
      'modelTurn': {
        'role': 'model',
        'parts': [
          {
            'inlineData': {
              'mimeType': 'audio/pcm;rate=24000',
              'data': base64.encode(pcm.buffer.asUint8List()),
            },
          },
        ],
      },
    });
  }

  void done() {
    _content({'generationComplete': true});
    _content({'turnComplete': true});
  }

  void interrupted() {
    _content({'interrupted': true});
    _content({'turnComplete': true});
  }

  void call(String id, String name, [Json args = const {}]) => say({
    'toolCall': {
      'functionCalls': [
        {'id': id, 'name': name, 'args': args},
      ],
    },
  });

  void _content(Json content) => say({'serverContent': content});
}

/// The microphone and the loudspeaker on the same clock.
class FakeLive {
  FakeLive(this._clock);
  final FakeClock _clock;
  final sockets = <FakeSocket>[];

  /// Refuse the next setups with these (code, reason).
  final refusals = <(int, String)>[];

  /// Answers no setup.
  var mute = false;

  GeminiLiveSocket connect(
    String url, {
    required void Function() onOpen,
    required void Function(Object data) onMessage,
    required void Function(int code, String reason) onClose,
  }) {
    final socket = FakeSocket(this, url, onOpen, onMessage, onClose);
    sockets.add(socket);
    return socket;
  }

  var opened = 0;
  var closed = 0;

  /// Every sound that was given, in ms.
  final given = <num>[];

  /// The times the sound was let die away, in ms each, and stopped at once.
  final fades = <num>[];
  var silences = 0;
  Future<void> Function() allowed = () async {};
  void Function(Int16List pcm)? _onAudio;
  late void Function(Object error) lose;
  var _played = <({num at, num ms})>[];
  num _next = 0;

  /// Sound is coming out right now.
  bool get sounding => _played.any((p) => p.at <= _clock.now() && _clock.now() < p.at + p.ms);

  /// The sound's `playedMs` throws it.
  Object? lostClock;

  GeminiLiveAudio createAudio() => _FakeAudio(this);

  /// The microphone hears `ms` of something, while the clock runs.
  Future<void> hear(num ms, {int level = 0}) async {
    for (var t = 0; t < ms; t += 40) {
      await _clock.advance(40);
      _onAudio?.call(Int16List(640)..fillRange(0, 640, level));
    }
    await settled();
  }
}

class _FakeAudio extends GeminiLiveAudio implements FadingSound {
  _FakeAudio(this._live);
  final FakeLive _live;

  @override
  Future<void> open({
    required void Function(Int16List pcm) onAudio,
    required void Function(Object error) onLost,
  }) async {
    _live
      ..opened += 1
      .._onAudio = onAudio
      ..lose = onLost;
    await _live.allowed();
  }

  @override
  void play(Int16List pcm) {
    final ms = pcm.length / 24;
    _live.given.add(ms);
    _live._next = math.max(_live._next, _live._clock.now());
    _live._played.add((at: _live._next, ms: ms));
    _live._next += ms;
  }

  @override
  num playedMs() {
    if (_live.lostClock case final error?) throw error;
    return _live._played.fold(
      0,
      (sum, p) => sum + math.max(0, math.min(p.ms, _live._clock.now() - p.at)),
    );
  }

  @override
  void silence() {
    _live.silences++;
    _live._played = [];
    _live._next = 0;
  }

  @override
  Future<void>? fadeOut(num ms) {
    _live.fades.add(ms);
    _live._played = [];
    _live._next = 0;
    return Future.value();
  }

  @override
  Future<Int16List> decode(SpeechAudio audio) async {
    final samples = audio.bytes.length * 24;
    return Int16List(samples)..fillRange(0, samples, 9000);
  }

  @override
  void close() {
    _live.closed++;
    _live._played = [];
  }
}
