// The reasoning efforts each OpenAI model takes, and what a portable level becomes on it: a port
// of `@ai-sdk/openai` 4.0.134 (`openai-model-catalog.ts`'s `reasoningEfforts` and
// `chatFunctionToolsWithReasoning`, `samplingAtReasoningEffortNone` and `chatTemperature`
// columns, `resolve-openai-reasoning-effort.ts`, the Chat Completions rules of
// `openai-chat-language-model.ts`). The tables are the SDK's, row for row:
// change them only together with the SDK's.

import '../abort.dart';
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

// The listed models whose `chatFunctionToolsWithReasoning` is false: Chat Completions refuses
// their function tools unless reasoning is off. Exact ids - the dated snapshots the SDK lists
// (`gpt-5.4-2026-03-05`, `gpt-5.5-2026-04-23`, ...) have true in their own rows.
const _noFunctionToolsWithReasoning = <String>{
  'gpt-6.3-astra',
  'gpt-6.2-astra',
  'gpt-6.2-sol',
  'gpt-6-astra',
  'gpt-6.1-sol',
  'gpt-6.1-terra',
  'gpt-6-luna',
  'gpt-6-sol',
  'gpt-5.6',
  'gpt-5.6-luna',
  'gpt-5.6-sol',
  'gpt-5.6-terra',
  'gpt-5.5',
  'gpt-5.4',
  'gpt-5.4-mini',
  'gpt-5.4-nano',
};

// The listed models whose `samplingAtReasoningEffortNone` is true: these reasoning models take a
// temperature when the effort is 'none'. No other reasoning model takes one at all.
const _samplingAtReasoningEffortNone = <String>{
  'gpt-6.1-terra',
  'gpt-6-luna',
  'gpt-6-sol',
  'gpt-5.6',
  'gpt-5.6-luna',
  'gpt-5.6-sol',
  'gpt-5.6-terra',
  'gpt-5.5',
  'gpt-5.5-2026-04-23',
  'gpt-5.4',
  'gpt-5.4-2026-03-05',
  'gpt-5.4-mini',
  'gpt-5.4-mini-2026-03-17',
  'gpt-5.4-nano',
  'gpt-5.4-nano-2026-03-17',
  'gpt-5.3-codex',
  'gpt-5.2',
  'gpt-5.2-2025-12-11',
  'gpt-5.1',
  'gpt-5.1-2025-11-13',
  'gpt-5.1-codex',
  'gpt-5.1-codex-max',
  'gpt-5.1-codex-mini',
};

// The listed models whose `chatTemperature` is false: no temperature, reasoning or not.
const _noChatTemperature = <String>{
  'gpt-4o-mini-search-preview',
  'gpt-4o-mini-search-preview-2025-03-11',
  'gpt-4o-search-preview',
  'gpt-4o-search-preview-2025-03-11',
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

// The row of [modelId] (`getOpenAILanguageModelEntry`): its own, else - for a dated snapshot
// that is not listed - its base model's; null for an id that is not listed either way.
String? _listedRow(String modelId) {
  if (_listed.containsKey(modelId)) return modelId;
  final base = modelId.replaceFirst(_dated, '');
  return base != modelId && _listed.containsKey(base) ? base : null;
}

/// Whether Chat Completions takes [modelId]'s function tools together with reasoning (the
/// catalog's `chatFunctionToolsWithReasoning`). A dated snapshot that is not listed goes by its
/// base model; an id that is not listed at all can (both of the SDK's generic rows say so).
bool openaiChatFunctionToolsWithReasoning(String modelId) {
  final row = _listedRow(modelId);
  return row == null || !_noFunctionToolsWithReasoning.contains(row);
}

/// Whether Chat Completions takes a `temperature` for OpenAI's [modelId] at [effort], the
/// request's `reasoning_effort` (null: none is sent). A reasoning model
/// ([openaiReasoningEfforts]) takes one only at `'none'`, and only the models of
/// `samplingAtReasoningEffortNone`; any other model does unless its `chatTemperature` is false.
bool openaiChatTakesTemperature(String modelId, String? effort) {
  final row = _listedRow(modelId);
  if (openaiReasoningEfforts(modelId) != null) {
    return effort == 'none' && _samplingAtReasoningEffortNone.contains(row);
  }
  return !_noChatTemperature.contains(row);
}

/// What the AI SDK throws for a request a model cannot serve (`UnsupportedFunctionalityError`).
class UnsupportedFunctionalityError extends NamedError {
  UnsupportedFunctionalityError(this.functionality);
  final String functionality;
  @override
  String get name => 'AI_UnsupportedFunctionalityError';
  @override
  String get message => "'$functionality' functionality not supported.";
}

/// The `reasoning_effort` of a Chat Completions request to OpenAI's [modelId]
/// (`openai-chat-language-model.ts`). [ownEffort] is `providerOptions.openai.reasoningEffort`
/// and wins, unchanged. Without it, a model that refuses function tools together with reasoning
/// ([openaiChatFunctionToolsWithReasoning]) is sent `'none'` whenever the request carries a
/// function tool - whatever [reasoning] is, a level or nothing at all, and whatever the tool
/// choice - and [UnsupportedFunctionalityError] is thrown when it has no `'none'` effort. Every
/// other request: [resolveOpenAIReasoningEffort].
String? resolveOpenAIChatReasoningEffort({
  required String modelId,
  String? reasoning,
  String? ownEffort,
  bool hasFunctionTools = false,
}) {
  if (ownEffort != null) return ownEffort;
  if (hasFunctionTools && !openaiChatFunctionToolsWithReasoning(modelId)) {
    if (openaiReasoningEfforts(modelId)?.contains('none') == false) {
      throw UnsupportedFunctionalityError(
        'function tools with $modelId in the Chat Completions API; use the Responses API instead',
      );
    }
    return 'none';
  }
  return resolveOpenAIReasoningEffort(reasoning, modelId);
}

/// The efforts [modelId] accepts over Chat Completions (`'max'` is the Responses API's only, so
/// it is never one of them), or null when none are declared: a model that does not reason, or
/// one that is not OpenAI's. A dated snapshot of a listed model has that model's efforts.
List<String>? openaiReasoningEfforts(String modelId) {
  final row = _listedRow(modelId);
  final efforts = row != null
      ? _listed[row]
      : (_unlistedReasoningModel(modelId) ? _unlistedReasoning : null);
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
