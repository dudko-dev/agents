// The low-level generation helpers (`llm/generate.ts`): one-shot text, streaming text, and
// structured output checked against a JSON Schema. A structured answer that is not the object
// throws [NoObjectGeneratedError] carrying the usage and the finish reason, so the spend of a
// failed attempt still counts (`usageOfError`).

import 'dart:async';

import '../abort.dart';
import '../loop_types.dart';
import '../parse.dart';
import '../tools/schema.dart';
import '../util.dart';
import 'model.dart';

/// Options shared by the helpers. Give [prompt] OR [messages].
class GenerateOptions {
  const GenerateOptions({
    this.system,
    this.cacheSystem = false,
    this.prompt,
    this.messages,
    this.maxOutputTokens,
    this.temperature,
    this.reasoning,
    this.providerOptions,
    this.abortSignal,
    this.timeoutMs,
  });
  final String? system;
  final bool cacheSystem;
  final String? prompt;
  final List<ModelMessage>? messages;
  final int? maxOutputTokens;
  final double? temperature;
  final String? reasoning;
  final ProviderOptionsMap? providerOptions;
  final AbortSignal? abortSignal;

  /// Time-box the call; combined with [abortSignal] (0 / null = no timeout).
  final int? timeoutMs;

  ModelCallOptions toCall({JsonResponseFormat? responseFormat, AbortSignal? signal}) =>
      ModelCallOptions(
        system: system,
        cacheSystem: cacheSystem,
        messages: messages ?? [ModelMessage.user(prompt ?? '')],
        responseFormat: responseFormat,
        maxOutputTokens: maxOutputTokens,
        temperature: temperature,
        reasoning: reasoning,
        providerOptions: providerOptions,
        abortSignal: signal ?? timeoutSignal(abortSignal, timeoutMs),
      );
}

/// What a text call answered.
class GenerateResult {
  const GenerateResult({
    required this.text,
    required this.usage,
    required this.finishReason,
    this.reasoning = '',
  });
  final String text;
  final Usage usage;
  final String finishReason;
  final String reasoning;
}

// One call of the model under [GenerateOptions.timeoutMs], its timer let go when it answered.
Future<ModelResponse> _bounded(
  LanguageModel model,
  GenerateOptions opts, [
  JsonResponseFormat? responseFormat,
]) async {
  final bound = scopedTimeout(opts.abortSignal, opts.timeoutMs);
  try {
    return await model.doGenerate(
      opts.toCall(responseFormat: responseFormat, signal: bound.signal),
    );
  } finally {
    bound.done();
  }
}

/// One-shot text generation.
Future<GenerateResult> generate(LanguageModel model, GenerateOptions opts) async {
  final r = await _bounded(model, opts);
  return GenerateResult(
    text: r.text,
    usage: r.usage,
    finishReason: r.finishReason,
    reasoning: r.reasoning,
  );
}

/// Streaming text generation: the model's parts, under the call's time limit.
Stream<StreamPart> stream(LanguageModel model, GenerateOptions opts) async* {
  final bound = scopedTimeout(opts.abortSignal, opts.timeoutMs);
  try {
    yield* model.doStream(opts.toCall(signal: bound.signal));
  } finally {
    bound.done();
  }
}

/// A structured answer that is not the object (unparsable, off the schema, no text).
class NoObjectGeneratedError implements Exception {
  NoObjectGeneratedError({
    required this.message,
    this.text,
    required this.usage,
    required this.finishReason,
    this.reasoned = false,
  });
  String message;
  final String? text;
  final Usage usage;
  final String finishReason;

  /// The answer carried reasoning text, which the usage may not count.
  final bool reasoned;
  String get name => 'AI_NoObjectGeneratedError';
  @override
  String toString() => message;
}

/// The validated object and the call's metadata.
class StructuredResult {
  const StructuredResult({
    required this.object,
    required this.text,
    required this.usage,
    required this.finishReason,
    this.reasoning = '',
  });
  final Map<String, Object?> object;
  final String text;
  final Usage usage;
  final String finishReason;
  final String reasoning;
}

/// Structured output constrained to [schema] (a JSON Schema of an object).
Future<StructuredResult> generateStructured(
  LanguageModel model,
  Map<String, Object?> schema,
  GenerateOptions opts,
) async {
  final r = await _bounded(model, opts, JsonResponseFormat(schema: schema));
  // Read by `withReasoningRoom`: the answer carried reasoning the usage may not count.
  final reasoned = r.reasoning.isNotEmpty;
  if (r.text.trim().isEmpty) {
    throw NoObjectGeneratedError(
      message: 'No object generated: the model did not return a response.',
      text: r.text,
      usage: r.usage,
      finishReason: r.finishReason,
      reasoned: reasoned,
    );
  }
  final object = parseJsonObject(r.text.trim());
  if (object == null) {
    throw NoObjectGeneratedError(
      message: 'No object generated: could not parse the response.',
      text: r.text,
      usage: r.usage,
      finishReason: r.finishReason,
      reasoned: reasoned,
    );
  }
  final problem = validateJsonSchema(schema, object);
  if (problem != null) {
    throw NoObjectGeneratedError(
      message: 'No object generated: response did not match schema. ($problem)',
      text: r.text,
      usage: r.usage,
      finishReason: r.finishReason,
      reasoned: reasoned,
    );
  }
  return StructuredResult(
    object: (stripUnknown(schema, object) as Map).cast<String, Object?>(),
    text: r.text,
    usage: r.usage,
    finishReason: r.finishReason,
    reasoning: r.reasoning,
  );
}

/// What a call that FAILED still cost (`usageOfError`).
Usage usageOfError(Object? err) => err is NoObjectGeneratedError ? err.usage : Usage.empty;
