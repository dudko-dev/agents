// ENGINE ADAPTER (the demo's, not the package's): dictation through the platform's own speech
// recognition - Android's SpeechRecognizer, Apple's Speech framework, Windows' - by the plugin
// `speech_to_text` (BSD-3-Clause; no model or binary of its own). `dudko_agent_flutter` depends on
// no speech plugin: a host gives the composer a `SpeechRecognizerLike`, and this is one.
//
// What a platform needs for it is in this app's README ("Dictation"): the microphone and speech
// recognition usage strings, Android's RECORD_AUDIO. Nothing is asked of the person until the
// microphone button is tapped: the plugin is initialised in `start()`, never before.
//
// NOT VERIFIED ON A DEVICE: written against the plugin's API and tested against a scripted
// platform (`test/speech_plugin_test.dart`); no real microphone has been behind it yet.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:speech_to_text/speech_recognition_error.dart';
import 'package:speech_to_text/speech_to_text.dart';

/// The recognizer for this platform, or null where the composer's own default is right: the web
/// (the package uses the browser's `SpeechRecognition`) and Linux (the plugin has nothing there).
SpeechRecognizerLike Function()? pluginRecognizerFactory({bool? web, TargetPlatform? platform}) {
  if (web ?? kIsWeb) return null;
  return switch (platform ?? defaultTargetPlatform) {
    TargetPlatform.android ||
    TargetPlatform.iOS ||
    TargetPlatform.macOS ||
    TargetPlatform.windows => PluginSpeechRecognizer.new,
    _ => null,
  };
}

/// The plugin's error names in the Web Speech API's, which the chat's labels know.
String speechErrorCode(String pluginError) => switch (pluginError) {
  'error_permission' ||
  'error_speech_recognizer_request_not_authorized' ||
  'error_speech_recognizer_disabled' => 'not-allowed',
  'error_audio' || 'error_audio_error' => 'audio-capture',
  'error_no_match' || 'error_speech_timeout' => 'no-speech',
  'error_busy' || 'error_speech_recognizer_already_active' => 'busy',
  'error_network' || 'error_network_timeout' => 'network',
  final other => other,
};

/// One dictation of the platform's recognizer as the Web Speech API's shape. The platform ends a
/// dictation by itself after a pause (`continuous` is the browser's, not the phone's): the
/// button goes back to idle then, and a tap starts the next one.
class PluginSpeechRecognizer extends SpeechRecognizerLike {
  PluginSpeechRecognizer([SpeechToText? plugin]) : _stt = plugin ?? SpeechToText();

  /// How long a stopped dictation may take to hand over its last words.
  static const stopGrace = Duration(seconds: 5);

  final SpeechToText _stt;
  bool _ended = false;
  bool _started = false;

  void _end() {
    if (_ended) return;
    _ended = true;
    onend?.call();
  }

  void _fail(String code, [String? message]) {
    if (_ended) return;
    onerror?.call(SpeechErrorLike(error: code, message: message));
  }

  @override
  void start() {
    if (_started) return;
    _started = true;
    unawaited(_run());
  }

  Future<void> _run() async {
    try {
      // The plugin keeps ONE set of listeners: each dictation sets its own.
      _stt.errorListener = _onError;
      _stt.statusListener = _onStatus;
      // The first call asks the person for the microphone (and speech recognition on Apple).
      final ok = await _stt.initialize(onError: _onError, onStatus: _onStatus);
      if (_ended) return;
      if (!ok) {
        _fail(await _stt.hasPermission ? 'unsupported' : 'not-allowed');
        _end();
        return;
      }
      await _stt.listen(
        onResult: (r) {
          if (_ended || r.recognizedWords.isEmpty) return;
          onresult?.call(
            SpeechResultEventLike(
              results: [SpeechResultLike(r.recognizedWords, isFinal: r.finalResult)],
            ),
          );
        },
        listenOptions: SpeechListenOptions(
          partialResults: interimResults,
          listenMode: ListenMode.dictation,
          cancelOnError: true,
          localeId: lang.isEmpty ? null : lang.replaceAll('-', '_'),
        ),
      );
    } catch (err) {
      _fail('failed', '$err');
      _end();
    }
  }

  void _onError(SpeechRecognitionError err) {
    _fail(speechErrorCode(err.errorMsg));
    if (err.permanent) _end();
  }

  void _onStatus(String status) {
    if (status == SpeechToText.doneStatus) _end();
  }

  @override
  void stop() {
    if (_ended) return;
    // The plugin sends the last words, then "done"; a platform that never says it is not
    // waited for longer than this.
    Timer(stopGrace, _end);
    unawaited(_stt.stop().catchError((Object _) => _end()));
  }

  /// The microphone is let go and what was heard dropped.
  @override
  void abort() {
    if (_ended) return;
    _end();
    unawaited(_stt.cancel().catchError((Object _) {}));
  }
}
