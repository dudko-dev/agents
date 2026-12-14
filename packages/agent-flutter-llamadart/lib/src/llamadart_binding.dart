// The real engine: llamadart (llama.cpp behind a Dart API). The ONLY file of this package that
// imports `package:llamadart` - everything else talks to `LlamaBinding`.
//
// llamadart is given a FILE and nothing else: its own model download (`hf://`, a URL) is never
// used here, so every byte that reaches the engine came through this package's guarded download
// or from a path the host chose.

import 'package:llamadart/llamadart.dart';

import 'binding.dart';

/// [LlamaBinding] over llamadart's `LlamaEngine`.
class LlamadartBinding implements LlamaBinding {
  const LlamadartBinding();

  @override
  Future<LlamaBindingModel> load(String path, LlamaLoadParams params) async {
    final defaults = const ModelParams();
    final gpuLayers = params.gpuLayers;
    final engine = await LlamaEngine.load(
      LlamaModel(ModelSource.path(path)),
      params: ModelParams(
        contextSize: params.contextSize ?? defaults.contextSize,
        numberOfThreads: params.threads ?? defaults.numberOfThreads,
        // No layers on a GPU is the CPU, said outright: only the CPU module is loaded.
        device: gpuLayers == 0 ? ComputeDevice.cpu : defaults.device,
        gpuLayers: gpuLayers ?? defaults.gpuLayers,
      ),
    );
    try {
      final window = await engine.getContextSize();
      return _LlamadartModel(engine, window > 0 ? window : null);
    } catch (_) {
      await engine.dispose();
      rethrow;
    }
  }
}

class _LlamadartModel implements LlamaBindingModel {
  _LlamadartModel(this._engine, this.contextSize);

  final LlamaEngine _engine;

  @override
  final int? contextSize;

  @override
  Stream<LlamaBindingChunk> generate(LlamaBindingRequest request) {
    final messages = [
      for (final m in request.messages)
        LlamaChatMessage.fromText(role: _role(m.role), text: m.text),
    ];
    final defaults = const GenerationParams();
    final params = GenerationParams(
      maxTokens: request.maxTokens ?? defaults.maxTokens,
      temp: request.temperature ?? defaults.temp,
    );
    final schema = request.jsonSchema;
    return _run(
      messages,
      params,
      request.enableThinking,
      schema == null
          ? null
          : {
              'type': 'json_schema',
              'json_schema': {'schema': schema},
            },
    );
  }

  /// The engine applies the model's own chat template and streams the answer; cancelling this
  /// stream's subscription cancels the engine's, which stops the generation.
  Stream<LlamaBindingChunk> _run(
    List<LlamaChatMessage> messages,
    GenerationParams params,
    bool enableThinking,
    Map<String, dynamic>? responseFormat,
  ) async* {
    var wrote = false;
    try {
      await for (final chunk in _engine.create(
        messages,
        params: params,
        enableThinking: enableThinking,
        responseFormat: responseFormat,
      )) {
        wrote = true;
        final usage = chunk.usage;
        final reason = chunk.finishReason;
        yield LlamaBindingChunk(
          text: chunk.text,
          thinking: chunk.thinking,
          finishReason: reason == null
              ? null
              : (reason == LlamaFinishReason.length ? 'length' : 'stop'),
          promptTokens: usage?.promptTokens,
          completionTokens: usage?.completionTokens,
        );
      }
    } on LlamaUnsupportedException {
      // A schema the grammar cannot express (or a runtime with no grammar): the schema is a
      // hint, so the answer is written without it and the agent checks it as it always does.
      if (responseFormat == null || wrote) rethrow;
      yield* _run(messages, params, enableThinking, null);
    }
  }

  @override
  Future<void> dispose() => _engine.dispose();
}

LlamaChatRole _role(String role) => switch (role) {
  'system' => LlamaChatRole.system,
  'assistant' => LlamaChatRole.assistant,
  _ => LlamaChatRole.user,
};
