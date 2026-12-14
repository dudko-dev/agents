// Dictation: a port of agent-web-ui's `voice/recognizer.ts` (the recognizer a front end drives)
// and of the React package's `useSpeechToText` as a controller. The recognizer is a SEAM
// ([SpeechRecognizerLike], the slice of the Web Speech API the web drives): on Flutter web the
// browser's own `SpeechRecognition` is behind it by default ([browserRecognizer]); on a device
// there is none in this package - a host gives its own (`createRecognizer`: the platform's speech
// recognition through a plugin, an on-device Whisper), so a chat without dictation never asks for
// the microphone and links no speech code.

import 'package:flutter/foundation.dart';

import '../l10n/labels.dart';
import 'browser_recognizer.dart';
import 'speech_types.dart';

export 'browser_recognizer.dart' show browserRecognizer;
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
