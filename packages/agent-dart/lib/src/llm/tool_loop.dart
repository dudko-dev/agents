// The tool loop (`llm/tool-loop.ts`) in both modes. NATIVE: the model is offered the tools and
// calls them; each round's calls run, their results go back, up to `maxSteps` rounds (what the
// AI SDK's `streamText` with `stopWhen: stepCountIs(n)` does - this port runs the loop itself,
// there is no AI SDK in Dart). PROMPTED: the model replies `{ reply, actions }` JSON that
// parse.dart salvages; the actions are dispatched through the tools' own `execute`, the model is
// shown the TOOL RESULTS and may continue. Both modes call the same tool implementations.

import 'dart:async';

import '../abort.dart';
import '../json.dart';
import '../loop_types.dart';
import '../parse.dart';
import '../prompts.dart';
import '../tools/schema.dart';
import '../tools/tool.dart';
import '../util.dart';
import 'context_editing.dart';
import '../tools/media_shared.dart' show GeneratedPictures, hideShownPictures, showWaitingPictures;
import 'preserved_thinking.dart';
import 'model.dart';

class ToolLoopCallbacks {
  const ToolLoopCallbacks({
    this.onTextDelta,
    this.onReasoningDelta,
    this.onToolCallId,
    this.onToolCall,
    this.onToolResult,
    this.onToolResultsCleared,
    this.onThinkingDropped,
  });
  final void Function(String delta)? onTextDelta;
  final void Function(String delta)? onReasoningDelta;

  /// The provider's id of the call the next [onToolCall] or [onToolResult] is about, said just
  /// before it. Not in the prompted mode: a call has no id there.
  final void Function(String callId)? onToolCallId;
  final void Function(String name, Object? input)? onToolCall;
  final void Function(String name, Object? output, bool ok)? onToolResult;
  final void Function(ClearedInfo info)? onToolResultsCleared;

  /// Adaptive thinking: signed blocks dropped after an edit of the history (`onThinkingDropped`).
  final void Function(DroppedThinking info)? onThinkingDropped;
}

class ToolLoopOptions {
  const ToolLoopOptions({
    required this.mode,
    this.system,
    this.cacheSystem = false,
    this.prompt,
    this.messages,
    required this.tools,
    this.activeTools,
    this.describeTools,
    this.maxSteps,
    this.shouldStop,
    this.maxOutputTokens,
    this.temperature,
    this.reasoning,
    this.providerOptions,
    this.abortSignal,
    this.timeoutMs,
    this.clearToolResults,
    this.takeUpdates,
    this.updatesShared = false,
    this.pictures,
    this.callbacks = const ToolLoopCallbacks(),
  });

  /// 'native' | 'prompted'
  final String mode;
  final String? system;
  final bool cacheSystem;
  final String? prompt;
  final List<ModelMessage>? messages;
  final ToolSet tools;

  /// The callable tool names, re-read before every round (null = all).
  final List<String>? Function()? activeTools;

  /// Prompted mode: catalogue lines for tools that became active during the call.
  final String Function(List<String> names)? describeTools;

  /// Cap on tool-calling rounds within this call (default 4).
  final int? maxSteps;

  /// Checked with the usage of the rounds so far at every round boundary: true stops.
  final bool Function(Usage usageSoFar)? shouldStop;
  final int? maxOutputTokens;
  final double? temperature;
  final String? reasoning;
  final ProviderOptionsMap? providerOptions;
  final AbortSignal? abortSignal;
  final int? timeoutMs;
  final ToolResultClearing? clearToolResults;

  /// At every round boundary, what the user said in the meantime.
  final List<String> Function()? takeUpdates;

  /// The updates went to other agents at work too (the nodes of a graph): worded for that.
  final bool updatesShared;

  /// Native mode, `media.viewGenerated`: the run's pictures - each one generate_image leaves is
  /// put into that call's result in the next request, once; one shown before is taken out again.
  final GeneratedPictures? pictures;
  final ToolLoopCallbacks callbacks;
}

class ToolLoopResult {
  const ToolLoopResult({
    required this.text,
    required this.toolCalls,
    required this.usage,
    this.stoppedByBudget = false,
    this.finishReason,
    this.reasoned = false,
  });
  final String text;
  final List<ToolCall> toolCalls;
  final Usage usage;
  final bool stoppedByBudget;

  /// True when an answer carried reasoning (text), whether or not the usage counts its tokens.
  final bool reasoned;

  /// How the LAST model call ended.
  final String? finishReason;
}

Future<ToolLoopResult> runToolLoop(LanguageModel model, ToolLoopOptions opts) async {
  // One watchdog for the WHOLE call, let go when it is over.
  final bound = scopedTimeout(opts.abortSignal, opts.timeoutMs);
  try {
    return opts.mode == 'prompted'
        ? await _runPrompted(model, opts, bound.signal)
        : await _runNative(model, opts, bound.signal);
  } finally {
    bound.done();
  }
}

List<String>? _activeOf(ToolLoopOptions o) => o.activeTools?.call();

/// An invalid tool input, as the AI SDK names it (the model sees its message).
class InvalidToolInputError extends NamedError {
  InvalidToolInputError(this.toolName, this.problem);
  final String toolName;
  final String problem;
  @override
  String get name => 'AI_InvalidToolInputError';
  @override
  String get message => 'Invalid input for tool $toolName: $problem';
}

class NoSuchToolError extends NamedError {
  NoSuchToolError(this.toolName, this.available);
  final String toolName;
  final List<String> available;
  @override
  String get name => 'AI_NoSuchToolError';
  @override
  String get message =>
      "Model tried to call unavailable tool '$toolName'. Available tools: ${available.join(', ')}.";
}

Future<ToolLoopResult> _runNative(
  LanguageModel model,
  ToolLoopOptions opts,
  AbortSignal? signal,
) async {
  final toolCalls = <ToolCall>[];
  final maxSteps = opts.maxSteps ?? 4;
  final clear = opts.clearToolResults != null
      ? createToolResultClearer(opts.clearToolResults!, opts.callbacks.onToolResultsCleared)
      : null;
  final messages = <ModelMessage>[...?opts.messages];
  if (opts.messages == null) messages.add(ModelMessage.user(opts.prompt ?? ''));
  var usage = Usage.empty;
  var stoppedByBudget = false;
  String? finishReason;
  var reasoned = false;
  final text = StringBuffer();
  // The active tools of the last round: what an append-only loop keeps offering.
  List<String>? frozenActive;
  final pictures = opts.pictures;
  // Adaptive thinking (the model says so, or the host's provider options): a signed block may be
  // dropped, so the loop edits its history as ever and the guard drops what an edit invalidated.
  // Manual thinking (`thinking.type: 'enabled'`) is append-only instead.
  final mode = model is ThinkingModeModel
      ? (model as ThinkingModeModel).thinkingModeFor(
          reasoning: opts.reasoning,
          providerOptions: opts.providerOptions,
        )
      : null;
  final adaptive = model is ThinkingModeModel
      ? mode == 'adaptive'
      : isAdaptiveThinking(opts.providerOptions);
  final manual = model is ThinkingModeModel
      ? mode == 'enabled'
      : isManualThinking(opts.providerOptions);
  final guard = adaptive && (opts.activeTools != null || clear != null || pictures != null)
      ? createSignedThinkingGuard(opts.callbacks.onThinkingDropped)
      : null;

  for (var step = 0; step < maxSteps; step += 1) {
    // What the user said since the last round goes in as a user turn after the tool results.
    if (step > 0) {
      final said = opts.takeUpdates?.call() ?? const [];
      if (said.isNotEmpty) {
        messages.add(ModelMessage.user(renderUserMessages(said, shared: opts.updatesShared)));
      }
    }
    // Signed thinking in the history: no edit from here on - the tools as they were, no stubs -
    // or the provider refuses the whole request (preserved_thinking.dart).
    final appendOnly = !adaptive && (manual || hasSignedReasoning(messages));
    final active = appendOnly ? frozenActive : _activeOf(opts);
    frozenActive = active;
    final offered = [
      for (final e in opts.tools.entries)
        if (active == null || active.contains(e.key))
          ToolSpec(name: e.key, description: e.value.description, inputSchema: e.value.inputSchema),
    ];
    // A picture shown before is out of the request before its size is judged; one that waits
    // goes in after the clearing - and stays in the history (what was sent is what is kept).
    var sent = messages;
    if (pictures != null && !appendOnly) sent = hideShownPictures(sent, pictures);
    if (clear != null && !appendOnly) sent = clear(sent);
    if (pictures != null && pictures.waiting.isNotEmpty) {
      final waiting = {...pictures.waiting};
      final shownBefore = {...pictures.shown};
      sent = showWaitingPictures(sent, pictures);
      final placed = GeneratedPictures()..open = true;
      for (final e in waiting.entries) {
        if (!pictures.waiting.containsKey(e.key)) placed.waiting[e.key] = e.value;
      }
      if (pictures.shown.length > shownBefore.length) {
        final kept = showWaitingPictures(messages, placed);
        messages
          ..clear()
          ..addAll(kept);
      }
    }
    if (guard != null) sent = guard(sent, active ?? opts.tools.keys.toList());
    final call = ModelCallOptions(
      system: opts.system,
      cacheSystem: opts.cacheSystem,
      // The rolling breakpoint: moved to the newest message before every round.
      cacheLastMessage: opts.cacheSystem,
      messages: sent,
      tools: offered.isEmpty ? null : offered,
      toolChoice: offered.isEmpty ? null : 'auto',
      maxOutputTokens: opts.maxOutputTokens,
      temperature: opts.temperature,
      reasoning: opts.reasoning,
      providerOptions: opts.providerOptions,
      abortSignal: signal,
    );
    final roundText = StringBuffer();
    final reasoning = StringBuffer();
    String? signature;
    final calls = <ToolCallStreamPart>[];
    var roundUsage = Usage.empty;
    await for (final part in model.doStream(call)) {
      switch (part) {
        case TextDeltaPart(:final text):
          if (text.isNotEmpty) {
            roundText.write(text);
            opts.callbacks.onTextDelta?.call(text);
          }
        case ReasoningDeltaPart(:final text):
          if (text.isNotEmpty) {
            reasoned = true;
            reasoning.write(text);
            opts.callbacks.onReasoningDelta?.call(text);
          }
        case ReasoningSignaturePart():
          signature = part.signature;
        case ToolCallStreamPart():
          calls.add(part);
        case FinishPart():
          finishReason = part.finishReason;
          roundUsage = part.usage;
      }
    }
    usage = usage + roundUsage;
    text.write(roundText);
    signal?.throwIfAborted();

    // The calls of the round: parsed, checked, announced, executed.
    final parsedCalls = <({ToolCallStreamPart call, Object? input, Object? error})>[];
    for (final c in calls) {
      Object? input = tryJsonDecode(c.inputText.isEmpty ? '{}' : c.inputText);
      Object? error;
      final tool = opts.tools[c.toolName];
      final allowed = active == null || active.contains(c.toolName);
      if (tool == null || !allowed) {
        error = NoSuchToolError(c.toolName, [for (final t in offered) t.name]);
        input ??= c.inputText;
      } else if (input == null && c.inputText.trim() != 'null') {
        error = InvalidToolInputError(
          c.toolName,
          'the arguments are not JSON: ${clip(c.inputText, 200)}',
        );
        input = c.inputText;
      } else if (!tool.rawInput) {
        final problem = validateJsonSchema(tool.inputSchema, input);
        if (problem != null) {
          error = InvalidToolInputError(c.toolName, problem);
        } else {
          input = stripUnknown(tool.inputSchema, input);
        }
      }
      parsedCalls.add((call: c, input: input, error: error));
      opts.callbacks.onToolCallId?.call(c.toolCallId);
      opts.callbacks.onToolCall?.call(c.toolName, input);
    }
    final results = await Future.wait([
      for (final p in parsedCalls)
        () async {
          if (p.error != null) {
            return (p: p, ok: false, output: p.error);
          }
          final tool = opts.tools[p.call.toolName]!;
          try {
            // A tool that does not watch the signal is not waited for once it fires.
            final out = await unlessAborted(
              () => tool.execute!(
                p.input,
                ToolCallOptions(
                  toolCallId: p.call.toolCallId,
                  abortSignal: signal,
                  messages: List.unmodifiable(messages),
                ),
              ),
              signal,
            );
            return (p: p, ok: true, output: out);
          } catch (err) {
            return (p: p, ok: false, output: err as Object?);
          }
        }(),
    ]);
    final resultParts = <ToolResultPart>[];
    for (final r in results) {
      toolCalls.add(
        ToolCall(name: r.p.call.toolName, input: r.p.input, output: r.output, ok: r.ok),
      );
      opts.callbacks.onToolCallId?.call(r.p.call.toolCallId);
      opts.callbacks.onToolResult?.call(r.p.call.toolName, r.output, r.ok);
      final tool = opts.tools[r.p.call.toolName];
      final ToolResultOutput shown;
      if (r.ok) {
        shown = tool?.toModelOutput != null
            ? await tool!.toModelOutput!(r.output)
            : defaultModelOutput(r.output);
      } else {
        shown = ToolResultOutput('error-text', errorMessage(r.output));
      }
      resultParts.add(
        ToolResultPart(toolCallId: r.p.call.toolCallId, toolName: r.p.call.toolName, output: shown),
      );
    }
    signal?.throwIfAborted();
    if (calls.isEmpty) break;
    messages.add(
      ModelMessage('assistant', [
        if (reasoning.isNotEmpty || signature != null)
          ReasoningPart(reasoning.toString(), signature: signature),
        if (roundText.isNotEmpty) TextPart(roundText.toString()),
        for (final p in parsedCalls)
          ToolCallPart(
            toolCallId: p.call.toolCallId,
            toolName: p.call.toolName,
            input: p.input,
            signature: p.call.signature,
          ),
      ]),
    );
    messages.add(ModelMessage('tool', resultParts));
    if (opts.shouldStop?.call(usage) == true) {
      stoppedByBudget = true;
      break;
    }
  }
  return ToolLoopResult(
    text: text.toString().trim(),
    toolCalls: toolCalls,
    usage: usage,
    stoppedByBudget: stoppedByBudget,
    finishReason: finishReason,
    reasoned: reasoned,
  );
}

String _toolResultsPrompt(List<ToolCall> results, String newTools, String said) {
  final lines = results.map(
    (r) =>
        '- ${r.name} ${clip(jsonStringify(r.input), 160)} → ${r.ok ? 'ok' : 'FAILED'}: ${clip(jsonStringify(r.output), 400)}',
  );
  return 'TOOL RESULTS:\n${lines.join('\n')}\n'
      '${newTools.isNotEmpty ? '\nTOOLS NOW AVAILABLE (call them by these exact names):\n$newTools\n' : ''}'
      '${said.isNotEmpty ? '\n$said\n' : ''}'
      '\nContinue THIS step using the results above. Reply with a single JSON object, nothing else:\n'
      '{ "reply": string, "actions": [ { "tool": string, "args": object } ] }\n'
      '- If the step is now complete: "actions": [] and a short outcome in "reply".\n'
      '- Otherwise emit ONLY the remaining or corrective calls — never repeat a successful call.';
}

Future<ToolLoopResult> _runPrompted(
  LanguageModel model,
  ToolLoopOptions opts,
  AbortSignal? signal,
) async {
  final maxRounds = (opts.maxSteps ?? 4) < 1 ? 1 : (opts.maxSteps ?? 4);
  ToolSet callable() {
    final active = _activeOf(opts);
    return active == null
        ? opts.tools
        : {
            for (final e in opts.tools.entries)
              if (active.contains(e.key)) e.key: e.value,
          };
  }

  final messages = <ModelMessage>[...?opts.messages];
  if (opts.messages == null) messages.add(ModelMessage.user(opts.prompt ?? ''));
  final toolCalls = <ToolCall>[];
  final seen = <String>{};
  var usage = Usage.empty;
  var text = '';
  var stoppedByBudget = false;
  String? finishReason;
  var reasoned = false;

  for (var round = 1; round <= maxRounds; round += 1) {
    if (signal?.aborted == true) break;
    if (opts.shouldStop?.call(usage) == true) {
      stoppedByBudget = true;
      break;
    }
    final before = callable().keys.toSet();
    final result = await model.doGenerate(
      ModelCallOptions(
        system: opts.system,
        cacheSystem: opts.cacheSystem,
        cacheLastMessage: opts.cacheSystem,
        messages: List.of(messages),
        maxOutputTokens: opts.maxOutputTokens,
        temperature: opts.temperature,
        reasoning: opts.reasoning,
        providerOptions: opts.providerOptions,
        abortSignal: signal,
      ),
    );
    usage = usage + result.usage;
    finishReason = result.finishReason;
    if (result.reasoning.isNotEmpty) reasoned = true;
    final parsed = parseExecutorResponse(result.text);
    text = parsed.reply;
    if (parsed.reply.contains(blockerToken)) break;
    if (parsed.actions.isEmpty) break;
    final batch = jsonStringify([
      for (final a in parsed.actions) {'tool': a.tool, 'args': a.args},
    ]);
    if (!seen.add(batch)) break;
    final results = <ToolCall>[];
    for (final action in parsed.actions) {
      if (signal?.aborted == true) break;
      opts.callbacks.onToolCall?.call(action.tool, action.args);
      final rec = await dispatch(action, callable(), abortSignal: signal);
      toolCalls.add(rec);
      results.add(rec);
      opts.callbacks.onToolResult?.call(rec.name, rec.output, rec.ok);
    }
    if (round == maxRounds || signal?.aborted == true) break;
    final added = callable().keys.where((n) => !before.contains(n)).toList();
    final said = opts.takeUpdates?.call() ?? const [];
    messages.add(ModelMessage.assistant(result.text));
    messages.add(
      ModelMessage.user(
        _toolResultsPrompt(
          results,
          added.isNotEmpty && opts.describeTools != null ? opts.describeTools!(added) : '',
          said.isEmpty ? '' : renderUserMessages(said, shared: opts.updatesShared),
        ),
      ),
    );
  }
  // Prompted mode cannot stream: the final reply surfaces ONCE.
  if (text.isNotEmpty) opts.callbacks.onTextDelta?.call(text);
  return ToolLoopResult(
    text: text,
    toolCalls: toolCalls,
    usage: usage,
    stoppedByBudget: stoppedByBudget,
    finishReason: finishReason,
    reasoned: reasoned,
  );
}
