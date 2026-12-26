// What ended a run, read from its error or from the text a run's `error` event and
// `RunResult.final` carry (`run-errors.ts`): the core's OWN failures a host may want to say in
// its own words. Null for anything else (a provider's error, a tool's, a stop).

import 'abort.dart';
import 'agent/internal.dart';

/// `{ kind: 'context-window', model?, promptTokens?, windowTokens? }` or
/// `{ kind: 'no-plan' | 'no-answer', cut, capTokens?, windowTokens? }`.
class RunErrorInfo {
  const RunErrorInfo({
    required this.kind,
    this.model,
    this.promptTokens,
    this.windowTokens,
    this.cut,
    this.capTokens,
  });

  /// 'context-window' | 'no-plan' | 'no-answer'
  final String kind;
  final String? model;
  final int? promptTokens;
  final int? windowTokens;
  final bool? cut;
  final int? capTokens;

  Map<String, Object?> toJson() => {
    'kind': kind,
    if (model != null) 'model': model,
    if (promptTokens != null) 'promptTokens': promptTokens,
    if (cut != null) 'cut': cut,
    if (capTokens != null) 'capTokens': capTokens,
    if (windowTokens != null) 'windowTokens': windowTokens,
  };
}

final _contextRe = RegExp(
  r'The conversation no longer fits the context window of "([^"]*)"(?: \((\d+) tokens; the window is (\d+)\))?\.',
);
final _capDefaultRe = RegExp(
  r"^\[(planner|synthesizer|executor)\] the model's output was cut off at (\d+) tokens, the default cap for this stage \(a share of the (\d+)-token window\)",
);
final _capThinkRe = RegExp(
  r"^\[(planner|synthesizer|executor)\] the model's output was cut off at (\d+) tokens, the cap for a stage that thinks",
);
final _capSetRe = RegExp(
  r"^\[(planner|synthesizer|executor)\] the model's output was cut off at limits\.perCall\.\w+ \((\d+) tokens\)",
);
final _cutRe = RegExp(r"^\[(planner|synthesizer|executor)\] the model's output was cut off");
final _emptyRe = RegExp(
  r'^\[(planner|synthesizer|executor)\] the model returned no (?:text|answer)',
);

String _kindOf(String stage) => stage == 'planner' ? 'no-plan' : 'no-answer';

/// What ended a run (`runErrorOf`): an error object, or the text of a run's error.
RunErrorInfo? runErrorOf(Object? err) {
  if (err is ContextWindowExceededError) {
    final label = _contextRe.firstMatch(err.message)?.group(1);
    return RunErrorInfo(
      kind: 'context-window',
      model: label != null && label.isNotEmpty ? label : null,
      promptTokens: err.promptTokens != null && err.promptTokens! > 0 ? err.promptTokens : null,
      windowTokens: err.contextWindowTokens != null && err.contextWindowTokens! > 0
          ? err.contextWindowTokens
          : null,
    );
  }
  final raw = err is String ? err : (err is Exception || err is Error ? errorMessage(err) : '');
  final text = raw.replaceFirst(RegExp(r'^Error: '), '').trim();
  final context = _contextRe.firstMatch(text);
  if (context != null) {
    return RunErrorInfo(
      kind: 'context-window',
      model: (context.group(1) ?? '').isNotEmpty ? context.group(1) : null,
      promptTokens: context.group(2) != null ? int.parse(context.group(2)!) : null,
      windowTokens: context.group(3) != null ? int.parse(context.group(3)!) : null,
    );
  }
  final byDefault = _capDefaultRe.firstMatch(text);
  if (byDefault != null) {
    return RunErrorInfo(
      kind: _kindOf(byDefault.group(1)!),
      cut: true,
      capTokens: int.parse(byDefault.group(2)!),
      windowTokens: int.parse(byDefault.group(3)!),
    );
  }
  final byThinking = _capThinkRe.firstMatch(text);
  if (byThinking != null) {
    return RunErrorInfo(
      kind: _kindOf(byThinking.group(1)!),
      cut: true,
      capTokens: int.parse(byThinking.group(2)!),
    );
  }
  final bySetting = _capSetRe.firstMatch(text);
  if (bySetting != null) {
    return RunErrorInfo(
      kind: _kindOf(bySetting.group(1)!),
      cut: true,
      capTokens: int.parse(bySetting.group(2)!),
    );
  }
  final cut = _cutRe.firstMatch(text);
  if (cut != null) return RunErrorInfo(kind: _kindOf(cut.group(1)!), cut: true);
  final empty = _emptyRe.firstMatch(text);
  if (empty != null) return RunErrorInfo(kind: _kindOf(empty.group(1)!), cut: false);
  return null;
}
