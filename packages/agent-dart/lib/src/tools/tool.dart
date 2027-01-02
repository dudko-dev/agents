// The tool shape (`tools/types.ts`, `tools/define.ts`, `tools/prompted.ts`): a description, the
// JSON Schema of the input, an `execute`, and the core's two marks - `readOnly` (passes the
// consent gate in 'ask-writes' / 'read-only') and `promptHint` (what a prompted-mode model reads
// in its catalogue). The same object serves both tool modes: native function calling and the
// prompted JSON salvage call the identical `execute`.

import 'dart:async';

import '../abort.dart';
import '../json.dart';
import '../llm/model.dart';
import '../loop_types.dart';
import '../parse.dart';
import '../util.dart';
import 'consent_mark.dart';
import 'schema.dart';

/// What `execute` is given beside the input.
class ToolCallOptions {
  ToolCallOptions({
    required this.toolCallId,
    this.abortSignal,
    this.messages = const [],
    this.agentRun,
  });
  final String toolCallId;
  final AbortSignal? abortSignal;
  final List<ModelMessage> messages;

  /// The run that called the tool (`options.agentRun`): its events, the consent gate, usage.
  /// A `ToolRunContext`; typed loosely here so this file does not depend on the runner.
  final Object? agentRun;

  ToolCallOptions withRun(Object? run) => ToolCallOptions(
    toolCallId: toolCallId,
    abortSignal: abortSignal,
    messages: messages,
    agentRun: run,
  );
}

typedef ToolExecute = FutureOr<Object?> Function(Object? input, ToolCallOptions options);

/// What a person reads on the consent card for a call (`withApprovalSummary`).
typedef ApprovalSummarizer = FutureOr<String?> Function(Object? input);

/// A tool the agent may call (`AgentTool`).
class AgentTool {
  AgentTool({
    this.description,
    Map<String, Object?>? inputSchema,
    this.execute,
    this.readOnly = false,
    this.promptHint,
    this.toModelOutput,
    this.approvalSummary,
    this.codeExecution = false,
    this.rawInput = false,
    this.origin,
    this.mainRunOnly = false,
    this.consentEveryTime,
  }) : inputSchema = inputSchema ?? const {'type': 'object', 'properties': {}};

  final String? description;
  final Map<String, Object?> inputSchema;
  final ToolExecute? execute;

  /// The tool never changes state: `ask-writes` / `read-only` let it run without asking.
  bool readOnly;
  final String? promptHint;

  /// What the MODEL is shown of a result (the raw output still reaches events and the trace).
  final FutureOr<ToolResultOutput> Function(Object? output)? toModelOutput;
  ApprovalSummarizer? approvalSummary;

  /// The tool runs code (`markCodeExecution`).
  bool codeExecution;

  /// The input reaches `execute` as the model wrote it, unchecked against [inputSchema] - what
  /// the AI SDK does with a `jsonSchema()` schema that has no validator. The tool checks it
  /// itself (`spawn_subagent` REFUSES an unknown key rather than dropping it).
  final bool rawInput;

  /// Where the tool came from, when a connector says (`McpToolOrigin`: the MCP server it was
  /// mounted from - the TypeScript core's symbol mark). A copy keeps it.
  Object? origin;

  /// The tool is the main run's alone (`markMainRunOnly`): no helper, subagent or graph node
  /// gets it. A copy keeps it.
  bool mainRunOnly;

  /// The tool changes the app itself (`withConsentEveryTime`): asked every time, and applied only
  /// by the agent's gate. A copy keeps it.
  ConsentEveryTime? consentEveryTime;

  /// The tool asks the person for sites (`withSiteConsent`: a `SiteConsent`). A copy does NOT keep
  /// it: a copy refuses an unlisted site as without `egress.ask`.
  Object? siteConsent;

  /// What one call means for the gate, where that depends on the input (`withCallConsent`: a
  /// `CallConsentSource`). A copy keeps it.
  Object? callConsent;

  /// Keys [inputSchema] does not offer that reach [execute] all the same, as the model wrote
  /// them, so that the tool can refuse them (`web_fetch` where it only reads). A copy keeps them.
  List<String> keptKeys = const [];

  /// The tool's calls can be undone (`withUndo`: an `UndoCheck`). A copy keeps it.
  Object? undoCheck;

  AgentTool copyWith({
    ToolExecute? execute,
    FutureOr<ToolResultOutput> Function(Object? output)? toModelOutput,
  }) =>
      AgentTool(
          description: description,
          inputSchema: inputSchema,
          execute: execute ?? this.execute,
          readOnly: readOnly,
          promptHint: promptHint,
          toModelOutput: toModelOutput ?? this.toModelOutput,
          approvalSummary: approvalSummary,
          codeExecution: codeExecution,
          rawInput: rawInput,
          origin: origin,
          mainRunOnly: mainRunOnly,
          consentEveryTime: consentEveryTime,
        )
        ..callConsent = callConsent
        ..keptKeys = keptKeys
        ..undoCheck = undoCheck;
}

/// [input] as [t]'s `execute` gets it: without what its closed schema does not list, but for
/// [AgentTool.keptKeys].
Object? strippedInput(AgentTool t, Object? input) {
  final out = stripUnknown(t.inputSchema, input);
  if (t.keptKeys.isEmpty || input is! Map || out is! Map) return out;
  return <String, Object?>{
    ...out.cast<String, Object?>(),
    for (final key in t.keptKeys)
      if (input.containsKey(key)) key: input[key],
  };
}

/// A named collection of tools.
typedef ToolSet = Map<String, AgentTool>;

/// Define a host tool (`defineTool`).
AgentTool defineTool({
  required String description,
  Map<String, Object?>? inputSchema,
  required ToolExecute execute,
  bool readOnly = false,
  String? promptHint,
}) => AgentTool(
  description: description,
  inputSchema: inputSchema,
  execute: execute,
  readOnly: readOnly,
  promptHint: promptHint,
);

/// Mark a tool as read-only. Returns it.
T markReadOnly<T extends AgentTool>(T tool, [bool readOnly = true]) => tool..readOnly = readOnly;

/// Give a tool an approval summary. Returns it.
T withApprovalSummary<T extends AgentTool>(T tool, ApprovalSummarizer summarize) =>
    tool..approvalSummary = summarize;

/// The default model output of a result: a text as text, anything else as JSON.
ToolResultOutput defaultModelOutput(Object? output) => output is String
    ? ToolResultOutput('text', output)
    : ToolResultOutput('json', toJsonValue(output));

// ── prompted mode: the catalogue and the dispatch ────────────────────────

String _typeHint(Map<String, Object?>? s, int depth) {
  if (s == null) return 'any';
  final en = s['enum'];
  if (en is List && en.isNotEmpty && en.length <= 8) {
    return en.map(jsonStringify).join(' | ');
  }
  final t = s['type'];
  final type = t is List ? t.firstWhere((x) => x != 'null', orElse: () => null) : t;
  if (type == 'array') return '${_typeHint(asObject(s['items']), depth)}[]';
  if (type == 'object' || s['properties'] != null) {
    if (depth > 1 || s['properties'] == null) return 'object';
    return _objectHint(s, depth + 1);
  }
  return type is String ? type : 'any';
}

String _objectHint(Map<String, Object?> s, [int depth = 0]) {
  final required = ((s['required'] as List?) ?? const []).cast<Object?>().toSet();
  final props = asObject(s['properties'])?.entries.toList() ?? const [];
  if (props.isEmpty) return '{}';
  final shown = props
      .take(12)
      .map(
        (e) =>
            '${e.key}${required.contains(e.key) ? '' : '?'}: ${_typeHint(asObject(e.value), depth)}',
      )
      .join(', ');
  return '{ $shown${props.length > 12 ? ', …' : ''} }';
}

/// A short parameter hint ("{ text: string, x?: number }") from a tool's schema (`schemaHintOf`).
String? schemaHintOf(AgentTool t) {
  if (t.promptHint != null) return t.promptHint;
  try {
    return _objectHint(t.inputSchema);
  } catch (_) {
    return null;
  }
}

/// `- name(hint): description` lines for the prompted path (`renderCatalog`).
String renderCatalog(ToolSet tools, [String? Function(String name)? hintOf]) {
  if (tools.isEmpty) return '(no tools)';
  return tools.entries
      .map((e) {
        final hint = e.value.promptHint ?? hintOf?.call(e.key) ?? '';
        return '- ${e.key}($hint): ${e.value.description ?? ''}';
      })
      .join('\n');
}

/// Validate and execute one salvaged call with the tool's own `execute` and schema (`dispatch`).
/// Unknown tools, invalid args and thrown errors all become a failed [ToolCall].
Future<ToolCall> dispatch(
  RawAction action,
  ToolSet tools, {
  AbortSignal? abortSignal,
  List<ModelMessage> messages = const [],
  String? toolCallId,
}) async {
  final t = tools[action.tool];
  if (t == null) {
    return ToolCall(
      name: action.tool,
      input: action.args,
      output: 'unknown tool "${action.tool}"',
      ok: false,
    );
  }
  Object? input = action.args;
  final problem = t.rawInput ? null : validateJsonSchema(t.inputSchema, input);
  if (problem != null) {
    return ToolCall(
      name: action.tool,
      input: input,
      output: 'invalid args for "${action.tool}": $problem',
      ok: false,
    );
  }
  if (!t.rawInput) input = strippedInput(t, input);
  final execute = t.execute;
  if (execute == null) {
    return ToolCall(
      name: action.tool,
      input: input,
      output: 'tool "${action.tool}" has no execute',
      ok: false,
    );
  }
  try {
    final output = await unlessAborted(
      () => execute(
        input,
        ToolCallOptions(
          toolCallId: toolCallId ?? 'prompted-${action.tool}',
          abortSignal: abortSignal,
          messages: messages,
        ),
      ),
      abortSignal,
    );
    return ToolCall(name: action.tool, input: input, output: output, ok: true);
  } catch (err) {
    return ToolCall(name: action.tool, input: input, output: errorMessage(err), ok: false);
  }
}
