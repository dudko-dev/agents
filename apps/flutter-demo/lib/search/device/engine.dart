// What runs the on-device embedding model, on either side of the conditional import: an isolate
// over ONNX Runtime's native library off the web (`engine_native.dart`), a Web Worker over
// onnxruntime-web's WebAssembly on the web (`engine_web.dart`). Texts in (already prefixed), one
// unit vector each out.

/// Why the engine could not make vectors: `missing` (a file is not here, or not its pinned self -
/// then it is deleted) or `failed` (the runtime could not run it: memory, a broken library).
class E5EngineError implements Exception {
  const E5EngineError(this.kind);
  final String kind;
  @override
  String toString() => 'E5EngineError($kind)';
}

abstract class E5Engine {
  /// One unit vector per input (at most `deviceEmbedBatch` of them).
  Future<List<List<double>>> embed(List<String> inputs);

  /// Let the runtime go (the model deleted, the app leaving).
  void close();
}
