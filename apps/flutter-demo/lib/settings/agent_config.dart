// The agent's config as the settings decide it - a port of the web demo's `useSettingsConfig`,
// `useDemoTiers` and the decision model of `use-extras.ts`. Pure: the settings, the chosen model
// and which keys are in the vault go in, an `AgentConfig` comes out.

import 'package:dudko_agent/dudko_agent.dart';

import 'demo_settings.dart';
import 'models.dart';

/// Google's small decision model (the web demo's `DECISION_SPEC`).
const decisionModelId = 'gemini-decision-1';
const decisionCredentialRef = 'google';

/// What is IN EFFECT, not merely ticked: the panel's "on" / "off: why".
class SettingsEffect {
  const SettingsEffect({
    this.light,
    this.strong,
    this.lightMissingKey,
    this.strongMissingKey,
    this.decision = false,
    this.decisionNeedsGoogleModel = false,
    this.window = demoWindow,
  });

  /// The tier models that are built and in the agent's config.
  final ModelOption? light;
  final ModelOption? strong;

  /// Tier models that are chosen but have no key in the vault yet (they stay off until it is).
  final ModelOption? lightMissingKey;
  final ModelOption? strongMissingKey;

  /// The decision model is in the agent's config.
  final bool decision;

  /// A Google key is saved, but no model of this agent is Google's: the vault hands a key only
  /// to the provider it was saved for AND a stage of the agent that names it.
  final bool decisionNeedsGoogleModel;

  /// The window compaction works with.
  final int window;

  bool get tiersOn => light != null || strong != null;
}

/// The model's spec for the core: the provider, the id (the typed one for "any model"), the
/// endpoint and where its key is. Null when a typed part is missing.
ProviderModelSpec? modelSpecOf(ModelOption option, ModelChoice choice) {
  if (!option.isCloud) return null;
  final typed = choice.customModelIds[option.id]?.trim() ?? '';
  final model = option.customModel && typed.isNotEmpty ? typed : option.model;
  final type = option.providerType!;
  final baseURL = option.customEndpoint
      ? choice.ownServerUrl.trim()
      : regionProviders.contains(type)
      // The host of the key's region; a region the core does not know is no address at all.
      ? (regionValid(type, choice.regions[type] ?? '')
            ? regionBaseUrl(type, choice.regions[type])
            : regionBaseUrl(type, null))
      : option.baseURL;
  if (option.customEndpoint && (baseURL ?? '').isEmpty) return null;
  return ProviderModelSpec(
    providerType: option.providerType!,
    model: model,
    baseURL: baseURL,
    credentialRef: option.credentialRef,
  );
}

/// What the settings put in effect for [model], given the refs of the keys in the vault.
SettingsEffect effectOf(
  DemoSettings s,
  ModelOption model,
  Set<String> savedKeys, {
  int? modelWindow,
}) {
  final auto = autoTiers(model);
  ModelOption? light;
  ModelOption? strong;
  ModelOption? lightMissing;
  ModelOption? strongMissing;
  // Tiers are a second and a third model in memory or on the wire: only beside a cloud model.
  if (model.isCloud) {
    final l = tierModelOf(s.tierLight, auto.light);
    final g = tierModelOf(s.tierStrong, auto.strong);
    if (l != null) savedKeys.contains(l.credentialRef) ? light = l : lightMissing = l;
    if (g != null) savedKeys.contains(g.credentialRef) ? strong = g : strongMissing = g;
  }
  final googleStage = [
    model,
    ?light,
    ?strong,
  ].any((m) => m.isCloud && m.credentialRef == decisionCredentialRef && m.providerType == 'google');
  final wantsDecision = s.decision && !s.fastAnswers && model.isCloud;
  final hasGoogleKey = savedKeys.contains(decisionCredentialRef);
  return SettingsEffect(
    light: light,
    strong: strong,
    lightMissingKey: lightMissing,
    strongMissingKey: strongMissing,
    decision: wantsDecision && hasGoogleKey && googleStage,
    decisionNeedsGoogleModel: wantsDecision && hasGoogleKey && !googleStage,
    window: s.contextWindowTokens > 0
        ? s.contextWindowTokens
        : (modelWindow ?? model.contextWindow ?? demoWindow),
  );
}

/// The agent's config: [base] (the model, the credentials, the memory, the tools - what the app
/// owns) with everything the settings decide on top.
AgentConfig configOf({
  required AgentConfig base,
  required DemoSettings settings,
  required SettingsEffect effect,
  ModelChoice choice = const ModelChoice(),
  SkillStore? notebook,
  bool onDevice = false,
}) {
  final s = settings;
  ProviderModelSpec tier(ModelOption m) => modelSpecOf(m, choice)!;
  return AgentConfig(
    model: base.model,
    credentials: base.credentials,
    memory: base.memory,
    tools: base.tools,
    httpClient: base.httpClient,
    persistence: base.persistence,
    toolApproval: ToolApprovalConfig(mode: ToolApprovalMode.parse(s.approvalMode)),
    limits: s.maxTotalTokens > 0 ? TokenLimits(maxTotalTokens: s.maxTotalTokens) : null,
    maxToolCalls: s.maxToolCalls > 0 ? s.maxToolCalls : null,
    maxIterations: s.maxIterations,
    maxStepsPerTask: s.maxStepsPerTask,
    compaction: CompactionConfig(
      auto: s.autoCompact,
      contextWindowTokens: effect.window,
      // No threshold of its own: the core compacts at 85% of the window.
      keepRecentTurns: 4,
    ),
    // "Skip the replanner and the final answer": the step's own reply is the answer. A model on
    // the device always runs one direct step - a small model does not manage a plan.
    planning: onDevice ? false : null,
    synthesize: s.fastAnswers || onDevice ? false : null,
    replan: s.fastAnswers || onDevice ? false : null,
    // The web: one tool, `web_fetch`, under the core's egress policy - the hosts listed, or any
    // public https host when the list is empty.
    egress: s.egress ? EgressPolicy(allow: s.egressHosts) : null,
    // Helpers: the model may start an agent of its own for a sub-task. Not on a model on the
    // device: its engine writes one answer at a time.
    subagents: s.helpers && !onDevice ? const SubagentsConfig(dynamic: true) : null,
    // Questions with buttons: the chat's controller answers them (its queue, the chat's card).
    askUser: s.askUser ? true : null,
    // The notebook, kept on the device: its lessons, each written with consent.
    learning: s.learning ? LearningConfig(store: notebook) : null,
    skills: s.activeSkills.isEmpty ? null : s.activeSkills,
    executorTiers: effect.tiersOn
        ? {
            if (effect.light case final m?) ModelTier.light: tier(m),
            if (effect.strong case final m?) ModelTier.strong: tier(m),
          }
        : null,
    decisionModel: effect.decision
        ? const DecisionModelSpec(
            providerType: 'google',
            model: decisionModelId,
            credentialRef: decisionCredentialRef,
          )
        : null,
  );
}

/// What changes when a setting that is baked in at the agent's creation changes: the agent is
/// built again only then. The consent mode and the thinking level are NOT in it - the chat's
/// controller applies those live.
String rebuildKeyOf(DemoSettings s, SettingsEffect e, ModelOption model, ModelChoice choice) => [
  model.id,
  choice.customModelIds[model.id] ?? '',
  model.customEndpoint ? choice.ownServerUrl : '',
  s.maxTotalTokens,
  s.maxToolCalls,
  s.maxIterations,
  s.maxStepsPerTask,
  s.autoCompact,
  s.fastAnswers,
  e.window,
  s.learning,
  s.egress,
  s.egress ? s.egressHosts.join(',') : '',
  s.helpers,
  s.askUser,
  e.decision,
  e.light?.id ?? '',
  e.strong?.id ?? '',
  for (final k in s.activeSkills) '${k.name}:${k.content.length}:${k.description.length}',
].join('|');
