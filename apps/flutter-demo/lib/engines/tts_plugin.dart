// ENGINE ADAPTER (the demo's, not the package's): read aloud with the device's own voices -
// Android's TextToSpeech, Apple's AVSpeechSynthesizer, Windows' speech synthesis - by the plugin
// `flutter_tts` (MIT; no voice or binary of its own). `dudko_agent_flutter` speaks nothing itself:
// `createDeviceSpeaker` is given a `DeviceSpeechEngine`, and this is one.
//
// A piece at a time: `say` completes when the platform says the piece was read (or cancelled).
// Pause is not in place (Android's engine has none before API 26 and the plugin's differs by
// platform): a pause cuts the piece, and Resume reads it again from its start.
//
// NOT VERIFIED ON A DEVICE: written against the plugin's API and tested with a fake platform
// (`test/voice_engines_test.dart`); no device has read with it yet.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show DeviceSpeechEngine, SpeechOutputError, SpeechVoice;
import 'package:flutter_tts/flutter_tts.dart';

/// The platform's voices as the plugin lists them: maps with `name` and `locale` (Android adds
/// `network_required`, "1" for a voice that sends the text to its maker).
List<SpeechVoice> voicesOfPlugin(Object? raw) {
  if (raw is! List) return const [];
  final out = <SpeechVoice>[];
  final seen = <String>{};
  for (final v in raw) {
    if (v is! Map) continue;
    final name = v['name'];
    final locale = v['locale'];
    if (name is! String || name.isEmpty || locale is! String) continue;
    final lang = locale.replaceAll('_', '-');
    final id = '$name|$lang';
    if (!seen.add(id)) continue;
    final network = '${v['network_required'] ?? ''}';
    out.add(
      SpeechVoice(
        id: id,
        name: name,
        lang: lang,
        localService: network == '1' || network == 'true' ? false : null,
      ),
    );
  }
  return out;
}

class FlutterTtsEngine implements DeviceSpeechEngine {
  FlutterTtsEngine([FlutterTts? tts]) : _tts = tts ?? FlutterTts();
  final FlutterTts _tts;
  bool _ready = false;
  Completer<void>? _piece;
  void Function()? _onStart;

  void _finish([Object? error]) {
    final piece = _piece;
    _piece = null;
    _onStart = null;
    if (piece == null || piece.isCompleted) return;
    if (error == null) {
      piece.complete();
    } else {
      piece.completeError(error);
    }
  }

  Future<void> _init() async {
    if (_ready) return;
    _ready = true;
    _tts
      ..setStartHandler(() => _onStart?.call())
      ..setCompletionHandler(_finish)
      ..setCancelHandler(_finish)
      ..setErrorHandler((_) => _finish(const SpeechOutputError('synthesis-failed')));
    // `say` waits on the handlers, not on `speak`'s answer.
    await _tts.awaitSpeakCompletion(false);
  }

  @override
  Future<List<SpeechVoice>> voices() async {
    try {
      await _init();
      return voicesOfPlugin(await _tts.getVoices);
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<void> say(
    String text, {
    String? lang,
    SpeechVoice? voice,
    double rate = 1,
    void Function()? onStart,
  }) async {
    await _init();
    _finish();
    if (voice != null) {
      await _tts.setVoice({'name': voice.name, 'locale': voice.lang});
    } else if (lang != null) {
      await _tts.setLanguage(lang);
    }
    final piece = _piece = Completer<void>();
    _onStart = onStart;
    final answer = await _tts.speak(text);
    // 1 is "queued" on every platform the plugin has; anything else never starts.
    if (answer != 1 && identical(_piece, piece)) {
      _finish(const SpeechOutputError('synthesis-failed'));
    }
    return piece.future;
  }

  @override
  void cancel() {
    _finish();
    unawaited(_tts.stop().catchError((_) {}));
  }

  @override
  bool pause() => false;

  @override
  void resume() {}
}
