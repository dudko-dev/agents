// The core-conformance harness of the Dart core (packages/agent-protocol, "Core conformance"):
// a scenario on stdin, one run, its events and result on stdout - one JSON object per line:
//
//   {"harness": {"core": "dart", "version": "<x>"}}
//   {"event": <AgentEvent>}            every event, in order
//   {"result": {"text", "steps", "stopped", "usage", "raw"}}   or {"error": {"message"}}
//
// The model is the runner's scripted OpenAI-compatible endpoint (AGENT_CONFORMANCE_MODEL_URL,
// AGENT_CONFORMANCE_MODEL). The conversation before the run goes in through the core's own
// memory, as the browser core's harness does. Nothing else is written to stdout; exit 0.
//
//   dart run bin/conformance_harness.dart < scenario.json

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;

const _session = 'core-conformance';
const _version = '0.0.1';

void _line(Object? value) => stdout.writeln(jsonEncode(toJsonValue(value)));

int? _int(Object? v) => (v as num?)?.toInt();

ToolPermission _permission(Object? v) => switch (v) {
  'allow' => ToolPermission.allow,
  'deny' => ToolPermission.deny,
  'ask' => ToolPermission.ask,
  _ => throw ArgumentError('unknown permission "$v"'),
};

AskUserAnswer _answer(Object? raw) {
  final a = asObject(raw) ?? const {};
  if (a['choice'] is List) return AskUserChoice((a['choice'] as List).cast<String>());
  if (a['other'] is String) return AskUserOther(a['other'] as String);
  return const AskUserDeclined();
}

Future<Map<String, Object?>> _run(
  Map<String, Object?> scenario,
  void Function(Object?) emit,
) async {
  final baseURL = Platform.environment['AGENT_CONFORMANCE_MODEL_URL'];
  if (baseURL == null || baseURL.isEmpty) {
    throw StateError('AGENT_CONFORMANCE_MODEL_URL is not set');
  }
  final modelId = Platform.environment['AGENT_CONFORMANCE_MODEL'] ?? 'conformance';
  final agent = asObject(scenario['agent']) ?? const {};
  final tools = <String, AgentTool>{};
  for (final raw in (scenario['tools'] as List?) ?? const []) {
    final t = asObject(raw)!;
    tools[t['name'] as String] = defineTool(
      description: t['description'] as String? ?? '',
      inputSchema: asObject(t['inputSchema']),
      readOnly: t['readOnly'] == true,
      execute: (input, options) async {
        if (t.containsKey('error') && t['error'] != null) throw Exception(t['error']);
        return t['result'];
      },
    );
  }
  // The scenario's MCP servers the runner started (AGENT_CONFORMANCE_MCP_SERVERS), through the
  // core's own connector; their tools mounted as `<server>__<tool>`.
  final rawServers = Platform.environment['AGENT_CONFORMANCE_MCP_SERVERS'];
  final servers = rawServers == null || rawServers.isEmpty
      ? const <String, Object?>{}
      : asObject(jsonDecode(rawServers))!;
  final mcp = servers.isEmpty
      ? null
      : await connectMcpHttp({
          for (final e in servers.entries)
            e.key: McpHttpServerConfig(
              url: asObject(e.value)!['url'] as String,
              protocol: asObject(e.value)!['protocol'] == 'modern' ? 'modern' : null,
              transport: asObject(e.value)!['transport'] == 'sse' ? 'sse' : null,
              skills: asObject(e.value)!['skills'] == true ? true : null,
              authProvider: _enterpriseProvider(
                asObject(e.value)!['url'] as String,
                asObject(asObject(e.value)!['enterprise']),
              ),
            ),
        });
  for (final r in mcp?.results ?? const <McpServerResult>[]) {
    if (!r.connected) throw StateError('MCP server ${r.name}: ${r.error}');
  }
  tools.addAll(mcp?.tools ?? const {});
  final memory = MemoryStore();
  for (final raw in (scenario['history'] as List?) ?? const []) {
    final m = asObject(raw)!;
    await memory.append(
      _session,
      StoredMessage(role: m['role'] as String, content: m['content'] as String),
    );
  }
  final approval = asObject(scenario['approval']);
  final answers = asObject(approval?['answers']) ?? const {};
  final compaction = asObject(agent['compaction']);
  final limits = asObject(agent['limits']);
  final perCall = asObject(limits?['perCall']);
  final askUser = asObject(scenario['askUser']);
  final subagents = asObject(agent['subagents']);
  final dynamicSubagents = subagents?['dynamic'];
  final dynamicConfig = asObject(dynamicSubagents);
  final orchestrator = asObject(agent['orchestrator']);
  final config = AgentConfig(
    model: ProviderModelSpec(providerType: 'openai-compatible', baseURL: baseURL, model: modelId),
    // The model is a plain OpenAI-compatible endpoint: native tool calls, as the TypeScript cores'.
    toolMode: 'native',
    clientName: 'core-conformance',
    logLevel: 'silent',
    memory: memory,
    sessionId: _session,
    planning: agent['planning'],
    synthesize: agent['synthesize'],
    maxIterations: _int(agent['maxIterations']),
    maxStepsPerTask: _int(agent['maxStepsPerTask']),
    maxRevisions: _int(agent['maxRevisions']),
    maxToolCalls: _int(agent['maxToolCalls']),
    maxPlanSteps: _int(agent['maxPlanSteps']),
    toolSelectionStrategy: agent['toolSelectionStrategy'] as String?,
    toolSearchThreshold: _int(agent['toolSearchThreshold']),
    replan: agent['replan'] as bool?,
    replanAfter: agent['replanAfter'],
    compaction: compaction == null
        ? null
        : CompactionConfig(
            contextWindowTokens: _int(compaction['contextWindowTokens']),
            thresholdTokens: _int(compaction['thresholdTokens']),
            thresholdRatio: (compaction['thresholdRatio'] as num?)?.toDouble(),
            keepRecentTurns: _int(compaction['keepRecentTurns']),
            keepRecentSteps: _int(compaction['keepRecentSteps']),
            auto: compaction['auto'] as bool?,
          ),
    limits: limits == null
        ? null
        : TokenLimits(
            maxInputTokens: _int(limits['maxInputTokens']),
            maxOutputTokens: _int(limits['maxOutputTokens']),
            maxTotalTokens: _int(limits['maxTotalTokens']),
            maxReasoningTokens: _int(limits['maxReasoningTokens']),
            perCall: perCall == null
                ? null
                : PerCallLimits(
                    planner: _int(perCall['planner']),
                    executor: _int(perCall['executor']),
                    replanner: _int(perCall['replanner']),
                    synthesizer: _int(perCall['synthesizer']),
                  ),
          ),
    subagents: subagents == null
        ? null
        : SubagentsConfig(
            dynamic: dynamicConfig == null
                ? dynamicSubagents
                : DynamicSubagentsConfig(
                    maxDepth: _int(dynamicConfig['maxDepth']),
                    maxChildren: _int(dynamicConfig['maxChildren']),
                    maxConcurrent: _int(dynamicConfig['maxConcurrent']),
                    budgetShare: (dynamicConfig['budgetShare'] as num?)?.toDouble(),
                    minTokens: _int(dynamicConfig['minTokens']),
                    timeoutMs: _int(dynamicConfig['timeoutMs']),
                    defaultTools: dynamicConfig['defaultTools'] as String?,
                  ),
          ),
    mode: agent['mode'] as String?,
    // The notebook: `true` (in memory), or its settings.
    learning: agent['learning'] == true
        ? true
        : asObject(agent['learning']) == null
        ? null
        : LearningConfig(
            maxSkills: _int(asObject(agent['learning'])!['maxSkills']),
            maxSkillChars: _int(asObject(agent['learning'])!['maxSkillChars']),
            nudge: asObject(agent['learning'])!['nudge'] != false,
          ),
    orchestrator: orchestrator == null
        ? null
        : OrchestratorConfig(
            maxNodes: orchestrator['maxNodes'],
            maxTotalNodes: orchestrator['maxTotalNodes'],
            maxEdits: orchestrator['maxEdits'],
            maxNodeVisits: orchestrator['maxNodeVisits'],
            maxRuns: orchestrator['maxRuns'],
            maxConcurrent: orchestrator['maxConcurrent'],
            nodeBudgetShare: orchestrator['nodeBudgetShare'],
            defaultTools: orchestrator['defaultTools'],
            nodePlanning: orchestrator['nodePlanning'],
            reviseOn: orchestrator['reviseOn'] as List?,
          ),
    tools: tools,
    toolApproval: approval == null
        ? null
        : ToolApprovalConfig(
            mode: approval['mode'] is String
                ? ToolApprovalMode.parse(approval['mode'] as String)
                : ToolApprovalMode.autopilot,
            rules: asObject(approval['rules'])?.map((k, v) => MapEntry(k, _permission(v))),
            onRequest: (req, ctx) {
              final a = asObject(answers[req.toolName]);
              if (a == null) return const ToolApprovalDecision.deny('no answer in the scenario');
              return ToolApprovalDecision(a['approved'] == true, reason: a['reason'] as String?);
            },
          ),
    askUser: askUser == null
        ? null
        : AskUserConfig(onQuestion: (req, ctx) => _answer(askUser['answer'])),
  );
  final a = await createAgent(config);
  final RunResult result;
  try {
    result = await a.run(
      scenario['goal'] as String,
      RunOptions(onEvent: (e) => emit(e.toJson()), sessionId: _session),
    );
  } finally {
    await mcp?.close();
  }
  return {
    'text': result.finalText,
    'steps': result.trace.length,
    'stopped': result.stopped,
    'usage': {
      'inputTokens': result.usage.inputTokens,
      'outputTokens': result.usage.outputTokens,
      'totalTokens': result.usage.totalTokens,
    },
    'raw': result.toJson(),
  };
}

/// The core's enterprise-managed provider (ID-JAG) for a server the runner put behind one.
McpEnterpriseOAuthProvider? _enterpriseProvider(String url, Map<String, Object?>? ent) {
  if (ent == null) return null;
  final idp = asObject(ent['idp'])!;
  final as = asObject(ent['as'])!;
  return McpEnterpriseOAuthProvider(
    serverUrl: url,
    clientId: as['clientId'] as String,
    clientSecret: as['clientSecret'] as String,
    expectedIssuer: as['issuer'] as String,
    idp: EnterpriseIdpOptions(
      tokenEndpoint: idp['tokenEndpoint'] as String,
      issuer: idp['issuer'] as String,
      clientId: idp['clientId'] as String,
      clientSecret: idp['clientSecret'] as String,
    ),
    // The single sign-on a harness cannot perform: a fresh ID token from the test IdP.
    getIdToken: () async {
      final res = await http.get(Uri.parse(ent['idTokenEndpoint'] as String));
      return asObject(jsonDecode(res.body))!['id_token'] as String;
    },
  );
}

Future<void> main() async {
  final input = await stdin.transform(utf8.decoder).join();
  final scenario = asObject(jsonDecode(input))!;
  _line({
    'harness': {'core': 'dart', 'version': _version},
  });
  try {
    final result = await _run(scenario, (event) => _line({'event': event}));
    _line({'result': result});
  } catch (err) {
    _line({
      'error': {'message': errorMessage(err)},
    });
  }
  await stdout.flush();
  exit(0);
}
