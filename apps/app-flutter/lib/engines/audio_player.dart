// ENGINE ADAPTER (the demo's, not the package's): a provider's voice played by `audioplayers`
// (MIT; no binary of its own - each platform's player: Android's MediaPlayer, Apple's AVPlayer,
// Windows' Media Foundation, Linux's GStreamer, the browser's <audio>). `dudko_agent_flutter`
// plays nothing itself: `createAudioSpeaker` is given a `SpeechAudioPlayer`, and this is one.
//
// One player per reading (the speaker makes one, plays its pieces through it, stops it). Where the
// platform takes the audio from a file (iOS, macOS, Linux - audioplayers would write it to a file
// named by its bytes and leave it there), the [AudioSourceOf] given writes it under a name of its
// own and the player deletes it as soon as the piece is over: the answer's audio is not kept.
//
// NOT VERIFIED ON A DEVICE: written against the plugin's API and tested with a fake platform
// (`test/voice_engines_test.dart`); no speaker has played it yet.

import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show DuckableSound, FadingSound, SpeechAudio, SpeechAudioPlayer, TimedSound, rampVolume;
import 'package:flutter/foundation.dart';

/// The source of one piece, and what to do once it is over (delete its file).
typedef AudioSourceOf =
    Future<({Source source, Future<void> Function()? release})> Function(SpeechAudio audio);

/// Whether a reading can be turned down: a browser on iOS plays at the device's volume and no
/// other.
bool readingVolumeSettable({required bool web, required TargetPlatform platform}) =>
    !(web && platform == TargetPlatform.iOS);

/// The bytes as they are (the web, Android, Windows).
Future<({Source source, Future<void> Function()? release})> bytesSource(SpeechAudio audio) async =>
    (source: BytesSource(audio.bytes, mimeType: audio.mediaType), release: null);

class AudioPlayersSpeech extends SpeechAudioPlayer
    implements FadingSound, DuckableSound, TimedSound {
  AudioPlayersSpeech({
    AudioPlayer? player,
    AudioSourceOf sourceOf = bytesSource,
    Future<AudioContext> Function()? context,
  }) : _player = player ?? AudioPlayer(),
       _sourceOf = sourceOf,
       _context = context;
  final AudioPlayer _player;
  final AudioSourceOf _sourceOf;

  /// How this player stands beside what else makes and takes sound (a conversation's: see
  /// `platformTalkPlayer`); set once, before the first piece. Null: the plugin's own.
  Future<AudioContext> Function()? _context;
  StreamSubscription<void>? _ended;
  StreamSubscription<Duration>? _moved;
  Duration? _position;
  Future<void> Function()? _release;
  bool _stopped = false;

  /// What a reading is turned down to while the person may be speaking ([setVolume]).
  double _volume = 1;

  /// Ends the fade under way.
  void Function()? _endFade;
  Future<void>? _fading;

  /// Where the piece that sounds is, as the platform last told; null until it did.
  @override
  Duration? get position => _position;

  @override
  bool get volumeSettable => readingVolumeSettable(web: kIsWeb, platform: defaultTargetPlatform);

  Future<void> _over() async {
    await _ended?.cancel();
    _ended = null;
    await _moved?.cancel();
    _moved = null;
    _position = null;
    final release = _release;
    _release = null;
    if (release != null) await release().catchError((_) {});
  }

  @override
  Future<void> play(
    SpeechAudio audio, {
    required void Function() onEnded,
    required void Function(Object error) onError,
  }) async {
    if (_stopped) return;
    await _over();
    if (_context case final context?) {
      _context = null;
      // A platform that refuses it plays as it would without it.
      try {
        await _player.setAudioContext(await context());
      } catch (_) {}
    }
    final made = await _sourceOf(audio);
    _release = made.release;
    if (_stopped) {
      await _over();
      return;
    }
    _ended = _player.onPlayerComplete.listen(
      (_) => unawaited(_over().then((_) => onEnded())),
      onError: (Object err) => unawaited(_over().then((_) => onError(err))),
    );
    try {
      await _player.play(made.source);
    } catch (_) {
      await _over();
      rethrow;
    }
    // Asked for once it plays: the plugin has no positions to give before.
    if (_stopped || _ended == null) return;
    _moved = _player.onPositionChanged.listen(
      (at) => _position = at,
      // A platform that will not tell leaves the position unknown.
      onError: (Object _) {},
    );
  }

  @override
  void pause() => unawaited(_player.pause().catchError((_) {}));

  @override
  Future<void> resume() => _player.resume();

  @override
  void setVolume(double volume) {
    if (_stopped) return;
    _volume = volume;
    unawaited(_player.setVolume(volume).catchError((_) {}));
  }

  /// The volume goes down, then it stops.
  @override
  Future<void>? fadeOut(num ms) {
    if (_stopped) return null;
    if (_fading case final under?) return under;
    if (_ended == null || !(ms > 0)) return null;
    final done = Completer<void>();
    _fading = done.future;
    _endFade = rampVolume(
      from: _volume,
      ms: ms,
      setVolume: (volume) => unawaited(_player.setVolume(volume).catchError((_) {})),
      done: () {
        done.complete();
        unawaited(stop());
      },
    );
    return done.future;
  }

  @override
  Future<void> stop() async {
    if (_stopped) return;
    _stopped = true;
    _endFade?.call();
    await _over();
    await _player.stop().catchError((_) {});
    await _player.dispose().catchError((_) {});
  }
}
