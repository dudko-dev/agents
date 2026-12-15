// Anthropic Messages over plain HTTP: `system` as blocks (a cache breakpoint when prompt caching
// is on), alternating user / assistant turns with `tool_use` / `tool_result` blocks, signed
// `thinking` blocks sent back as they came, tools with `input_schema`, and structured output as
// `output_config.format`, or a forced `json` tool where the model or the schema does not take
// native output (`anthropic_structured.dart`, as `@ai-sdk/anthropic` decides).

import 'dart:convert';

import 'package:http/http.dart' as http;

import '../abort.dart';
import '../caching.dart';
import '../json.dart';
import '../llm/model.dart';
import '../llm/preserved_thinking.dart';
import '../loop_types.dart';
import '../thinking.dart';
import 'anthropic_structured.dart';
import 'anthropic_thinking.dart';
import 'http_util.dart';

export 'anthropic_thinking.dart' show anthropicLevelBudgets;

/// The opt-in header Anthropic's API needs to answer a browser's call (CORS): the registry and
/// the model listing send it on every platform, as the web core does.
const anthropicBrowserAccess = {'anthropic-dangerous-direct-browser-access': 'true'};

const _jsonTool = 'json';

class AnthropicModel extends LanguageModel implements ThinkingModeModel {
  AnthropicModel({
    required this.modelId,
    this.apiKey,
    String? baseURL,
    this.headers = const {},
    http.Client? client,
    this.maxRetries = defaultMaxRetries,
    this.defaultMaxTokens = 4096,
  }) : baseURL = (baseURL ?? 'https://api.anthropic.com/v1').replaceAll(RegExp(r'/+$'), ''),
       _client = client;

  @override
  final String modelId;
  final String? apiKey;
  final String baseURL;
  final Map<String, String> headers;
  final int maxRetries;

  /// `max_tokens` when the call sets no cap (the API requires one).
  final int defaultMaxTokens;
  final http.Client? _client;

  @override
  String get provider => 'anthropic.messages';

  http.Client get _http => _client ?? _defaultClient;
  static final http.Client _defaultClient = http.Client();

  Map<String, String> get _headers => {
    'anthropic-version': '2023-06-01',
    if (apiKey != null && apiKey!.isNotEmpty) 'x-api-key': apiKey!,
    ...headers,
  };

  /// What a call sends about thinking (`anthropic_thinking.dart`): the portable level and the
  /// host's `providerOptions.anthropic.thinking` / `effort`, as the model takes them.
  AnthropicThinkingRequest thinkingRequest({
    String? reasoning,
    Map<String, Map<String, Object?>>? providerOptions,
  }) {
    final options = providerOptions?['anthropic'];
    final effort = options?['effort'];
    return resolveAnthropicThinking(
      modelId,
      reasoning: reasoning,
      thinking: asObject(options?['thinking']),
      effort: effort is String ? effort : null,
    );
  }

  @override
  String? thinkingModeFor({String? reasoning, Map<String, Map<String, Object?>>? providerOptions}) {
    final t = thinkingRequest(reasoning: reasoning, providerOptions: providerOptions);
    if (t.type == 'enabled') return 'enabled';
    if (t.isAdaptive || (t.thinking == null && reasonsByDefault(modelId))) return 'adaptive';
    return null;
  }

  /// How a call asks for structured output and which tool choice it sends
  /// (`anthropic_structured.dart`).
  AnthropicToolPlan toolPlan(ModelCallOptions o) {
    final row = anthropicThinkingModel(modelId);
    final thinking = thinkingRequest(reasoning: o.reasoning, providerOptions: o.providerOptions);
    final mode = o.providerOptions?['anthropic']?['structuredOutputMode'];
    return planAnthropicTools(
      nativeStructuredOutput: row.nativeStructuredOutput,
      forcedToolUse: row.forcedToolUse,
      budgetThinking: thinking.type == 'enabled',
      responseSchema: o.responseFormat?.schema,
      toolChoice: o.toolChoice,
      structuredOutputMode: mode is String ? mode : null,
      hasTools: o.tools?.isNotEmpty ?? false,
    );
  }

  /// The request body (public for tests).
  Map<String, Object?> requestBody(ModelCallOptions o, {required bool stream}) {
    final thinking = thinkingRequest(reasoning: o.reasoning, providerOptions: o.providerOptions);
    final row = anthropicThinkingModel(modelId);
    final budget = thinking.budgetTokens;
    // Claude 5 thinks adaptively when `thinking` is left out (`reasonsByDefault`).
    final adaptive =
        thinking.isAdaptive || (thinking.thinking == null && reasonsByDefault(modelId));
    final thinks = adaptive || thinking.type == 'enabled';
    // No cap asked for: a model that thinks adaptively gets its own output limit (the SDK's
    // default), so the thinking does not eat a small default; a budget is added on top.
    var maxTokens =
        (o.maxOutputTokens ?? (adaptive ? row.maxOutputTokens : defaultMaxTokens)) + (budget ?? 0);
    if (row.known && maxTokens > row.maxOutputTokens) maxTokens = row.maxOutputTokens;
    final plan = toolPlan(o);
    final json = plan.jsonTool;
    // The cache lifetime the agent asked for (`promptCaching.ttl`), on every breakpoint.
    final asked = asObject(o.providerOptions?['anthropic']?['cacheControl'])?['ttl'];
    final breakpoint = cacheBreakpoint(asked is String ? asked : null);
    final messages = _messages(o);
    // A breakpoint the conversation itself carries (`withRollingBreakpoint`): on its last message.
    final own = o.messages.isEmpty
        ? null
        : asObject(o.messages.last.providerOptions?['anthropic']?['cacheControl']);
    if ((o.cacheLastMessage || own != null) && messages.isNotEmpty) {
      // The rolling breakpoint: the last block of the newest message.
      final blocks = messages.last['content'] as List<Map<String, Object?>>;
      if (blocks.isNotEmpty) {
        final ttl = own?['ttl'];
        blocks.last['cache_control'] = own == null
            ? breakpoint
            : cacheBreakpoint(ttl is String ? ttl : (asked is String ? asked : null));
      }
    }
    final tools = [
      for (final t in o.tools ?? const <ToolSpec>[])
        if (!plan.noTools && (plan.onlyTool == null || t.name == plan.onlyTool))
          compact({'name': t.name, 'description': t.description, 'input_schema': t.inputSchema}),
      if (json)
        {
          'name': _jsonTool,
          'description': 'Respond with a JSON object.',
          'input_schema': o.responseFormat!.schema,
        },
    ];
    final extra = Map<String, Object?>.of(o.providerOptions?['anthropic'] ?? const {})
      ..remove('thinking')
      ..remove('effort')
      ..remove('structuredOutputMode')
      ..remove('cacheControl');
    final outputConfig = thinking.effort == null && plan.nativeFormat == null
        ? null
        : {
            ...?asObject(extra.remove('output_config')),
            'effort': ?thinking.effort,
            'format': ?plan.nativeFormat,
          };
    return compact({
      'model': modelId,
      'max_tokens': maxTokens,
      // Refused while the model thinks, and by the models that take no sampling at all.
      'temperature': thinks || row.rejectsSampling ? null : o.temperature,
      'thinking': thinking.thinking,
      'system': o.system == null || o.system!.isEmpty
          ? null
          : [
              compact({
                'type': 'text',
                'text': o.system,
                'cache_control': o.cacheSystem ? breakpoint : null,
              }),
            ],
      'messages': messages,
      'tools': tools.isEmpty ? null : tools,
      'tool_choice': plan.toolChoice,
      if (stream) 'stream': true,
      ...extra,
      'output_config': outputConfig,
    });
  }

  List<Map<String, Object?>> _messages(ModelCallOptions o) {
    final out = <Map<String, Object?>>[];
    void push(String role, List<Map<String, Object?>> blocks) {
      if (blocks.isEmpty) return;
      // Consecutive turns of one role are one turn on this API (tool results + a user message).
      if (out.isNotEmpty && out.last['role'] == role) {
        (out.last['content'] as List<Map<String, Object?>>).addAll(blocks);
      } else {
        out.add({'role': role, 'content': blocks});
      }
    }

    for (final m in o.messages) {
      switch (m.role) {
        case 'system':
          push('user', [
            {'type': 'text', 'text': m.text},
          ]);
        case 'user':
          push('user', [
            for (final p in m.content)
              if (p is TextPart)
                {'type': 'text', 'text': p.text}
              else if (p is FilePart)
                _filePart(p),
          ]);
        case 'assistant':
          push('assistant', [
            for (final p in m.content)
              if (p is ReasoningPart && p.signature != null)
                {'type': 'thinking', 'thinking': p.text, 'signature': p.signature}
              else if (p is TextPart && p.text.isNotEmpty)
                {'type': 'text', 'text': p.text}
              else if (p is ToolCallPart)
                {
                  'type': 'tool_use',
                  'id': p.toolCallId,
                  'name': p.toolName,
                  'input': p.input ?? {},
                },
          ]);
        case 'tool':
          push('user', [
            for (final p in m.content.whereType<ToolResultPart>())
              compact({
                'type': 'tool_result',
                'tool_use_id': p.toolCallId,
                'content': toolOutputText(p.output),
                'is_error': p.output.isError ? true : null,
              }),
          ]);
      }
    }
    return out;
  }

  Map<String, Object?> _filePart(FilePart p) {
    final type = p.mediaType.startsWith('image/') ? 'image' : 'document';
    final source = p.url != null
        ? {'type': 'url', 'url': '${p.url}'}
        : {'type': 'base64', 'media_type': p.mediaType, 'data': base64Encode(p.data ?? [])};
    return {'type': type, 'source': source};
  }

  static String mapFinish(Object? r, {required bool json}) => switch (r) {
    'end_turn' || 'stop_sequence' || 'pause_turn' => 'stop',
    'max_tokens' || 'model_context_window_exceeded' => 'length',
    'tool_use' => json ? 'stop' : 'tool-calls',
    'refusal' => 'content-filter',
    null => 'unknown',
    _ => 'other',
  };

  static Usage usageOf(Map<String, Object?>? u, {int? outputOverride}) {
    if (u == null) return Usage.empty;
    final input = (u['input_tokens'] as num?)?.toInt() ?? 0;
    final write = (u['cache_creation_input_tokens'] as num?)?.toInt() ?? 0;
    final read = (u['cache_read_input_tokens'] as num?)?.toInt() ?? 0;
    final output = outputOverride ?? (u['output_tokens'] as num?)?.toInt() ?? 0;
    return Usage(
      inputTokens: input + write + read,
      outputTokens: output,
      cachedInputTokens: read,
      cacheWriteTokens: write,
    );
  }

  Uri get _url => Uri.parse('$baseURL/messages');

  @override
  Future<ModelResponse> doGenerate(ModelCallOptions options) async {
    final json = toolPlan(options).jsonTool;
    final res = await postJson(
      _http,
      _url,
      {..._headers, ...?options.headers},
      requestBody(options, stream: false),
      signal: options.abortSignal,
      maxRetries: maxRetries,
    );
    final j = await readJson(res, options.abortSignal);
    final text = StringBuffer();
    final reasoning = StringBuffer();
    String? signature;
    final calls = <ToolCallStreamPart>[];
    for (final b in (j['content'] as List<Object?>?) ?? const []) {
      final block = asObject(b)!;
      switch (block['type']) {
        case 'text':
          text.write(block['text'] ?? '');
        case 'thinking':
          reasoning.write(block['thinking'] ?? '');
          signature = block['signature'] as String?;
        case 'tool_use':
          if (json && block['name'] == _jsonTool) {
            text.write(jsonStringify(block['input']));
          } else {
            calls.add(
              ToolCallStreamPart(
                toolCallId: block['id'] as String,
                toolName: block['name'] as String,
                inputText: jsonStringify(block['input']),
              ),
            );
          }
      }
    }
    return ModelResponse(
      text: text.toString(),
      reasoning: reasoning.toString(),
      reasoningSignature: signature,
      toolCalls: calls,
      finishReason: mapFinish(j['stop_reason'], json: json),
      usage: usageOf(asObject(j['usage'])),
    );
  }

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final signal = options.abortSignal;
    final json = toolPlan(options).jsonTool;
    final res = await postJson(
      _http,
      _url,
      {..._headers, ...?options.headers},
      requestBody(options, stream: true),
      signal: signal,
      maxRetries: maxRetries,
    );
    final blocks = <int, ({String type, String? id, String? name, StringBuffer input})>{};
    Map<String, Object?>? startUsage;
    var output = 0;
    var finish = 'unknown';
    try {
      await for (final ev in readSse(res.stream, signal: signal)) {
        final d = asObject(tryJsonDecode(ev.data));
        if (d == null) continue;
        switch (d['type']) {
          case 'error':
            final e = asObject(d['error']);
            throw ApiCallError(message: (e?['message'] as String?) ?? ev.data);
          case 'message_start':
            startUsage = asObject(asObject(d['message'])?['usage']);
            output = (startUsage?['output_tokens'] as num?)?.toInt() ?? 0;
          case 'content_block_start':
            final b = asObject(d['content_block']) ?? const {};
            final index = (d['index'] as num).toInt();
            blocks[index] = (
              type: b['type'] as String? ?? '',
              id: b['id'] as String?,
              name: b['name'] as String?,
              input: StringBuffer(),
            );
            if (b['type'] == 'text' && (b['text'] as String? ?? '').isNotEmpty) {
              yield TextDeltaPart(b['text'] as String);
            }
          case 'content_block_delta':
            final index = (d['index'] as num).toInt();
            final delta = asObject(d['delta']) ?? const {};
            final block = blocks[index];
            switch (delta['type']) {
              case 'text_delta':
                yield TextDeltaPart(delta['text'] as String? ?? '');
              case 'thinking_delta':
                yield ReasoningDeltaPart(delta['thinking'] as String? ?? '');
              case 'signature_delta':
                yield ReasoningSignaturePart(delta['signature'] as String? ?? '');
              case 'input_json_delta':
                final part = delta['partial_json'] as String? ?? '';
                if (json && block?.name == _jsonTool) {
                  if (part.isNotEmpty) yield TextDeltaPart(part);
                } else {
                  block?.input.write(part);
                }
            }
          case 'content_block_stop':
            final index = (d['index'] as num).toInt();
            final block = blocks[index];
            if (block != null && block.type == 'tool_use' && !(json && block.name == _jsonTool)) {
              final input = block.input.toString();
              yield ToolCallStreamPart(
                toolCallId: block.id ?? 'toolu_$index',
                toolName: block.name ?? '',
                inputText: input.isEmpty ? '{}' : input,
              );
            }
          case 'message_delta':
            final delta = asObject(d['delta']) ?? const {};
            if (delta['stop_reason'] != null) {
              finish = mapFinish(delta['stop_reason'], json: json);
            }
            final u = asObject(d['usage']);
            if (u?['output_tokens'] is num) output = (u!['output_tokens'] as num).toInt();
        }
      }
    } on http.RequestAbortedException {
      throw signal?.reason ?? AbortError();
    } on http.ClientException {
      if (signal?.aborted == true) throw signal!.reason ?? AbortError();
      rethrow;
    }
    yield FinishPart(
      finishReason: finish,
      usage: usageOf(startUsage, outputOverride: output),
    );
  }
}
