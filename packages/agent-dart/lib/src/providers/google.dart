// Google Gemini (the Generative Language API) over plain HTTP: `contents` with `user` / `model`
// turns, `functionCall` / `functionResponse` parts (with Gemini's `thoughtSignature` sent back),
// `systemInstruction`, `functionDeclarations`, structured output as `responseMimeType:
// application/json` + `responseSchema`, thinking through `thinkingConfig`, and the
// `streamGenerateContent?alt=sse` stream.

import 'dart:convert';

import 'package:http/http.dart' as http;

import '../abort.dart';
import '../json.dart';
import '../llm/model.dart';
import '../loop_types.dart';
import 'google_thinking.dart';
import 'http_util.dart';

/// A JSON Schema as Gemini takes it (the OpenAPI subset): no `additionalProperties`, `$schema`,
/// `$ref`-free; an empty object schema is left out.
Object? toGeminiSchema(Object? schema) {
  final s = asObject(schema);
  if (s == null) return schema;
  final out = <String, Object?>{};
  for (final e in s.entries) {
    switch (e.key) {
      case r'$schema' || 'additionalProperties' || r'$id' || 'default' || 'examples':
        continue;
      case 'properties':
        final props = asObject(e.value) ?? const {};
        out['properties'] = {for (final p in props.entries) p.key: toGeminiSchema(p.value)};
      case 'items':
        out['items'] = toGeminiSchema(e.value);
      case 'anyOf' || 'oneOf':
        out['anyOf'] = [for (final x in (e.value as List<Object?>)) toGeminiSchema(x)];
      case 'type':
        final t = e.value;
        if (t is List) {
          final types = t.where((x) => x != 'null').toList();
          out['type'] = types.isEmpty ? 'string' : types.first;
          if (t.contains('null')) out['nullable'] = true;
        } else {
          out['type'] = t;
        }
      case 'const':
        out['enum'] = [e.value];
      default:
        out[e.key] = e.value;
    }
  }
  return out;
}

bool _emptyObjectSchema(Map<String, Object?> s) =>
    s['type'] == 'object' && (asObject(s['properties'])?.isEmpty ?? true);

class GoogleModel extends LanguageModel {
  GoogleModel({
    required this.modelId,
    this.apiKey,
    String? baseURL,
    this.headers = const {},
    http.Client? client,
    this.maxRetries = defaultMaxRetries,
  }) : baseURL = (baseURL ?? 'https://generativelanguage.googleapis.com/v1beta').replaceAll(
         RegExp(r'/+$'),
         '',
       ),
       _client = client;

  @override
  final String modelId;
  final String? apiKey;
  final String baseURL;
  final Map<String, String> headers;
  final int maxRetries;
  final http.Client? _client;

  @override
  String get provider => 'google.generative-ai';

  http.Client get _http => _client ?? _defaultClient;
  static final http.Client _defaultClient = http.Client();

  Map<String, String> get _headers => {
    if (apiKey != null && apiKey!.isNotEmpty) 'x-goog-api-key': apiKey!,
    ...headers,
  };

  String get _modelPath => modelId.contains('/') ? modelId : 'models/$modelId';

  /// The request body (public for tests).
  Map<String, Object?> requestBody(ModelCallOptions o) {
    final google = o.providerOptions?['google'] ?? const {};
    final thinking = asObject(google['thinkingConfig']);
    // A level is this model's own thinking request (a level for Gemini 3+, a budget before);
    // a budget or a level the options name wins, and then nothing is derived (the AI SDK's rule).
    final named = thinking?['thinkingBudget'] != null || thinking?['thinkingLevel'] != null;
    final thinkingConfig = <String, Object?>{
      ...?(named ? null : resolveGoogleThinking(o.reasoning, modelId)),
      ...?thinking,
    };
    final rf = o.responseFormat;
    final tools = o.tools ?? const <ToolSpec>[];
    final extra = Map<String, Object?>.of(google)..remove('thinkingConfig');
    return compact({
      'contents': _contents(o),
      'systemInstruction': o.system == null || o.system!.isEmpty
          ? null
          : {
              'parts': [
                {'text': o.system},
              ],
            },
      'tools': tools.isEmpty
          ? null
          : [
              {
                'functionDeclarations': [
                  for (final t in tools)
                    compact({
                      'name': t.name,
                      'description': t.description ?? '',
                      'parameters': _emptyObjectSchema(t.inputSchema)
                          ? null
                          : toGeminiSchema(t.inputSchema),
                    }),
                ],
              },
            ],
      'toolConfig': tools.isEmpty || o.toolChoice == null
          ? null
          : {'functionCallingConfig': _toolChoice(o.toolChoice!)},
      'generationConfig': compact({
        'maxOutputTokens': o.maxOutputTokens,
        'temperature': o.temperature,
        'responseMimeType': rf == null ? null : 'application/json',
        'responseSchema': rf == null ? null : toGeminiSchema(rf.schema),
        'thinkingConfig': thinkingConfig.isEmpty ? null : thinkingConfig,
      }),
      ...extra,
    });
  }

  Map<String, Object?> _toolChoice(String c) => switch (c) {
    'auto' => {'mode': 'AUTO'},
    'none' => {'mode': 'NONE'},
    'required' => {'mode': 'ANY'},
    _ => {
      'mode': 'ANY',
      'allowedFunctionNames': [c],
    },
  };

  List<Map<String, Object?>> _contents(ModelCallOptions o) {
    final out = <Map<String, Object?>>[];
    void push(String role, List<Map<String, Object?>> parts) {
      if (parts.isEmpty) return;
      if (out.isNotEmpty && out.last['role'] == role) {
        (out.last['parts'] as List<Map<String, Object?>>).addAll(parts);
      } else {
        out.add({'role': role, 'parts': parts});
      }
    }

    for (final m in o.messages) {
      switch (m.role) {
        case 'system' || 'user':
          push('user', [
            for (final p in m.content)
              if (p is TextPart)
                {'text': p.text}
              else if (p is FilePart)
                p.url != null
                    ? {
                        'fileData': {'mimeType': p.mediaType, 'fileUri': '${p.url}'},
                      }
                    : {
                        'inlineData': {'mimeType': p.mediaType, 'data': base64Encode(p.data ?? [])},
                      },
          ]);
        case 'assistant':
          push('model', [
            for (final p in m.content)
              if (p is TextPart && p.text.isNotEmpty)
                {'text': p.text}
              else if (p is ToolCallPart)
                compact({
                  'functionCall': {'name': p.toolName, 'args': p.input ?? {}},
                  'thoughtSignature': p.signature,
                }),
          ]);
        case 'tool':
          push('user', [
            for (final p in m.content.whereType<ToolResultPart>())
              {
                'functionResponse': {
                  'name': p.toolName,
                  'response': {'name': p.toolName, 'content': toJsonValue(p.output.value)},
                },
              },
          ]);
      }
    }
    return out;
  }

  static String mapFinish(Object? r, {required bool hasToolCalls}) => switch (r) {
    'STOP' => hasToolCalls ? 'tool-calls' : 'stop',
    'MAX_TOKENS' => 'length',
    'SAFETY' || 'RECITATION' || 'BLOCKLIST' || 'PROHIBITED_CONTENT' || 'SPII' => 'content-filter',
    'MALFORMED_FUNCTION_CALL' => 'error',
    null => 'unknown',
    _ => 'other',
  };

  static Usage usageOf(Object? u) {
    final m = asObject(u);
    if (m == null) return Usage.empty;
    final input = (m['promptTokenCount'] as num?)?.toInt() ?? 0;
    final candidates = (m['candidatesTokenCount'] as num?)?.toInt() ?? 0;
    final thoughts = (m['thoughtsTokenCount'] as num?)?.toInt() ?? 0;
    return Usage(
      inputTokens: input,
      outputTokens: candidates + thoughts,
      totalTokens: (m['totalTokenCount'] as num?)?.toInt(),
      reasoningTokens: thoughts,
      cachedInputTokens: (m['cachedContentTokenCount'] as num?)?.toInt() ?? 0,
    );
  }

  ({String text, String reasoning, List<ToolCallStreamPart> calls, Object? finish}) _readCandidate(
    Map<String, Object?> j,
    int callSeq,
  ) {
    final cand = asObject((j['candidates'] as List<Object?>?)?.firstOrNull) ?? const {};
    final parts = (asObject(cand['content'])?['parts'] as List<Object?>?) ?? const [];
    final text = StringBuffer();
    final reasoning = StringBuffer();
    final calls = <ToolCallStreamPart>[];
    for (final p in parts) {
      final part = asObject(p)!;
      if (part['functionCall'] != null) {
        final fc = asObject(part['functionCall'])!;
        calls.add(
          ToolCallStreamPart(
            toolCallId: (fc['id'] as String?) ?? 'call_${callSeq + calls.length}',
            toolName: fc['name'] as String? ?? '',
            inputText: jsonStringify(fc['args'] ?? const <String, Object?>{}),
            signature: part['thoughtSignature'] as String?,
          ),
        );
      } else if (part['text'] is String) {
        (part['thought'] == true ? reasoning : text).write(part['text']);
      }
    }
    return (
      text: text.toString(),
      reasoning: reasoning.toString(),
      calls: calls,
      finish: cand['finishReason'],
    );
  }

  @override
  Future<ModelResponse> doGenerate(ModelCallOptions options) async {
    final res = await postJson(
      _http,
      Uri.parse('$baseURL/$_modelPath:generateContent'),
      {..._headers, ...?options.headers},
      requestBody(options),
      signal: options.abortSignal,
      maxRetries: maxRetries,
    );
    final j = await readJson(res, options.abortSignal);
    final c = _readCandidate(j, 0);
    return ModelResponse(
      text: c.text,
      reasoning: c.reasoning,
      toolCalls: c.calls,
      finishReason: mapFinish(c.finish, hasToolCalls: c.calls.isNotEmpty),
      usage: usageOf(j['usageMetadata']),
    );
  }

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final signal = options.abortSignal;
    final res = await postJson(
      _http,
      Uri.parse('$baseURL/$_modelPath:streamGenerateContent?alt=sse'),
      {..._headers, ...?options.headers},
      requestBody(options),
      signal: signal,
      maxRetries: maxRetries,
    );
    var usage = Usage.empty;
    Object? finish;
    var calls = 0;
    try {
      await for (final ev in readSse(res.stream, signal: signal)) {
        final j = asObject(tryJsonDecode(ev.data));
        if (j == null) continue;
        if (j['error'] != null) {
          final e = asObject(j['error']);
          throw ApiCallError(message: (e?['message'] as String?) ?? ev.data);
        }
        if (j['usageMetadata'] != null) usage = usageOf(j['usageMetadata']);
        final c = _readCandidate(j, calls);
        if (c.reasoning.isNotEmpty) yield ReasoningDeltaPart(c.reasoning);
        if (c.text.isNotEmpty) yield TextDeltaPart(c.text);
        for (final call in c.calls) {
          calls += 1;
          yield call;
        }
        if (c.finish != null) finish = c.finish;
      }
    } on http.RequestAbortedException {
      throw signal?.reason ?? AbortError();
    } on http.ClientException {
      if (signal?.aborted == true) throw signal!.reason ?? AbortError();
      rethrow;
    }
    yield FinishPart(
      finishReason: mapFinish(finish, hasToolCalls: calls > 0),
      usage: usage,
    );
  }
}
