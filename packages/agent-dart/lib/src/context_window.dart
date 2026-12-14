// The model's own context window (`context-window.ts`, its part about local models). A cloud
// model's window is large and the host states it (`compaction.contextWindowTokens`); a model on
// the device has a small one - a few thousand tokens - and says it itself ([OnDeviceModel]). The
// agent sizes everything that grows from the window, so it has to be the model's real one.

import 'dart:math' as math;

import 'llm/model.dart';
import 'memory/compress.dart';

/// The model's own context window when it can be known (a model on the device), else null
/// (`contextWindowOf`).
int? contextWindowOf(LanguageModel? model) {
  if (model is! OnDeviceModel) return null;
  final int? w;
  try {
    w = (model as OnDeviceModel).contextWindowTokens;
  } catch (_) {
    return null;
  }
  return w != null && w > 0 ? w : null;
}

/// Fit the compaction settings to the model's window (`fitCompactionToWindow`): the window in
/// use is the configured one, never larger than the model's own, and every size derived from it
/// shrinks with it - also a size the host set for a larger window.
ResolvedCompaction fitCompactionToWindow(
  ResolvedCompaction resolved,
  CompactionConfig? configured,
  int? modelWindow,
) {
  final asked = configured?.contextWindowTokens ?? modelWindow ?? resolved.contextWindowTokens;
  final window = modelWindow == null ? asked : math.min(asked, modelWindow);
  if (window == resolved.contextWindowTokens && modelWindow == null) return resolved;
  final quarter = window ~/ 4;
  final clearAfter = configured?.clearToolResultsAfterTokens;
  final maxChars = configured?.maxToolOutputChars;
  return ResolvedCompaction(
    auto: resolved.auto,
    contextWindowTokens: window,
    // A threshold the host set for a larger window comes down with the window: never past 95%
    // of what the model really has (the answer and a step's growth need the rest).
    thresholdTokens: math.min(
      configured?.thresholdTokens ?? (window * resolved.thresholdRatio).floor(),
      (window * 0.95).floor(),
    ),
    thresholdRatio: resolved.thresholdRatio,
    keepRecentTurns: resolved.keepRecentTurns,
    keepRecentSteps: resolved.keepRecentSteps,
    summaryMaxTokens: resolved.summaryMaxTokens,
    // One result may take a quarter of the window (~4 chars per token).
    maxToolOutputChars: maxChars == 0 ? 0 : math.min(maxChars ?? 20000, window),
    // 0 = never stays never.
    clearToolResultsAfterTokens: clearAfter == 0 ? 0 : math.min(clearAfter ?? quarter, quarter),
    // A small window holds fewer verbatim results.
    keepToolResults: configured?.keepToolResults ?? math.max(1, math.min(3, window ~/ 8192)),
  );
}
