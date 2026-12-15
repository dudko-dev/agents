// The model seam. The TypeScript core takes any AI SDK `LanguageModel`; Dart has no AI SDK, so
// this file is its counterpart: the prompt (system + messages with text, files, tool calls and
// tool results), the call options (tools, a JSON response format, caps, thinking, provider
// options, an abort signal) and the stream a model answers with. A provider is one class that
// implements [LanguageModel]; the built-in ones speak OpenAI-compatible chat completions,
// Anthropic Messages and Google Gemini over plain HTTP (`providers/`), and a host adds its own
// by implementing [LanguageModel] (or registering a factory: `registerProvider`).

import 'dart:async';
import 'dart:typed_data';

import '../abort.dart';
import '../loop_types.dart';

/// One part of a message.
sealed class ContentPart {
  const ContentPart();
}

class TextPart extends ContentPart {
  const TextPart(this.text);
  final String text;
}

/// A picture or a document: bytes or an http(s) URL.
class FilePart extends ContentPart {
  const FilePart({this.data, this.url, required this.mediaType, this.name});
  final Uint8List? data;
  final Uri? url;
  final String mediaType;
  final String? name;
}

/// The model's reasoning in an assistant message. Anthropic signs its thinking: the signature
/// must go back with it in the next request of a tool loop.
class ReasoningPart extends ContentPart {
  const ReasoningPart(this.text, {this.signature});
  final String text;
  final String? signature;
}

class ToolCallPart extends ContentPart {
  const ToolCallPart({
    required this.toolCallId,
    required this.toolName,
    required this.input,
    this.signature,
  });
  final String toolCallId;
  final String toolName;
  final Object? input;

  /// A provider's opaque signature of the call that must go back with it (Gemini's
  /// `thoughtSignature`).
  final String? signature;
}

/// What a tool result is shown to the model as (`ToolResultOutput` of the AI SDK).
class ToolResultOutput {
  const ToolResultOutput(this.type, this.value);

  /// 'text' | 'json' | 'error-text' | 'error-json'
  final String type;
  final Object? value;

  bool get isError => type.startsWith('error');
}

class ToolResultPart extends ContentPart {
  const ToolResultPart({required this.toolCallId, required this.toolName, required this.output});
  final String toolCallId;
  final String toolName;
  final ToolResultOutput output;
}

/// 'system' | 'user' | 'assistant' | 'tool'
class ModelMessage {
  const ModelMessage(this.role, this.content, {this.providerOptions});
  ModelMessage.user(String text) : this('user', [TextPart(text)]);
  ModelMessage.assistant(String text) : this('assistant', [TextPart(text)]);
  final String role;
  final List<ContentPart> content;

  /// Per-message provider options (the AI SDK's `providerOptions` on a message). The Anthropic
  /// provider reads `anthropic.cacheControl` on the LAST message as its cache breakpoint
  /// (`withRollingBreakpoint`).
  final Map<String, Map<String, Object?>>? providerOptions;

  /// The text parts joined.
  String get text => content.whereType<TextPart>().map((p) => p.text).join('\n');
}

/// A tool as a model is offered it: name, description, the JSON Schema of its input.
class ToolSpec {
  const ToolSpec({required this.name, this.description, required this.inputSchema});
  final String name;
  final String? description;
  final Map<String, Object?> inputSchema;
}

/// Structured output: the answer must be a JSON object of [schema].
class JsonResponseFormat {
  const JsonResponseFormat({required this.schema, this.name = 'response', this.description});
  final Map<String, Object?> schema;
  final String name;
  final String? description;
}

/// Provider-keyed options (`providerOptions` of the AI SDK): thinking budgets, cache keys, ...
typedef ProviderOptionsMap = Map<String, Map<String, Object?>>;

/// Everything one model call is given.
class ModelCallOptions {
  const ModelCallOptions({
    this.system,
    this.cacheSystem = false,
    this.cacheLastMessage = false,
    required this.messages,
    this.tools,
    this.toolChoice,
    this.responseFormat,
    this.maxOutputTokens,
    this.temperature,
    this.reasoning,
    this.providerOptions,
    this.abortSignal,
    this.headers,
  });

  final String? system;

  /// Prompt caching: mark the system prompt as a cache breakpoint (Anthropic).
  final bool cacheSystem;

  /// Prompt caching in a tool loop: a rolling cache breakpoint on the newest message, so every
  /// round reads the rounds before it from the cache and writes only the new tail (Anthropic; a
  /// request then holds two breakpoints - the system prompt's and this one).
  final bool cacheLastMessage;
  final List<ModelMessage> messages;
  final List<ToolSpec>? tools;

  /// 'auto' | 'required' | 'none' | a tool name
  final String? toolChoice;
  final JsonResponseFormat? responseFormat;
  final int? maxOutputTokens;
  final double? temperature;

  /// The portable thinking level ('none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' |
  /// 'max').
  final String? reasoning;
  final ProviderOptionsMap? providerOptions;
  final AbortSignal? abortSignal;
  final Map<String, String>? headers;

  ModelCallOptions copyWith({
    List<ModelMessage>? messages,
    List<ToolSpec>? tools,
    int? maxOutputTokens,
    bool clearMaxOutputTokens = false,
  }) => ModelCallOptions(
    system: system,
    cacheSystem: cacheSystem,
    cacheLastMessage: cacheLastMessage,
    messages: messages ?? this.messages,
    tools: tools ?? this.tools,
    toolChoice: toolChoice,
    responseFormat: responseFormat,
    maxOutputTokens: clearMaxOutputTokens ? null : (maxOutputTokens ?? this.maxOutputTokens),
    temperature: temperature,
    reasoning: reasoning,
    providerOptions: providerOptions,
    abortSignal: abortSignal,
    headers: headers,
  );
}

/// One part of a model's streamed answer.
sealed class StreamPart {
  const StreamPart();
}

class TextDeltaPart extends StreamPart {
  const TextDeltaPart(this.text);
  final String text;
}

class ReasoningDeltaPart extends StreamPart {
  const ReasoningDeltaPart(this.text);
  final String text;
}

/// The signature of the reasoning streamed so far (Anthropic's signed thinking).
class ReasoningSignaturePart extends StreamPart {
  const ReasoningSignaturePart(this.signature);
  final String signature;
}

/// A complete tool call: its arguments as the model wrote them (JSON text).
class ToolCallStreamPart extends StreamPart {
  const ToolCallStreamPart({
    required this.toolCallId,
    required this.toolName,
    required this.inputText,
    this.signature,
  });
  final String toolCallId;
  final String toolName;
  final String inputText;
  final String? signature;
}

class FinishPart extends StreamPart {
  const FinishPart({required this.finishReason, required this.usage});

  /// 'stop' | 'length' | 'tool-calls' | 'content-filter' | 'error' | 'other' | 'unknown'
  final String finishReason;
  final Usage usage;
}

/// A whole answer (`doGenerate`).
class ModelResponse {
  const ModelResponse({
    required this.text,
    this.reasoning = '',
    this.reasoningSignature,
    this.toolCalls = const [],
    required this.finishReason,
    required this.usage,
  });
  final String text;
  final String reasoning;
  final String? reasoningSignature;
  final List<ToolCallStreamPart> toolCalls;
  final String finishReason;
  final Usage usage;
}

/// What a stage's model can be given as: a ready [LanguageModel], a `ProviderModelSpec` the
/// registry resolves, or (for a stage) a `StageOverride` layered onto the base spec.
abstract interface class StageInput {}

/// The seam: any model the agent can run on.
abstract class LanguageModel implements StageInput {
  /// The provider's id ('openai.chat', 'anthropic.messages', 'google.generative-ai', a host's).
  /// Read by `selectToolMode`: a local / on-device runtime gets the prompted tool mode.
  String get provider;

  /// The model's id ('gpt-4o-mini', 'claude-haiku-4-5', ...).
  String get modelId;

  /// Stream an answer. The stream ends with one [FinishPart]; a failure is an error of the stream.
  Stream<StreamPart> doStream(ModelCallOptions options);

  /// A whole answer. Default: the stream, collected.
  Future<ModelResponse> doGenerate(ModelCallOptions options) => collectStream(doStream(options));
}

/// A model that runs ON THE DEVICE (`providers/on_device.dart`, or a host's own class). The
/// TypeScript core tells one by its provider id (WebLLM, the browser's built-in model); Dart has
/// neither, so a model says it itself. It gets the prompted tool mode by default
/// (`selectToolMode`), reads no pictures unless its id names a vision model (`supportsImages`),
/// and its own window bounds the run's (`contextWindowOf`).
abstract interface class OnDeviceModel {
  /// The window the model is loaded with, in tokens, when the runtime says (null: unknown).
  int? get contextWindowTokens;
}

/// Collect a stream into a [ModelResponse].
Future<ModelResponse> collectStream(Stream<StreamPart> stream) async {
  final text = StringBuffer();
  final reasoning = StringBuffer();
  String? signature;
  final calls = <ToolCallStreamPart>[];
  var finish = 'unknown';
  var usage = Usage.empty;
  await for (final p in stream) {
    if (p is TextDeltaPart) text.write(p.text);
    if (p is ReasoningDeltaPart) reasoning.write(p.text);
    if (p is ReasoningSignaturePart) signature = p.signature;
    if (p is ToolCallStreamPart) calls.add(p);
    if (p is FinishPart) {
      finish = p.finishReason;
      usage = p.usage;
    }
  }
  return ModelResponse(
    text: text.toString(),
    reasoning: reasoning.toString(),
    reasoningSignature: signature,
    toolCalls: calls,
    finishReason: finish,
    usage: usage,
  );
}

/// An HTTP error of a provider's API (`APICallError`).
class ApiCallError implements Exception {
  ApiCallError({
    required this.message,
    this.statusCode,
    this.responseBody,
    this.url,
    bool? isRetryable,
  }) : isRetryable =
           isRetryable ??
           (statusCode != null &&
               (statusCode == 408 || statusCode == 409 || statusCode == 429 || statusCode >= 500));
  final String message;
  final int? statusCode;
  final String? responseBody;
  final String? url;
  final bool isRetryable;
  String get name => 'AI_APICallError';
  @override
  String toString() => message;
}

/// A label for a model in messages ("gpt-4o (openai.chat)") - `modelLabel`.
String modelLabel(LanguageModel? m) =>
    m == null ? 'this model' : '${m.modelId}${m.provider.isNotEmpty ? ' (${m.provider})' : ''}';
