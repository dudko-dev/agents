// Recording from the microphone, for dictation through a model and for voice messages: a port of
// agent-web-ui's `voice/record.ts` (and of the React package's `useAudioRecorder` as a
// controller). The microphone itself is a SEAM ([AudioCaptureLike]): this package links no
// recording plugin - a host gives its own (the `record` plugin, a test's fake), so a chat without
// voice never asks for the microphone and links no audio code.
//
// The rules it keeps (record.ts):
// - the permission is asked only by [startRecording] - call it from the person's tap;
// - the microphone is let go when the recording ends: stopped, cancelled, cut at its longest, or
//   failed - also when it failed to start;
// - nothing is kept here: the audio is handed to the caller once.

import 'dart:async';

import 'package:flutter/foundation.dart';

/// Why the microphone could not be used (`MicProblem`): `not-allowed` (the permission was
/// refused), `audio-capture` (no microphone), `busy` (held by another app), `unsupported` (no
/// recording here at all), `failed`.
typedef MicProblem = String;

/// An error of the microphone, with its [MicProblem] - what a host's [AudioCaptureLike] throws.
class MicError implements Exception {
  MicError(this.code, [String? message]) : message = message ?? code;
  final MicProblem code;
  final String message;

  @override
  String toString() => 'MicError($code): $message';
}

/// What a recording gave: the bytes, their media type (no codec parameters) and how long it ran.
class RecordedAudio {
  const RecordedAudio({required this.bytes, required this.mediaType, required this.durationMs});
  final Uint8List bytes;

  /// `audio/wav`, `audio/webm`, `audio/mp4`... - the container, without `;codecs=`.
  final String mediaType;
  final int durationMs;
}

/// What the host's microphone handed back: the bytes and their media type.
class CapturedAudio {
  const CapturedAudio({required this.bytes, required this.mediaType});
  final Uint8List bytes;
  final String mediaType;
}

/// The microphone, as the host gives it (the slice of `getUserMedia` + `MediaRecorder` the web
/// drives). One object is one recording.
abstract class AudioCaptureLike {
  /// Ask for the microphone and start recording. Throws a [MicError] when the microphone cannot
  /// be had.
  Future<void> start();

  /// Stop: the microphone is let go, the audio is handed back.
  Future<CapturedAudio> stop();

  /// Stop and drop the audio: the microphone is let go. Safe to call at any time, also after a
  /// [start] that failed.
  Future<void> cancel();
}

/// Makes the microphone for one recording.
typedef CreateAudioCapture = AudioCaptureLike Function();

/// The longest recording unless the caller says otherwise: five minutes.
const recordingDefaultMaxMs = 5 * 60 * 1000;

/// A recorder's media type as a file's (`audioTypeOf`): the container without parameters, the
/// names platforms use for the same thing brought to one. Unknown or empty: `audio/webm`.
String audioTypeOf(String? type) {
  final base = (type ?? '').toLowerCase().split(';').first.trim();
  if (RegExp(r'^(audio|video)/(mp4|x-m4a|m4a|aac-mp4)$').hasMatch(base)) return 'audio/mp4';
  if (RegExp(r'^(audio|video)/webm$').hasMatch(base)) return 'audio/webm';
  if (base == 'audio/ogg' || base == 'application/ogg') return 'audio/ogg';
  if (base == 'audio/wav' || base == 'audio/x-wav' || base == 'audio/wave') return 'audio/wav';
  if (base == 'audio/mpeg' || base == 'audio/mp3') return 'audio/mpeg';
  if (base == 'audio/aac') return 'audio/aac';
  return 'audio/webm';
}

/// The file extension of an audio type (`audioExtensionOf`): `webm`, `m4a`, `ogg`, `wav`, `mp3`,
/// `aac`.
String audioExtensionOf(String type) =>
    const {
      'audio/mp4': 'm4a',
      'audio/ogg': 'ogg',
      'audio/wav': 'wav',
      'audio/mpeg': 'mp3',
      'audio/aac': 'aac',
    }[audioTypeOf(type)] ??
    'webm';

/// What a failure of the microphone means: a [MicError]'s code, otherwise `failed`.
MicProblem micProblemOf(Object? err) => err is MicError ? err.code : 'failed';

/// A recording under way.
abstract class Recording {
  /// When it started (milliseconds of the clock [startRecording] was given).
  int get startedAt;

  /// Stop it and get the audio. The microphone is let go.
  Future<RecordedAudio> stop();

  /// Throw it away. The microphone is let go; [stop] then fails.
  void cancel();

  /// Completes when the recording has ended, whichever way (the microphone is let go by then).
  Future<void> get ended;
}

/// Ask for the microphone and start recording. Fails with a [MicError] when the microphone cannot
/// be had - and then nothing is left running. At [maxMs] (default [recordingDefaultMaxMs]) it is
/// stopped: [onLimit] is told, [Recording.stop] still gives the audio.
Future<Recording> startRecording({
  required CreateAudioCapture capture,
  int? maxMs,
  VoidCallback? onLimit,
  int Function()? now,
}) async {
  final clock = now ?? () => DateTime.now().millisecondsSinceEpoch;
  final AudioCaptureLike c;
  try {
    c = capture();
  } catch (err) {
    throw MicError(micProblemOf(err) == 'failed' ? 'unsupported' : micProblemOf(err));
  }
  try {
    await c.start();
  } catch (err) {
    // Whatever the capture got hold of before it failed is let go.
    try {
      await c.cancel();
    } catch (_) {
      /* best-effort */
    }
    throw MicError(micProblemOf(err));
  }
  return _Recording(c, clock, maxMs ?? recordingDefaultMaxMs, onLimit);
}

class _Recording implements Recording {
  _Recording(this._capture, this._now, int maxMs, VoidCallback? onLimit) : startedAt = _now() {
    // Awaited only by `stop`; a cancelled recording fails it unseen.
    _result.future.ignore();
    _limit = Timer(Duration(milliseconds: maxMs), () {
      _halt();
      onLimit?.call();
    });
  }

  final AudioCaptureLike _capture;
  final int Function() _now;
  @override
  final int startedAt;
  final _result = Completer<RecordedAudio>();
  final _ended = Completer<void>();
  late final Timer _limit;
  bool _halting = false;
  bool _cancelled = false;

  @override
  Future<void> get ended => _ended.future;

  void _end() {
    _limit.cancel();
    if (!_ended.isCompleted) _ended.complete();
  }

  void _fail(MicError err) {
    if (!_result.isCompleted) _result.completeError(err);
  }

  void _halt() {
    if (_halting) return;
    _halting = true;
    _limit.cancel();
    _capture.stop().then(
      (audio) {
        _end();
        if (_cancelled) return _fail(MicError('failed', 'cancelled'));
        if (!_result.isCompleted) {
          _result.complete(
            RecordedAudio(
              bytes: audio.bytes,
              mediaType: audioTypeOf(audio.mediaType),
              durationMs: (_now() - startedAt).clamp(0, 1 << 52),
            ),
          );
        }
      },
      onError: (Object err) {
        // A stop that failed may still hold the microphone: it is let go in any case.
        unawaited(_capture.cancel().catchError((_) {}));
        _end();
        _fail(MicError('failed', '$err'));
      },
    );
  }

  @override
  Future<RecordedAudio> stop() {
    _halt();
    return _result.future;
  }

  @override
  void cancel() {
    if (_cancelled) return;
    _cancelled = true;
    _fail(MicError('failed', 'cancelled'));
    if (_halting) return; // a stop is letting the microphone go already
    _halting = true;
    _limit.cancel();
    _capture.cancel().then((_) => _end(), onError: (_) => _end());
  }
}

/// Recording from the microphone for a voice message (`useAudioRecorder`): the permission is
/// asked at [start], the microphone let go when the recording ends - [stop], [cancel], the
/// longest recording, a failure, or [dispose].
class AudioRecorderController extends ChangeNotifier {
  AudioRecorderController({this.capture, this.maxMs, this.now});

  /// The host's microphone; null: no recording here ([supported] is false).
  final CreateAudioCapture? capture;

  /// The longest recording (default five minutes): it is then stopped and kept ([limited]).
  final int? maxMs;
  final int Function()? now;

  Recording? _rec;
  bool _pending = false;
  bool _dropAsked = false;
  bool _gone = false;
  String _state = 'idle';
  MicProblem? _error;
  RecordedAudio? _limited;

  /// There is a microphone to record from.
  bool get supported => capture != null;

  /// `idle` | `starting` (the permission is being asked) | `recording` | `stopping`.
  String get state => _state;

  /// When the recording under way started (milliseconds), null when there is none.
  int? get startedAt => _rec?.startedAt;

  /// Why the last start failed.
  MicProblem? get error => _error;

  /// A recording that reached its longest and stopped by itself, waiting to be taken.
  RecordedAudio? get limited => _limited;

  void _set(void Function() change) {
    if (_gone) return;
    change();
    notifyListeners();
  }

  /// Ask for the microphone and record (call it from a tap).
  Future<void> start() async {
    final make = capture;
    if (make == null || _rec != null || _pending || _gone) return;
    _pending = true;
    _dropAsked = false;
    _set(() {
      _error = null;
      _limited = null;
      _state = 'starting';
    });
    try {
      final started = await startRecording(
        capture: make,
        maxMs: maxMs,
        now: now,
        onLimit: () {
          final r = _rec;
          _rec = null;
          _set(() => _state = 'stopping');
          r
              ?.stop()
              .then((audio) => _set(() => _limited = audio), onError: (_) {})
              .whenComplete(() => _set(() => _state = 'idle'));
        },
      );
      // Left, or cancelled while the permission was being asked: nothing is kept.
      if (_gone || _dropAsked) {
        started.cancel();
        _set(() => _state = 'idle');
        return;
      }
      _rec = started;
      _set(() => _state = 'recording');
    } catch (err) {
      _set(() {
        _error = micProblemOf(err);
        _state = 'idle';
      });
    } finally {
      _pending = false;
    }
  }

  /// Stop and get the audio; null when nothing was being recorded.
  Future<RecordedAudio?> stop() async {
    final r = _rec;
    if (r == null) return null;
    _rec = null;
    _set(() => _state = 'stopping');
    try {
      return await r.stop();
    } catch (_) {
      return null;
    } finally {
      _set(() => _state = 'idle');
    }
  }

  /// Throw the recording away.
  void cancel() {
    final r = _rec;
    _rec = null;
    r?.cancel();
    if (_pending) _dropAsked = true;
    _set(() {
      _limited = null;
      _state = 'idle';
    });
  }

  /// Forget [limited] and [error].
  void clear() => _set(() {
    _limited = null;
    _error = null;
  });

  /// Leaving: a recording under way is thrown away - the microphone is let go.
  @override
  void dispose() {
    _gone = true;
    _rec?.cancel();
    _rec = null;
    super.dispose();
  }
}
