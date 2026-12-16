// Reading aloud on this device as the demo uses it (the app's `useDeviceModel` for its
// text-to-speech rows, `synthesizeWithModel` and `byModelLanguage`): each offered voice model's
// files - their state, the ONE download (only with the consent's yes), Stop, Delete (the phoneme
// data another voice model still reads kept) - and its runtime, started on the first piece read;
// an answer cut into pieces of at most 300 characters, each read in the voice chosen, the samples
// written as a WAV the Listen button plays (the same player as a provider's voice). Nothing is
// sent anywhere.

import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortError, AbortSignal;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show ReadAloudState, SpeakText, SpeechAudio, SpeechFailure, SynthesizeSpeech, languageOfText;

import '../app/i18n.dart' show tr;
import '../search/device/catalog.dart';
import '../search/device/download.dart';
import '../search/device/model.dart';
import '../speech/stt_model.dart' show odSttFailed;
import '../speech/wav.dart';
import 'sayers.dart';
import 'tts_catalog.dart';
import 'tts_engine.dart';

/// The app's `voice.readFailed`.
String readFailed(String reason) => tr('voice.readFailed', {'reason': reason});

/// The app's `voice.modelOther`.
String voiceModelOther(String model) => tr('voice.modelOther', {'model': model});

typedef TtsEngineOf =
    TtsEngine Function(
      DeviceTtsModel model,
      ModelFileStore store,
      Future<G2pAssets> Function() assets,
    );

/// One voice model on the device: its files and its runtime.
class DeviceTtsController extends DeviceFilesController {
  DeviceTtsController({
    required this.model,
    required super.store,
    required super.fetch,
    required this.engineOf,
    required this.assets,
    this.others = const [],
  });

  @override
  final DeviceTtsModel model;
  final TtsEngineOf engineOf;

  /// The demo's G2P assets (Kokoro's and Kitten's phonemes).
  final Future<G2pAssets> Function() assets;

  /// The other offered voice models (their phoneme data may be this one's too).
  final List<DeviceModel> others;
  TtsEngine? _engine;

  @override
  Iterable<DeviceModel> get sharesWith => others;

  @override
  void closeEngine() {
    _engine?.close();
    _engine = null;
  }

  /// [text] in [voice] (one of the model's own, else its first) as a WAV: cut into the pieces it
  /// takes (at most 300 characters, 120 in Korean or Japanese), each read in turn in the text's
  /// language ([languageOfText] against [locale]). A file missing or broken reads the state again
  /// (the model then needs a download). Every failure in the app's words.
  Future<SpeechAudio> read(
    String text,
    String voice, {
    String locale = 'en',
    required AbortSignal signal,
  }) async {
    final name = model.voiceOf(voice);
    final language = languageOfText(text, [locale])?.toLowerCase().split(RegExp('[-_]')).first;
    final max = language == 'ko' || language == 'ja' ? sayMaxCharsCjk : sayMaxChars;
    try {
      if (status.phase == 'missing') throw const TtsEngineError('missing');
      final engine = _engine ??= engineOf(model, await theStore(), assets);
      final parts = <Float32List>[];
      var rate = 0;
      for (final piece in textPiecesOf(text, max)) {
        if (signal.aborted) throw signal.reason ?? AbortError();
        final said = await engine.say(piece, name, language: language, signal: signal);
        if (rate != 0 && said.rate != rate) throw const TtsEngineError('failed');
        rate = said.rate;
        parts.add(said.audio);
      }
      return SpeechAudio(encodeWav(parts, rate == 0 ? ttsRate : rate), 'audio/wav');
    } on TtsEngineError catch (e) {
      if (signal.aborted) throw signal.reason ?? AbortError();
      if (e.kind == 'missing') {
        _engine = null;
        lost();
      }
      throw SpeechFailure(readFailed(odSttFailed));
    } catch (e) {
      if (signal.aborted || e is AbortError) rethrow;
      throw SpeechFailure(readFailed(odSttFailed));
    }
  }

  /// What `createAudioSpeaker` calls for [voice], the page's language [locale].
  SynthesizeSpeech synthesize(String voice, {String locale = 'en'}) =>
      (text, {lang, required signal}) => read(text, voice, locale: locale, signal: signal);
}

/// The offered voice models on this device, one controller each.
class DeviceTts {
  DeviceTts(this.controllers);

  DeviceTts.of({
    required Future<ModelFileStore> Function() store,
    required ModelFetch fetch,
    required TtsEngineOf engineOf,
    required Future<G2pAssets> Function() assets,
  }) : controllers = {
         for (final m in deviceTtsModels)
           m.id: DeviceTtsController(
             model: m,
             store: store,
             fetch: fetch,
             engineOf: engineOf,
             assets: assets,
             others: [
               for (final o in deviceTtsModels)
                 if (o.id != m.id) o,
             ],
           ),
       };

  final Map<String, DeviceTtsController> controllers;

  /// The controller of [id], else the first model's.
  DeviceTtsController of(String id) => controllers[id] ?? controllers.values.first;

  void dispose() {
    for (final c in controllers.values) {
      c.dispose();
    }
  }
}

/// Read aloud by language (the app's `byModelLanguage`): a piece in a language [model] speaks by
/// [reader]; any other by [other] (the device's voices) - said through [onOther].
SpeakText byModelLanguage(
  DeviceTtsModel model,
  SpeakText reader,
  SpeakText other,
  String locale,
  void Function() onOther,
) => (text, {lang, required void Function(ReadAloudState) onState}) {
  final language = languageOfText(text, [lang, locale]) ?? locale;
  if (ttsSpeaks(model, language)) return reader(text, lang: lang, onState: onState);
  onOther();
  return other(text, lang: lang, onState: onState);
};
