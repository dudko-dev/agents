// The parts runtime of this platform: an isolate over ONNX Runtime's native library off the web,
// onnxruntime-web's WebAssembly in the app's worker on the web.

export 'parts_platform_web.dart' if (dart.library.io) 'parts_platform_native.dart';
