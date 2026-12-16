// Where the on-device embedding model lives and runs, per platform: off the web its files under
// the app's support directory and ONNX Runtime's native library in an isolate; on the web the
// Cache API and onnxruntime-web's WebAssembly in a worker.
export 'platform_web.dart' if (dart.library.io) 'platform_native.dart';
