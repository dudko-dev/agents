import 'dart:js_interop';

import 'package:web/web.dart' as web;

import 'gemini_live_connection.dart';

/// The page's WebSocket.
GeminiLiveSocket openGeminiLiveSocket(
  String url, {
  required void Function() onOpen,
  required void Function(Object data) onMessage,
  required void Function(int code, String reason) onClose,
}) {
  final socket = web.WebSocket(url);
  // Before a message may come: text decoded from a `Blob` would come out of order.
  socket.binaryType = 'arraybuffer';
  socket.onopen = ((web.Event _) => onOpen()).toJS;
  socket.onmessage = ((web.MessageEvent event) {
    final data = event.data;
    if (data.isA<JSString>()) {
      onMessage((data as JSString).toDart);
    } else if (data.isA<JSArrayBuffer>()) {
      onMessage((data as JSArrayBuffer).toDart.asUint8List());
    }
  }).toJS;
  // `onerror` says nothing but the address; `onclose` follows.
  socket.onclose = ((web.CloseEvent event) => onClose(event.code, event.reason)).toJS;
  return _WebSocket(socket);
}

class _WebSocket implements GeminiLiveSocket {
  _WebSocket(this._socket);
  final web.WebSocket _socket;

  @override
  void send(String data) => _socket.send(data.toJS);

  @override
  void close([int? code]) {
    _socket.onopen = _socket.onmessage = _socket.onclose = null;
    _socket.close(code ?? 1000);
  }
}
