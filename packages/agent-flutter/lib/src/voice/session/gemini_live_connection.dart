// One WebSocket to Google's Live API: its address, its setup, its messages, its end - a port of
// agent-web-ui's `voice/gemini-live-connection.ts` (written against https://ai.google.dev/api/live
// and https://aistudio.google.com/docs/live-api, December 2026).
//
// THE CREDENTIAL is a security boundary. It is in the socket's address, as a browser's must be, and
// a socket and what it throws may carry that address: none of them leaves this file and
// `gemini_live_socket*.dart`, and every text that does has gone through `_scrub`.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'approvals.dart' show VoiceSetTimer;

/// What opens a connection: an API key, or an ephemeral token (its `name`, `auth_tokens/...`) a
/// server of yours made.
sealed class GeminiLiveCredential {
  const GeminiLiveCredential._(this._secret);
  const factory GeminiLiveCredential.apiKey(String key) = _ApiKey;
  const factory GeminiLiveCredential.token(String token) = _Token;
  final String _secret;
}

class _ApiKey extends GeminiLiveCredential {
  const _ApiKey(super.key) : super._();
}

class _Token extends GeminiLiveCredential {
  const _Token(super.token) : super._();
}

/// The slice of a WebSocket this uses.
abstract class GeminiLiveSocket {
  void send(String data);
  void close([int? code]);
}

/// Open a WebSocket. Nothing is called before it returns. `onMessage` has a `String` or the bytes
/// of a binary frame (`List<int>`); `onClose` comes once, also for a connection that could not be
/// made.
typedef GeminiLiveConnect =
    GeminiLiveSocket Function(
      String url, {
      required void Function() onOpen,
      required void Function(Object data) onMessage,
      required void Function(int code, String reason) onClose,
    });

/// A connection that failed or was closed; never holds the credential or the socket.
class GeminiLiveError implements Exception {
  const GeminiLiveError(this.message, [this.code]);
  final String message;

  /// The WebSocket's close code, when it was closed.
  final int? code;
  @override
  String toString() => 'GeminiLiveError: $message';
}

/// An object of a message of the server's, read with no trust in its shape.
extension type LiveJson(Map<String, Object?> _json) {
  static LiveJson? of(Object? value) => value is Map<String, Object?> ? LiveJson(value) : null;
  bool has(String key) => _json[key] != null;
  bool isTrue(String key) => _json[key] == true;
  Object? raw(String key) => _json[key];
  LiveJson? object(String key) => of(_json[key]);

  /// A text that is not empty.
  String? text(String key) {
    final value = _json[key];
    return value is String && value.isNotEmpty ? value : null;
  }

  List<LiveJson> objects(String key) => [for (final v in _list(key)) ?of(v)];
  List<String> texts(String key) => [
    for (final v in _list(key))
      if (v is String) v,
  ];
  List<Object?> _list(String key) {
    final value = _json[key];
    return value is List ? value : const [];
  }
}

class LiveConnectionDeps {
  const LiveConnectionDeps({
    required this.credentials,
    required this.connect,
    required this.setTimer,
  });
  final Future<GeminiLiveCredential> Function() credentials;
  final GeminiLiveConnect connect;
  final VoiceSetTimer setTimer;
}

const _host =
    'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.';
const _connectMs = 15000;

final _toTheEnd = RegExp(r'''^[^\s&"']*''');
final _inAddress = RegExp(r'''\b(key|(?:access_)?token)=[^\s&"']+''', caseSensitive: false);

/// Google quotes what it was sent, cut short at times: whatever begins like the credential goes, as
/// it is or encoded, and what stands for one in an address.
String _scrub(String text, String secret) {
  var clean = text;
  for (final form in [secret, Uri.encodeComponent(secret)]) {
    if (form.isEmpty) continue;
    final parts = clean.split(form.length > 8 ? form.substring(0, 8) : form);
    clean = [
      parts.first,
      for (final part in parts.skip(1)) part.replaceFirst(_toTheEnd, '[credential]'),
    ].join();
  }
  return clean.replaceAllMapped(_inAddress, (m) => '${m[1]}=[credential]');
}

/// Connect. [ready] after the setup was taken; [closed] once, for any end but [close]. Nothing is
/// called after either [close] or [closed].
class LiveConnection {
  LiveConnection(
    this._deps,
    this._setup, {
    required this.ready,
    required this.message,
    required this.closed,
  }) {
    _stopTimer = _deps.setTimer(
      () => _fail(const GeminiLiveError('Gemini Live did not answer in time')),
      _connectMs,
    );
    unawaited(_connect());
  }

  final LiveConnectionDeps _deps;
  final Map<String, Object?> _setup;
  final void Function() ready;
  final void Function(LiveJson message) message;

  /// `ready`: it had been open; else it never was.
  final void Function(Object error, {required bool ready}) closed;

  late final void Function() _stopTimer;
  GeminiLiveSocket? _socket;
  var _ready = false;
  var _over = false;

  /// Dropped unless the setup is complete.
  void send(Map<String, Object?> message) {
    if (_ready && !_over) _socket?.send(jsonEncode(message));
  }

  void close() {
    if (!_over) _release();
  }

  void _release() {
    _over = true;
    _stopTimer();
    final old = _socket;
    _socket = null;
    try {
      old?.close(1000);
    } catch (_) {
      // It was never open.
    }
  }

  void _fail(Object error) {
    if (_over) return;
    _release();
    closed(error, ready: _ready);
  }

  void _receive(Object data) {
    // The Live API sends its JSON in binary frames.
    final LiveJson? message;
    try {
      message = LiveJson.of(
        jsonDecode(data is String ? data : utf8.decode(data as List<int>, allowMalformed: true)),
      );
    } catch (_) {
      return;
    }
    if (message == null) return;
    // It may come twice.
    if (message.has('setupComplete') && !_ready) {
      _ready = true;
      _stopTimer();
      ready();
    }
    if (!_over) this.message(message);
  }

  Future<void> _connect() async {
    final GeminiLiveCredential credential;
    try {
      credential = await Future.sync(_deps.credentials);
    } catch (err) {
      return _fail(err);
    }
    if (_over) return;
    final secret = credential._secret;
    // A token has a method of its own: https://ai.google.dev/api/live#ephemeral-auth-tokens
    final method = switch (credential) {
      _Token() => 'BidiGenerateContentConstrained?access_token=',
      _ApiKey() => 'BidiGenerateContent?key=',
    };
    try {
      _socket = _deps.connect(
        '$_host$method${Uri.encodeComponent(secret)}',
        onOpen: () {
          if (!_over) _socket?.send(jsonEncode({'setup': _setup}));
        },
        onMessage: (data) {
          if (!_over) _receive(data);
        },
        onClose: (code, reason) => _fail(
          GeminiLiveError(
            'Gemini Live closed the connection ($code)'
            '${reason.isEmpty ? '' : ': ${_scrub(reason, secret)}'}',
            code,
          ),
        ),
      );
    } catch (_) {
      // Its message quotes the address.
      _fail(const GeminiLiveError('The connection to Gemini Live could not be made'));
    }
  }
}

/// 16-bit little-endian PCM, as the API has it both ways (and every platform of Flutter's).
String encodePcm(Int16List pcm) =>
    base64.encode(pcm.buffer.asUint8List(pcm.offsetInBytes, pcm.lengthInBytes));

/// Nothing for what is no base64.
Int16List decodePcm(String data) {
  final Uint8List bytes;
  try {
    bytes = base64.decode(base64.normalize(data));
  } on FormatException {
    return Int16List(0);
  }
  final pcm = Int16List(bytes.length >> 1);
  pcm.buffer.asUint8List().setRange(0, pcm.lengthInBytes, bytes);
  return pcm;
}
