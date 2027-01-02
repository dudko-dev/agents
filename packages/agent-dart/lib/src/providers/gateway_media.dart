// Pictures, speech and speech to text on a Cloudflare AI Gateway's Workers AI route
// (`POST <gateway>/workers-ai/<model>`) - the port of the app's
// `providers/cloudflare-gateway-media.ts`, as the core's media models, so `generate_image`, voice
// messages, dictation and read aloud take them as they take any provider's. Every request is JSON.
// The gateway's token and Access service token are read at each call, sent to the gateway only,
// never after a redirect, and taken out of anything it answers before it is kept in an error.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import '../abort.dart';
import '../json.dart';
import '../tools/media_shared.dart' show sniffMediaType, mediaImageTypes;
import 'gateway.dart';
import 'media_models.dart';

/// The most of an answer's text kept in an error.
const _errorTextLimit = 64 * 1024;

/// The gateway's headers of one call ([gatewayHeaders]), read when it is made.
typedef GatewayHeadersReader = Future<Map<String, String>> Function();

/// The gateway's own sentence in a refusal's body, in one line ('' when it says none).
String _saidOf(String body) {
  final answer = asObject(tryJsonDecode(body));
  final list = [answer?['errors'], answer?['error']].whereType<List<Object?>>().firstOrNull;
  final message = asObject(list?.firstOrNull)?['message'];
  if (message is! String) return '';
  final line = message.replaceAll(RegExp(r'\s+'), ' ').trim();
  return line.length > 300 ? line.substring(0, 300) : line;
}

/// A refusal of the Workers AI route, or an answer that is not what was asked for: the status and
/// the body (secrets taken out), which [gatewayModelGone] and [gatewayModelGated] read. Its words
/// have the gateway's sentence: it is what the assistant reads when `generate_image` fails.
class GatewayMediaError implements Exception {
  GatewayMediaError(this.statusCode, this.responseBody);
  final int statusCode;
  final String responseBody;

  String get message {
    final words = _saidOf(responseBody);
    return '$gatewayLabel answered $statusCode${words.isEmpty ? '' : ': $words'}';
  }

  @override
  String toString() => message;
}

/// One Workers AI model of the person's gateway.
class _Native {
  _Native(this.modelId, String root, this.readHeaders, this.client)
    : url = Uri.parse(gatewayModelUrl(root, modelId));
  final String modelId;
  final Uri url;
  final GatewayHeadersReader readHeaders;
  final http.Client? client;

  Future<({int status, Uint8List bytes, List<String> secrets})> post(
    Map<String, Object?> body,
    AbortSignal signal,
  ) async {
    signal.throwIfAborted();
    final headers = await readHeaders();
    final secrets = gatewaySecrets(headers);
    final c = client ?? http.Client();
    try {
      final request = http.AbortableRequest('POST', url, abortTrigger: signal.whenAborted)
        ..followRedirects = false
        ..headers.addAll({'content-type': 'application/json', ...headers})
        ..body = jsonEncode(body);
      final res = await c.send(request);
      final ok = res.statusCode >= 200 && res.statusCode < 300;
      final cap = ok ? mediaMaxResponseBytes : _errorTextLimit;
      final bytes = BytesBuilder(copy: false);
      await for (final chunk in res.stream) {
        if (bytes.length + chunk.length > cap) {
          if (ok) {
            throw StateError('$gatewayLabel: the answer is larger than $cap bytes');
          }
          bytes.add(chunk.sublist(0, cap - bytes.length));
          break;
        }
        bytes.add(chunk);
      }
      final out = bytes.takeBytes();
      if (!ok) throw refused(res.statusCode, out, secrets);
      return (status: res.statusCode, bytes: out, secrets: secrets);
    } on http.RequestAbortedException {
      throw signal.reason ?? AbortError();
    } finally {
      if (client == null) c.close();
    }
  }

  /// An answer that is not what was asked for, as the error it is.
  GatewayMediaError refused(int status, Uint8List bytes, List<String> secrets) {
    final kept = bytes.length > _errorTextLimit ? bytes.sublist(0, _errorTextLimit) : bytes;
    return GatewayMediaError(status, hideSecrets(utf8.decode(kept, allowMalformed: true), secrets));
  }

  /// The answer's `result` (or itself) of a JSON answer; one that says it failed is a refusal.
  Map<String, Object?>? result(({int status, Uint8List bytes, List<String> secrets}) answer) {
    final json = _jsonOf(answer.bytes);
    if (json?['success'] == false) throw refused(answer.status, answer.bytes, answer.secrets);
    return asObject(json?['result']) ?? json;
  }
}

/// An answer's bytes as a JSON object, when they are one.
Map<String, Object?>? _jsonOf(Uint8List bytes) => bytes.isEmpty || bytes.first != 0x7b
    ? null
    : asObject(tryJsonDecode(utf8.decode(bytes, allowMalformed: true)));

/// A PNG, a JPEG, a GIF or a WebP, by its first bytes.
bool _isPicture(Uint8List bytes) => mediaImageTypes.containsKey(sniffMediaType(bytes));

Uint8List? _fromBase64(String text) {
  try {
    return base64Decode(base64.normalize(text.replaceAll(RegExp(r'\s'), '')));
  } on FormatException {
    return null;
  }
}

/// A Workers AI picture model: the answer is the picture itself, or the base64 of `result.image`.
class GatewayImageModel implements ImageModel {
  GatewayImageModel({
    required this.modelId,
    required String root,
    required GatewayHeadersReader readHeaders,
    http.Client? client,
  }) : _native = _Native(modelId, root, readHeaders, client);
  final _Native _native;

  @override
  final String modelId;

  @override
  String get provider => '$gatewayProvider.image';

  @override
  bool? get supportsFileInputs => false;

  @override
  Future<Uint8List> generate(ImageRequest request, AbortSignal signal) async {
    // FLUX.1 schnell takes its number of steps (4 by default, 8 at most); its schema refuses a
    // field it does not know, and the others are asked with the prompt alone.
    final answer = await _native.post({
      'prompt': request.prompt,
      if (modelId.endsWith('flux-1-schnell')) 'steps': 4,
    }, signal);
    if (_isPicture(answer.bytes)) return answer.bytes;
    final image = _native.result(answer)?['image'];
    final decoded = image is String ? _fromBase64(image) : null;
    if (decoded != null && _isPicture(decoded)) return decoded;
    throw StateError('$gatewayLabel: the answer has no image');
  }
}

/// A Workers AI voice (Deepgram's): MP3 bytes, in the model's own speaker unless one is named.
class GatewaySpeechModel implements SpeechModel {
  GatewaySpeechModel({
    required this.modelId,
    required String root,
    required GatewayHeadersReader readHeaders,
    http.Client? client,
  }) : _native = _Native(modelId, root, readHeaders, client);
  final _Native _native;

  @override
  final String modelId;

  @override
  String get provider => '$gatewayProvider.speech';

  @override
  Future<Uint8List> generate(SpeechRequest request, AbortSignal signal) async {
    final voice = request.voice ?? '';
    final answer = await _native.post({
      'text': request.text,
      if (voice.isNotEmpty) 'speaker': voice,
      // Samples for a host that plays them itself; else the model's own choice (MP3).
      if (request.outputFormat == 'wav') ...{'encoding': 'linear16', 'container': 'wav'},
    }, signal);
    // Audio is the body itself: nothing, or JSON, is no audio.
    if (answer.bytes.isEmpty || _jsonOf(answer.bytes) != null) {
      throw _native.refused(answer.status, answer.bytes, answer.secrets);
    }
    return answer.bytes;
  }
}

/// Whisper on Workers AI: the recording inside JSON.
class GatewayTranscriptionModel implements HintedTranscriptionModel {
  GatewayTranscriptionModel({
    required this.modelId,
    required String root,
    required GatewayHeadersReader readHeaders,
    http.Client? client,
  }) : _native = _Native(modelId, root, readHeaders, client);
  final _Native _native;

  @override
  final String modelId;

  @override
  String get provider => '$gatewayProvider.transcription';

  @override
  Future<Transcription> transcribe(Uint8List audio, AbortSignal signal) =>
      transcribeHinted(audio, signal);

  /// `language` beside the audio. No context: Whisper continues one where the sound says nothing.
  @override
  Future<Transcription> transcribeHinted(
    Uint8List audio,
    AbortSignal signal, {
    String? language,
    String? prompt,
  }) async {
    final answer = await _native.post({
      'audio': base64Encode(audio),
      'language': ?isoLanguageOf(language),
    }, signal);
    final result = _native.result(answer);
    final text = result?['text'];
    if (text is! String) throw _native.refused(answer.status, answer.bytes, answer.secrets);
    final info = asObject(result!['transcription_info']);
    final detected = info?['language'];
    final duration = info?['duration'];
    return Transcription(
      text: text.trim(),
      language: detected is String ? detected : null,
      durationInSeconds: duration is num ? duration : null,
    );
  }
}
