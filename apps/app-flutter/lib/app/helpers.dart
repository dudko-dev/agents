// Helpers on other providers' models - the app's `agent/helpers.ts`: the core's subagent tool
// (`createSubagentTool`) as `ask_model`, with one PROFILE per model the agent may hand a task to -
// `deep` (the strongest model of all the connected providers), `fast` (the cheapest capable one)
// and one per provider (`gemini`, `claude`, `gpt`, ...: its smart model). Mounted only with more
// than one provider connected: with one there is no other model to ask.
//
// Bounded as the app's (`helperLimits`): a helper cannot start helpers (no subagent tool, no
// `subagents`, and `ask_model` refuses a call from inside one), at most `perRun` per answer,
// `maxConcurrent` at once, each with a small loop, a token budget and a time limit; its tokens are
// charged to the run. Its only tools are the run's own, given as HOST tools: every call goes
// through the run's consent gate - so its own gate lets everything through to that one. Each
// helper's model is called with its own provider's key, bound to that provider's endpoint, like
// the roles'. The texts the model reads are the app's, word for word (English, like the core's).

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;

/// The tool's name (`HELPER_TOOL`).
const helperTool = 'ask_model';

/// The app's `HELPER_LIMITS`.
const helperLimits = (
  perRun: 4,
  maxConcurrent: 2,
  timeoutMs: 180000,
  outputMaxChars: 8000,
  maxIterations: 4,
  maxPlanSteps: 4,
  maxRevisions: 1,
  maxToolCalls: 12,
  maxTotalTokens: 200000,
);

/// The short name a provider's profile has (`PROVIDER_HANDLE`).
const providerHandle = {
  'google': 'gemini',
  'anthropic': 'claude',
  'openai': 'gpt',
  'openrouter': 'openrouter',
  'deepseek': 'deepseek',
  'qwen': 'qwen',
  'kimi': 'kimi',
  'cloudflare-gateway': 'cloudflare',
};

/// A provider's handle: the kind's, and for each of the person's servers `local-<its id>` - two
/// servers never share one (the profile's description names the server by the person's name).
String handleOf(String provider) => isServerProvider(provider)
    ? 'local-${serverIdOf(provider)}'
    : providerHandle[provider] ?? provider;

/// The vendor's own name for its models (`VENDOR`).
const _vendor = {
  'google': 'Gemini',
  'anthropic': 'Claude',
  'openai': 'GPT',
  'openrouter': 'OpenRouter',
  'deepseek': 'DeepSeek',
  'qwen': 'Qwen',
  'kimi': 'Kimi',
  'cloudflare-gateway': 'Cloudflare',
};

/// One model the agent may hand a task to (`HelperProfile`).
class HelperProfile {
  const HelperProfile({
    required this.name,
    required this.provider,
    required this.model,
    required this.description,
  });
  final String name;
  final String provider;
  final ModelInfo model;

  /// For the agent: when to pick it.
  final String description;
}

/// The profiles, from the connected providers' listings (more than one, each able to drive the
/// agent; else none) - `helperProfiles`. Pure. [label] is a provider's name.
List<HelperProfile> helperProfiles(
  List<ProviderListing> listings,
  String Function(String provider) label,
) {
  final own = [
    for (final l in listings)
      if (providerPicks(l.provider, l.models) case final picks?)
        (provider: l.provider, picks: picks),
  ];
  if (own.length < 2) return const [];
  final across = acrossPicks(listings);
  if (across == null) return const [];
  String vendorOf(String provider) => isServerProvider(provider)
      ? 'the person\'s own server "${label(provider)}"'
      : _vendor[provider] ?? label(provider);
  String on(String provider, ModelInfo model) => '${model.label} (${label(provider)})';
  return [
    HelperProfile(
      name: 'deep',
      provider: across.smart.provider,
      model: across.smart.model,
      description:
          'The strongest model available: ${on(across.smart.provider, across.smart.model)}. For a hard problem, a careful review or a second opinion on something that matters.',
    ),
    HelperProfile(
      name: 'fast',
      provider: across.cheap.provider,
      model: across.cheap.model,
      description:
          'The cheapest capable model: ${on(across.cheap.provider, across.cheap.model)}. For a quick lookup, a summary or a simple sub-task.',
    ),
    for (final o in own)
      HelperProfile(
        name: handleOf(o.provider),
        provider: o.provider,
        model: o.picks.smart.model,
        description:
            '${on(o.provider, o.picks.smart.model)}. When the person asks for ${vendorOf(o.provider)} (e.g. "ask ${vendorOf(o.provider)} to check this"), or for an independent opinion from another vendor\'s model.',
      ),
  ];
}

/// What the agent reads about the tool (`helperDescription`).
String helperDescription(int perRun) =>
    'Hand one self-contained task to another model and get its answer back: a second opinion, a review, a sub-task for a stronger or a cheaper model, or the model the person names. The helper sees only the task you write - put everything it needs in it - and the person\'s files. At most $perRun per answer; use it when another model really helps, not for every step.';

/// The helper's system instruction (`HELPER_INSTRUCTION`): run-stable.
const helperInstruction =
    'You are a helper: another assistant handed you one task, and only that task is what you know. '
    'Do it, and answer with the result itself - complete and plain, for that assistant to use - in the language of the task. '
    "The person's files are there to read (fs_list, fs_read); write one (fs_write) only when the task asks for it: the person is asked first.";

/// A helper's config (`helperConfig`): the model of its profile and nothing of its own beyond
/// the loop - no tools (the run's come as host tools, through the run's gate), no memory,
/// notebook, skills, subagents or questions to the person. Its own gate is `autopilot` BECAUSE
/// it has no tool of its own.
AgentConfig helperConfig(
  StageInput model, {
  CredentialStore? credentials,
  int? window,
  bool prompted = false,
  http.Client? httpClient,
}) => AgentConfig(
  model: model,
  credentials: credentials,
  httpClient: httpClient,
  toolMode: prompted ? 'prompted' : null,
  systemPrompt: helperInstruction,
  tools: const {},
  toolApproval: const ToolApprovalConfig(mode: ToolApprovalMode.autopilot),
  maxIterations: helperLimits.maxIterations,
  maxPlanSteps: helperLimits.maxPlanSteps,
  maxRevisions: helperLimits.maxRevisions,
  maxToolCalls: helperLimits.maxToolCalls,
  limits: TokenLimits(maxTotalTokens: helperLimits.maxTotalTokens),
  compaction: CompactionConfig(auto: true, contextWindowTokens: window ?? 128000),
);

/// The refusal of `ask_model` inside a helper the model started (`NO_HELPER_IN_HELPER`).
const noHelperInHelper =
    '$helperTool: a helper cannot ask another model - answer with what you have, and the assistant that started you can ask one.';

/// The refusal past the per-answer cap (`helpersUsedUp`).
String helpersUsedUp(int max) =>
    '$helperTool: $max helpers were already asked in this answer - that is the limit. Carry on with what you have.';

/// [tool] with at most [max] delegations per run, counted by the run's id; a call from inside a
/// helper the model started is refused (`limitPerRun`). A refusal throws before anything starts.
AgentTool limitPerRun(AgentTool tool, int max) {
  final execute = tool.execute;
  if (execute == null) return tool;
  // The last runs' counts (a run's id is not reused); a few are kept, the oldest go.
  final counts = <String, int>{};
  return tool.copyWith(
    execute: (input, options) {
      final context = toolRunContextOf(options);
      if (context?.subagent != null) throw StateError(noHelperInHelper);
      final run = context?.runId ?? '';
      final used = counts[run] ?? 0;
      if (used >= max) throw StateError(helpersUsedUp(max));
      counts.remove(run);
      counts[run] = used + 1;
      while (counts.length > 16) {
        counts.remove(counts.keys.first);
      }
      return execute(input, options);
    },
  );
}

/// The `ask_model` tool over [profiles] (null with none), each model built by [specOf] with
/// [credentials]; [tools] are the run's own, passed as host tools (`use-app-agent.ts`).
AgentTool? helperToolOf(
  List<HelperProfile> profiles, {
  required StageInput? Function(HelperProfile profile) specOf,
  required CredentialStore? credentials,
  required ToolSet tools,
  int perRun = 4,
  Future<HelperAgent> Function(AgentConfig config)? createAgent,
  http.Client? httpClient,
}) {
  if (profiles.isEmpty || perRun <= 0) return null;
  AgentConfig? configOf(HelperProfile p) {
    final spec = specOf(p);
    if (spec == null) return null;
    return helperConfig(
      spec,
      credentials: credentials,
      window: p.model.contextWindow,
      prompted: !p.model.tools,
      httpClient: httpClient,
    );
  }

  final built = {
    for (final p in profiles)
      if (configOf(p) case final c?) p.name: (profile: p, config: c),
  };
  if (built.isEmpty) return null;
  final base = built['fast'] ?? built.values.first;
  return limitPerRun(
    createSubagentTool(
      SubagentToolOptions(
        name: helperTool,
        description: helperDescription(perRun),
        config: base.config,
        profiles: {
          for (final e in built.entries)
            e.key: SubagentProfile(
              description: e.value.profile.description,
              apply: (_) => e.value.config,
            ),
        },
        tools: tools,
        maxConcurrent: helperLimits.maxConcurrent,
        timeoutMs: helperLimits.timeoutMs,
        outputMaxChars: helperLimits.outputMaxChars,
        // Starting one is not a write (as with the core's own helpers): what it DOES asks.
        readOnly: true,
      ),
      createAgent: createAgent,
    ),
    perRun,
  );
}
