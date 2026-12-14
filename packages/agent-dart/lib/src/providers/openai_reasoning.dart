// The reasoning efforts each OpenAI model takes, and what a portable level becomes on it: a port
// of `@ai-sdk/openai` 4.0.134 (`openai-model-catalog.ts`'s `reasoningEfforts` column,
// `resolve-openai-reasoning-effort.ts`, the Chat Completions rule of
// `openai-chat-language-model.ts`). The table is the SDK's, row for row: change it only together
// with the SDK's.

import 'reasoning.dart';

// The listed models, by exact id: the efforts each accepts, null for a model that does not reason.
const _listed = <String, List<String>?>{
  'gpt-6.3-astra': ['low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-6.2-astra': ['low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-6.2-sol': ['low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-6-astra': ['low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-6.1-sol': ['low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-6.1-terra': ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-6-luna': ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-6-sol': ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-5.6': ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-5.6-luna': ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-5.6-sol': ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-5.6-terra': ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-5.5': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-5.4-pro': ['medium', 'high', 'xhigh'],
  'gpt-5.4': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-5.4-mini': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-5.4-nano': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-5.3-chat-latest': ['medium'],
  'gpt-5.2-pro': ['medium', 'high', 'xhigh'],
  'gpt-5.2-chat-latest': ['medium'],
  'gpt-5.2': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-5.1-codex-mini': ['none', 'low', 'medium', 'high'],
  'gpt-5.1-codex': ['none', 'low', 'medium', 'high'],
  'gpt-5.1-chat-latest': ['medium'],
  'gpt-5.1': ['none', 'low', 'medium', 'high'],
  'gpt-5-pro': ['high'],
  'gpt-5': ['minimal', 'low', 'medium', 'high'],
  'gpt-5-mini': ['minimal', 'low', 'medium', 'high'],
  'gpt-5-nano': ['minimal', 'low', 'medium', 'high'],
  'gpt-5-codex': ['low', 'medium', 'high'],
  'gpt-5-chat-latest': null,
  'gpt-4.1': null,
  'gpt-4.1-mini': null,
  'gpt-4.1-nano': null,
  'gpt-4o': null,
  'gpt-4o-mini': null,
  'gpt-3.5-turbo': null,
  'gpt-3.5-turbo-0125': null,
  'gpt-3.5-turbo-1106': null,
  'gpt-3.5-turbo-16k': null,
  'gpt-4.1-2025-04-14': null,
  'gpt-4.1-mini-2025-04-14': null,
  'gpt-4.1-nano-2025-04-14': null,
  'gpt-4o-2024-05-13': null,
  'gpt-4o-2024-08-06': null,
  'gpt-4o-2024-11-20': null,
  'gpt-4o-audio-preview': null,
  'gpt-4o-audio-preview-2024-12-17': null,
  'gpt-4o-audio-preview-2025-06-03': null,
  'gpt-4o-mini-2024-07-18': null,
  'gpt-4o-mini-audio-preview': null,
  'gpt-4o-mini-audio-preview-2024-12-17': null,
  'gpt-4o-mini-search-preview': null,
  'gpt-4o-mini-search-preview-2025-03-11': null,
  'gpt-4o-search-preview': null,
  'gpt-4o-search-preview-2025-03-11': null,
  'gpt-5-2025-08-07': ['minimal', 'low', 'medium', 'high'],
  'gpt-5-mini-2025-08-07': ['minimal', 'low', 'medium', 'high'],
  'gpt-5-nano-2025-08-07': ['minimal', 'low', 'medium', 'high'],
  'gpt-5.1-2025-11-13': ['none', 'low', 'medium', 'high'],
  'gpt-5.2-2025-12-11': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-5.2-pro-2025-12-11': ['medium', 'high', 'xhigh'],
  'gpt-5.4-2026-03-05': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-5.4-mini-2026-03-17': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-5.4-nano-2026-03-17': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-5.4-pro-2026-03-05': ['medium', 'high', 'xhigh'],
  'gpt-5.5-2026-04-23': ['none', 'low', 'medium', 'high', 'xhigh'],
  'o1': ['low', 'medium', 'high'],
  'o1-2024-12-17': ['low', 'medium', 'high'],
  'o3': ['low', 'medium', 'high'],
  'o3-2025-04-16': ['low', 'medium', 'high'],
  'o3-mini': ['low', 'medium', 'high'],
  'o3-mini-2025-01-31': ['low', 'medium', 'high'],
  'o4-mini': ['low', 'medium', 'high'],
  'o4-mini-2025-04-16': ['low', 'medium', 'high'],
  'gpt-5-pro-2025-10-06': ['high'],
  'gpt-5.1-codex-max': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-5.2-codex': ['low', 'medium', 'high', 'xhigh'],
  'gpt-5.3-codex': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-3.5-turbo-instruct': null,
  'gpt-3.5-turbo-instruct-0914': null,
};

// A reasoning model that is not listed yet: the newest listed ones' efforts.
const _unlistedReasoning = ['low', 'medium', 'high', 'xhigh', 'max'];

final _dated = RegExp(r'-\d{4}-\d{2}-\d{2}$');
final _oSeries = RegExp(r'^o\d+(?:-|$)');
final _gpt = RegExp(r'^gpt-(\d+)(\.\d+)?(?:-(.+))?$');

// Whether an unlisted id is an OpenAI reasoning model: the o-series, GPT-5 and later except the
// GPT-5 chat models (`isUnlistedReasoningModelId`).
bool _unlistedReasoningModel(String modelId) {
  if (_oSeries.hasMatch(modelId)) return true;
  final gpt = _gpt.firstMatch(modelId);
  return gpt != null &&
      int.parse(gpt.group(1)!) >= 5 &&
      !(gpt.group(2) == null && (gpt.group(3)?.startsWith('chat') ?? false));
}

/// The efforts [modelId] accepts over Chat Completions (`'max'` is the Responses API's only, so
/// it is never one of them), or null when none are declared: a model that does not reason, or
/// one that is not OpenAI's. A dated snapshot of a listed model has that model's efforts.
List<String>? openaiReasoningEfforts(String modelId) {
  final List<String>? efforts;
  if (_listed.containsKey(modelId)) {
    efforts = _listed[modelId];
  } else {
    final base = modelId.replaceFirst(_dated, '');
    efforts = base != modelId && _listed.containsKey(base)
        ? _listed[base]
        : (_unlistedReasoningModel(modelId) ? _unlistedReasoning : null);
  }
  if (efforts == null) return null;
  return [
    for (final effort in efforts)
      if (effort != 'max') effort,
  ];
}

/// A portable [reasoning] level as [modelId]'s `reasoning_effort` (`resolveOpenAIReasoningEffort`):
/// the level itself when the model has it, else the nearest lower one, else the nearest higher;
/// `'none'` on a model that cannot turn reasoning off is its lowest effort. Null (nothing is
/// sent) for no level and `'provider-default'`. A model with no declared efforts gets the level
/// as it is, and nothing for `'none'`.
String? resolveOpenAIReasoningEffort(String? reasoning, String modelId) {
  if (!isCustomReasoning(reasoning)) return null;
  final efforts = openaiReasoningEfforts(modelId);
  if (efforts == null) return reasoning == 'none' ? null : reasoning;
  return mapReasoningToProviderEffort(reasoning, efforts);
}
