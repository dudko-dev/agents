// OpenAI-compatible Chat Completions over plain HTTP: OpenAI itself, OpenRouter, DeepSeek, xAI,
// Qwen (Model Studio), Kimi (Moonshot), and the person's own server (Ollama, LM Studio,
// llama.cpp, vLLM). The wire is what `@ai-sdk/openai-compatible` sends: `messages` with
// `tool_calls` / `tool` turns, `tools` as functions, `response_format: json_schema` for
// structured output, `stream_options.include_usage`, and the streamed `tool_calls` deltas
// accumulated by index.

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
    // nearest one it has). Any other endpoint: the level as it is, nothing for 'none'.
    // The options' own `reasoningEffort` wins, unchanged (the AI SDK's option of that name).
    // OpenAI's models that refuse function tools together with reasoning get 'none' when the
    // request has a tool (every tool here is a function tool; an empty list is no tools).
    final own = opts['reasoningEffort'];
    final effort = providerName == 'openai'
        ? resolveOpenAIChatReasoningEffort(
            modelId: modelId,
            reasoning: o.reasoning,
            ownEffort: own is String ? own : null,
            hasFunctionTools: o.tools?.isNotEmpty ?? false,
          )
        : own is String
        ? own
        : (isCustomReasoning(o.reasoning) && o.reasoning != 'none' ? o.reasoning : null);
    return compact({
      'model': modelId,
      'max_tokens': o.maxOutputTokens,
      'temperature': o.temperature,
      'reasoning_effort': effort,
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
              e.key != 'promptCacheKey')
            e.key: e.value,
      },
    });
  }

  Object? _toolChoice(String? c) => switch (c) {
    null => null,
    'auto' || 'none' || 'required' => c,
    _ => {
      'type': 'function',
      'function': {'name': c},
    },
  };

  List<Map<String, Object?>> _messages(ModelCallOptions o) {
    final out = <Map<String, Object?>>[];
    if (o.system != null && o.system!.isNotEmpty) {
      out.add({'role': 'system', 'content': o.system});
    }
    for (final m in o.messages) {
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
          out.add(
            compact({
              'role': 'assistant',
              'content': text,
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
