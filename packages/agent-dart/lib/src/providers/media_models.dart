// The media models of `config.media` (the AI SDK's `ImageModel` / `SpeechModel` /
// `TranscriptionModel`, as the browser core reaches them through `@ai-sdk/*`): the seam, and the
// providers the browser core's registry builds (`buildMediaModelFromSpec`) over plain HTTP -
// OpenAI (image, speech, transcription), xAI and any OpenAI-compatible server (image), Google
// (image, speech, transcription). The request bodies are the AI SDK providers' own.
//
// The key is read from the [CredentialStore] at EACH call and put in a header only (never the
// URL, an event, an error or a result). An answer is read up to a cap, and a failed answer is
// reported by its status only: the provider's text is never passed on.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import '../abort.dart';
import '../json.dart';
import '../tools/media_shared.dart' show sniffMediaType, mediaAudioTypes, mediaImageTypes;
import 'registry.dart';

/// What a media model kind is (`MediaModelKind`).
typedef MediaModelKind = String; // 'image' | 'speech' | 'transcription'

/// One `generate_image` call as the model receives it.
class ImageRequest {
  const ImageRequest({required this.prompt, this.images = const [], this.size, this.aspectRatio});
  final String prompt;

  /// Reference pictures (checked bytes), sent only to a model that takes them.
  final List<Uint8List> images;
  final String? size;
  final String? aspectRatio;
}

/// An image model (`ImageModel`): one picture per call.
abstract interface class ImageModel {
  String get provider;
  String get modelId;

  /// Whether it takes reference pictures (`supportsFileInputs`); null = unknown (counts as no).
  bool? get supportsFileInputs;
  Future<Uint8List> generate(ImageRequest request, AbortSignal signal);
}

class SpeechRequest {
  const SpeechRequest({required this.text, this.voice, this.outputFormat, this.language});
  final String text;
  final String? voice;
  final String? outputFormat;
  final String? language;
}

/// A speech model (`SpeechModel`): text in, audio bytes out.
abstract interface class SpeechModel {
  String get provider;
  String get modelId;
  Future<Uint8List> generate(SpeechRequest request, AbortSignal signal);
}

class Transcription {
  const Transcription({required this.text, this.language, this.durationInSeconds});
  final String text;
  final String? language;
  final num? durationInSeconds;
}

/// A transcription model (`TranscriptionModel`): audio bytes in, text out.
abstract interface class TranscriptionModel {
  String get provider;
  String get modelId;
  Future<Transcription> transcribe(Uint8List audio, AbortSignal signal);
}

/// A transcription model that can be told what it is about to hear.
abstract interface class HintedTranscriptionModel implements TranscriptionModel {
  /// [transcribe], told the [language] spoken (BCP-47) and, where the model's API takes one,
  /// [prompt]: what was said before it, as context. What a model takes none of is not sent.
  Future<Transcription> transcribeHinted(
    Uint8List audio,
    AbortSignal signal, {
    String? language,
    String? prompt,
  });
}

final _languageTag = RegExp(r'^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$');

/// The ISO 639-1 code of a BCP-47 tag (`nb` is `no` to Whisper); null for a longer one.
String? isoLanguageOf(String? language) {
  if (language == null || !_languageTag.hasMatch(language)) return null;
  final code = language.split('-').first;
  return code == 'nb' ? 'no' : (code.length == 2 ? code : null);
}

/// The most a media answer may be (a picture in base64 inside JSON, an audio file).
const mediaMaxResponseBytes = 48 * 1024 * 1024;

/// Reads the key at each call: null = the endpoint takes none.
typedef MediaKeyReader = Future<String?> Function();

class _Http {
  _Http({
    required this.provider,
    required this.baseURL,
    required this.readKey,
    required this.keyHeader,
    this.headers,
    this.client,
  });
  final String provider;
  final String baseURL;
  final MediaKeyReader readKey;

  /// 'authorization' (Bearer) or 'x-goog-api-key'.
  final String keyHeader;
  final Map<String, String>? headers;
  final http.Client? client;

  Future<Map<String, String>> _headers() async {
    final key = await readKey();
    return {
      ...?headers,
      if (key != null && key.isNotEmpty)
        keyHeader: keyHeader == 'authorization' ? 'Bearer $key' : key,
    };
  }

  Uri url(String path) => Uri.parse('${baseURL.replaceAll(RegExp(r'/+$'), '')}$path');

  Future<Uint8List> send(
    http.BaseRequest Function(AbortSignal signal) make,
    AbortSignal signal,
  ) async {
    signal.throwIfAborted();
    final c = client ?? http.Client();
    try {
      final req = make(signal);
      req.headers.addAll(await _headers());
      final res = await c.send(req);
      final bytes = BytesBuilder(copy: false);
      var total = 0;
      await for (final chunk in res.stream) {
        total += chunk.length;
        if (total > mediaMaxResponseBytes) {
          throw StateError('$provider: the answer is larger than $mediaMaxResponseBytes bytes');
        }
        bytes.add(chunk);
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        // The status only: a provider's error text can echo what was sent.
        throw StateError('$provider answered ${res.statusCode}');
      }
      return bytes.takeBytes();
    } on http.RequestAbortedException {
      throw signal.reason ?? AbortError();
    } finally {
      if (client == null) c.close();
    }
  }

  Future<Object?> postJson(String path, Map<String, Object?> body, AbortSignal signal) async {
    final bytes = await send(
      (s) => http.AbortableRequest('POST', url(path), abortTrigger: s.whenAborted)
        ..followRedirects = false
        ..headers['content-type'] = 'application/json'
        ..body = jsonEncode(body),
      signal,
    );
    final j = tryJsonDecode(utf8.decode(bytes, allowMalformed: true));
    if (j == null) throw StateError('$provider: the answer is not JSON');
    return j;
  }

  Future<Uint8List> postJsonBytes(String path, Map<String, Object?> body, AbortSignal signal) =>
      send(
        (s) => http.AbortableRequest('POST', url(path), abortTrigger: s.whenAborted)
          ..followRedirects = false
          ..headers['content-type'] = 'application/json'
          ..body = jsonEncode(body),
        signal,
      );

  Future<Object?> postMultipart(
    String path,
    Map<String, String> fields,
    List<http.MultipartFile> Function() files,
    AbortSignal signal,
  ) async {
    final bytes = await send(
      (s) => http.AbortableMultipartRequest('POST', url(path), abortTrigger: s.whenAborted)
        ..followRedirects = false
        ..fields.addAll(fields)
        ..files.addAll(files()),
      signal,
    );
    final j = tryJsonDecode(utf8.decode(bytes, allowMalformed: true));
    if (j == null) throw StateError('$provider: the answer is not JSON');
    return j;
  }
}

String _ext(Uint8List bytes, String fallback) {
  final type = sniffMediaType(bytes);
  return (type == null ? null : (mediaImageTypes[type] ?? mediaAudioTypes[type])) ?? fallback;
}

// ── OpenAI and OpenAI-compatible ─────────────────────────────────────────────

const _openAiFileInputs = {
  'gpt-image-2.6-flare': true,
  'gpt-image-2.6-sunburst': true,
  'gpt-image-2.5-flare': true,
  'gpt-image-2.5-sunburst': true,
  'gpt-image-2': true,
  'gpt-image-1.5': true,
  'gpt-image-1-mini': true,
  'gpt-image-1': true,
  'dall-e-2': true,
  'chatgpt-image-latest': true,
  'dall-e-3': false,
};

/// `/images/generations` (and `/images/edits` with reference pictures) - OpenAI's, xAI's and an
/// OpenAI-compatible server's.
class OpenAIImageModel implements ImageModel {
  OpenAIImageModel({
    required this.modelId,
    required String baseURL,
    required MediaKeyReader readKey,
    this.provider = 'openai.image',
    Map<String, String>? headers,
    http.Client? client,
    bool? supportsFileInputs,
  }) : _http = _Http(
         provider: provider,
         baseURL: baseURL,
         readKey: readKey,
         keyHeader: 'authorization',
         headers: headers,
         client: client,
       ),
       _fileInputs = supportsFileInputs;
  @override
  final String modelId;
  @override
  final String provider;
  final _Http _http;
  final bool? _fileInputs;

  @override
  bool? get supportsFileInputs => _fileInputs ?? _openAiFileInputs[modelId];

  bool get _b64ByDefault =>
      modelId.startsWith('gpt-image-') || modelId.startsWith('chatgpt-image-');

  @override
  Future<Uint8List> generate(ImageRequest request, AbortSignal signal) async {
    final Object? answer;
    if (request.images.isNotEmpty) {
      final many = request.images.length > 1;
      answer = await _http.postMultipart(
        '/images/edits',
        {
          'model': modelId,
          'prompt': request.prompt,
          'n': '1',
          if (request.size != null) 'size': request.size!,
        },
        () => [
          for (var i = 0; i < request.images.length; i++)
            http.MultipartFile.fromBytes(
              many ? 'image[]' : 'image',
              request.images[i],
              filename: 'image-${i + 1}.${_ext(request.images[i], 'png')}',
            ),
        ],
        signal,
      );
    } else {
      answer = await _http.postJson('/images/generations', {
        'model': modelId,
        'prompt': request.prompt,
        'n': 1,
        if (request.size != null) 'size': request.size,
        if (!_b64ByDefault) 'response_format': 'b64_json',
      }, signal);
    }
    final data = answer is Map ? answer['data'] : null;
    final first = data is List && data.isNotEmpty ? data.first : null;
    final b64 = first is Map ? first['b64_json'] : null;
    if (b64 is! String || b64.isEmpty) throw StateError('$provider: the answer has no image');
    return base64Decode(b64);
  }
}

const _speechFormats = {'mp3', 'opus', 'aac', 'flac', 'wav', 'pcm'};

/// OpenAI's `/audio/speech` (and an OpenAI-compatible server's: [provider] names it).
class OpenAISpeechModel implements SpeechModel {
  OpenAISpeechModel({
    required this.modelId,
    required String baseURL,
    required MediaKeyReader readKey,
    this.provider = 'openai.speech',
    Map<String, String>? headers,
    http.Client? client,
  }) : _http = _Http(
         provider: provider,
         baseURL: baseURL,
         readKey: readKey,
         keyHeader: 'authorization',
         headers: headers,
         client: client,
       );
  @override
  final String modelId;
  @override
  final String provider;
  final _Http _http;

  @override
  Future<Uint8List> generate(SpeechRequest request, AbortSignal signal) =>
      _http.postJsonBytes('/audio/speech', {
        'model': modelId,
        'input': request.text,
        'voice': request.voice ?? 'alloy',
        'response_format': _speechFormats.contains(request.outputFormat)
            ? request.outputFormat
            : 'mp3',
      }, signal);
}

/// OpenAI's `/audio/transcriptions` (and an OpenAI-compatible server's).
class OpenAITranscriptionModel implements HintedTranscriptionModel {
  OpenAITranscriptionModel({
    required this.modelId,
    required String baseURL,
    required MediaKeyReader readKey,
    this.provider = 'openai.transcription',
    Map<String, String>? headers,
    http.Client? client,
  }) : _http = _Http(
         provider: provider,
         baseURL: baseURL,
         readKey: readKey,
         keyHeader: 'authorization',
         headers: headers,
         client: client,
       );
  @override
  final String modelId;
  @override
  final String provider;
  final _Http _http;

  @override
  Future<Transcription> transcribe(Uint8List audio, AbortSignal signal) =>
      transcribeHinted(audio, signal);

  /// `language` (`languages[]` of `gpt-transcribe`), and a `prompt` of a `gpt-` model: `whisper-1`
  /// carries on from a prompt where the sound says nothing.
  @override
  Future<Transcription> transcribeHinted(
    Uint8List audio,
    AbortSignal signal, {
    String? language,
    String? prompt,
  }) async {
    final code = isoLanguageOf(language);
    final answer = await _http.postMultipart(
      '/audio/transcriptions',
      {
        'model': modelId,
        'response_format': modelId == 'whisper-1' ? 'verbose_json' : 'json',
        modelId.startsWith('gpt-transcribe') ? 'languages[]' : 'language': ?code,
        if (prompt != null && prompt.isNotEmpty && modelId.startsWith('gpt-')) 'prompt': prompt,
      },
      () => [http.MultipartFile.fromBytes('file', audio, filename: 'audio.${_ext(audio, 'mp3')}')],
      signal,
    );
    return _transcriptionOf(provider, answer);
  }
}

/// `{ text, language?, duration? }` - the answer of OpenAI's, xAI's and a compatible server's
/// transcription.
Transcription _transcriptionOf(String provider, Object? answer) {
  if (answer is! Map || answer['text'] is! String) {
    throw StateError('$provider: the answer has no text');
  }
  final language = answer['language'];
  final duration = answer['duration'];
  return Transcription(
    text: answer['text'] as String,
    language: language is String && language.isNotEmpty ? language : null,
    durationInSeconds: duration is num ? duration : null,
  );
}

// ── xAI ──────────────────────────────────────────────────────────────────────

/// The codecs xAI's `/tts` takes (the AI SDK's `@ai-sdk/xai`).
const _xaiSpeechFormats = {'mp3', 'wav', 'pcm', 'mulaw', 'alaw'};

/// xAI's `/tts` (the AI SDK's `XaiSpeechModel`): `{ text, voice_id, language, output_format:
/// { codec } }`, the audio's bytes back. The voice defaults to `eve`, the language to `auto`, the
/// codec to mp3.
class XaiSpeechModel implements SpeechModel {
  XaiSpeechModel({
    required this.modelId,
    required String baseURL,
    required MediaKeyReader readKey,
    Map<String, String>? headers,
    http.Client? client,
  }) : _http = _Http(
         provider: 'xai.speech',
         baseURL: baseURL,
         readKey: readKey,
         keyHeader: 'authorization',
         headers: headers,
         client: client,
       );
  @override
  final String modelId;
  @override
  String get provider => 'xai.speech';
  final _Http _http;

  @override
  Future<Uint8List> generate(SpeechRequest request, AbortSignal signal) =>
      _http.postJsonBytes('/tts', {
        'text': request.text,
        'voice_id': request.voice ?? 'eve',
        'language': request.language ?? 'auto',
        'output_format': {
          'codec': _xaiSpeechFormats.contains(request.outputFormat) ? request.outputFormat : 'mp3',
        },
      }, signal);
}

/// xAI's `/stt` (the AI SDK's `XaiTranscriptionModel`): the audio as a form's `file`, the model
/// id as `model` when there is one; `{ text, language?, duration? }` back.
class XaiTranscriptionModel implements TranscriptionModel {
  XaiTranscriptionModel({
    required this.modelId,
    required String baseURL,
    required MediaKeyReader readKey,
    Map<String, String>? headers,
    http.Client? client,
  }) : _http = _Http(
         provider: 'xai.transcription',
         baseURL: baseURL,
         readKey: readKey,
         keyHeader: 'authorization',
         headers: headers,
         client: client,
       );
  @override
  final String modelId;
  @override
  String get provider => 'xai.transcription';
  final _Http _http;

  @override
  Future<Transcription> transcribe(Uint8List audio, AbortSignal signal) async {
    final answer = await _http.postMultipart(
      '/stt',
      {if (modelId.isNotEmpty) 'model': modelId},
      () => [http.MultipartFile.fromBytes('file', audio, filename: 'audio.${_ext(audio, 'mp3')}')],
      signal,
    );
    return _transcriptionOf(provider, answer);
  }
}

// ── Google ───────────────────────────────────────────────────────────────────

const _googleBase = 'https://generativelanguage.googleapis.com/v1beta';

const _googleFileInputs = {
  'gemini-2.5-flash-image',
  'gemini-3-pro-image-preview',
  'gemini-3.1-flash-image-preview',
  'gemini-nano-banana-2.1',
  'gemini-nano-banana-3',
};

_Http _googleHttp(
  String provider,
  String? baseURL,
  MediaKeyReader readKey,
  Map<String, String>? headers,
  http.Client? client,
) => _Http(
  provider: provider,
  baseURL: baseURL ?? _googleBase,
  readKey: readKey,
  keyHeader: 'x-goog-api-key',
  headers: headers,
  client: client,
);

({Uint8List bytes, String? mimeType})? _inlineData(Object? answer) {
  final candidates = answer is Map ? answer['candidates'] : null;
  if (candidates is! List) return null;
  for (final c in candidates) {
    final parts = c is Map && c['content'] is Map ? (c['content'] as Map)['parts'] : null;
    if (parts is! List) continue;
    for (final p in parts) {
      final inline = p is Map ? p['inlineData'] : null;
      if (inline is Map && inline['data'] is String) {
        final mime = inline['mimeType'];
        return (
          bytes: base64Decode(inline['data'] as String),
          mimeType: mime is String ? mime : null,
        );
      }
    }
  }
  return null;
}

/// Gemini's image models (`generateContent` with an IMAGE modality). Only `gemini-*` ids.
class GoogleImageModel implements ImageModel {
  GoogleImageModel({
    required this.modelId,
    String? baseURL,
    required MediaKeyReader readKey,
    Map<String, String>? headers,
    http.Client? client,
  }) : _http = _googleHttp('google.image', baseURL, readKey, headers, client) {
    if (!modelId.startsWith('gemini-')) {
      throw ArgumentError(
        'media.imageModel: "$modelId" - only Gemini image models (gemini-*) are built in for Google',
      );
    }
  }
  @override
  final String modelId;
  @override
  String get provider => 'google.image';
  final _Http _http;

  @override
  bool? get supportsFileInputs => _googleFileInputs.contains(modelId) ? true : null;

  @override
  Future<Uint8List> generate(ImageRequest request, AbortSignal signal) async {
    final answer = await _http.postJson('/models/$modelId:generateContent', {
      'contents': [
        {
          'role': 'user',
          'parts': [
            {'text': request.prompt},
            for (final image in request.images)
              {
                'inlineData': {
                  'mimeType': sniffMediaType(image) ?? 'image/png',
                  'data': base64Encode(image),
                },
              },
          ],
        },
      ],
      'generationConfig': {
        'responseModalities': ['IMAGE'],
        if (request.aspectRatio != null) 'imageConfig': {'aspectRatio': request.aspectRatio},
      },
    }, signal);
    final inline = _inlineData(answer);
    if (inline == null) throw StateError('$provider: the answer has no image');
    return inline.bytes;
  }
}

/// 16-bit PCM wrapped in a WAV header (Gemini's speech is raw `audio/L16`).
Uint8List pcmToWav(Uint8List pcm, {int sampleRate = 24000, int channels = 1}) {
  final header = ByteData(44);
  void ascii(int at, String s) {
    for (var i = 0; i < s.length; i++) {
      header.setUint8(at + i, s.codeUnitAt(i));
    }
  }

  ascii(0, 'RIFF');
  header.setUint32(4, 36 + pcm.length, Endian.little);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  header.setUint32(16, 16, Endian.little);
  header.setUint16(20, 1, Endian.little);
  header.setUint16(22, channels, Endian.little);
  header.setUint32(24, sampleRate, Endian.little);
  header.setUint32(28, sampleRate * channels * 2, Endian.little);
  header.setUint16(32, channels * 2, Endian.little);
  header.setUint16(34, 16, Endian.little);
  ascii(36, 'data');
  header.setUint32(40, pcm.length, Endian.little);
  return Uint8List.fromList([...header.buffer.asUint8List(), ...pcm]);
}

/// Gemini's speech models (`generateContent` with an AUDIO modality).
class GoogleSpeechModel implements SpeechModel {
  GoogleSpeechModel({
    required this.modelId,
    String? baseURL,
    required MediaKeyReader readKey,
    Map<String, String>? headers,
    http.Client? client,
  }) : _http = _googleHttp('google.speech', baseURL, readKey, headers, client);
  @override
  final String modelId;
  @override
  String get provider => 'google.speech';
  final _Http _http;

  @override
  Future<Uint8List> generate(SpeechRequest request, AbortSignal signal) async {
    final answer = await _http.postJson('/models/$modelId:generateContent', {
      'contents': [
        {
          'role': 'user',
          'parts': [
            {'text': request.text},
          ],
        },
      ],
      'generationConfig': {
        'responseModalities': ['AUDIO'],
        'speechConfig': {
          'voiceConfig': {
            'prebuiltVoiceConfig': {'voiceName': request.voice ?? 'Kore'},
          },
          if (request.language != null) 'languageCode': request.language,
        },
      },
    }, signal);
    final inline = _inlineData(answer);
    if (inline == null) throw StateError('$provider: the answer has no audio');
    final mime = (inline.mimeType ?? '').toLowerCase();
    if (sniffMediaType(inline.bytes) != null) return inline.bytes;
    if (mime.isEmpty || mime.startsWith('audio/l16') || mime.startsWith('audio/pcm')) {
      final rate = int.tryParse(RegExp(r'rate=(\d+)').firstMatch(mime)?.group(1) ?? '') ?? 24000;
      return pcmToWav(inline.bytes, sampleRate: rate);
    }
    return inline.bytes;
  }
}

/// Gemini's transcription (the Interactions API with an audio input).
class GoogleTranscriptionModel implements HintedTranscriptionModel {
  GoogleTranscriptionModel({
    required this.modelId,
    String? baseURL,
    required MediaKeyReader readKey,
    Map<String, String>? headers,
    http.Client? client,
  }) : _http = _googleHttp('google.transcription', baseURL, readKey, headers, client);
  @override
  final String modelId;
  @override
  String get provider => 'google.transcription';
  final _Http _http;

  @override
  Future<Transcription> transcribe(Uint8List audio, AbortSignal signal) =>
      transcribeHinted(audio, signal);

  /// `language_codes`; the API takes no context.
  @override
  Future<Transcription> transcribeHinted(
    Uint8List audio,
    AbortSignal signal, {
    String? language,
    String? prompt,
  }) async {
    final answer = await _http.postJson('/interactions', {
      'model': modelId,
      'input': [
        {
          'type': 'audio',
          'data': base64Encode(audio),
          'mime_type': sniffMediaType(audio) ?? 'audio/mpeg',
        },
      ],
      if (language != null && _languageTag.hasMatch(language))
        'generation_config': {
          'transcription_config': {
            'language_codes': [language],
          },
        },
    }, signal);
    final steps = answer is Map ? answer['steps'] : null;
    final text = StringBuffer();
    if (steps is List) {
      for (final s in steps) {
        final content = s is Map ? s['content'] : null;
        if (content is! List) continue;
        for (final c in content) {
          if (c is Map && c['text'] is String) text.write(c['text']);
        }
      }
    }
    return Transcription(text: text.toString());
  }
}

// ── the registry ─────────────────────────────────────────────────────────────

const _openAiBases = {'openai': 'https://api.openai.com/v1', 'xai': 'https://api.x.ai/v1'};

/// The media model of a resolved spec (`buildMediaModelFromSpec`). The key is read from
/// [credentials] at each call, by the spec's `credentialRef`; an inline `apiKey` is refused.
Object buildMediaModelFromSpec(
  ProviderModelSpec spec,
  MediaModelKind kind,
  CredentialStore? credentials, {
  http.Client? httpClient,
}) {
  final field = 'media.${kind}Model';
  if (spec.apiKey != null) {
    throw ArgumentError(
      '$field: an inline apiKey is not taken here - keep the key in the CredentialStore and name it with credentialRef',
    );
  }
  final ref = spec.credentialRef;
  if (ref != null && credentials == null) {
    throw StateError(
      'credentialRef "$ref" is set but no CredentialStore was provided to the agent',
    );
  }
  Future<String?> readKey() async {
    if (ref == null) return null;
    final key = await credentials!.getApiKey(ref);
    if (key == null || key.isEmpty) {
      throw StateError('no API key found in the CredentialStore for credentialRef "$ref"');
    }
    return key;
  }

  final type = spec.providerType;
  final headers = spec.headers;
  final none = ArgumentError('$field: provider "$type" has no $kind models');
  switch (type) {
    case 'openai':
      final base = spec.baseURL ?? _openAiBases['openai']!;
      return switch (kind) {
        'image' => OpenAIImageModel(
          modelId: spec.model,
          baseURL: base,
          readKey: readKey,
          headers: headers,
          client: httpClient,
        ),
        'speech' => OpenAISpeechModel(
          modelId: spec.model,
          baseURL: base,
          readKey: readKey,
          headers: headers,
          client: httpClient,
        ),
        'transcription' => OpenAITranscriptionModel(
          modelId: spec.model,
          baseURL: base,
          readKey: readKey,
          headers: headers,
          client: httpClient,
        ),
        _ => throw none,
      };
    case 'xai':
    case 'openai-compatible':
      final base = spec.baseURL ?? _openAiBases[type];
      if (base == null || base.isEmpty) {
        throw ArgumentError('provider "$type" requires a baseURL (point it at your server)');
      }
      final xai = type == 'xai';
      return switch (kind) {
        'image' => OpenAIImageModel(
          modelId: spec.model,
          baseURL: base,
          readKey: readKey,
          provider: '$type.image',
          headers: headers,
          client: httpClient,
          supportsFileInputs: xai ? false : null,
        ),
        // xAI's own routes; an OpenAI-compatible server's are OpenAI's.
        'speech' when xai => XaiSpeechModel(
          modelId: spec.model,
          baseURL: base,
          readKey: readKey,
          headers: headers,
          client: httpClient,
        ),
        'transcription' when xai => XaiTranscriptionModel(
          modelId: spec.model,
          baseURL: base,
          readKey: readKey,
          headers: headers,
          client: httpClient,
        ),
        'speech' => OpenAISpeechModel(
          modelId: spec.model,
          baseURL: base,
          readKey: readKey,
          provider: 'openai-compatible.speech',
          headers: headers,
          client: httpClient,
        ),
        'transcription' => OpenAITranscriptionModel(
          modelId: spec.model,
          baseURL: base,
          readKey: readKey,
          provider: 'openai-compatible.transcription',
          headers: headers,
          client: httpClient,
        ),
        _ => throw none,
      };
    case 'google':
      return switch (kind) {
        'image' => GoogleImageModel(
          modelId: spec.model,
          baseURL: spec.baseURL,
          readKey: readKey,
          headers: headers,
          client: httpClient,
        ),
        'speech' => GoogleSpeechModel(
          modelId: spec.model,
          baseURL: spec.baseURL,
          readKey: readKey,
          headers: headers,
          client: httpClient,
        ),
        'transcription' => GoogleTranscriptionModel(
          modelId: spec.model,
          baseURL: spec.baseURL,
          readKey: readKey,
          headers: headers,
          client: httpClient,
        ),
        _ => throw none,
      };
    default:
      throw none;
  }
}
