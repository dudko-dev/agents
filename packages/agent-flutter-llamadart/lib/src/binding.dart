// The seam between the runtime and the engine: what this package asks of llamadart, as plain
// Dart with no llamadart type in it. `llamadart_binding.dart` is the real one (the ONLY file that
// imports `package:llamadart`); a test gives a scripted one, so the runtime's rules - the load, the
// window, one generation at a time, a stop, the unload - are tested with no native code.

/// How a model file is started.
class LlamaLoadParams {
  const LlamaLoadParams({this.contextSize, this.threads, this.gpuLayers});

  /// The window to start the model with, in tokens (null: the engine's default).
  final int? contextSize;

  /// CPU threads for generation (null: the engine picks).
  final int? threads;

  /// Layers offloaded to a GPU: 0 keeps the model on the CPU, null leaves the engine's default
  /// (everything a GPU the build has can take).
  final int? gpuLayers;
}

/// One turn, as the model's own chat template takes it.
class LlamaBindingMessage {
  const LlamaBindingMessage(this.role, this.text);

  /// 'system' | 'user' | 'assistant'
  final String role;
  final String text;
}

/// One generation.
class LlamaBindingRequest {
  const LlamaBindingRequest({
    required this.messages,
    this.maxTokens,
    this.temperature,
    this.jsonSchema,
    this.enableThinking = false,
  });

  final List<LlamaBindingMessage> messages;
  final int? maxTokens;
  final double? temperature;

  /// The answer must be a JSON value of this schema (grammar-constrained decoding).
  final Map<String, Object?>? jsonSchema;

  /// Whether a model that can think before it answers is let to.
  final bool enableThinking;
}

/// A piece of the answer.
class LlamaBindingChunk {
  const LlamaBindingChunk({
    this.text = '',
    this.thinking = '',
    this.finishReason,
    this.promptTokens,
    this.completionTokens,
  });

  final String text;
  final String thinking;

  /// 'stop' | 'length', on the last piece.
  final String? finishReason;
  final int? promptTokens;
  final int? completionTokens;
}

/// A model in memory.
abstract class LlamaBindingModel {
  /// The window the model runs with, in tokens.
  int? get contextSize;

  /// Write an answer piece by piece. Cancelling the subscription stops the generation.
  Stream<LlamaBindingChunk> generate(LlamaBindingRequest request);

  /// Free the model's memory.
  Future<void> dispose();
}

/// The engine.
abstract class LlamaBinding {
  /// Start the model in the GGUF file at [path].
  Future<LlamaBindingModel> load(String path, LlamaLoadParams params);
}
