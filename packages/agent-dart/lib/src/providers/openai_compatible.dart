// OpenAI-compatible Chat Completions over plain HTTP: OpenAI itself, OpenRouter, DeepSeek, xAI,
// Qwen (Model Studio), Kimi (Moonshot), and the person's own server (Ollama, LM Studio,
// llama.cpp, vLLM). The wire is what `@ai-sdk/openai-compatible` sends: `messages` with
// `tool_calls` / `tool` turns, `tools` as functions, `response_format: json_schema` for
// structured output, `stream_options.include_usage`, and the streamed `tool_calls` deltas
// accumulated by index. A thinking level for DeepSeek and Kimi goes as their own packages
// send it.

import 'dart:convert';

import 'package:http/http.dart' as http;

import '../abort.dart';
import '../json.dart';
import '../llm/model.dart';
import '../loop_types.dart';
import 'http_util.dart';
import 'openai_reasoning.dart';
import 'reasoning.dart';

class OpenAICompatibleModel extends LanguageModel {
  OpenAICompatibleModel({
    required this.modelId,
    required String baseURL,
    this.apiKey,
    this.headers = const {},
    this.providerName = 'openai-compatible',
    http.Client? client,
    this.maxRetries = defaultMaxRetries,
    this.reasoningHistory = ReasoningHistory.none,
    this.transformRequestBody,
  }) : baseURL = baseURL.replaceAll(RegExp(r'/+$'), ''),
       _client = client;

  @override
  final String modelId;
  final String baseURL;
  final String? apiKey;
  final Map<String, String> headers;

  /// The provider's name: the model's `provider` is `<name>.chat` (as the AI SDK names it).
  final String providerName;
  final int maxRetries;
  final http.Client? _client;

  /// Whether an assistant turn's reasoning goes back as `reasoning_content` (the AI SDK's
  /// packages differ: see [ReasoningHistory]).
  final ReasoningHistory reasoningHistory;

  /// A last change of the request body, for an endpoint that takes it otherwise (the AI SDK's
  /// `transformRequestBody`).
  final Map<String, Object?> Function(Map<String, Object?> body)? transformRequestBody;

  @override
  String get provider => '$providerName.chat';

  http.Client get _http => _client ?? _defaultClient;
  static final http.Client _defaultClient = http.Client();

  Map<String, String> get _headers => {
    if (apiKey != null && apiKey!.isNotEmpty) 'authorization': 'Bearer $apiKey',
    ...headers,
  };

  /// The request body (public for tests).
  Map<String, Object?> requestBody(ModelCallOptions o, {required bool stream}) {
    final opts = o.providerOptions?[providerName] ?? o.providerOptions?['openai'] ?? const {};
    // OpenAI itself: the effort this model has (the AI SDK's table - a level it lacks becomes the
    // nearest one it has). Another provider: see [_reasoningOfRequest].
    // The options' own `reasoningEffort` wins (the AI SDK's option of that name).
    // OpenAI's models that refuse function tools together with reasoning get 'none' when the
    // request has a tool (every tool here is a function tool; an empty list is no tools).
    final own = opts['reasoningEffort'] is String ? opts['reasoningEffort']! as String : null;
    final sent = providerName == 'openai'
        ? (
            effort: resolveOpenAIChatReasoningEffort(
              modelId: modelId,
              reasoning: o.reasoning,
              ownEffort: own,
              hasFunctionTools: o.tools?.isNotEmpty ?? false,
            ),
            thinking: null,
          )
        : _reasoningOfRequest(o.reasoning, own, opts['thinking']);
    final effort = sent.effort;
    // OpenAI's reasoning models take the output cap as `max_completion_tokens` and refuse
    // `max_tokens`; a temperature only where the model takes one (the AI SDK's rules).
    final reasons = providerName == 'openai' && openaiReasoningEfforts(modelId) != null;
    final noTemperature =
        _fixedSampling ||
        (providerName == 'openai' && !openaiChatTakesTemperature(modelId, effort));
    final body = compact({
      'model': modelId,
      reasons ? 'max_completion_tokens' : 'max_tokens': o.maxOutputTokens,
      'temperature': noTemperature ? null : o.temperature,
      'reasoning_effort': effort,
      'thinking': sent.thinking == null ? null : {'type': sent.thinking},
      // OpenAI's cache routing key (`promptCaching`): OpenAI's own API only - another endpoint
      // may refuse a field it does not know.
      'prompt_cache_key': providerName == 'openai'
          ? o.providerOptions?['openai']?['promptCacheKey']
          : null,
      'response_format': o.responseFormat == null
          ? null
          : {
              'type': 'json_schema',
              'json_schema': compact({
                'schema': o.responseFormat!.schema,
                'name': o.responseFormat!.name,
                'description': o.responseFormat!.description,
              }),
            },
      'messages': _messages(o),
      'tools': o.tools == null || o.tools!.isEmpty
          ? null
          : [
              for (final t in o.tools!)
                {
                  'type': 'function',
                  'function': compact({
                    'name': t.name,
                    'description': t.description,
                    'parameters': t.inputSchema,
                  }),
                },
            ],
      'tool_choice': o.tools == null || o.tools!.isEmpty ? null : _toolChoice(o.toolChoice),
      if (stream) 'stream': true,
      if (stream) 'stream_options': {'include_usage': true},
      // `reasoningSummary` is the Responses API's (what `thinking` asks of the AI SDK's OpenAI
      // provider): Chat Completions has no such field and refuses a body that carries it.
      ...{
        for (final e in opts.entries)
          if (e.key != 'reasoningEffort' &&
              e.key != 'reasoningSummary' &&
              e.key != 'promptCacheKey' &&
              !(e.key == 'thinking' && _ownThinking))
            e.key: e.value,
      },
    });
    return transformRequestBody?.call(body) ?? body;
  }

  /// The providers whose `thinking` option is read into the request, not copied into it.
  bool get _ownThinking => providerName == 'deepseek' || providerName == 'moonshotai';

  /// What a level is in the request of a provider that is not OpenAI, as its AI SDK package says
  /// it (copies: `@ai-sdk/deepseek` 3.0.105, `@ai-sdk/moonshotai` 3.0.111,
  /// `@ai-sdk/openai-compatible` 3.0.112). [own] is the call's `reasoningEffort` option and
  /// [asked] its `thinking` option: both win over the level. `effort` goes out as
  /// `reasoning_effort`, `thinking` as `thinking: {type}`.
  ({String? effort, String? thinking}) _reasoningOfRequest(
    String? level,
    String? own,
    Object? asked,
  ) {
    final custom = isCustomReasoning(level);
    final toggle = custom ? (level == 'none' ? 'disabled' : 'enabled') : null;
    final type = asked is Map && asked['type'] is String ? asked['type'] as String : null;
    String? mapped() => level == 'none' ? null : mapReasoningToProviderEffort(level, _lowHighMax);
    switch (providerName) {
      case 'deepseek':
        final thinking = type == 'adaptive' ? 'enabled' : type ?? toggle;
        final effort = switch (own) {
          'medium' => 'high',
          'xhigh' => 'max',
          null => mapped(),
          _ => own,
        };
        return (effort: thinking == 'disabled' ? null : effort, thinking: thinking);
      case 'moonshotai':
        // Its catalog: how each model's thinking is asked for.
        if (modelId.startsWith('moonshot-v1-')) return (effort: null, thinking: null);
        return switch (modelId) {
          'kimi-k2.5' || 'kimi-k2.6' => (effort: null, thinking: type ?? toggle),
          // Always thinks, and takes no 'disabled'.
          'kimi-k2.7-code' ||
          'kimi-k2.7-code-highspeed' => (effort: null, thinking: type == 'enabled' ? type : null),
          // Always reasons: 'none' is the lowest effort.
          'kimi-k3' || 'kimi-k3.1-pro' || 'kimi-k3.1-pro-highspeed' => (
            effort: own ?? mapReasoningToProviderEffort(level, _lowHighMax),
            thinking: null,
          ),
          // Not listed: the API decides.
          _ => (effort: own ?? mapped(), thinking: type ?? (level == 'none' ? 'disabled' : null)),
        };
      // No Chat Completions rule to copy (their SDKs ask these another way): the level as it
      // is, nothing for 'none'.
      case 'openrouter' || 'xai' || 'gateway':
        return (effort: own ?? (custom && level != 'none' ? level : null), thinking: null);
      // `@ai-sdk/openai-compatible` (Qwen, the Cloudflare gateway, your server): the level as it
      // is, 'none' included.
      default:
        return (effort: own ?? (custom ? level : null), thinking: null);
    }
  }

  static const _lowHighMax = ['low', 'high', 'max'];

  Object? _toolChoice(String? c) => switch (c) {
    null => null,
    'auto' || 'none' || 'required' => c,
    _ => {
      'type': 'function',
      'function': {'name': c},
    },
  };

  /// Moonshot's models whose sampling is fixed (`@ai-sdk/moonshotai`'s catalog, `sampling:
  /// false`): a temperature is left out, as the SDK leaves it out.
  bool get _fixedSampling =>
      reasoningHistory == ReasoningHistory.moonshot && moonshotFixedSampling.contains(modelId);

  List<Map<String, Object?>> _messages(ModelCallOptions o) {
    final out = <Map<String, Object?>>[];
    var lastUser = -1;
    for (var i = o.messages.length - 1; i >= 0; i--) {
      if (o.messages[i].role == 'user') {
        lastUser = i;
        break;
      }
    }
    final deepseekV4 = !deepseekLegacyModel.hasMatch(modelId);
    var index = -1;
    if (o.system != null && o.system!.isNotEmpty) {
      out.add({'role': 'system', 'content': o.system});
    }
    for (final m in o.messages) {
      index++;
      switch (m.role) {
        case 'system':
          out.add({'role': 'system', 'content': m.text});
        case 'user':
          final onlyText = m.content.every((p) => p is TextPart);
          if (onlyText && m.content.length == 1) {
            out.add({'role': 'user', 'content': (m.content.first as TextPart).text});
          } else {
            out.add({
              'role': 'user',
              'content': [
                for (final p in m.content)
                  if (p is TextPart)
                    {'type': 'text', 'text': p.text}
                  else if (p is FilePart)
                    _filePart(p),
              ],
            });
          }
        case 'assistant':
          final text = m.content.whereType<TextPart>().map((p) => p.text).join();
          final calls = m.content.whereType<ToolCallPart>().toList();
          final reasoning = _reasoningOf(m, before: index <= lastUser, deepseekV4: deepseekV4);
          out.add(
            compact({
              'role': 'assistant',
              'content': text,
              'reasoning_content': reasoning,
              'tool_calls': calls.isEmpty
                  ? null
                  : [
                      for (final c in calls)
                        {
                          'id': c.toolCallId,
                          'type': 'function',
                          'function': {'name': c.toolName, 'arguments': jsonStringify(c.input)},
                        },
                    ],
            }),
          );
        case 'tool':
          for (final p in m.content.whereType<ToolResultPart>()) {
            out.add({
              'role': 'tool',
              'tool_call_id': p.toolCallId,
              'content': toolOutputText(p.output),
            });
          }
      }
    }
    return out;
  }

  /// The `reasoning_content` of an assistant turn, as the AI SDK package of this provider sends
  /// it: `@ai-sdk/openai-compatible` and `@ai-sdk/moonshotai` - the turn's reasoning when there
  /// is any; `@ai-sdk/deepseek` - V4 and newer: on every turn (an empty one when the turn had
  /// none), an older model (`deepseek-chat`, `deepseek-reasoner`, v1-v3): never before the last
  /// user message.
  String? _reasoningOf(ModelMessage m, {required bool before, required bool deepseekV4}) {
    final parts = m.content.whereType<ReasoningPart>().toList();
    switch (reasoningHistory) {
      case ReasoningHistory.none:
        return null;
      case ReasoningHistory.nonEmpty || ReasoningHistory.moonshot:
        final text = parts.map((p) => p.text).join();
        return text.isEmpty ? null : text;
      case ReasoningHistory.deepseek:
        final kept = before && !deepseekV4 ? const <ReasoningPart>[] : parts;
        if (kept.isEmpty) return deepseekV4 ? '' : null;
        return kept.map((p) => p.text).join();
    }
  }

  Map<String, Object?> _filePart(FilePart p) {
    final url = p.url?.toString() ?? 'data:${p.mediaType};base64,${base64Encode(p.data ?? [])}';
    if (p.mediaType.startsWith('image/')) {
      return {
        'type': 'image_url',
        'image_url': {'url': url},
      };
    }
    return {
      'type': 'file',
      'file': compact({'filename': p.name, 'file_data': url}),
    };
  }

  static String mapFinish(Object? r) => switch (r) {
    'stop' => 'stop',
    'length' => 'length',
    'content_filter' => 'content-filter',
    'function_call' || 'tool_calls' => 'tool-calls',
    null => 'unknown',
    _ => 'other',
  };

  static Usage usageOf(Object? u) {
    final m = asObject(u);
    if (m == null) return Usage.empty;
    final input = (m['prompt_tokens'] as num?)?.toInt() ?? 0;
    final output = (m['completion_tokens'] as num?)?.toInt() ?? 0;
    final pd = asObject(m['prompt_tokens_details']);
    final cd = asObject(m['completion_tokens_details']);
    return Usage(
      inputTokens: input,
      outputTokens: output,
      totalTokens: (m['total_tokens'] as num?)?.toInt() ?? input + output,
      reasoningTokens: (cd?['reasoning_tokens'] as num?)?.toInt() ?? 0,
      cachedInputTokens: (pd?['cached_tokens'] as num?)?.toInt() ?? 0,
    );
  }

  Uri get _url => Uri.parse('$baseURL/chat/completions');

  @override
  Future<ModelResponse> doGenerate(ModelCallOptions options) async {
    final res = await postJson(
      _http,
      _url,
      {..._headers, ...?options.headers},
      requestBody(options, stream: false),
      signal: options.abortSignal,
      maxRetries: maxRetries,
    );
    final j = await readJson(res, options.abortSignal);
    final choice = asObject((j['choices'] as List<Object?>?)?.firstOrNull) ?? const {};
    final msg = asObject(choice['message']) ?? const {};
    final calls = <ToolCallStreamPart>[];
    var i = 0;
    for (final c in (msg['tool_calls'] as List<Object?>?) ?? const []) {
      final call = asObject(c)!;
      final fn = asObject(call['function']) ?? const {};
      calls.add(
        ToolCallStreamPart(
          toolCallId: (call['id'] as String?) ?? 'call_${i++}',
          toolName: (fn['name'] as String?) ?? '',
          inputText: (fn['arguments'] as String?) ?? '',
        ),
      );
    }
    return ModelResponse(
      text: (msg['content'] as String?) ?? '',
      reasoning: (msg['reasoning_content'] as String?) ?? (msg['reasoning'] as String?) ?? '',
      toolCalls: calls,
      finishReason: mapFinish(choice['finish_reason']),
      usage: usageOf(j['usage']),
    );
  }

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final signal = options.abortSignal;
    final res = await postJson(
      _http,
      _url,
      {..._headers, ...?options.headers},
      requestBody(options, stream: true),
      signal: signal,
      maxRetries: maxRetries,
    );
    final calls = <int, ({String id, String name, StringBuffer args})>{};
    var finish = 'unknown';
    var usage = Usage.empty;
    try {
      await for (final ev in readSse(res.stream, signal: signal)) {
        if (ev.data == '[DONE]') break;
        final chunk = asObject(tryJsonDecode(ev.data));
        if (chunk == null) continue;
        if (chunk['error'] != null) {
          final e = asObject(chunk['error']);
          throw ApiCallError(message: (e?['message'] as String?) ?? ev.data);
        }
        if (chunk['usage'] != null) usage = usageOf(chunk['usage']);
        for (final c in (chunk['choices'] as List<Object?>?) ?? const []) {
          final choice = asObject(c)!;
          final delta = asObject(choice['delta']) ?? const {};
          final reasoning = delta['reasoning_content'] ?? delta['reasoning'];
          if (reasoning is String && reasoning.isNotEmpty) yield ReasoningDeltaPart(reasoning);
          final content = delta['content'];
          if (content is String && content.isNotEmpty) yield TextDeltaPart(content);
          for (final t in (delta['tool_calls'] as List<Object?>?) ?? const []) {
            final tc = asObject(t)!;
            final index = (tc['index'] as num?)?.toInt() ?? calls.length;
            final fn = asObject(tc['function']) ?? const {};
            final known = calls[index];
            if (known == null) {
              calls[index] = (
                id: (tc['id'] as String?) ?? 'call_$index',
                name: (fn['name'] as String?) ?? '',
                args: StringBuffer((fn['arguments'] as String?) ?? ''),
              );
            } else {
              final a = fn['arguments'];
              if (a is String) known.args.write(a);
            }
          }
          if (choice['finish_reason'] != null) finish = mapFinish(choice['finish_reason']);
        }
      }
    } on http.RequestAbortedException {
      throw signal?.reason ?? AbortError();
    } on http.ClientException {
      if (signal?.aborted == true) throw signal!.reason ?? AbortError();
      rethrow;
    }
    final indexes = calls.keys.toList()..sort();
    for (final i in indexes) {
      final c = calls[i]!;
      yield ToolCallStreamPart(toolCallId: c.id, toolName: c.name, inputText: c.args.toString());
    }
    yield FinishPart(finishReason: finish, usage: usage);
  }
}

/// How an assistant turn's reasoning goes back to the provider (`reasoning_content`).
enum ReasoningHistory {
  /// Not at all: OpenAI's Chat Completions, xAI, the gateway.
  none,

  /// When the turn has any (`@ai-sdk/openai-compatible`: your server, Qwen).
  nonEmpty,

  /// When the turn has any, and the fixed-sampling models without a temperature
  /// (`@ai-sdk/moonshotai`: Kimi).
  moonshot,

  /// `@ai-sdk/deepseek`'s rule ([deepseekLegacyModel]).
  deepseek,
}

/// The ids `@ai-sdk/deepseek` (3.0.94) gives the pre-V4 protocol (`deepseek-chat`,
/// `deepseek-reasoner`, v1-v3): their reasoning before the last user message is dropped; every
/// other id sends `reasoning_content` on every assistant turn.
final deepseekLegacyModel = RegExp(
  r'(^|[/.])deepseek-(?:chat|reasoner|v[1-3](?:\.\d+)?)(?=[-/:.]|$)',
);

/// The models `@ai-sdk/moonshotai` (3.0.100) lists with fixed sampling.
const moonshotFixedSampling = {
  'kimi-k2.5',
  'kimi-k2.6',
  'kimi-k2.7-code',
  'kimi-k2.7-code-highspeed',
  'kimi-k3',
  'kimi-k3.1-pro',
  'kimi-k3.1-pro-highspeed',
};
