// A microphone whose recordings hold what was "said" while they ran, and a loudspeaker that ends a
// sentence when the test says so.
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart';

import 'voice_clock.dart';

/// The recording of nothing.
const nothing = '~';

String wordsOf(RecordedAudio audio) => utf8.decode(audio.bytes);
SpeechAudio soundOf(String text) => SpeechAudio(Uint8List.fromList(utf8.encode(text)), 'audio/x');

class FakeMic extends VoiceActivityDetector {
  FakeMic([this.source]);
  final VoiceSource? source;

  void Function(VoiceFrame frame)? _onFrame;
  late void Function(Object error) fail;
  final _running = <List<String>>{};
  var starts = 0;
  var stops = 0;
  var cancelled = 0;

  /// The detector's start, or a recording's, fails with it.
  Object? refuse;
  Object? failRecord;

  /// The detector's stop throws it.
  Object? failStop;
  Future<void> Function() starting = () async {};
  Future<void> stopping = Future.value();

  bool get stopped => stops > 0;
  bool get listening => _onFrame != null;

  /// Recorders running now.
  int get recording => _running.length;

  late final input = VoiceInput(
    source: source,
    detector: this,
    record: record,
    partials: (onWords) => partial = onWords,
  );

  /// What the transport gave for words while they are spoken.
  void Function(String text) partial = (_) {};

  @override
  void start(void Function(VoiceFrame frame) onFrame, void Function(Object error) onError) {
    if (refuse case final error?) throw error;
    starts++;
    _onFrame = onFrame;
    fail = onError;
  }

  @override
  void stop() {
    stops++;
    _onFrame = null;
    if (failStop case final error?) throw error;
  }

  void frame(VoiceFrame f) => _onFrame?.call(f);

  /// Somebody says it: it is in every recording that runs.
  void say(String words) {
    for (final said in _running) {
      said.add(words);
    }
  }

  Future<Recording> record() async {
    if (failRecord case final error?) throw error;
    await starting();
    final said = <String>[];
    _running.add(said);
    return _Take(this, said);
  }
}

class _Take implements Recording {
  _Take(this._mic, this._said);
  final FakeMic _mic;
  final List<String> _said;
  var _cancelled = false;

  @override
  int get startedAt => 0;
  @override
  Future<void> get ended => Future.value();
  @override
  void cancel() {
    _mic.cancelled++;
    _cancelled = true;
    _mic._running.remove(_said);
  }

  @override
  Future<RecordedAudio> stop() async {
    _mic._running.remove(_said);
    await _mic.stopping;
    if (_cancelled) throw StateError('cancelled');
    final words = _said.isEmpty ? nothing : _said.join(' ');
    return RecordedAudio(
      bytes: Uint8List.fromList(utf8.encode(words)),
      mediaType: 'audio/webm',
      durationMs: 1,
    );
  }
}

class FakeSound {
  /// Sentences end by themselves.
  var auto = false;
  final players = <FakePlayer>[];

  /// A player's stop throws it.
  Object? refuse;

  /// What plays now, and how far it is.
  FakePlayer? now;
  double? part = 0;
  bool get playing => now != null;

  /// Players that hold a sound: a sentence that is over must have let it go.
  int get live => players.where((p) => p.playing).length;

  SpeechAudioPlayer create() {
    final player = FakePlayer(this);
    players.add(player);
    return player;
  }

  /// The sentence playing now has been said.
  Future<void> end() async {
    final player = now;
    now = null;
    player?.playing = false;
    player?._onEnded();
    await settled();
  }
}

class FakePlayer extends PositionedAudioPlayer {
  FakePlayer(this._sound);
  final FakeSound _sound;
  late void Function() _onEnded;
  var playing = false;
  var unlocked = 0;
  var played = 0;

  @override
  double? get part => _sound.now == this ? _sound.part : null;
  @override
  void unlock() => unlocked++;
  @override
  Future<void> play(
    SpeechAudio audio, {
    required void Function() onEnded,
    required void Function(Object error) onError,
  }) async {
    if (_sound.now != null) throw StateError('two sentences at once');
    played++;
    playing = true;
    _onEnded = onEnded;
    _sound
      ..now = this
      ..part = 0;
    if (_sound.auto) {
      Timer.run(() {
        if (_sound.now == this) unawaited(_sound.end());
      });
    }
  }

  @override
  void pause() {}
  @override
  Future<void> resume() async {}
  var stops = 0;
  @override
  Future<void> stop() {
    stops++;
    playing = false;
    if (_sound.now == this) _sound.now = null;
    if (_sound.refuse case final error?) throw error;
    return Future.value();
  }
}
