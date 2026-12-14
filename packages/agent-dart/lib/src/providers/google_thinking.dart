// Which thinking request a Gemini model takes, and what a portable level becomes on it: a port of
// `@ai-sdk/google` 4.0.139 (`google-model-catalog.ts`'s thinking columns, `resolveThinkingConfig`
// in `google-language-model.ts`). Gemini 3 and later take `thinkingConfig.thinkingLevel` (a level
// the model lacks becomes the nearest one it has); Gemini 2.5 and earlier take
// `thinkingConfig.thinkingBudget` (a share of 65536 output tokens, inside the model's bounds).
// The table is the SDK's, row for row: change it only together with the SDK's.

import 'reasoning.dart';

/// How one Gemini model is told to think.
class GoogleThinkingModel {
  /// `thinkingConfig.thinkingLevel`, one of [levels].
  const GoogleThinkingModel.level(List<String> this.levels) : minBudget = null, maxBudget = 0;

  /// `thinkingConfig.thinkingBudget`, between [minBudget] (null: no minimum is known) and
  /// [maxBudget].
  const GoogleThinkingModel.budget(this.minBudget, this.maxBudget) : levels = null;

  /// The levels the model takes; null when it takes a budget.
  final List<String>? levels;
  final int? minBudget;
  final int maxBudget;

  bool get takesLevel => levels != null;
}

/// The SDK's `reasoningMaxOutputTokens`: what a level's share is taken of.
const googleReasoningMaxOutputTokens = 65536;

// The listed models (the SDK's matrix: every language row, by its exact id).
const _listed = <String, GoogleThinkingModel>{
  'gemini-nano-banana-3': GoogleThinkingModel.level(['minimal', 'medium', 'high']),
  'gemini-nano-banana-2.1': GoogleThinkingModel.level(['minimal', 'medium', 'high']),
  'gemini-4-argon': GoogleThinkingModel.level(['low', 'medium', 'high']),
  'gemini-4-carbon': GoogleThinkingModel.level(['low', 'medium', 'high']),
  'gemini-4-hydrogen': GoogleThinkingModel.level(['low', 'medium', 'high', 'xhigh']),
  'gemini-4-neon': GoogleThinkingModel.level(['low', 'medium', 'high', 'xhigh']),
  'gemini-3.8-flash': GoogleThinkingModel.level(['low', 'medium', 'high']),
  'gemini-3.7-flash': GoogleThinkingModel.level(['low', 'medium', 'high']),
  'gemini-3.6-flash': GoogleThinkingModel.level(['minimal', 'low', 'medium', 'high']),
  'gemini-3.5-flash': GoogleThinkingModel.level(['minimal', 'low', 'medium', 'high']),
  'gemini-3.5-flash-lite': GoogleThinkingModel.level(['minimal', 'low', 'medium', 'high']),
  'gemini-3.1-pro-preview': GoogleThinkingModel.level(['low', 'medium', 'high']),
  'gemini-3.1-flash-image-preview': GoogleThinkingModel.level(['minimal', 'high']),
  'gemini-3.1-flash-lite-preview': GoogleThinkingModel.level(['minimal', 'low', 'medium', 'high']),
  'gemini-3-pro-preview': GoogleThinkingModel.level(['low', 'medium', 'high']),
  'gemini-3-pro-image-preview': GoogleThinkingModel.budget(0, 32768),
  'gemini-3-flash-preview': GoogleThinkingModel.level(['minimal', 'low', 'medium', 'high']),
  'gemini-2.5-pro': GoogleThinkingModel.budget(128, 32768),
  'gemini-2.5-flash': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.5-flash-lite': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.5-flash-lite-preview-06-17': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.0-flash': GoogleThinkingModel.budget(0, 24576),
  'aqa': GoogleThinkingModel.budget(0, 24576),
  'deep-research-max-preview-04-2026': GoogleThinkingModel.budget(0, 24576),
  'deep-research-preview-04-2026': GoogleThinkingModel.budget(0, 24576),
  'deep-research-pro-preview-12-2025': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.0-flash-001': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.0-flash-lite': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.0-flash-lite-001': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.5-computer-use-preview-10-2025': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.5-flash-image': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.5-flash-native-audio-latest': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.5-flash-native-audio-preview-09-2025': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.5-flash-native-audio-preview-12-2025': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.5-flash-preview-tts': GoogleThinkingModel.budget(0, 24576),
  'gemini-2.5-pro-preview-tts': GoogleThinkingModel.budget(128, 32768),
  'gemini-3.1-flash-tts-preview': GoogleThinkingModel.level(['minimal', 'low', 'medium', 'high']),
  'gemini-3.1-pro-preview-customtools': GoogleThinkingModel.level(['low', 'medium', 'high']),
  'gemini-flash-latest': GoogleThinkingModel.level(['low', 'medium', 'high']),
  'gemini-flash-lite-latest': GoogleThinkingModel.level(['minimal', 'low', 'medium', 'high']),
  'gemini-pro-latest': GoogleThinkingModel.level(['minimal', 'low', 'medium', 'high']),
  'gemini-robotics-er-1.5-preview': GoogleThinkingModel.budget(0, 24576),
  'gemma-3-12b-it': GoogleThinkingModel.budget(0, 24576),
  'gemma-3-1b-it': GoogleThinkingModel.budget(0, 24576),
  'gemma-3-27b-it': GoogleThinkingModel.budget(0, 24576),
  'gemma-3-4b-it': GoogleThinkingModel.budget(0, 24576),
  'gemma-3n-e2b-it': GoogleThinkingModel.budget(0, 24576),
  'gemma-3n-e4b-it': GoogleThinkingModel.budget(0, 24576),
  'nano-banana-pro-preview': GoogleThinkingModel.budget(0, 24576),
};

final _gemini = RegExp(r'(^|[/.])gemini-', caseSensitive: false);
final _gemini1 = RegExp(r'(^|[/.])gemini-1(?:[.-]|$)', caseSensitive: false);
final _gemini2 = RegExp(r'(^|[/.])gemini-2(?:[.-]|$)', caseSensitive: false);
final _geminiPro = RegExp(r'(^|[/.])gemini-pro(?:-vision)?$', caseSensitive: false);
final _roboticsEr15 = RegExp(r'(^|[/.])gemini-robotics-er-1\.5(?:[.-]|$)', caseSensitive: false);
final _xhigh = RegExp(r'(^|[/.])gemini-4-(?:hydrogen|neon)(?:-|$)', caseSensitive: false);
final _name = RegExp(r'(?:^|[/.])(gemini-[^/]*)$', caseSensitive: false);
final _proVersion = RegExp(r'^gemini-(\d+)(?:\.\d+)?-pro(?:$|-)');
final _flashVersion = RegExp(r'^gemini-(\d+)\.(\d+)-flash(?:$|-(?!lite(?:-|$)))');

// The lowest level of a Gemini 3+ model that is not listed (`getMinimumThinkingLevelForGemini3Model`).
String _minimumLevel(String modelId) {
  final name = _name.firstMatch(modelId)?.group(1)?.toLowerCase() ?? '';
  if (name == 'gemini-flash-latest') return 'low';
  final pro = _proVersion.firstMatch(name);
  if (pro != null && int.parse(pro.group(1)!) >= 3) return 'low';
  final flash = _flashVersion.firstMatch(name);
  if (flash == null) return 'minimal';
  final major = int.parse(flash.group(1)!);
  final minor = int.parse(flash.group(2)!);
  return major > 3 || (major == 3 && minor >= 7) ? 'low' : 'minimal';
}

/// What [modelId] takes: its row of the SDK's matrix, or - for an id that is not listed (a new
/// model, a prefixed id, a tuned model) - the SDK's rule by family and version: a Gemini that is
/// not a known 1.x / 2.x takes levels, everything else a budget.
GoogleThinkingModel googleThinkingModel(String modelId) {
  final listed = _listed[modelId];
  if (listed != null) return listed;
  final id = modelId.toLowerCase();
  final older =
      _gemini1.hasMatch(modelId) ||
      _geminiPro.hasMatch(modelId) ||
      _roboticsEr15.hasMatch(modelId) ||
      _gemini2.hasMatch(modelId);
  final gemini3 = _gemini.hasMatch(modelId) && !older;
  // Case-sensitive, as the SDK's.
  if (gemini3 && !modelId.contains('gemini-3-pro-image')) {
    final xhigh = _xhigh.hasMatch(modelId);
    final lowest = xhigh ? 'low' : _minimumLevel(modelId);
    return GoogleThinkingModel.level([
      if (lowest == 'minimal') 'minimal',
      'low',
      'medium',
      'high',
      if (xhigh) 'xhigh',
    ]);
  }
  return GoogleThinkingModel.budget(
    id.contains('2.5-pro') ? 128 : 0,
    id.contains('2.5-pro') || id.contains('gemini-3-pro-image') ? 32768 : 24576,
  );
}

/// A portable [reasoning] level as [modelId]'s `thinkingConfig` fields (`resolveThinkingConfig`):
/// null for no level or `'provider-default'` (nothing is sent). A model that takes levels gets
/// `thinkingLevel` - `'none'` its lowest level, thinking cannot be turned off there; a model that
/// takes a budget gets `thinkingBudget` - `'none'` 0, or the model's minimum where it has one.
Map<String, Object?>? resolveGoogleThinking(String? reasoning, String modelId) {
  if (!isCustomReasoning(reasoning)) return null;
  final model = googleThinkingModel(modelId);
  if (model.takesLevel) {
    final level = mapReasoningToProviderEffort(reasoning, model.levels!);
    return level == null ? null : {'thinkingLevel': level};
  }
  final min = model.minBudget;
  if (reasoning == 'none' && min == 0) return {'thinkingBudget': 0};
  return {
    'thinkingBudget': mapReasoningToProviderBudget(
      reasoning: reasoning!,
      maxOutputTokens: googleReasoningMaxOutputTokens,
      maxReasoningBudget: model.maxBudget,
      minReasoningBudget: min ?? defaultMinReasoningBudget,
    ),
  };
}
