// Dictation: a port of agent-web-ui's `voice/recognizer.ts` (the recognizer a front end drives)
// and of the React package's `useSpeechToText` as a controller. The recognizer is a SEAM
// ([SpeechRecognizerLike], the slice of the Web Speech API the web drives): on Flutter web the
// browser's own `SpeechRecognition` is behind it by default ([browserRecognizer]); on a device
// there is none in this package - a host gives its own (`createRecognizer`: the platform's speech
// recognition through a plugin, an on-device Whisper), so a chat without dictation never asks for
// the microphone and links no speech code.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortSignal, errorMessage;
import 'package:flutter/foundation.dart';

import '../l10n/labels.dart';
import 'browser_recognizer.dart';
import 'record.dart';
import 'speech_types.dart';

export 'browser_recognizer.dart' show browserRecognizer;
export 'record.dart';
export 'speech_types.dart';

/// Speech-to-text behind a [SpeechRecognizerLike] (`useSpeechToText`): on Flutter web the
/// browser's Web Speech API by default (Chrome sends the audio to its own recognition service),
/// anywhere the host's `createRecognizer`.
class SpeechToTextController extends ChangeNotifier {
  SpeechToTextController({
    this.lang,
    this.continuous = true,
    SpeechRecognizerLike Function()? createRecognizer,
    this.onFinal,
  }) : _factory = createRecognizer ?? browserRecognizer();

  /// BCP-47 language (default: the device's).
  String? lang;

  /// Keep listening across pauses until stopped.
  bool continuous;

  /// Final text chunks, as they are recognized.
  void Function(String text)? onFinal;

  final SpeechRecognizerLike Function()? _factory;
  SpeechRecognizerLike? _rec;
  bool _listening = false;
  bool _finishing = false;
  String _interim = '';
  String? _error;
  String? _errorMessage;
  bool _disposed = false;

  /// The browser (or the host's `createRecognizer`) can do speech-to-text.
  bool get supported => _factory != null;
  bool get listening => _listening;

  /// Stopped, and the last words are still coming: a recording recognizer is waiting for its
  /// model (show "Transcribing…"); the browser's is finishing what it heard.
  bool get finishing => _finishing;

  /// Words heard but not final yet (for a live preview).
  String get interim => _interim;

  /// The last error's code (`not-allowed`: the microphone was refused).
  String? get error => _error;

  /// What the recognizer said of it, when it said something (already in the host's words).
  String? get errorMessage => _errorMessage;

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  void start() {
    final factory = _factory;
    if (factory == null || _rec != null || _disposed) return;
    final rec = factory();
    rec.lang = lang ?? _deviceLanguage() ?? 'en-US';
    rec.continuous = continuous;
    rec.interimResults = true;
    rec.onresult = (ev) {
      if (_rec != rec) return;
      final pending = StringBuffer();
      for (var i = ev.resultIndex; i < ev.results.length; i += 1) {
        final r = ev.results[i];
        if (r.isFinal) {
          onFinal?.call(r.transcript.trim());
        } else {
          pending.write(r.transcript);
        }
      }
      _interim = pending.toString();
      _changed();
    };
    rec.onerror = (ev) {
      if (_rec != rec) return;
      // "no-speech" / "aborted" are routine; anything else is worth showing.
      final code = ev.error;
      if (code != null && code.isNotEmpty && code != 'no-speech' && code != 'aborted') {
        _error = code;
        _errorMessage = ev.message;
        _changed();
      }
    };
    rec.onend = () {
      if (_rec != rec) return;
      _rec = null;
      _listening = false;
      _finishing = false;
      _interim = '';
      _changed();
    };
    _rec = rec;
    _error = null;
    _errorMessage = null;
    _finishing = false;
    try {
      rec.start();
      // A recognizer may end at once (no microphone at all): it is not listening then.
      if (_rec == rec) _listening = true;
    } catch (err) {
      _rec = null;
      _error = '$err';
    }
    _changed();
  }

  void stop() {
    final rec = _rec;
    if (rec == null) return;
    _finishing = true;
    _changed();
    rec.stop();
  }

  void toggle() => _rec != null ? stop() : start();

  /// Leaving: the recognizer is aborted - the microphone is let go and its audio dropped.
  @override
  void dispose() {
    _disposed = true;
    final rec = _rec;
    _rec = null;
    try {
      rec?.abort();
    } catch (_) {
      /* best-effort */
    }
    super.dispose();
  }
}

String? _deviceLanguage() {
  try {
    final tag = PlatformDispatcher.instance.locale.toLanguageTag();
    return tag.isEmpty || tag == 'und' ? null : tag;
  } catch (_) {
    return null;
  }
}

/// What to say of a microphone / dictation problem (`micProblemText`): the catalog's sentence
/// for the known codes, the recognizer's own [message] otherwise, else a generic one.
String micProblemText(String? code, String? message, AgentLabels labels) {
  if (code == 'not-allowed' || code == 'service-not-allowed') return labels.t('micDenied');
  if (code == 'audio-capture') return labels.t('micMissing');
  if (code == 'busy') return labels.t('micBusy');
  if (code == 'unsupported') return labels.t('micUnsupported');
  if (message != null && message.isNotEmpty) return message;
  final failed = labels.t('dictationFailed');
  return code != null && code.isNotEmpty && code != 'transcription' && code != 'failed'
      ? '$failed ($code)'
      : failed;
}

/// Turn a recording into text: the host's call to a speech-to-text model. [lang] is the
/// recognizer's language (a hint); [signal] aborts when the person cancels (or the composer goes).
typedef TranscribeAudio =
    Future<String> Function(
      RecordedAudio audio, {
      required String lang,
      required AbortSignal signal,
    });

/// A recognizer for the composer's mic ([ComposerSpeechOptions.createRecognizer]) that RECORDS and
/// then hands the audio to [transcribe] (`createRecordingRecognizer`): tap to start (the microphone
/// is asked for then), tap again to stop - the words arrive once, as one final result, after the
/// model has answered ([SpeechToTextController.finishing] meanwhile). The microphone is let go as
/// soon as the recording stops; the audio is given to [transcribe] and kept nowhere.
///
/// Errors come as the recorder's codes (`not-allowed`, `audio-capture`, `busy`, `unsupported`)
/// and `transcription` with the thrown error's message - say it in the host's words: the composer
/// shows the message as given.
SpeechRecognizerLike Function() createRecordingRecognizer({
  required CreateAudioCapture capture,
  required TranscribeAudio transcribe,
  int? maxMs,
  int Function()? now,
}) =>
    () => _RecordingRecognizer(capture, transcribe, maxMs, now);

class _RecordingRecognizer extends SpeechRecognizerLike {
  _RecordingRecognizer(this._capture, this._transcribe, this._maxMs, this._now);
  final CreateAudioCapture _capture;
  final TranscribeAudio _transcribe;
  final int? _maxMs;
  final int Function()? _now;
  final _controller = AbortController();
  Recording? _recording;
  bool _starting = false;
  bool _stopAsked = false;
  bool _aborted = false;
  bool _ended = false;
  bool _transcribing = false;

  @override
  void start() {
    if (_starting) return;
    _starting = true;
    unawaited(_begin());
  }

  Future<void> _begin() async {
    final Recording rec;
    try {
      rec = await startRecording(capture: _capture, maxMs: _maxMs, now: _now, onLimit: stop);
    } catch (err) {
      if (!_aborted) onerror?.call(SpeechErrorLike(error: micProblemOf(err)));
      return _finish();
    }
    _recording = rec;
    // Stopped (or aborted) while the permission was being asked: nothing is kept.
    if (_aborted) {
      rec.cancel();
      return _finish();
    }
    if (_stopAsked) unawaited(_transcribeNow());
  }

  @override
  void stop() {
    if (_stopAsked || _ended) return;
    _stopAsked = true;
    if (_recording != null) unawaited(_transcribeNow());
  }

  @override
  void abort() {
    if (_ended) return;
    _aborted = true;
    _controller.abort();
    _recording?.cancel();
    if (!_starting || _recording != null) _finish();
  }

  void _finish() {
    if (_ended) return;
    _ended = true;
    onend?.call();
  }

  Future<void> _transcribeNow() async {
    final rec = _recording;
    if (_transcribing || rec == null) return;
    _transcribing = true;
    final RecordedAudio audio;
    try {
      audio = await rec.stop();
    } catch (err) {
      if (!_aborted) onerror?.call(SpeechErrorLike(error: micProblemOf(err)));
      return _finish();
    }
    if (_aborted || audio.bytes.isEmpty) return _finish();
    try {
      final text = (await _transcribe(
        audio,
        lang: lang,
        signal: _controller.signal,
      )).replaceAll(RegExp(r'\s+'), ' ').trim();
      if (!_aborted && text.isNotEmpty) {
        onresult?.call(SpeechResultEventLike(results: [SpeechResultLike(text, isFinal: true)]));
      }
    } catch (err) {
      if (!_aborted) {
        onerror?.call(SpeechErrorLike(error: 'transcription', message: errorMessage(err)));
      }
    }
    _finish();
  }
}
