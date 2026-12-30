// The worker's side of a subagent that runs isolated (the port of `subagent/worker.ts`,
// `serveSubagentWorker`): it builds a child agent from the task's serializable config, with its
// own tools and the parent's host tools proxied back over the port, runs it, streams its events
// and answers with the final text. On the VM `subagentIsolateWorker` serves it in an isolate.

import 'dart:async';

import '../abort.dart';
import '../agent/runner.dart' as runner;
import '../config.dart';
import '../events.dart';
import '../limits.dart';
import '../llm/model.dart' show StageInput;
import '../providers/registry.dart';
import '../tools/approval.dart';
import '../tools/tool.dart';
import '../tools/wrap.dart';
import '../wait_clock.dart';
import 'protocol.dart';

/// Builds the child's model from its spec, inside the worker (`resolveModel`). Default: the
/// core's registry, the key from the task (held in memory for that task only).
typedef SubagentModelResolver = FutureOr<StageInput> Function(ProviderModelSpec spec);

// The key arrives with the task and lives only in this in-memory store.
const _subagentRef = '__subagent__';

ProviderModelSpec? _specOf(Object? raw) {
  if (raw is! Map || raw['providerType'] is! String || raw['model'] is! String) return null;
  final headers = raw['headers'];
  final options = raw['providerOptions'];
  return ProviderModelSpec(
    providerType: raw['providerType'] as String,
    model: raw['model'] as String,
    baseURL: raw['baseURL'] as String?,
    credentialRef: raw['credentialRef'] as String?,
    apiKey: raw['apiKey'] as String?,
    headers: headers is Map ? {for (final e in headers.entries) '${e.key}': '${e.value}'} : null,
    providerOptions: options is Map ? Map<String, Object?>.from(options) : null,
  );
}

int? _int(Object? v) => v is num ? v.toInt() : null;
List<String>? _names(Object? v) => v is List ? [for (final x in v) '$x'] : null;

/// The child's config from what the parent posted: only the serializable fields of
/// [SubagentWorkerConfig], the consent mode `autopilot` or `read-only` (nobody can be asked in
/// a worker: anything else is `read-only`), rules `allow` / `deny` only.
AgentConfig workerAgentConfig(
  Map<Object?, Object?> raw, {
  required StageInput model,
  CredentialStore? credentials,
  ToolSet tools = const {},
}) {
  final limits = raw['limits'];
  final approval = raw['toolApproval'];
  final rules = approval is Map ? approval['rules'] : null;
  return AgentConfig(
    model: model,
    credentials: credentials,
    tools: tools,
    clientName: raw['clientName'] as String?,
    systemPrompt: raw['systemPrompt'] as String?,
    availableTools: _names(raw['availableTools']),
    excludedTools: _names(raw['excludedTools']),
    toolMode: raw['toolMode'] as String?,
    toolSelectionStrategy: raw['toolSelectionStrategy'] as String?,
    toolSearchThreshold: _int(raw['toolSearchThreshold']),
    maxIterations: _int(raw['maxIterations']),
    maxStepsPerTask: _int(raw['maxStepsPerTask']),
    maxRevisions: _int(raw['maxRevisions']),
    maxToolCalls: _int(raw['maxToolCalls']),
    maxPlanSteps: _int(raw['maxPlanSteps']),
    chatTimeoutMs: _int(raw['chatTimeoutMs']),
    limits: limits is Map
        ? TokenLimits(
            maxInputTokens: _int(limits['maxInputTokens']),
            maxOutputTokens: _int(limits['maxOutputTokens']),
            maxReasoningTokens: _int(limits['maxReasoningTokens']),
            maxTotalTokens: _int(limits['maxTotalTokens']),
            whenThinking: limits['whenThinking'] is String
                ? limits['whenThinking'] as String
                : null,
          )
        : null,
    temperature: (raw['temperature'] as num?)?.toDouble(),
    thinking: raw['thinking'],
    replan: raw['replan'] as bool?,
    synthesize: raw['synthesize'],
    logLevel: raw['logLevel'] as String?,
    toolApproval: ToolApprovalConfig(
      mode: approval is Map && approval['mode'] == 'autopilot'
          ? ToolApprovalMode.autopilot
          : approval is Map && approval['mode'] != null
          ? ToolApprovalMode.readOnly
          : ToolApprovalMode.autopilot,
      rules: rules is Map
          ? {
              for (final e in rules.entries)
                if (e.value == 'allow' || e.value == 'deny')
                  '${e.key}': e.value == 'allow' ? ToolPermission.allow : ToolPermission.deny,
            }
          : null,
    ),
  );
}

/// Serve subagent tasks in a worker (`serveSubagentWorker`): call it once in the worker; the
/// parent's `createSubagentTool(worker: ...)` posts a task.
void serveSubagentWorker(
  SubagentWorkerPort port, {
  SubagentModelResolver? resolveModel,
  ToolSet? tools,
  Future<runner.Agent> Function(AgentConfig config)? createAgent,
}) {
  AbortController? controller;
  final pending = <String, Completer<Object?>>{};
  var callSeq = 0;
  // The calling run's clock as this worker sees it: stopped while that run waits for a person
  // ('tool-wait'). A host tool runs over there, so while a call of one is in flight the clock of
  // the child run that made it follows this one.
  final caller = WaitClock();
  void Function()? callerResume;

  AgentTool proxy(ProxiedToolSpec spec) {
    final schema = spec.inputSchema;
    return AgentTool(
      description: spec.description,
      inputSchema: schema is Map ? Map<String, Object?>.from(schema) : null,
      readOnly: spec.readOnly,
      execute: (input, options) {
        final callId = 'call-${callSeq += 1}';
        final signal = options.abortSignal;
        if (signal?.aborted == true) throw StateError('aborted');
        final clock = toolRunContextOf(options)?.clock;
        final unfollow = clock != null ? followClock(clock, caller) : null;
        final c = Completer<Object?>();
        pending[callId] = c;
        final removeAbort = signal?.addListener(() {
          if (pending.remove(callId) != null && !c.isCompleted) {
            c.completeError(StateError('aborted'));
          }
        });
        port.post(
          toCloneable({'type': 'tool-call', 'callId': callId, 'name': spec.name, 'input': input}),
        );
        return c.future.whenComplete(() {
          unfollow?.call();
          removeAbort?.call();
        });
      },
    )..keptKeys = spec.keptKeys;
  }

  Future<void> run(Map<Object?, Object?> msg) async {
    final ac = controller = AbortController();
    String? runError;
    try {
      final config = msg['config'];
      final spec = config is Map ? _specOf(config['model']) : null;
      if (config is! Map || spec == null) throw StateError('the task has no model');
      final key = spec.apiKey;
      final keyless = ProviderModelSpec(
        providerType: spec.providerType,
        model: spec.model,
        baseURL: spec.baseURL,
        credentialRef: key != null ? _subagentRef : spec.credentialRef,
        headers: spec.headers,
        providerOptions: spec.providerOptions,
      );
      final model = resolveModel != null ? await resolveModel(spec) : keyless;
      final proxied = <String, AgentTool>{
        for (final raw in (msg['proxied'] is List ? msg['proxied'] as List : const []))
          if (ProxiedToolSpec.fromJson(raw) case final p?) p.name: proxy(p),
      };
      final agent = await (createAgent ?? runner.createAgent)(
        workerAgentConfig(
          config,
          model: model,
          credentials: key != null ? MemoryCredentialStore({_subagentRef: key}) : null,
          tools: {...?tools, ...proxied},
        ),
      );
      final result = await agent.run(
        '${msg['task'] ?? ''}',
        runner.RunOptions(
          signal: ac.signal,
          onEvent: (event) {
            if (event is ErrorEvent && event.phase == 'run') runError = event.error;
            port.post(toCloneable({'type': 'event', 'event': event.toJson()}));
          },
        ),
      );
      if (result.stopped) {
        port.post({'type': 'error', 'error': 'aborted'});
      } else if (runError != null) {
        port.post({'type': 'error', 'error': runError});
      } else {
        port.post(
          toCloneable({
            'type': 'done',
            'text': result.finalText,
            'usage': result.usage.toJson(),
            'steps': result.steps,
          }),
        );
      }
    } catch (err) {
      port.post({'type': 'error', 'error': err is StateError ? err.message : '$err'});
    }
  }

  port.listen((message) {
    if (message is! Map) return;
    switch (message['type']) {
      case 'run':
        unawaited(run(message));
      case 'abort':
        controller?.abort();
        for (final c in pending.values) {
          if (!c.isCompleted) c.completeError(StateError('aborted'));
        }
        pending.clear();
      case 'tool-wait':
        if (message['waiting'] == true) {
          callerResume ??= caller.pause();
        } else {
          callerResume?.call();
          callerResume = null;
        }
      case 'tool-result':
        final c = pending.remove(message['callId']);
        if (c == null || c.isCompleted) return;
        if (message['ok'] == true) {
          c.complete(message['output']);
        } else {
          final out = message['output'];
          c.completeError(StateError(out is String ? out : '$out'));
        }
    }
  });
}

/// A child's event as the parent sees it: the JSON the worker posted.
AgentEvent workerEventOf(Object? raw) =>
    JsonAgentEvent(raw is Map ? Map<String, Object?>.from(raw) : const {'type': 'unknown'});
