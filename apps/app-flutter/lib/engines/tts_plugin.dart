// ENGINE ADAPTER (the demo's, not the package's): read aloud with the device's own voices -
// Android's TextToSpeech, Apple's AVSpeechSynthesizer, Windows' speech synthesis - by the plugin
// of this repository, `dudko_agent_flutter_tts` (no voice or binary of its own).
// `dudko_agent_flutter` speaks nothing itself: `createDeviceSpeaker` is given a
// `DeviceSpeechEngine`, and this is one.
//
// A piece at a time: `say` completes when the platform says the piece was read (or cancelled).
// Pause is not in place (Android's engine has none): a pause cuts the piece, and Resume reads it
// again from its start.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show DeviceSpeechEngine, SpeechOutputError, SpeechVoice;
import 'package:dudko_agent_flutter_tts/dudko_agent_flutter_tts.dart';

/// The device's voices as the app offers them. A voice is named `name|language`: the saved choice
/// (`deviceVoice` in the settings) is that name. A voice that sends the text to its maker is not a
/// local service.
List<SpeechVoice> voicesOfDevice(List<DeviceVoice> voices) {
  final out = <SpeechVoice>[];
  final seen = <String>{};
  for (final v in voices) {
    if (v.name.isEmpty) continue;
    final lang = v.locale.replaceAll('_', '-');
    final id = '${v.name}|$lang';
    if (!seen.add(id)) continue;
    out.add(SpeechVoice(id: id, name: v.name, lang: lang, localService: v.network ? false : null));
  }
  return out;
}

class PluginSpeechEngine implements DeviceSpeechEngine {
  PluginSpeechEngine([DeviceTts? tts]) : _tts = tts ?? DeviceTts();
  final DeviceTts _tts;

  @override
  Future<List<SpeechVoice>> voices() async {
    try {
      return voicesOfDevice(await _tts.voices());
    } on DeviceTtsException {
      return const [];
    }
  }

  /// [rate] is not used: the device reads at its own.
  @override
  Future<void> say(
    String text, {
    String? lang,
    SpeechVoice? voice,
    double rate = 1,
    void Function()? onStart,
  }) async {
    try {
      await _tts.speak(
        text,
        voice: voice == null ? null : DeviceVoice(name: voice.name, locale: voice.lang),
        language: lang,
        onStart: onStart,
      );
    } on DeviceTtsException {
      throw const SpeechOutputError('synthesis-failed');
    }
  }

  @override
  void cancel() => unawaited(_tts.stop());

  @override
  bool pause() => false;

  @override
  void resume() {}
}
