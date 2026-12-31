// The agent's config as the settings decide it - a port of the web demo's `useSettingsConfig` and
// the decision model of `use-extras.ts` (the roles - Fast, Balanced, Smart - are the app's, from
// the providers' listings: `demo_app.dart`). Pure: the settings, the chosen model
// and which keys are in the vault go in, an `AgentConfig` comes out.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';

import '../decisions/nli.dart' show deviceDecisionThreshold;
import '../memory/facts.dart' show maxLessons;
import '../servers/gateway.dart' show gatewayMark;
import '../servers/server_calls.dart' show serverMarkOf;
import 'demo_settings.dart';
import 'models.dart';

/// Google's small decision model (the web demo's `DECISION_SPEC`).
const decisionModelId = 'gemini-decision-1';
const decisionCredentialRef = 'google';

/// The largest context window that is too small for helpers (the web app's `COMPACT_WINDOW`).
const compactWindow = 16384;

/// The bounds of the helpers the model starts itself (`spawn_subagent`), the web app's
/// `DYNAMIC_HELPER_LIMITS`: a chat answer, not a batch job, and every helper shares the person's
/// keys.
const dynamicHelperLimits = DynamicSubagentsConfig(
  maxDepth: 1,
  maxChildren: 4,
  maxConcurrent: 2,
  defaultTools: 'read-only',
);

/// Whether [window] tokens are a small window (a model on this device, or a server's): the web
/// app's `compact`.
bool isSmallWindow(int? window) => window != null && window <= compactWindow;

/// [config] as a small window takes it (the web app's `compact`): no lessons notebook (its rules
/// and two tools on every call), no `web_fetch` (its definition, and a page is thousands of
/// tokens) and so no sites with keys, and no helpers (their task, prompt and answer would not
/// fit beside the run's own). Asked of the finished config: the roles' models decide the window
/// too.
AgentConfig forWindow(AgentConfig config) => isSmallWindow(config.compaction?.contextWindowTokens)
    ? config.copyWith(clear: const {'subagents', 'learning', 'egress'})
    : config;

/// What is IN EFFECT, not merely ticked: the panel's "on" / "off: why".
class SettingsEffect {
  const SettingsEffect({
    this.decision = false,
    this.decisionNeedsGoogleModel = false,
    this.decisionOnDevice = false,
    this.window = demoWindow,
  });

  /// Google's decision model is in the agent's config.
  final bool decision;

  /// The classifier on this device answers the decisions (the app's Decisions role "On this
  /// device"): chosen, the chat's model not on the device, and the classifier here and ready.
  final bool decisionOnDevice;

  /// A Google key is saved, but no model of this agent is Google's: the vault hands a key only
  /// to the provider it was saved for AND a stage of the agent that names it.
  final bool decisionNeedsGoogleModel;

  /// The window compaction works with.
  final int window;
}

/// The model's spec for the core: the provider, the endpoint and where its key is. One of the
/// person's servers carries no key ref: its key and headers are added to each call, for its
/// address only (`servers/server_calls.dart`).
ProviderModelSpec? modelSpecOf(ModelOption option, ModelChoice choice) {
  if (!option.isCloud) return null;
  if (option.server case final server?) {
    return ProviderModelSpec(
      providerType: option.providerType!,
      model: option.model,
      baseURL: server.url,
      headers: serverMarkOf(server),
    );
  }
  final type = option.providerType!;
  if (isGatewayProvider(type)) {
    // The gateway's compatible endpoint; its headers are added at the call, from the vault
    // (`servers/server_calls.dart`), never put in a spec. Null while none is connected.
    final gateway = choice.gateway;
    if (gateway == null) return null;
    final checked = checkGatewayUrl(gateway.url);
    if (!checked.ok) return null;
    return ProviderModelSpec(
      providerType: type,
      model: option.model,
      baseURL: '${checked.url}/compat',
      headers: gatewayMark,
    );
  }
  final baseURL = regionProviders.contains(type)
      // The host of the key's region; a region the core does not know is no address at all.
      ? (regionValid(type, choice.regions[type] ?? '')
            ? regionBaseUrl(type, choice.regions[type])
            : regionBaseUrl(type, null))
      : option.baseURL;
  return ProviderModelSpec(
    providerType: option.providerType!,
    model: option.model,
    baseURL: baseURL,
    credentialRef: option.credentialRef,
  );
}

/// What the settings put in effect for [model], given the refs of the keys in the vault.
/// [stageProviders]: the providers whose models the run's roles are on - the chat's provider
/// ([model]) need not be one of them, and the credentials of a run answer only for its stages.
SettingsEffect effectOf(
  DemoSettings s,
  ModelOption model,
  Set<String> savedKeys, {
  int? modelWindow,
  bool deviceDecisions = false,
  Set<String>? stageProviders,
}) {
  final googleStage = stageProviders != null
      ? stageProviders.contains('google')
      : model.isCloud &&
            model.credentialRef == decisionCredentialRef &&
            model.providerType == 'google';
  final byDevice = s.decisionBy == 'device';
  final wantsDecision = s.decision && !byDevice && !s.fastAnswers && model.isCloud;
  final hasGoogleKey = savedKeys.contains(decisionCredentialRef);
  return SettingsEffect(
    decision: wantsDecision && hasGoogleKey && googleStage,
    decisionNeedsGoogleModel: wantsDecision && hasGoogleKey && !googleStage,
    // [deviceDecisions]: the classifier is on this device and ready - else the triage would
    // cost an ordinary model call each message, with nothing to answer it.
    decisionOnDevice: s.decision && byDevice && deviceDecisions && model.isCloud,
    window: s.contextWindowTokens > 0
        ? s.contextWindowTokens
        : (modelWindow ?? model.contextWindow ?? demoWindow),
  );
}

/// What the instruction says of a site off the list (`egress.ask`): the same words whatever the
/// list holds.
const siteAskLine =
    'web_fetch reads the sites the user listed without asking. For another public https site '
    'the user is asked first and may refuse: when the task needs one, call web_fetch for it '
    'instead of giving up.';

/// The agent's config: [base] (the model, the credentials, the memory, the tools - what the app
/// owns) with everything the settings decide on top.
AgentConfig configOf({
  required AgentConfig base,
  required DemoSettings settings,
  required SettingsEffect effect,
  ModelChoice choice = const ModelChoice(),
  SkillStore? notebook,
  bool onDevice = false,
  List<Skill> userSkills = const [],
  DecisionModel? deviceDecisionModel,
  // "Always" on a site the chat asked about, for the app to keep.
  void Function(String host)? onAllowHost,
  // The sites with keys, their values read at each request (`siteHeadersOf`).
  List<EgressSiteHeaders> siteHeaders = const [],
  // The model that writes the summaries (Settings → Models → Advanced), when it can be used.
  LanguageModel? summariser,
}) {
  final s = settings;
  // The classifier on this device (the app's `decisionConfig` for `device`): its model, the
  // threshold the app measured for it, and the triage it answers (`planning: 'auto'`).
  final deviceDecides = effect.decisionOnDevice && deviceDecisionModel != null && !onDevice;
  final skills = s.activeSkillsWith(userSkills);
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
    maxPlanSteps: s.maxPlanSteps,
    maxRevisions: s.maxRevisions,
    chatTimeoutMs: s.stepTimeoutSec * 1000,
    compaction: CompactionConfig(
      auto: s.autoCompact,
      contextWindowTokens: effect.window,
      // Unset, the core's own: 85% of the window, or less where the next answer would not fit.
      thresholdRatio: s.compactionThreshold == defaultSettings['compactionThreshold']
          ? null
          : s.compactionThreshold / 100,
      // A model on the device summarises for itself: nothing of its chat is sent.
      model: onDevice ? null : summariser,
      keepRecentTurns: 4,
    ),
    // "Skip the replanner and the final answer": the step's own reply is the answer. A model on
    // the device always runs one direct step - a small model does not manage a plan.
    planning: onDevice
        ? false
        : deviceDecides
        ? 'auto'
        : null,
    synthesize: s.fastAnswers || onDevice ? false : null,
    replan: s.fastAnswers || onDevice ? false : null,
    // The web: one tool, `web_fetch`, under the core's egress policy - the hosts listed, another
    // public https site asked about in the chat; or any public https host when the list is empty
    // (`ask` means nothing to the core then).
    egress: s.egress
        ? EgressPolicy(
            allow: s.egressHosts,
            ask: true,
            onAllowHost: onAllowHost,
            siteHeaders: siteHeaders.isEmpty ? null : siteHeaders,
          )
        : null,
    // Helpers: the model may start an agent of its own for a sub-task. Not on a model on the
    // device: its engine writes one answer at a time; nor in a small window (`forWindow`).
    subagents: s.helpers && !onDevice ? const SubagentsConfig(dynamic: dynamicHelperLimits) : null,
    // Questions with buttons: the chat's controller answers them (its queue, the chat's card).
    askUser: s.askUser ? true : null,
    // The notebook, kept on the device: its lessons, each written with consent.
    learning: s.learning ? LearningConfig(store: notebook, maxSkills: maxLessons) : null,
    skills: skills.isEmpty ? null : skills,
    decisionModel: deviceDecides
        ? deviceDecisionModel
        : effect.decision
        ? const DecisionModelSpec(
            providerType: 'google',
            model: decisionModelId,
            credentialRef: decisionCredentialRef,
          )
        : null,
    decision: deviceDecides
        ? const DecisionConfig(confidenceThreshold: deviceDecisionThreshold)
        : null,
  );
}

/// What changes when a setting that is baked in at the agent's creation changes: the agent is
/// built again only then. The consent mode and the thinking level are NOT in it - the chat's
/// controller applies those live.
String rebuildKeyOf(
  DemoSettings s,
  SettingsEffect e,
  ModelOption model,
  ModelChoice choice, {
  List<Skill> userSkills = const [],
}) => [
  model.id,
  // One of the person's servers: its address, its name, the way it calls tools.
  if (model.server case final server?) jsonEncode(server.toStored()),
  s.maxTotalTokens,
  s.maxToolCalls,
  s.maxIterations,
  s.maxStepsPerTask,
  s.maxPlanSteps,
  s.maxRevisions,
  s.stepTimeoutSec,
  s.compactionThreshold,
  s.summariser,
  s.helpersPerRun,
  s.autoCompact,
  s.fastAnswers,
  e.window,
  s.learning,
  s.localSearch,
  s.egress,
  s.egress ? s.egressHosts.join(',') : '',
  s.helpers,
  s.askUser,
  e.decision,
  e.decisionOnDevice,
  for (final k in s.activeSkillsWith(userSkills))
    '${k.name}:${k.content.length}:${k.description.length}:${k.files?.length ?? 0}',
].join('|');
