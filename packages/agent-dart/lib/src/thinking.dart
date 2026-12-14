// Thinking (reasoning) activation, portable across providers (`thinking.ts`): a portable level
// every provider adapter maps to its own API, plus provider options for an exact budget
// (Anthropic `thinking`, Google `thinkingConfig`) and for streamed thoughts.

import 'llm/model.dart';

/// 'provider-default' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
typedef ThinkingLevel = String;

/// `true` -> 'medium'; a level -> that level; a [ThinkingConfig] -> full control.
class ThinkingConfig {
  const ThinkingConfig({this.level, this.budgetTokens, this.includeThoughts});
  final ThinkingLevel? level;
  final int? budgetTokens;
  final bool? includeThoughts;
}

/// 'planner' | 'executor' | 'replanner' | 'synthesizer'
typedef ThinkingStage = String;

class ResolvedThinking {
  const ResolvedThinking({this.reasoning, this.providerOptions});
  final ThinkingLevel? reasoning;
  final ProviderOptionsMap? providerOptions;
}

ThinkingConfig? _normalize(Object? setting) {
  if (setting == null || setting == false) return null;
  if (setting == true) return const ThinkingConfig(level: 'medium');
  if (setting is String) return ThinkingConfig(level: setting);
  if (setting is ThinkingConfig) return setting;
  throw ArgumentError('thinking must be a bool, a level or a ThinkingConfig');
}

/// A thinking setting as call options. Pure. [setting]: null, a bool, a level or a
/// [ThinkingConfig].
ResolvedThinking resolveThinking(Object? setting) {
  final cfg = _normalize(setting);
  if (cfg == null) return const ResolvedThinking();
  final level = cfg.level ?? 'medium';
  if (level == 'none') return const ResolvedThinking(reasoning: 'none');
  final includeThoughts = cfg.includeThoughts != false;
  final budget = cfg.budgetTokens;
  if (budget != null && budget > 0) {
    return ResolvedThinking(
      reasoning: level,
      providerOptions: {
        'anthropic': {
          'thinking': {'type': 'enabled', 'budgetTokens': budget},
        },
        'google': {
          'thinkingConfig': {'thinkingBudget': budget, 'includeThoughts': includeThoughts},
        },
      },
    );
  }
  if (!includeThoughts) return ResolvedThinking(reasoning: level);
  return ResolvedThinking(
    reasoning: level,
    providerOptions: {
      'google': {
        'thinkingConfig': {'includeThoughts': true},
      },
      'openai': {'reasoningSummary': 'auto'},
    },
  );
}

/// The setting that applies to one stage: a stage entry wins over the top level.
Object? thinkingFor(ThinkingStage stage, Object? top, Map<String, Object?>? perStage) =>
    perStage != null && perStage.containsKey(stage) ? perStage[stage] : top;

Map<String, Object?> _deepMerge(Map<String, Object?> a, Map<String, Object?> b) {
  final out = Map<String, Object?>.of(a);
  for (final e in b.entries) {
    final x = out[e.key];
    out[e.key] = x is Map<String, Object?> && e.value is Map<String, Object?>
        ? _deepMerge(x, e.value! as Map<String, Object?>)
        : e.value;
  }
  return out;
}

/// Deep-merge provider-option maps left to right (later wins); null when there is nothing.
ProviderOptionsMap? mergeProviderOptions(List<ProviderOptionsMap?> maps) {
  Map<String, Object?>? out;
  for (final m in maps) {
    if (m == null || m.isEmpty) continue;
    out = out == null ? Map.of(m) : _deepMerge(out, m);
  }
  return out?.map((k, v) => MapEntry(k, (v as Map).cast<String, Object?>()));
}

// Model families that reason when nothing about thinking is sent (a deliberate copy of the
// TypeScript cores' table).
final _reasonsByDefault = [
  RegExp(r'^claude-(?:(?:opus|sonnet|haiku)-(?:[5-9]|\d{2,})|fable|mythos)\b'),
  RegExp(r'^o[1-9](?:-|$)'),
  RegExp(r'^gpt-5(?:-(?:mini|nano|pro|codex))*(?:-\d{4}-\d{2}-\d{2})?$'),
  RegExp(r'^gpt-oss\b'),
  RegExp(r'^gemini-(?:2\.5-(?:pro|flash(?!-lite))|[3-9])'),
  RegExp(r'^deepseek-(?:reasoner|r1)\b'),
  RegExp(r'^grok-(?:3-mini|[4-9])(?!.*non-reasoning)'),
  RegExp(r'^qwq\b'),
];

/// Whether a model reasons BY DEFAULT, by its id (a model, `provider/model`, a bare id).
bool reasonsByDefault(Object? model) {
  final raw = model is String ? model : (model is LanguageModel ? model.modelId : '');
  final id = raw
      .split('/')
      .last
      .toLowerCase()
      .replaceFirst(RegExp(r'^(?:[a-z]{2,6}\.)?anthropic\.'), '');
  return id.isNotEmpty && _reasonsByDefault.any((re) => re.hasMatch(id));
}
