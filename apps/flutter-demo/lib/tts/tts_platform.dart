// The voice engine of this platform: an isolate over ONNX Runtime's native library off the web,
// onnxruntime-web's WebAssembly in a worker on the web.

export 'tts_platform_web.dart' if (dart.library.io) 'tts_platform_native.dart';
