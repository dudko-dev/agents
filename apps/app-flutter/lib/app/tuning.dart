// A model's fine settings - the app's `agent/tuning.ts` (`ModelTuning`, `BOUNDS`, `checkNumber`,
// `tuneModel`, `windowSourceOf`, `tunedListings`, `tuneConfig`) and `agent/thinking-levels.ts`
// (`modelLevelsAbove`). Pure: the person's overrides per `provider|model id` go in, the model as
// the roles see it and the agent's config come out. Empty is Auto: nothing is stored, the app
// decides.

import 'package:dudko_agent/dudko_agent.dart';

/// The thinking choices of a model (`ThinkingChoice`): a level, or `budget` with [ModelTuning.budget].
const thinkingLevels = ['off', 'low', 'medium', 'high', 'xhigh', 'max'];

/// The ways a model calls tools (`TOOL_WAYS`).
const toolWays = ['native', 'prompted'];

/// The fields' bounds (`BOUNDS`).
const tuneBounds = {
  'window': (min: 2048, max: 10000000),
  'budget': (min: 1024, max: 128000),
  'outputCap': (min: 256, max: 1000000),
};

/// The budget a "token budget" starts with (`setThinking`'s 8,000).
const defaultBudget = 8000;

/// The tunings kept at most (`MAX_TUNED`).
const maxTuned = 200;

/// One model's overrides (`ModelTuning`); a null field is Auto.
class ModelTuning {
  const ModelTuning({this.window, this.thinking, this.budget, this.outputCap, this.tools});

  /// The context window, in tokens.
  final int? window;

  /// A level of [thinkingLevels], or `budget` (then [budget] is set).
  final String? thinking;

  /// The thinking budget, with [thinking] `budget`.
  final int? budget;

  /// The output cap of one call.
  final int? outputCap;

  /// `native` or `prompted`.
  final String? tools;

  bool get isEmpty => window == null && thinking == null && outputCap == null && tools == null;

  /// The stored shape - the app's: `thinking` a level or `{budget}`.
  Map<String, Object?> toJson() => {
    'window': ?window,
    if (thinking == 'budget') 'thinking': {'budget': budget} else 'thinking': ?thinking,
    'outputCap': ?outputCap,
    'tools': ?tools,
  };

  /// A stored record read back field by field (`parseModelTuning`): a field out of its bounds or
  /// of another shape is Auto; null when nothing is left.
  static ModelTuning? parse(Object? v) {
    if (v is! Map) return null;
    int? within(String field, Object? n) {
      final b = tuneBounds[field]!;
      return n is int && n >= b.min && n <= b.max ? n : null;
    }

    final t = v['thinking'];
    String? thinking;
    int? budget;
    if (t is String && thinkingLevels.contains(t)) {
      thinking = t;
    } else if (t is Map && within('budget', t['budget']) != null) {
      thinking = 'budget';
      budget = t['budget'] as int;
    }
    final tools = v['tools'];
    final out = ModelTuning(
      window: within('window', v['window']),
      thinking: thinking,
      budget: budget,
      outputCap: within('outputCap', v['outputCap']),
      tools: tools is String && toolWays.contains(tools) ? tools : null,
    );
    return out.isEmpty ? null : out;
  }
}

/// The roles that have a thinking level of their own (`settings.roleTuning`, the app's
/// `RoleTuning`): a level of [thinkingLevels] each, no budget.
const thinkingRoles = ['smart', 'medium'];

/// The stored levels read back (`parseRoleTuning`): `{smart?: {thinking}, medium?: {thinking}}`
/// as role → level. A role that is not there, or anything else, is Auto.
Map<String, String> parseRoleTuning(Object? v) => {
  if (v is Map)
    for (final role in thinkingRoles)
      if (v[role] case {'thinking': final String level} when thinkingLevels.contains(level))
        role: level,
};

/// The stored shape of [levels].
Map<String, Object?> storedRoleTuning(Map<String, String> levels) => {
  for (final e in levels.entries) e.key: {'thinking': e.value},
};

/// [tuning] with one role's level set (null: Auto), as stored (`withRoleThinking`).
Map<String, Object?> withRoleThinking(Map<String, String> tuning, String role, String? level) =>
    storedRoleTuning(parseRoleTuning(storedRoleTuning({...tuning, role: level ?? ''})));

/// `provider|id` (`tuningKey`).
String tuningKey(String provider, String id) => '$provider|$id';

/// Every model's overrides read back (`parseModelTunings`): a key that is not `provider|id`, or
/// a model id over 200 characters, is dropped; at most [maxTuned].
Map<String, ModelTuning> parseTunings(Object? v) {
  final out = <String, ModelTuning>{};
  if (v is! Map) return out;
  for (final e in v.entries) {
    final key = e.key;
    if (key is! String) continue;
    final at = key.indexOf('|');
    if (at <= 0 || at == key.length - 1 || key.length - at - 1 > 200) continue;
    final one = ModelTuning.parse(e.value);
    if (one != null) out[key] = one;
    if (out.length >= maxTuned) break;
  }
  return out;
}

/// [tunings] with [patch] laid over one model's (`withTuning`): a null value clears the field;
/// a model with nothing left is taken out. What is set is checked again ([ModelTuning.parse]).
Map<String, ModelTuning> withTuning(
  Map<String, ModelTuning> tunings,
  String provider,
  String id,
  Map<String, Object?> patch,
) {
  final key = tuningKey(provider, id);
  final next = {...?tunings[key]?.toJson()};
  for (final e in patch.entries) {
    if (e.value == null) {
      next.remove(e.key);
    } else {
      next[e.key] = e.value;
    }
  }
  final out = {...tunings}..remove(key);
  final one = ModelTuning.parse(next);
  if (one != null) out[key] = one;
  return out;
}

/// A typed number checked (`checkNumber`): spaces and group separators ignored, a whole number
/// within the field's bounds. Returns the value, or the error (`number` / `range`).
({int? value, String? error, int min, int max}) checkNumber(String field, String text) {
  final b = tuneBounds[field]!;
  final typed = text.trim();
  // Digit groups only ("200 000", "1,000,000"): "2.5" is not 25.
  final raw = RegExp(r"^\d{1,3}(?:[\s_.,'’]\d{3})+$").hasMatch(typed)
      ? typed.replaceAll(RegExp(r'\D'), '')
      : typed;
  if (!RegExp(r'^\d{1,10}$').hasMatch(raw)) {
    return (value: null, error: 'number', min: b.min, max: b.max);
  }
  final v = int.parse(raw);
  return v >= b.min && v <= b.max
      ? (value: v, error: null, min: b.min, max: b.max)
      : (value: null, error: 'range', min: b.min, max: b.max);
}

/// The model as the roles and the run see it with its overrides (`tuneModel`): the window the
/// person typed - never over the one a provider lists (a larger one would be refused; a
/// [server] of the person's is as they started it) - and the way it calls tools.
ModelInfo tuneModel(ModelInfo model, ModelTuning? t, {bool server = false}) {
  if (t == null || (t.window == null && t.tools == null)) return model;
  final listed = server || model.windowAssumed ? null : model.contextWindow;
  final window = t.window == null
      ? model.contextWindow
      : (listed != null && listed < t.window! ? listed : t.window);
  return ModelInfo(
    id: model.id,
    label: model.label,
    tools: t.tools == null ? model.tools : t.tools == 'native',
    contextWindow: window,
    windowAssumed: t.window == null && model.windowAssumed,
    listedNoTools: model.listedNoTools,
    listedNonChat: model.listedNonChat,
    price: model.price,
    created: model.created,
    embedding: model.embedding,
    image: model.image,
    imageEdits: model.imageEdits,
    speech: model.speech,
    vision: model.vision,
    audio: model.audio,
    audioPrice: model.audioPrice,
    named: model.named,
    preferred: model.preferred,
    gone: model.gone,
  );
}

/// Where the window comes from (`windowSourceOf`): `provider`, `assumed`, `yours`, `clamped`.
String windowSourceOf(ModelInfo model, ModelTuning? t, {bool server = false}) {
  if (t?.window != null) {
    final w = tuneModel(model, t, server: server).contextWindow;
    return w != null && w < t!.window! ? 'clamped' : 'yours';
  }
  return model.windowAssumed || model.contextWindow == null ? 'assumed' : 'provider';
}

/// The listings with every model's overrides (`tunedListings`).
List<ProviderListing> tunedListings(
  List<ProviderListing> listings,
  Map<String, ModelTuning> tunings,
) {
  if (tunings.isEmpty) return listings;
  return [
    for (final l in listings)
      (
        provider: l.provider,
        models: [
          for (final m in l.models)
            tuneModel(
              m,
              tunings[tuningKey(l.provider, m.id)],
              server: isServerProvider(l.provider),
            ),
        ],
      ),
  ];
}

/// The levels above High a provider's model takes (`modelLevelsAbove`, the providers'
/// `thinkingAbove`): Anthropic and OpenAI both, Gemini 4's Hydrogen and Neon Extra high.
List<String> levelsAbove(String provider, String id) => switch (provider) {
  'anthropic' || 'openai' => const ['xhigh', 'max'],
  'google'
      when RegExp(
        r'(^|[/.])gemini-4-(?:hydrogen|neon)(?:-|$)',
        caseSensitive: false,
      ).hasMatch(id) =>
    const ['xhigh'],
  _ => const [],
};

/// Which role each stage runs on (`STAGE_ROLE`). The core runs the replanner on the planner's
/// model.
const stageRole = {
  'planner': 'smart',
  'synthesizer': 'smart',
  'executor': 'medium',
  'replanner': 'smart',
};

/// A thinking choice as the core takes it (`thinkingSetting`): Off is `none`, a budget is High
/// with that budget.
Object thinkingSetting(String thinking, int? budget) => thinking == 'off'
    ? 'none'
    : thinking == 'budget'
    ? ThinkingConfig(level: 'high', budgetTokens: budget)
    : thinking;

/// A thinking budget must stay under this (`budgetRoom`): the call's output cap, and half the
/// window. Null: nothing bounds it.
int? budgetRoom(int? cap, int? window) => [
  ?cap,
  if (window != null && window > 0) window ~/ 2,
].fold<int?>(null, (a, b) => a == null || b < a ? b : a);

/// The overrides of the roles' models into the agent's config (`tuneConfig`): per stage the
/// thinking of its role ([roleTuning]), else of the role's model - neither while the chat's own
/// thinking chip is set ([chatThinking]) - and the model's output cap (never over the run's
/// [window]). A level the model does not take is High; a budget that leaves no room for the answer
/// is High as well. [config] itself when nothing is set.
AgentConfig tuneConfig(
  AgentConfig config, {
  required RolePicks? picks,
  required Map<String, ModelTuning> tunings,
  required int? window,
  Map<String, String> roleTuning = const {},
  bool chatThinking = false,
}) {
  if (picks == null || (tunings.isEmpty && roleTuning.isEmpty)) return config;
  final thinking = <String, Object?>{};
  final perCall = <String, int>{};
  for (final e in stageRole.entries) {
    final pick = picks[e.value];
    final t = tunings[tuningKey(pick.provider, pick.model.id)];
    var cap = t?.outputCap;
    if (cap != null) {
      if (window != null && window > 0 && cap > window) cap = window;
      perCall[e.key] = cap;
    }
    var level = roleTuning[e.value] ?? t?.thinking;
    if (level != null && !chatThinking) {
      if ((level == 'xhigh' || level == 'max') &&
          !levelsAbove(pick.provider, pick.model.id).contains(level)) {
        level = 'high';
      }
      if (level == 'budget') {
        final room = budgetRoom(cap, window);
        if (room != null && t!.budget! >= room) level = 'high';
      }
      thinking[e.key] = thinkingSetting(level, t?.budget);
    }
  }
  if (thinking.isEmpty && perCall.isEmpty) return config;
  final limits = config.limits;
  return config.copyWith(
    stageThinking: thinking.isEmpty ? null : {...?config.stageThinking, ...thinking},
    limits: perCall.isEmpty
        ? null
        : TokenLimits(
            maxInputTokens: limits?.maxInputTokens,
            maxOutputTokens: limits?.maxOutputTokens,
            maxReasoningTokens: limits?.maxReasoningTokens,
            maxTotalTokens: limits?.maxTotalTokens,
            whenThinking: limits?.whenThinking,
            perCall: PerCallLimits(
              planner: perCall['planner'] ?? limits?.perCall?.planner,
              executor: perCall['executor'] ?? limits?.perCall?.executor,
              replanner: perCall['replanner'] ?? limits?.perCall?.replanner,
              synthesizer: perCall['synthesizer'] ?? limits?.perCall?.synthesizer,
              compaction: limits?.perCall?.compaction,
            ),
          ),
  );
}

/// [config] for a run on one of the person's own servers (`tuneConfig`'s `ownServer`): such a
/// server may answer a call that asks for no limit with a small one of its own (256 tokens on
/// some), so a stage that thinks there gets the stage's largest default cap instead. [picks]:
/// the run's roles; [server]: without roles, the chosen model is on such a server. [config]
/// itself when no stage is on one.
AgentConfig ownServerConfig(AgentConfig config, {required RolePicks? picks, bool server = false}) {
  final own = picks == null
      ? server
      : stageRole.values.any((role) => isOwnEndpoint(picks[role].provider));
  if (!own) return config;
  final limits = config.limits;
  return config.copyWith(
    limits: TokenLimits(
      maxInputTokens: limits?.maxInputTokens,
      maxOutputTokens: limits?.maxOutputTokens,
      maxReasoningTokens: limits?.maxReasoningTokens,
      maxTotalTokens: limits?.maxTotalTokens,
      perCall: limits?.perCall,
      whenThinking: 'ceiling',
    ),
  );
}

/// What Auto's output cap gives (the screen's `capAuto`): the answer's and a step's cap, or
/// null while the model thinks (no cap: the provider's own limit applies).
({int answer, int step})? autoCaps(String modelId, ModelTuning t, int window) {
  final thinks = t.thinking == null ? reasonsByDefault(modelId) : t.thinking != 'off';
  if (thinks) return null;
  final config = AgentConfig(
    model: ProviderModelSpec(providerType: 'openai', model: modelId),
    stageThinking: t.thinking == null
        ? null
        : {
            'synthesizer': thinkingSetting(t.thinking!, t.budget),
            'executor': thinkingSetting(t.thinking!, t.budget),
          },
  );
  final answer = stageOutputCap(config, 'synthesizer', window).tokens;
  final step = stageOutputCap(config, 'executor', window).tokens;
  if (answer == null) return null;
  return (answer: answer, step: step ?? 0);
}
