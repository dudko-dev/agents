// A portable reasoning level as a provider's own effort or budget: a port of the AI SDK's
// `@ai-sdk/provider-utils` 5.0.92 `map-reasoning-to-provider.ts` (without its warnings).

/// The levels in ascending order (`'none'` is not one of them).
const reasoningLevels = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/// Whether [reasoning] asks for something of its own (not unset, not `'provider-default'`).
bool isCustomReasoning(String? reasoning) => reasoning != null && reasoning != 'provider-default';

/// The effort a model that takes only [supported] is sent for [reasoning]: the level itself when
/// supported, else the next LOWER supported level, else the next HIGHER one. `'none'` is never a
/// fallback, so an unsupported `'none'` is the lowest supported level. Null when nothing fits
/// ([supported] is empty) or [reasoning] is not custom.
String? mapReasoningToProviderEffort(String? reasoning, Iterable<String> supported) {
  if (!isCustomReasoning(reasoning)) return null;
  final has = supported.toSet();
  // -1 for 'none': every level is a higher fallback.
  final index = reasoningLevels.indexOf(reasoning!);
  final candidates = [
    reasoning,
    ...reasoningLevels.sublist(0, index < 0 ? 0 : index).reversed,
    ...reasoningLevels.sublist(index + 1),
  ];
  for (final candidate in candidates) {
    if (has.contains(candidate)) return candidate;
  }
  return null;
}

/// The share of the model's output tokens each level thinks with.
const reasoningBudgetShares = <String, double>{
  'minimal': 0.02,
  'low': 0.1,
  'medium': 0.3,
  'high': 0.6,
  'xhigh': 0.9,
  'max': 0.95,
};

/// The SDK's default lower bound of a budget.
const defaultMinReasoningBudget = 1024;

/// The token budget of a level: its share of [maxOutputTokens], kept between
/// [minReasoningBudget] and [maxReasoningBudget]. `'none'` (for a model that cannot turn
/// reasoning off: handle the one that can before the call) is [minReasoningBudget].
int mapReasoningToProviderBudget({
  required String reasoning,
  required int maxOutputTokens,
  required int maxReasoningBudget,
  int minReasoningBudget = defaultMinReasoningBudget,
}) {
  if (reasoning == 'none') return minReasoningBudget;
  final share = reasoningBudgetShares[reasoning]!;
  final wanted = (maxOutputTokens * share).round();
  final floored = wanted < minReasoningBudget ? minReasoningBudget : wanted;
  return floored > maxReasoningBudget ? maxReasoningBudget : floored;
}
