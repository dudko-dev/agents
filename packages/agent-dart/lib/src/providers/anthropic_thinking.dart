// Which thinking request a Claude model takes, and what a portable level becomes on it: a port of
// `@ai-sdk/anthropic` 4.0.115 (`anthropic-model-catalog.ts`'s thinking, effort, sampling and
// output columns - and its structured-output and forced-tool-use columns, which
// `anthropic_structured.dart` reads - and its family rules for unlisted ids;
// `resolveAnthropicReasoningConfig` and the thinking checks of `getArgs` in
// `anthropic-language-model.ts`), without its warnings.
//
// Claude 4.6 and later take adaptive thinking (`thinking: {type: 'adaptive'}`) with
// `output_config.effort`; the models before them take a budget (`{type: 'enabled',
// budget_tokens}`). Opus 4.7 and later reject a budget with a 400 - and so does every Claude 5 -
// so a budget asked for there becomes adaptive thinking. Some models cannot turn thinking off at
// all (Opus 5.5, Fable): `'none'` is the lowest effort there, or `between_tools` thinking on
// Sonnet 5.5. The table is the SDK's, row for row: change it only together with the SDK's. The
// one place this port keeps its own numbers is the budget of a level on a budget model
// (`anthropicLevelBudgets`).

import 'reasoning.dart';

/// The thinking budget a portable level stands for on a model that takes a budget, when no
/// `budgetTokens` is given (the port's own table; the SDK takes a share of the model's output).
const anthropicLevelBudgets = {
  'minimal': 1024,
  'low': 2048,
  'medium': 8192,
  'high': 16384,
  'xhigh': 32768,
  'max': 49152,
};

/// When a model lets thinking be turned off (`thinking: {type: 'disabled'}`).
enum AnthropicThinkingOff {
  /// Never: the API answers 400.
  never,

  /// Only at effort `high` or below.
  upToHighEffort,

  /// At any effort.
  always,
}

/// How one Claude model is told to think (a row of the SDK's matrix).
class AnthropicThinkingModel {
  const AnthropicThinkingModel({
    required this.adaptive,
    required this.budget,
    this.betweenTools = false,
    required this.off,
    required this.efforts,
    required this.maxOutputTokens,
    required this.rejectsSampling,
    this.known = true,
    this.nativeStructuredOutput = true,
    this.forcedToolUse = true,
  });

  /// Takes `thinking: {type: 'adaptive'}` (with `output_config.effort`).
  final bool adaptive;

  /// Takes `thinking: {type: 'enabled', budget_tokens}`.
  final bool budget;

  /// Takes `thinking: {type: 'between_tools'}`, its lowest setting (Sonnet 5.5).
  final bool betweenTools;

  final AnthropicThinkingOff off;

  /// The efforts the model takes (`output_config.effort`); null when no list is verified.
  final List<String>? efforts;

  /// The model's output limit (the SDK's `maxOutputTokens`).
  final int maxOutputTokens;

  /// `temperature` is refused (or not known to be taken): it is not sent.
  final bool rejectsSampling;

  /// A model of a known family: `max_tokens` is kept within [maxOutputTokens].
  final bool known;

  /// Takes native structured output (`output_config.format`, a JSON schema).
  final bool nativeStructuredOutput;

  /// Takes a forced `tool_choice` (`any` / `tool`); Opus and Sonnet 5.5 / 5.6 and Fable 5.1 /
  /// 5.2 answer 400.
  final bool forcedToolUse;

  bool get supportsXhighEffort => efforts?.contains('xhigh') ?? false;
}

const _five = ['low', 'medium', 'high', 'xhigh', 'max'];

const _adaptiveOnly = AnthropicThinkingModel(
  adaptive: true,
  budget: false,
  off: AnthropicThinkingOff.never,
  efforts: _five,
  maxOutputTokens: 128000,
  rejectsSampling: true,
  forcedToolUse: false,
);

const _fable5 = AnthropicThinkingModel(
  adaptive: true,
  budget: false,
  off: AnthropicThinkingOff.never,
  efforts: _five,
  maxOutputTokens: 128000,
  rejectsSampling: true,
);

const _opus5 = AnthropicThinkingModel(
  adaptive: true,
  budget: false,
  off: AnthropicThinkingOff.upToHighEffort,
  efforts: _five,
  maxOutputTokens: 128000,
  rejectsSampling: true,
);

const _sonnet55 = AnthropicThinkingModel(
  adaptive: true,
  budget: false,
  betweenTools: true,
  off: AnthropicThinkingOff.never,
  efforts: _five,
  maxOutputTokens: 128000,
  rejectsSampling: true,
  forcedToolUse: false,
);

const _haiku55 = _opus5;

const _adaptiveCanBeOff = AnthropicThinkingModel(
  adaptive: true,
  budget: false,
  off: AnthropicThinkingOff.always,
  efforts: _five,
  maxOutputTokens: 128000,
  rejectsSampling: true,
);

const _four6 = AnthropicThinkingModel(
  adaptive: true,
  budget: true,
  off: AnthropicThinkingOff.always,
  efforts: ['low', 'medium', 'high', 'max'],
  maxOutputTokens: 128000,
  rejectsSampling: false,
);

AnthropicThinkingModel _budget(
  int maxOutputTokens,
  List<String>? efforts, {
  bool nativeStructuredOutput = true,
}) => AnthropicThinkingModel(
  adaptive: false,
  budget: true,
  off: AnthropicThinkingOff.always,
  efforts: efforts,
  maxOutputTokens: maxOutputTokens,
  rejectsSampling: false,
  nativeStructuredOutput: nativeStructuredOutput,
);

/// An id of no listed family that names a Claude model (the SDK's `unknownClaudeModel`).
const _unknownClaude = AnthropicThinkingModel(
  adaptive: true,
  budget: true,
  off: AnthropicThinkingOff.upToHighEffort,
  efforts: _five,
  maxOutputTokens: 128000,
  rejectsSampling: true,
  known: false,
);

/// Claude Instant, 2 and 3, and ids that are not Claude's (the SDK's `unknownLegacyModel`).
const _legacy = AnthropicThinkingModel(
  adaptive: false,
  budget: true,
  off: AnthropicThinkingOff.always,
  efforts: null,
  maxOutputTokens: 4096,
  rejectsSampling: false,
  known: false,
  nativeStructuredOutput: false,
);

// The SDK's family rules, in its order: the first match decides. A listed id matches its own row.
final _families = <(bool Function(String id), AnthropicThinkingModel)>[
  ((id) => id.contains('claude-sonnet-5-6'), _adaptiveOnly),
  ((id) => id.contains('claude-sonnet-5-5'), _sonnet55),
  ((id) => id.contains('claude-opus-5-6'), _adaptiveOnly),
  ((id) => id.contains('claude-opus-5-5'), _adaptiveOnly),
  ((id) => id.contains('claude-haiku-5-5'), _haiku55),
  ((id) => id.contains('claude-opus-5'), _opus5),
  ((id) => id.contains('claude-fable-5-2'), _adaptiveOnly),
  ((id) => id.contains('claude-fable-5-1'), _adaptiveOnly),
  ((id) => id.contains('claude-fable-5'), _fable5),
  ((id) => id.contains('claude-opus-4-8'), _adaptiveCanBeOff),
  ((id) => id.contains('claude-opus-4-7'), _adaptiveCanBeOff),
  ((id) => id.contains('claude-sonnet-5'), _adaptiveCanBeOff),
  ((id) => id.contains('claude-sonnet-4-6'), _four6),
  ((id) => id.contains('claude-opus-4-6'), _four6),
  ((id) => id.contains('claude-sonnet-4-5'), _budget(64000, const [])),
  ((id) => id.contains('claude-opus-4-5'), _budget(64000, const ['low', 'medium', 'high'])),
  ((id) => id.contains('claude-haiku-4-5'), _budget(64000, const [])),
  ((id) => id.contains('claude-opus-4-1'), _budget(32000, null)),
  (
    (id) => RegExp(r'claude-sonnet-4(?:-|@)').hasMatch(id),
    _budget(64000, null, nativeStructuredOutput: false),
  ),
  (
    (id) => RegExp(r'claude-opus-4(?:-|@)').hasMatch(id),
    _budget(32000, null, nativeStructuredOutput: false),
  ),
  ((id) => id.contains('claude-3-haiku'), _budget(4096, null, nativeStructuredOutput: false)),
  ((id) => RegExp(r'claude-(?:instant(?:-|$)|v?2(?=$|[-.:])|3(?=$|[-.]))').hasMatch(id), _legacy),
  ((id) => id.contains('claude-'), _unknownClaude),
];

/// How [modelId] is told to think (a Bedrock / Vertex / gateway id goes by the family it names).
AnthropicThinkingModel anthropicThinkingModel(String modelId) {
  for (final (matches, row) in _families) {
    if (matches(modelId)) return row;
  }
  return _legacy;
}

/// What a call sends about thinking: the `thinking` object (null: none sent), the effort
/// (`output_config.effort`) and the budget it holds (counted into `max_tokens`).
class AnthropicThinkingRequest {
  const AnthropicThinkingRequest({this.thinking, this.effort});

  /// The wire object: `{type, budget_tokens?, display?}`.
  final Map<String, Object?>? thinking;
  final String? effort;

  String? get type => thinking?['type'] as String?;
  int? get budgetTokens => (thinking?['budget_tokens'] as num?)?.toInt();

  /// The model thinks in the adaptive way (a signed block may be dropped): `adaptive`, or
  /// `between_tools` (Sonnet 5.5's lowest setting).
  bool get isAdaptive => type == 'adaptive' || type == 'between_tools';
}

/// The thinking request of one call on [modelId]: a portable [reasoning] level, mapped as the SDK
/// maps it, and the host's own `providerOptions.anthropic` [thinking] (`{type, budgetTokens,
/// display}`; it wins over the level's) and [effort] (it wins, and the level is then not read).
AnthropicThinkingRequest resolveAnthropicThinking(
  String modelId, {
  String? reasoning,
  Map<String, Object?>? thinking,
  String? effort,
}) {
  final m = anthropicThinkingModel(modelId);
  // The host's setting, as the SDK reads it.
  Map<String, Object?>? t;
  if (thinking != null && thinking['type'] is String) {
    final budget = (thinking['budgetTokens'] as num?) ?? (thinking['budget_tokens'] as num?);
    t = {
      'type': thinking['type'],
      if (thinking['type'] == 'enabled' && budget != null) 'budget_tokens': budget.toInt(),
      if (thinking['type'] == 'adaptive' && thinking['display'] != null)
        'display': thinking['display'],
    };
  }
  var e = effort;

  // The level, unless the host named an effort (`resolveAnthropicReasoningConfig`).
  if (isCustomReasoning(reasoning) && e == null) {
    Map<String, Object?>? levelThinking;
    String? levelEffort;
    if (reasoning == 'none') {
      if (m.betweenTools) {
        levelThinking = {'type': 'between_tools'};
      } else if (m.off == AnthropicThinkingOff.never) {
        levelEffort = 'low';
      } else {
        levelThinking = {'type': 'disabled'};
      }
    } else if (m.adaptive) {
      levelThinking = {'type': 'adaptive', 'display': 'summarized'};
      levelEffort = mapReasoningToProviderEffort(reasoning, [
        'low',
        'medium',
        'high',
        if (m.supportsXhighEffort) 'xhigh',
        'max',
      ]);
    } else {
      levelThinking = {'type': 'enabled', 'budget_tokens': anthropicLevelBudgets[reasoning]};
    }
    t ??= levelThinking;
    if (levelEffort != null && t?['type'] != 'disabled') e = levelEffort;
  }

  // A model that cannot turn thinking off: Sonnet 5.5's lowest setting, else the model's own
  // adaptive thinking (nothing sent).
  if (m.off == AnthropicThinkingOff.never && t?['type'] == 'disabled') {
    t = m.betweenTools ? {'type': 'between_tools'} : null;
  }
  // A budget on a model that takes none: adaptive thinking, the effort says how much.
  if (!m.budget && t?['type'] == 'enabled') t = {'type': 'adaptive'};
  // Thinking off is refused above `high` on these models, and so is `between_tools`.
  final aboveHigh = e == 'xhigh' || e == 'max';
  if (aboveHigh && m.off != AnthropicThinkingOff.always && t?['type'] == 'disabled') e = 'high';
  if (aboveHigh && t?['type'] == 'between_tools') e = 'high';
  // A budget the API requires, when none was given.
  if (t?['type'] == 'enabled' && t!['budget_tokens'] == null) t = {...t, 'budget_tokens': 1024};
  return AnthropicThinkingRequest(thinking: t, effort: e);
}
