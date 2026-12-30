// The wire protocol between a parent agent and a subagent running in a worker (the port of
// `subagent/protocol.ts`): every message is plain JSON-like data, message for message the
// browser core's. Anything that is not (an Error, an object in a tool output) is flattened
// before it is posted.
//
//   parent -> worker: { type: 'run', task, config, proxied } | { type: 'abort' }
//                     | { type: 'tool-result', callId, ok, output } | { type: 'tool-wait', waiting }
//   worker -> parent: { type: 'event', event } | { type: 'tool-call', callId, name, input }
//                     | { type: 'done', text, usage, steps } | { type: 'error', error }

import 'dart:convert';

import '../limits.dart';
import '../providers/registry.dart';
import '../tools/approval.dart';

/// A worker as a subagent uses it (`WorkerLike` / `MessageEndpoint`): an isolate on the VM, or
/// any channel that speaks the protocol.
abstract class SubagentWorkerPort {
  void post(Object? message);

  /// [onClose] fires when the other side is gone (a worker that exited or crashed).
  void listen(void Function(Object? message) onMessage, [void Function(String reason)? onClose]);

  /// The parent's side only: kill the worker (it is single-use).
  void terminate() {}
}

/// A host tool the worker can call back into the parent for (`ProxiedToolSpec`).
class ProxiedToolSpec {
  const ProxiedToolSpec({
    required this.name,
    required this.description,
    required this.inputSchema,
    this.readOnly = false,
    this.keptKeys = const [],
  });
  final String name;
  final String description;
  final Object? inputSchema;
  final bool readOnly;

  /// `AgentTool.keptKeys` of the host tool: the worker's proxy passes them on.
  final List<String> keptKeys;

  Map<String, Object?> toJson() => {
    'name': name,
    'description': description,
    'inputSchema': inputSchema,
    'readOnly': readOnly,
    if (keptKeys.isNotEmpty) 'keptKeys': keptKeys,
  };

  static ProxiedToolSpec? fromJson(Object? raw) {
    if (raw is! Map || raw['name'] is! String) return null;
    return ProxiedToolSpec(
      name: raw['name'] as String,
      description: raw['description'] is String ? raw['description'] as String : '',
      inputSchema: raw['inputSchema'],
      readOnly: raw['readOnly'] == true,
      keptKeys: raw['keptKeys'] is List
          ? [for (final k in raw['keptKeys'] as List) '$k']
          : const [],
    );
  }
}

/// A JSON-safe copy (errors become their message, what cannot be encoded its text).
Object? toCloneable(Object? value) {
  try {
    return jsonDecode(
      jsonEncode(
        value,
        toEncodable: (v) {
          try {
            return (v as dynamic).toJson();
          } catch (_) {
            return '$v';
          }
        },
      ),
    );
  } catch (_) {
    return '$value';
  }
}

/// The serializable slice of an agent config a worker subagent is built from
/// (`SubagentWorkerConfig`). Its model is a spec, resolved inside the worker; its consent policy
/// is a mode and rules only (no callback crosses).
class SubagentWorkerConfig {
  const SubagentWorkerConfig({
    required this.model,
    this.clientName,
    this.systemPrompt,
    this.availableTools,
    this.excludedTools,
    this.toolMode,
    this.toolSelectionStrategy,
    this.toolSearchThreshold,
    this.maxIterations,
    this.maxStepsPerTask,
    this.maxRevisions,
    this.maxToolCalls,
    this.maxPlanSteps,
    this.chatTimeoutMs,
    this.limits,
    this.temperature,
    this.thinking,
    this.replan,
    this.synthesize,
    this.logLevel,
    this.toolApprovalMode,
    this.toolApprovalRules,
  });

  final ProviderModelSpec model;
  final String? clientName;
  final String? systemPrompt;
  final List<String>? availableTools;
  final List<String>? excludedTools;
  final String? toolMode;
  final String? toolSelectionStrategy;
  final int? toolSearchThreshold;
  final int? maxIterations;
  final int? maxStepsPerTask;
  final int? maxRevisions;
  final int? maxToolCalls;
  final int? maxPlanSteps;
  final int? chatTimeoutMs;
  final TokenLimits? limits;
  final double? temperature;

  /// A thinking level (a string) or `false` / `true`.
  final Object? thinking;
  final bool? replan;
  final bool? synthesize;
  final String? logLevel;

  /// The worker's consent mode: `autopilot` or `read-only` only - nobody can be asked in there.
  final ToolApprovalMode? toolApprovalMode;
  final Map<String, ToolPermission>? toolApprovalRules;

  /// The fields of [over] that are set, laid over this one (a profile's `workerConfig`).
  SubagentWorkerConfig overlay(SubagentWorkerConfig? over) => over == null
      ? this
      : SubagentWorkerConfig(
          model: over.model,
          clientName: over.clientName ?? clientName,
          systemPrompt: over.systemPrompt ?? systemPrompt,
          availableTools: over.availableTools ?? availableTools,
          excludedTools: over.excludedTools ?? excludedTools,
          toolMode: over.toolMode ?? toolMode,
          toolSelectionStrategy: over.toolSelectionStrategy ?? toolSelectionStrategy,
          toolSearchThreshold: over.toolSearchThreshold ?? toolSearchThreshold,
          maxIterations: over.maxIterations ?? maxIterations,
          maxStepsPerTask: over.maxStepsPerTask ?? maxStepsPerTask,
          maxRevisions: over.maxRevisions ?? maxRevisions,
          maxToolCalls: over.maxToolCalls ?? maxToolCalls,
          maxPlanSteps: over.maxPlanSteps ?? maxPlanSteps,
          chatTimeoutMs: over.chatTimeoutMs ?? chatTimeoutMs,
          limits: over.limits ?? limits,
          temperature: over.temperature ?? temperature,
          thinking: over.thinking ?? thinking,
          replan: over.replan ?? replan,
          synthesize: over.synthesize ?? synthesize,
          logLevel: over.logLevel ?? logLevel,
          toolApprovalMode: over.toolApprovalMode ?? toolApprovalMode,
          toolApprovalRules: over.toolApprovalRules ?? toolApprovalRules,
        );

  Map<String, Object?> toJson({String? apiKey}) => {
    'model': {
      'providerType': model.providerType,
      'model': model.model,
      'baseURL': ?model.baseURL,
      'credentialRef': ?model.credentialRef,
      'apiKey': ?(apiKey ?? model.apiKey),
      'headers': ?model.headers,
      'providerOptions': ?model.providerOptions,
    },
    'clientName': ?clientName,
    'systemPrompt': ?systemPrompt,
    'availableTools': ?availableTools,
    'excludedTools': ?excludedTools,
    'toolMode': ?toolMode,
    'toolSelectionStrategy': ?toolSelectionStrategy,
    'toolSearchThreshold': ?toolSearchThreshold,
    'maxIterations': ?maxIterations,
    'maxStepsPerTask': ?maxStepsPerTask,
    'maxRevisions': ?maxRevisions,
    'maxToolCalls': ?maxToolCalls,
    'maxPlanSteps': ?maxPlanSteps,
    'chatTimeoutMs': ?chatTimeoutMs,
    if (limits != null)
      'limits': {
        'maxInputTokens': ?limits!.maxInputTokens,
        'maxOutputTokens': ?limits!.maxOutputTokens,
        'maxReasoningTokens': ?limits!.maxReasoningTokens,
        'maxTotalTokens': ?limits!.maxTotalTokens,
        'whenThinking': ?limits!.whenThinking,
      },
    'temperature': ?temperature,
    'thinking': ?thinking,
    'replan': ?replan,
    'synthesize': ?synthesize,
    'logLevel': ?logLevel,
    if (toolApprovalMode != null || toolApprovalRules != null)
      'toolApproval': {
        'mode': ?toolApprovalMode?.wire,
        if (toolApprovalRules != null)
          'rules': {for (final e in toolApprovalRules!.entries) e.key: e.value.name},
      },
  };
}
