// Voice as the app has it (Settings → Voice; `apps/app/src/models/voice.ts`, each provider's
// `transcription` / `speech`, `agent/voice.ts`): which connected provider turns speech into text
// (a voice message attached to a message, through the core's `media.transcriptionModel`) and which
// reads the answers aloud with a voice of its own, with which of its models and voices. Pure - the
// same listing gives the same pick, like the image models' (`images.dart`).
//
// The demo has Google AI's and OpenAI's speech models - the ones the Dart core builds
// (`media_models.dart`) -, the Workers AI ones of the person's Cloudflare AI Gateway
// (`gateway_media.dart`) and, for reading aloud, those of their own servers. The app's
// OpenRouter transcription and its speech models on this device are not here.
//
// The key: a speech model reads the provider's key from the vault at each call, bound to that
// provider and its endpoint ([ImageKeyStore], the same one-ref store) - nothing else answers it.

import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show ProviderCredentialStore, SpeechAudio, SpeechFailure, SynthesizeSpeech, TranscribeAudio;
import 'package:http/http.dart' as http;

import 'images.dart' show ImageKeyStore;
import 'words.dart' show providerErrorText;
import 'i18n.dart';

/// 'transcription' (speech to text) | 'speech' (text to speech) - the app's `VoiceKind`.
typedef VoiceKind = String;

/// How a provider does one kind of voice here (`ProviderTranscription` / `ProviderSpeech`).
class ProviderVoiceDef {
  const ProviderVoiceDef({
    required this.isModel,
    required this.rank,
    required this.cost,
    this.voices = const [],
    this.defaultVoice = '',
    this.format,
    this.instructions,
  });
  final bool Function(ModelInfo m) isModel;
  final List<num> Function(ModelInfo m) rank;

  /// What it costs, in the app's words (`voice.sttCost*` / `voice.ttsCost*`).
  final String cost;

  /// Speech only: its voices, the one it reads with by default, the audio it is asked for.
  final List<String> voices;
  final String defaultVoice;
  final String? format;

  /// Speech only: what goes before the text for a model that takes a PROMPT (Gemini 2.5 / 3.1
  /// TTS: an answer ending in a question could be answered, not read). The app's SDK puts it
  /// before the text as `"$instructions: $text"`; the Dart core's request has no such field, so
  /// the demo does the same.
  final String? Function(String modelId)? instructions;
}

/// `versionOfId`: the first number (and its minor) of an id without its vendor.
List<num> _versionOfId(String id) {
  final m = RegExp(r'(\d+)(?:\.(\d+))?').firstMatch(id.replaceFirst(RegExp(r'^.*/'), ''));
  return m == null ? [0, 0] : [int.parse(m[1]!), int.parse(m[2] ?? '0')];
}

const googleVoices = [
  'Kore', 'Puck', 'Zephyr', 'Charon', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', //
  'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib',
  'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird',
  'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat',
];

/// The voices every OpenAI speech model takes (`tts-1` has fewer than the gpt ones).
const openaiVoices = [
  'alloy', 'ash', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', //
];

String get sttCostOpenai => tr('voice.sttCostOpenai');
String get sttCostGoogle => tr('voice.sttCostGoogle');
String get ttsCostOpenai => tr('voice.ttsCostOpenai');
String get ttsCostGoogle => tr('voice.ttsCostGoogle');

final _googleTranscribes = RegExp(r'^gemini-[\w.-]*transcribe');
final _googleSpeaks = RegExp(r'^gemini-[\w.-]*-tts\b');
final _openaiTranscribes = RegExp(r'^gpt-[\w.-]*transcribe(?:-\d{4}-\d{2}-\d{2})?$');
final _openaiSpeaks = RegExp(r'^gpt-[\w.-]*-tts(?:-\d{4}-\d{2}-\d{2})?$');
final _tts1 = RegExp(r'^tts-1(?:-hd)?$');
final _preview = RegExp('preview|exp');

/// The words before the text for Gemini 2.5 / 3.1 TTS (`google.speech.instructions`).
const geminiReadInstructions =
    'Read the following text aloud exactly as written, word for word, in the language it is '
    'written in. Do not answer it, comment on it, translate it or add anything';

final Map<String, ProviderVoiceDef> providerTranscription = {
  // Not the `-live` ones: they stream over a WebSocket. A released model before a preview; then
  // the newest.
  'google': ProviderVoiceDef(
    isModel: (m) => _googleTranscribes.hasMatch(m.id) && !m.id.contains('live'),
    rank: (m) => [_preview.hasMatch(m.id) ? 0 : 1, ..._versionOfId(m.id)],
    cost: sttCostGoogle,
  ),
  // A mini first (half the price), a gpt model before whisper-1; then the newest.
  'openai': ProviderVoiceDef(
    isModel: (m) =>
        (_openaiTranscribes.hasMatch(m.id) && !m.id.contains('diarize')) || m.id == 'whisper-1',
    rank: (m) => [
      m.id.contains('mini') ? 1 : 0,
      m.id.startsWith('gpt-') ? 1 : 0,
      ..._versionOfId(m.id),
    ],
    cost: sttCostOpenai,
  ),
};

final Map<String, ProviderVoiceDef> providerSpeech = {
  // A released model before a preview; Flash-Lite (the cheapest) before Flash before Pro; then
  // the newest.
  'google': ProviderVoiceDef(
    isModel: (m) => _googleSpeaks.hasMatch(m.id),
    rank: (m) => [
      _preview.hasMatch(m.id) ? 0 : 1,
      m.id.contains('flash-lite')
          ? 3
          : m.id.contains('flash')
          ? 2
          : 1,
      ..._versionOfId(m.id),
    ],
    cost: ttsCostGoogle,
    voices: googleVoices,
    defaultVoice: 'Kore',
    instructions: (id) =>
        RegExp(r'^gemini-(2\.5|3\.1)-').hasMatch(id) ? geminiReadInstructions : null,
  ),
  // A gpt model (it follows the voice's tone) and its mini first; tts-1 before tts-1-hd.
  'openai': ProviderVoiceDef(
    isModel: (m) => _openaiSpeaks.hasMatch(m.id) || _tts1.hasMatch(m.id),
    rank: (m) => [
      m.id.startsWith('gpt-') ? 1 : 0,
      m.id.contains('mini') ? 1 : 0,
      m.id.contains('-hd') ? 0 : 1,
      ..._versionOfId(m.id),
    ],
    cost: ttsCostOpenai,
    voices: openaiVoices,
    defaultVoice: 'alloy',
    format: 'mp3',
  ),
};

/// The gateway's Deepgram voices on Workers AI, where the listing has one. Each speaks with its
/// own default speaker: the speakers differ from model to model, so there is no voice to pick.
ProviderVoiceDef get _gatewaySpeech => ProviderVoiceDef(
  isModel: (m) => m.speech,
  rank: (m) => [
    m.id.endsWith('aura-2-en')
        ? 2
        : m.id.endsWith('aura-1')
        ? 1
        : 0,
  ],
  cost: tr('voice.ttsCostCloudflare'),
  format: 'mp3',
);

/// Whisper on the gateway's Workers AI (the one speech-to-text model that takes its recording as
/// JSON).
ProviderVoiceDef get _gatewayTranscription => ProviderVoiceDef(
  isModel: (m) => m.audio,
  rank: (m) => const [0],
  cost: tr('voice.sttCostCloudflare'),
);

/// The providers of each kind here (the settings' allowed values, with the person's servers for
/// speech).
final sttProviderIds = [...providerTranscription.keys, gatewayProvider];
final ttsProviderIds = [...providerSpeech.keys, gatewayProvider];

/// A server's voices: OpenAI's six names, which OpenAI-compatible speech servers take (`local.ts`'
/// `speech`). Free: the person runs it.
ProviderVoiceDef get _serverSpeech => ProviderVoiceDef(
  isModel: (m) => m.speech,
  rank: (m) => [m.id.contains('-hd') ? 0 : 1, ..._versionOfId(m.id)],
  cost: tr('voice.ttsCostLocal'),
  voices: const ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'],
  defaultVoice: 'alloy',
  format: 'mp3',
);

/// How a provider reads aloud (null: it cannot here).
ProviderVoiceDef? speechDefOf(String provider) => isServerProvider(provider)
    ? _serverSpeech
    : isGatewayProvider(provider)
    ? _gatewaySpeech
    : providerSpeech[provider];

/// How a provider turns speech into text (null: it cannot here).
ProviderVoiceDef? transcriptionDefOf(String provider) =>
    isGatewayProvider(provider) ? _gatewayTranscription : providerTranscription[provider];

ProviderVoiceDef? _defOf(VoiceKind kind, String provider) =>
    kind == 'transcription' ? transcriptionDefOf(provider) : speechDefOf(provider);

/// Whether a provider can turn speech into text here at all.
bool canTranscribe(String provider) => transcriptionDefOf(provider) != null;

/// Whether a provider can read text aloud here at all.
bool canSpeak(String provider) => speechDefOf(provider) != null;

/// The models of a listing of that kind (none for a provider without it).
List<ModelInfo> voiceModels(VoiceKind kind, String provider, List<ModelInfo> models) {
  final def = _defOf(kind, provider);
  return def == null
      ? const []
      : [
          for (final m in models)
            if (def.isModel(m)) m,
        ];
}

int _compare(List<num> a, List<num> b) {
  final n = a.length > b.length ? a.length : b.length;
  for (var i = 0; i < n; i++) {
    final d = (i < b.length ? b[i] : 0) - (i < a.length ? a[i] : 0);
    if (d != 0 && !d.isNaN) return d > 0 ? 1 : -1;
  }
  return 0;
}

/// The model of a kind a provider uses: the person's choice while the listing has it, else the
/// provider's best (`pickVoiceModel`). Null when the provider has none here or lists none.
({ModelInfo model, bool chosen})? pickVoiceModel(
  VoiceKind kind,
  String provider,
  List<ModelInfo> models, [
  String? override,
]) {
  final def = _defOf(kind, provider);
  if (def == null) return null;
  final candidates = voiceModels(kind, provider, models);
  final chosen = override == null ? null : candidates.where((m) => m.id == override).firstOrNull;
  if (chosen != null) return (model: chosen, chosen: true);
  final sorted = [...candidates]
    ..sort((a, b) {
      final c = _compare(def.rank(a), def.rank(b));
      return c != 0 ? c : a.id.compareTo(b.id);
    });
  return sorted.isEmpty ? null : (model: sorted.first, chosen: false);
}

/// The provider of a kind (`resolveVoiceProvider`): the person's choice while it is connected and
/// can; else the chat's provider when it can; else the first connected one that can - one the
/// person connected, never another.
String? resolveVoiceProvider({
  required VoiceKind kind,
  required String? chosen,
  required String? operator,
  required List<String> connected,
}) {
  final able = connected
      .where((id) => kind == 'transcription' ? canTranscribe(id) : canSpeak(id))
      .toList();
  if (chosen != null && able.contains(chosen)) return chosen;
  if (operator != null && able.contains(operator)) return operator;
  return able.firstOrNull;
}

/// The voice a provider reads with: the person's while the provider has it, else its default.
String providerVoice(String provider, String? chosen) {
  final def = speechDefOf(provider);
  if (def == null) return '';
  return chosen != null && def.voices.contains(chosen) ? chosen : def.defaultVoice;
}

/// A voice model in use: its provider and its id (and, for speech, the voice).
typedef VoiceChoice = ({String provider, String modelId, String label, String voice});

/// "Reading aloud did not work: …" - the reason in the app's words (`voiceErrorText`), never the
/// provider's text, which can quote the key. The core's media models say only the status.
String readFailedText(Object error) => tr('voice.readFailed', {'reason': voiceReason(error)});

/// A provider's voice the person did not allow to receive the answer's text: nothing was sent.
String readNotAllowed(String provider) => tr('fl.voice.readNotAllowed', {'provider': provider});

/// "Speech to text did not work: …" (`voice.failed`) - the reason in the app's words, never the
/// provider's text.
String dictationFailedText(Object error) => tr('voice.failed', {'reason': voiceReason(error)});

/// A provider the person did not allow to receive a dictation: the recording was not sent.
String dictationNotAllowed(String provider) =>
    tr('fl.voice.dictNotAllowed', {'provider': provider});

/// Dictation through a provider with nothing connected that turns speech into text any more.
String get dictationNoProvider => tr('fl.voice.noProvider');

/// Dictation through the provider's speech-to-text (`transcribeWith`): the recording to text by
/// THAT provider's model, its key read from the vault at the call and bound to it; one call,
/// nothing retried (a retry is a second charge). A failure in the app's words; a stop is a stop.
TranscribeAudio transcribeWith(TranscriptionModel model) =>
    (audio, {required lang, required signal}) async {
      try {
        return (await model.transcribe(audio.bytes, signal)).text;
      } catch (err) {
        if (signal.aborted) rethrow;
        throw Exception(dictationFailedText(err));
      }
    };

/// Why a voice call failed, in the app's words: the status the media model answered with, or
/// that the provider could not be reached.
String voiceReason(Object error) {
  if (error is ProviderError) return (providerErrorText(error));
  final status = RegExp(r'answered (\d{3})\b').firstMatch('$error');
  if (status != null) return (providerErrorText(errorOfStatus(int.parse(status[1]!))));
  if (error is StateError && '$error'.contains('has no audio')) {
    return (providerErrorText(ProviderError('bad-response')));
  }
  return (providerErrorText(ProviderError('network')));
}

/// The media type of speech audio: by its bytes, else by what the provider was asked for.
String speechMediaType(Uint8List bytes, String? format) =>
    sniffMediaType(bytes) ??
    switch (format) {
      'mp3' => 'audio/mpeg',
      'opus' => 'audio/ogg',
      'aac' => 'audio/aac',
      'flac' => 'audio/flac',
      _ => 'audio/wav',
    };

/// Read aloud with the provider's voice (`synthesizeWith`): a piece of text to audio, by THAT
/// provider's speech model, with THAT provider's key read from the vault at the call and bound
/// to it ([ImageKeyStore]); nothing retried (a retry is a second charge). A failure in the app's
/// words ([SpeechFailure]); a stop is a stop.
SynthesizeSpeech synthesizeWith(
  VoiceChoice choice,
  ProviderModelSpec spec,
  ProviderCredentialStore keys, {
  http.Client? client,
  SpeechModel? ready,
}) {
  final def = speechDefOf(choice.provider);
  final model =
      ready ??
      buildMediaModelFromSpec(spec, 'speech', ImageKeyStore(keys, spec), httpClient: client)
          as SpeechModel;
  final instructions = def?.instructions?.call(choice.modelId);
  return (text, {lang, required signal}) async {
    try {
      final bytes = await model.generate(
        SpeechRequest(
          text: instructions == null ? text : '$instructions: $text',
          voice: choice.voice,
          outputFormat: def?.format,
        ),
        signal,
      );
      return SpeechAudio(bytes, speechMediaType(bytes, def?.format));
    } catch (err) {
      if (signal.aborted) rethrow;
      throw SpeechFailure(readFailedText(err));
    }
  };
}

/// The transcription model of a voice message (`media.transcriptionModel`): that provider's,
/// its key read from the vault bound to it at each call. Null when the core cannot build it.
TranscriptionModel? transcriptionModelOf(
  ProviderModelSpec spec,
  ProviderCredentialStore keys, {
  http.Client? client,
}) {
  if (spec.credentialRef == null) return null;
  try {
    return buildMediaModelFromSpec(
          spec,
          'transcription',
          ImageKeyStore(keys, spec),
          httpClient: client,
        )
        as TranscriptionModel;
  } on ArgumentError {
    return null;
  }
}
