// WebLLM's catalogue in the web build only: nothing of it in a native build.
export 'web_chat_stub.dart' if (dart.library.js_interop) 'web_chat_web.dart';
