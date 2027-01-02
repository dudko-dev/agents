// Voice as the app has it (Settings → Voice; `apps/app/src/models/voice.ts`, each provider's
// `transcription` / `speech`, `agent/voice.ts`): which connected provider turns speech into text
// (audio attached to a message, through the core's `media.transcriptionModel`) and which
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
//
// A provider retires voice models. Only what the key's list has is used, a call refused for its
// MODEL moves to the next listed one ([isVoiceModelRefused]), and with none another voice reads
// ([VoiceModelRefused], [withVoiceFallback]).

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show
        FadingSound,
        ProviderCredentialStore,
        ReadAloudState,
        SpeakText,
        SpeechAudio,
        SpeechFailure,
        SpeechPlayback,
        SynthesizeSpeech,
        TranscribeAudio;
import 'package:http/http.dart' as http;

import 'images.dart' show ImageKeyStore;
import 'search.dart' show FailedCall, isModelUnavailable;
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
final _openaiTranscribeFirst = RegExp(r'^gpt-transcribe(?:-\d{4}-\d{2}-\d{2})?$');
final _openaiNotAFile = RegExp('diarize|live|realtime');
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
  // `gpt-transcribe` first; then a mini (the cheapest), a gpt model before whisper-1, the newest.
  // Not a diarizing one (speaker turns), nor a live or realtime one (a streaming session, which
  // the file endpoint does not serve).
  'openai': ProviderVoiceDef(
    isModel: (m) =>
        (_openaiTranscribes.hasMatch(m.id) && !_openaiNotAFile.hasMatch(m.id)) ||
        m.id == 'whisper-1',
    rank: (m) => _openaiTranscribeFirst.hasMatch(m.id)
        ? const [1]
        : [
            0,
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

/// An endpoint the person chose (`isOwnEndpoint`): one of their servers, or their gateway.
bool _isOwnEndpoint(String provider) => isServerProvider(provider) || isGatewayProvider(provider);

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

/// Whether a provider can turn speech into text here: a list that was read ([listed]) has a
/// model for it.
bool canTranscribe(String provider, [List<ModelInfo>? listed]) =>
    transcriptionDefOf(provider) != null &&
    (listed == null || voiceModels('transcription', provider, listed).isNotEmpty);

/// Whether a provider can read text aloud here: a list that was read ([listed]) has a speech
/// model.
bool canSpeak(String provider, [List<ModelInfo>? listed]) =>
    speechDefOf(provider) != null &&
    (listed == null || voiceModels('speech', provider, listed).isNotEmpty);

/// The provider the person chose to read by when its list, read, has no speech model for them:
/// another voice reads, and the person is told. Not one of their own servers, nor their gateway.
String? voicelessProvider(
  String? chosen,
  List<String> connected,
  List<ModelInfo>? Function(String provider) listed,
) {
  if (chosen == null || _isOwnEndpoint(chosen) || !connected.contains(chosen)) return null;
  if (speechDefOf(chosen) == null) return null;
  final models = listed(chosen);
  return models != null && !canSpeak(chosen, models) ? chosen : null;
}

/// The models of a listing of that kind that are not gone (none for a provider without it).
List<ModelInfo> voiceModels(VoiceKind kind, String provider, List<ModelInfo> models) {
  final def = _defOf(kind, provider);
  return def == null
      ? const []
      : [
          for (final m in models)
            if (!m.gone && def.isModel(m)) m,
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

/// The models of a kind a provider lists, the app's best first (`rank`).
List<ModelInfo> rankedVoiceModels(VoiceKind kind, String provider, List<ModelInfo> models) {
  final def = _defOf(kind, provider);
  if (def == null) return const [];
  return [...voiceModels(kind, provider, models)]..sort((a, b) {
    final c = _compare(def.rank(a), def.rank(b));
    return c != 0 ? c : a.id.compareTo(b.id);
  });
}

/// The model of a kind a provider uses: the person's choice while the listing has it, else the
/// provider's best (`pickVoiceModel`). Null when the provider has none here or lists none.
({ModelInfo model, bool chosen})? pickVoiceModel(
  VoiceKind kind,
  String provider,
  List<ModelInfo> models, [
  String? override,
]) {
  final ranked = rankedVoiceModels(kind, provider, models);
  final chosen = override == null ? null : ranked.where((m) => m.id == override).firstOrNull;
  if (chosen != null) return (model: chosen, chosen: true);
  return ranked.isEmpty ? null : (model: ranked.first, chosen: false);
}

/// The provider of a kind (`resolveVoiceProvider`): the person's choice while it is connected and
/// can; else the chat's provider when it can; else the first connected one that can - one the
/// person connected, never another. [listed]: a provider whose list has no model of the kind
/// cannot.
String? resolveVoiceProvider({
  required VoiceKind kind,
  required String? chosen,
  required String? operator,
  required List<String> connected,
  List<ModelInfo>? Function(String provider)? listed,
}) {
  final able = connected
      .where(
        (id) => kind == 'transcription'
            ? canTranscribe(id, listed?.call(id))
            : canSpeak(id, listed?.call(id)),
      )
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
/// [told]: a voice mode's transcription, which the model is told the chat's language of and, where
/// it takes one, [context] - what was heard before.
TranscribeAudio transcribeWith(
  TranscriptionModel model, {
  bool told = false,
  String? Function()? context,
}) => (audio, {required lang, required signal}) async {
  try {
    if (told && model is HintedTranscriptionModel) {
      return (await model.transcribeHinted(
        audio.bytes,
        signal,
        language: lang,
        prompt: context?.call(),
      )).text;
    }
    return (await model.transcribe(audio.bytes, signal)).text;
  } catch (err) {
    if (signal.aborted) rethrow;
    throw Exception(dictationFailedText(err));
  }
};

/// How much of what was heard before a transcription is told of ([withContext]).
const _contextPhrases = 3;
const _contextChars = 300;

/// A transcription that is told the last phrases it heard in this conversation, for a model that
/// takes them as context. Nothing else of the chat goes with the sound: these words went to the
/// same service already, as sound.
TranscribeAudio withContext(TranscribeAudio Function(String? Function() context) make) {
  final heard = <String>[];
  String? context() {
    if (heard.isEmpty) return null;
    final text = heard.join(' ');
    return text.length > _contextChars ? text.substring(text.length - _contextChars) : text;
  }

  final call = make(context);
  return (audio, {required lang, required signal}) async {
    final before = context();
    final text = await call(audio, lang: lang, signal: signal);
    // The whole of what it was told, back again: the model read its context, not the sound.
    if (heard.length > 1 && text.trim() == before) return '';
    if (text.trim().isNotEmpty) {
      heard.add(text.trim());
      if (heard.length > _contextPhrases) heard.removeRange(0, heard.length - _contextPhrases);
    }
    return text;
  };
}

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

/// Whether a speech or speech-to-text call was refused because of its MODEL - retired, unknown,
/// or not this key's (`isVoiceModelRefused`): another listed model, or another voice, can take
/// it. Never a wrong key, a rate limit or an overload; nothing is billed for such an answer.
bool isVoiceModelRefused(String provider, FailedCall call) {
  if (isModelUnavailable(provider, call)) return true;
  if (!const [400, 404, 410].contains(call.status)) return false;
  final body = call.body;
  final error = body is Map ? body['error'] : null;
  if (error is! Map) return false;
  return _retiredCode.hasMatch('${error['code'] ?? ''}') || error['param'] == 'model';
}

/// A code that says the model itself is not served any more.
final _retiredCode = RegExp(r'^model_(?:not_found|deprecated|decommissioned|retired)$');

/// What a voice call asks of the providers' lists (`VoiceModels` of the app): the provider's
/// models of a kind, the app's best first, and what it refused - not picked again.
typedef VoiceModels = ({
  List<String> Function(VoiceKind kind, String provider) others,
  void Function(String provider, Set<String> ids) refused,
});

/// A voice model the provider refused, with no other of its list to take the call: [cause] as
/// the core said it.
class _NoModel implements Exception {
  const _NoModel(this.cause);
  final Object cause;
  @override
  String toString() => '$cause';
}

/// The client of one media call: the answer it was refused with is kept (the core's error says
/// only the status).
class _Answer extends http.BaseClient {
  _Answer(this._inner);
  final http.Client _inner;
  FailedCall? failed;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final res = await _inner.send(request);
    if (res.statusCode < 400) return res;
    final bytes = await res.stream.toBytes();
    Object? body;
    try {
      body = jsonDecode(utf8.decode(bytes, allowMalformed: true));
    } on FormatException {
      body = null;
    }
    failed = (status: res.statusCode, body: body);
    return http.StreamedResponse(
      Stream.value(bytes),
      res.statusCode,
      contentLength: bytes.length,
      request: res.request,
      headers: {...res.headers}..remove('content-length'),
    );
  }
}

/// A call with the chosen model and, when the provider refuses that model, with the next of its
/// list (`nextModel` of the app). The model that answered is kept for the calls after (a
/// reading's later pieces); what was refused is told when the call is over. One of the person's
/// own servers, or their gateway, is asked for the chosen model only, and what it says of a
/// refusal is shown.
class _NextModel {
  _NextModel(this.kind, this.provider, this._current, this.models, http.Client? client)
    : _client = client ?? http.Client();
  final VoiceKind kind;
  final String provider;
  final VoiceModels? models;
  final http.Client _client;
  final _refused = <String>{};
  String _current;

  Future<T> call<T>(Future<T> Function(String modelId, http.Client client) run) async {
    final found = <String>{};
    try {
      while (true) {
        final asked = _current;
        final answer = _Answer(_client);
        try {
          return await run(asked, answer);
        } catch (err) {
          final failed = answer.failed;
          if (_isOwnEndpoint(provider) ||
              failed == null ||
              !isVoiceModelRefused(provider, failed)) {
            rethrow;
          }
          if (_refused.add(asked)) found.add(asked);
          final other = models
              ?.others(kind, provider)
              .where((id) => !_refused.contains(id))
              .firstOrNull;
          if (other == null) throw _NoModel(err);
          _current = other;
        }
      }
    } finally {
      if (found.isNotEmpty) models?.refused(provider, found);
    }
  }
}

/// Reading aloud failed because the provider refused the speech model and no other of its list
/// took the text: the device's voice reads ([withVoiceFallback]).
class VoiceModelRefused extends SpeechFailure {
  const VoiceModelRefused(super.message);
}

ProviderModelSpec _specOfModel(ProviderModelSpec spec, String model) => model == spec.model
    ? spec
    : ProviderModelSpec(
        providerType: spec.providerType,
        model: model,
        baseURL: spec.baseURL,
        credentialRef: spec.credentialRef,
        headers: spec.headers,
      );

/// Read aloud with the provider's voice (`synthesizeWith`): a piece of text to audio, by THAT
/// provider's speech model, with THAT provider's key read from the vault at the call and bound
/// to it ([ImageKeyStore]); nothing retried (a retry is a second charge) - but a refused MODEL
/// hands the piece to the next of the list. A failure in the app's words ([SpeechFailure]); a
/// stop is a stop. [build]: the model of an id, for a provider the core has no spec of (the
/// gateway), on the client given. [format]: the audio asked for instead of the provider's usual.
SynthesizeSpeech synthesizeWith(
  VoiceChoice choice,
  ProviderModelSpec spec,
  ProviderCredentialStore keys, {
  http.Client? client,
  SpeechModel? Function(String modelId, http.Client client)? build,
  VoiceModels? models,
  String? format,
}) {
  final def = speechDefOf(choice.provider);
  final asked = format ?? def?.format;
  final next = _NextModel('speech', choice.provider, choice.modelId, models, client);
  return (text, {lang, required signal}) async {
    try {
      final bytes = await next.call((id, client) async {
        final model =
            build?.call(id, client) ??
            buildMediaModelFromSpec(
                  _specOfModel(spec, id),
                  'speech',
                  ImageKeyStore(keys, spec),
                  httpClient: client,
                )
                as SpeechModel;
        final instructions = def?.instructions?.call(id);
        return model.generate(
          SpeechRequest(
            text: instructions == null ? text : '$instructions: $text',
            voice: choice.voice,
            outputFormat: asked,
          ),
          signal,
        );
      });
      return SpeechAudio(bytes, speechMediaType(bytes, asked));
    } catch (err) {
      if (signal.aborted) rethrow;
      if (err is _NoModel) throw VoiceModelRefused(readFailedText(err));
      throw SpeechFailure(readFailedText(err));
    }
  };
}

/// The transcription model of attached audio (`media.transcriptionModel`): that provider's,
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

/// The speech-to-text model (dictation, attached audio) that moves to the next listed model when
/// the provider refuses it (`servedTranscriptionModel`); it names the model chosen. Null when
/// [build] has none for it.
TranscriptionModel? servedTranscriptionModel(
  String provider,
  String modelId,
  TranscriptionModel? Function(String modelId, http.Client client) build, {
  http.Client? client,
  VoiceModels? models,
}) {
  final inner = client ?? http.Client();
  final first = build(modelId, inner);
  return first == null
      ? null
      : _ServedTranscription(
          first,
          build,
          _NextModel('transcription', provider, modelId, models, inner),
        );
}

class _ServedTranscription implements HintedTranscriptionModel {
  _ServedTranscription(this._first, this._build, this._next);
  final TranscriptionModel _first;
  final TranscriptionModel? Function(String modelId, http.Client client) _build;
  final _NextModel _next;

  @override
  String get provider => _first.provider;
  @override
  String get modelId => _first.modelId;
  @override
  Future<Transcription> transcribe(Uint8List audio, AbortSignal signal) =>
      _next.call((id, client) => _build(id, client)!.transcribe(audio, signal));

  @override
  Future<Transcription> transcribeHinted(
    Uint8List audio,
    AbortSignal signal, {
    String? language,
    String? prompt,
  }) => _next.call((id, client) {
    final model = _build(id, client)!;
    return model is HintedTranscriptionModel
        ? model.transcribeHinted(audio, signal, language: language, prompt: prompt)
        : model.transcribe(audio, signal);
  });
}

/// Read by [primary], and by [fallback] instead when, before anything was heard, the provider
/// has no speech model that takes the text ([VoiceModelRefused]) - said once ([onFallback]). Any
/// other failure is said as it is, never hidden by another voice. A stop is a stop for both.
SpeakText withVoiceFallback(SpeakText primary, SpeakText fallback, void Function() onFallback) =>
    (text, {lang, required onState}) =>
        _Fallback(primary, fallback, onFallback, text, lang, onState);

class _Fallback implements SpeechPlayback, FadingSound {
  _Fallback(
    SpeakText primary,
    SpeakText fallback,
    void Function() onFallback,
    String text,
    String? lang,
    void Function(ReadAloudState state) onState,
  ) {
    _done.future.ignore();
    _current = primary(
      text,
      lang: lang,
      onState: (state) {
        if (state == ReadAloudState.playing) _heard = true;
        onState(state);
      },
    );
    _current.done.then(
      (_) => _done.complete(),
      onError: (Object err) {
        if (_stopped || _heard || err is! VoiceModelRefused) return _done.completeError(err);
        onFallback();
        _current = fallback(text, lang: lang, onState: onState);
        _current.done.then((_) => _done.complete(), onError: (Object e) => _done.completeError(e));
      },
    );
  }

  late SpeechPlayback _current;
  final _done = Completer<void>();
  var _heard = false;
  var _stopped = false;

  @override
  void pause() => _current.pause();
  @override
  void resume() => _current.resume();
  @override
  void stop() {
    _stopped = true;
    _current.stop();
  }

  @override
  Future<void>? fadeOut(num ms) {
    final Object reading = _current;
    if (reading is! FadingSound) return null;
    final faded = reading.fadeOut(ms);
    if (faded != null) _stopped = true;
    return faded;
  }

  @override
  Future<void> get done => _done.future;
}

/// What a reading finds is applied once nothing is being read (`readingQueue`): a change of the
/// voice in use makes a new engine, which stops a reading under way.
class ReadingQueue {
  var _going = 0;
  final _waiting = <void Function()>[];

  void later(void Function() one) {
    _waiting.add(one);
    _apply();
  }

  SpeakText track(SpeakText speak) => (text, {lang, required onState}) {
    final playback = speak(text, lang: lang, onState: onState);
    _going++;
    void over() {
      _going--;
      _apply();
    }

    playback.done.then((_) => over(), onError: (Object _) => over());
    return playback;
  };

  void _apply() {
    if (_going > 0) return;
    final all = [..._waiting];
    _waiting.clear();
    for (final one in all) {
      one();
    }
  }
}
