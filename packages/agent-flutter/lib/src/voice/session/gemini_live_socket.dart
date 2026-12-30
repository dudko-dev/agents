// The platform's WebSocket behind the Gemini Live transport's seam: the page's on the web,
// `dart:io`'s elsewhere. The address it is given holds the credential: it is in nothing either
// implementation hands on (`gemini_live_connection.dart`).
export 'gemini_live_socket_io.dart' if (dart.library.js_interop) 'gemini_live_socket_web.dart';
