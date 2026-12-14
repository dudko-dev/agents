// The browser's built-in model: the demo's on-device engine on the web (off the web it is
// llama.cpp, `llama.dart`).
export 'prompt_api_stub.dart' if (dart.library.js_interop) 'prompt_api_web.dart';
