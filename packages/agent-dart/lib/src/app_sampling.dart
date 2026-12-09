// MCP Apps: a completion an app asks the HOST's model for (`sampling/createMessage` sent by the
// view; MCP's own `CreateMessageRequest`). A port of the browser core's `app-sampling.ts`, word
// for word: what of an app's request is accepted, what the user is shown before anything is sent
// (the same text the model gets), and the per-app rate limit. `Agent.sampleForApp` is the one
// caller - the request is checked here, counted, put to the host's consent callback, and only then
// sent to the agent's model: no tools, nothing of the agent's context, nothing kept.

import 'dart:math' as math;

/// The most an app may have the model write per request: a larger `maxTokens` is lowered to it.
const appSamplingMaxTokens = 1024;

/// At most this many messages in one request.
const appSamplingMaxMessages = 20;

/// At most this many content blocks in one message.
const appSamplingMaxBlocks = 10;

/// The text of a request (its messages and system prompt): at most this many characters.
const appSamplingMaxInputChars = 16000;

/// An app's system prompt: at most this many characters.
const appSamplingMaxSystemChars = 4000;

/// Images of one request (only to a model that reads them): at most this many...
const appSamplingMaxImages = 4;

/// ...each at most this many bytes.
const appSamplingMaxImageBytes = 4 * 1024 * 1024;

/// Room for the model's reasoning on top of an app's `maxTokens`, for a model that thinks.
const appSamplingReasoningTokens = 2048;

/// Requests of one app (server + `ui://` resource) per minute.
const appSamplingPerMinute = 5;

/// Requests of one app for the life of the agent.
const appSamplingPerApp = 30;

const _imageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/// `config.appSampling`: the caps (or `AppSamplingSettings.off()`: every request refused).
class AppSamplingSettings {
  const AppSamplingSettings({
    this.maxTokens,
    this.maxRequestsPerMinute,
    this.maxRequests,
    this.maxInputChars,
    this.reasoningTokens,
  }) : enabled = true;
  const AppSamplingSettings.off()
    : enabled = false,
      maxTokens = null,
      maxRequestsPerMinute = null,
      maxRequests = null,
      maxInputChars = null,
      reasoningTokens = null;
  final bool enabled;
  final int? maxTokens;
  final int? maxRequestsPerMinute;
  final int? maxRequests;
  final int? maxInputChars;
  final int? reasoningTokens;
}

class ResolvedAppSampling {
  const ResolvedAppSampling({
    required this.enabled,
    required this.maxTokens,
    required this.maxRequestsPerMinute,
    required this.maxRequests,
    required this.maxInputChars,
    required this.reasoningTokens,
  });
  final bool enabled;
  final int maxTokens;
  final int maxRequestsPerMinute;
  final int maxRequests;
  final int maxInputChars;
  final int reasoningTokens;
}

int _positive(int? value, String name, int fallback) {
  if (value == null) return fallback;
  if (value < 1) {
    throw ArgumentError('appSampling.$name must be a whole number of at least 1, got: $value');
  }
  return value;
}

/// `config.appSampling` resolved; throws on a cap below 1 (below 0 for `reasoningTokens`).
ResolvedAppSampling resolveAppSampling(AppSamplingSettings? s) {
  final r = s?.reasoningTokens;
  if (r != null && r < 0) {
    throw ArgumentError(
      'appSampling.reasoningTokens must be a whole number of at least 0, got: $r',
    );
  }
  return ResolvedAppSampling(
    enabled: s?.enabled ?? true,
    maxTokens: _positive(s?.maxTokens, 'maxTokens', appSamplingMaxTokens),
    maxRequestsPerMinute: _positive(
      s?.maxRequestsPerMinute,
      'maxRequestsPerMinute',
      appSamplingPerMinute,
    ),
    maxRequests: _positive(s?.maxRequests, 'maxRequests', appSamplingPerApp),
    maxInputChars: _positive(s?.maxInputChars, 'maxInputChars', appSamplingMaxInputChars),
    reasoningTokens: r ?? appSamplingReasoningTokens,
  );
}

/// The JSON-RPC code an app is answered with for each reason (`-1`: MCP's "user rejected").
const appSamplingRpcCodes = {
  'disabled': -32601,
  'invalid': -32602,
  'unsupported': -32602,
  'rate-limited': -32000,
  'denied': -1,
};

/// Why a request was not answered: `disabled` | `invalid` | `unsupported` | `rate-limited` |
/// `denied`; [rpcCode] is what the app is told.
class AppSamplingError implements Exception {
  AppSamplingError(this.code, this.message) : rpcCode = appSamplingRpcCodes[code]!;
  final String code;
  final String message;
  final int rpcCode;
  @override
  String toString() => message;
}

/// An image of a request, as checked.
class AppSamplingImage {
  const AppSamplingImage({required this.mimeType, required this.data, required this.bytes});
  final String mimeType;

  /// Base64.
  final String data;
  final int bytes;
  Map<String, Object?> toJson() => {'mimeType': mimeType, 'data': data, 'bytes': bytes};
}

/// One message of a request, as the user is shown it and the model is sent it.
class AppSamplingMessage {
  const AppSamplingMessage({required this.role, required this.text, required this.images});
  final String role;
  final String text;
  final List<AppSamplingImage> images;
  Map<String, Object?> toJson() => {
    'role': role,
    'text': text,
    'images': [for (final i in images) i.toJson()],
  };
}

/// A request as checked: what the consent callback is shown, and exactly what the model gets.
class AppSamplingView {
  const AppSamplingView({
    required this.server,
    required this.resourceUri,
    required this.messages,
    this.systemPrompt,
    required this.maxTokens,
    required this.requestedMaxTokens,
    this.temperature,
  });
  final String server;
  final String resourceUri;
  final List<AppSamplingMessage> messages;
  final String? systemPrompt;
  final int maxTokens;
  final int requestedMaxTokens;
  final double? temperature;

  Map<String, Object?> toJson() => {
    'server': server,
    'resourceUri': resourceUri,
    'messages': [for (final m in messages) m.toJson()],
    'systemPrompt': ?systemPrompt,
    'maxTokens': maxTokens,
    'requestedMaxTokens': requestedMaxTokens,
    'temperature': ?temperature,
  };
}

final _hidden = RegExp(
  r'[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]',
);

/// Text as the user is shown it and the model reads it: nothing invisible in it.
String appSamplingText(String text) => text.replaceAll(_hidden, '');

final _base64 = RegExp(r'^[A-Za-z0-9+/]*={0,2}$');

AppSamplingError _invalid(String m) => AppSamplingError('invalid', m);
AppSamplingError _unsupported(String m) => AppSamplingError('unsupported', m);

bool _hasTools(Object? v) => v != null && !(v is List && v.isEmpty);

/// The parts of [params] (MCP `CreateMessageRequest.params`) this host takes, checked (see the
/// TypeScript `appSamplingRequestOf`). Throws [AppSamplingError].
({
  List<AppSamplingMessage> messages,
  String? systemPrompt,
  int maxTokens,
  int requestedMaxTokens,
  double? temperature,
})
appSamplingRequestOf(
  Object? params, {
  required int maxTokens,
  required int maxInputChars,
  required bool images,
}) {
  if (params is! Map) throw _invalid('params must be an object');
  if (_hasTools(params['tools']) || _hasTools(params['toolChoice'])) {
    throw _unsupported('Tools in sampling are not supported by this host (no sampling.tools)');
  }
  final raw = params['messages'];
  if (raw is! List || raw.isEmpty) throw _invalid('messages must be a non-empty list');
  if (raw.length > appSamplingMaxMessages) {
    throw _invalid('at most $appSamplingMaxMessages messages');
  }
  final max = params['maxTokens'];
  if (max is! int || max < 1) throw _invalid('maxTokens must be a whole number of at least 1');
  double? temperature;
  if (params.containsKey('temperature') && params['temperature'] != null) {
    final t = params['temperature'];
    if (t is! num || !t.isFinite || t < 0 || t > 2) {
      throw _invalid('temperature must be a number from 0 to 2');
    }
    temperature = t.toDouble();
  }
  String? systemPrompt;
  if (params.containsKey('systemPrompt') && params['systemPrompt'] != null) {
    final sp = params['systemPrompt'];
    if (sp is! String) throw _invalid('systemPrompt must be text');
    if (sp.length > appSamplingMaxSystemChars) {
      throw _invalid('the system prompt is longer than $appSamplingMaxSystemChars characters');
    }
    final clean = appSamplingText(sp).trim();
    systemPrompt = clean.isEmpty ? null : clean;
  }
  var chars = systemPrompt?.length ?? 0;
  var imageCount = 0;
  final messages = <AppSamplingMessage>[];
  for (var i = 0; i < raw.length; i++) {
    final m = raw[i];
    if (m is! Map || (m['role'] != 'user' && m['role'] != 'assistant')) {
      throw _invalid('message ${i + 1}: role must be "user" or "assistant"');
    }
    final role = m['role'] as String;
    final blocks = m['content'] is List ? m['content'] as List : [m['content']];
    if (blocks.isEmpty || blocks.length > appSamplingMaxBlocks) {
      throw _invalid('message ${i + 1}: 1 to $appSamplingMaxBlocks content blocks');
    }
    final texts = <String>[];
    final pictures = <AppSamplingImage>[];
    for (final block in blocks) {
      if (block is! Map || block['type'] is! String) {
        throw _invalid('message ${i + 1}: a content block must be an object with a type');
      }
      final type = block['type'] as String;
      if (type == 'text') {
        if (block['text'] is! String) throw _invalid('message ${i + 1}: text must be text');
        texts.add(block['text'] as String);
      } else if (type == 'image') {
        if (!images) {
          throw _unsupported('Images are not supported: the host’s model does not read them');
        }
        if (role != 'user') throw _unsupported('An image is accepted in a user message only');
        final mime = block['mimeType'];
        if (mime is! String || !_imageTypes.contains(mime)) {
          throw _unsupported('an image must be one of ${_imageTypes.join(', ')}');
        }
        final data = block['data'];
        if (data is! String || !_base64.hasMatch(data)) {
          throw _invalid("message ${i + 1}: an image's data must be base64");
        }
        final pad = RegExp(r'(?<!=)=+$').firstMatch(data)?.group(0)?.length ?? 0;
        final bytes = (data.length * 3) ~/ 4 - pad;
        if (bytes > appSamplingMaxImageBytes) {
          throw _invalid('an image is larger than $appSamplingMaxImageBytes bytes');
        }
        imageCount += 1;
        if (imageCount > appSamplingMaxImages) {
          throw _invalid('at most $appSamplingMaxImages images');
        }
        pictures.add(AppSamplingImage(mimeType: mime, data: data, bytes: bytes));
      } else if (type == 'audio' || type == 'tool_use' || type == 'tool_result') {
        throw _unsupported('$type content is not supported by this host');
      } else {
        final shown = type.length > 40 ? type.substring(0, 40) : type;
        throw _invalid('message ${i + 1}: unknown content type "$shown"');
      }
    }
    final text = appSamplingText(texts.join('\n\n')).trim();
    if (text.isEmpty && pictures.isEmpty) throw _invalid('message ${i + 1} is empty');
    chars += text.length;
    if (chars > maxInputChars) {
      throw _invalid("the request's text is longer than $maxInputChars characters");
    }
    messages.add(AppSamplingMessage(role: role, text: text, images: pictures));
  }
  return (
    messages: messages,
    systemPrompt: systemPrompt,
    maxTokens: math.min(max, maxTokens),
    requestedMaxTokens: max,
    temperature: temperature,
  );
}

/// Why the model stopped, in MCP's words.
String appSamplingStopReason(Object? finishReason) => finishReason == 'length'
    ? 'maxTokens'
    : (finishReason == 'stop' || finishReason == null
          ? 'endTurn'
          : ('$finishReason'.length > 40 ? '$finishReason'.substring(0, 40) : '$finishReason'));

/// The rate limit of `sampleForApp`, per app: at most [perMinute] requests in any 60 s, and
/// [total] for the life of the limiter. Pure: the time is the caller's.
class AppSamplingLimiter {
  AppSamplingLimiter(this.perMinute, this.total);
  final int perMinute;
  final int total;
  final _recent = <String, List<int>>{};
  final _counts = <String, int>{};

  /// Count a request and answer null, or say which limit it hit (`minute` | `total`).
  String? take(String app, int now) {
    final count = _counts[app] ?? 0;
    if (count >= total) return 'total';
    final window = (_recent[app] ?? const <int>[]).where((t) => now - t < 60000).toList();
    if (window.length >= perMinute) {
      _recent[app] = window;
      return 'minute';
    }
    window.add(now);
    _recent[app] = window;
    _counts[app] = count + 1;
    return null;
  }
}
