import 'dart:async';
import 'dart:io';

import 'gemini_live_connection.dart';

/// `dart:io`'s WebSocket.
GeminiLiveSocket openGeminiLiveSocket(
  String url, {
  required void Function() onOpen,
  required void Function(Object data) onMessage,
  required void Function(int code, String reason) onClose,
}) {
  final socket = _IoSocket();
  unawaited(socket._open(url, onOpen, onMessage, onClose));
  return socket;
}

class _IoSocket implements GeminiLiveSocket {
  WebSocket? _socket;
  int? _closed;

  Future<void> _open(
    String url,
    void Function() onOpen,
    void Function(Object data) onMessage,
    void Function(int code, String reason) onClose,
  ) async {
    final WebSocket socket;
    try {
      // Nothing is called before `openGeminiLiveSocket` has returned.
      socket = await Future.sync(() => WebSocket.connect(url));
    } catch (_) {
      // What it throws quotes the address. As a browser says it: closed, no reason given.
      return onClose(1006, '');
    }
    if (_closed case final code?) return unawaited(socket.close(code));
    _socket = socket;
    socket.listen(
      (data) => onMessage(data as Object),
      onError: (Object _) {},
      onDone: () => onClose(socket.closeCode ?? 1006, socket.closeReason ?? ''),
    );
    onOpen();
  }

  @override
  void send(String data) => _socket?.add(data);

  @override
  void close([int? code]) {
    _closed = code ?? 1000;
    unawaited(_socket?.close(code));
  }
}
