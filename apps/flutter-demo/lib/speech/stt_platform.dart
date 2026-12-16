// The speech engine of this platform: an isolate over ONNX Runtime's native library off the web,
// onnxruntime-web's WebAssembly in a worker on the web.

export 'stt_platform_web.dart' if (dart.library.io) 'stt_platform_native.dart';
