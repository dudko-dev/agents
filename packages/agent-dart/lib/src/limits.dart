// Run-level token budgets (`limits.ts`). Every cap is cumulative over one run and soft: it is
// checked between steps and at every tool-calling round inside a step, so a run stops at the next
// boundary after crossing it and then writes its final answer.

import 'abort.dart';
import 'loop_types.dart';

/// Max output tokens of ONE model call, per phase (wins over the legacy `budgets`).
class PerCallLimits {
  const PerCallLimits({
    this.planner,
    this.executor,
    this.replanner,
    this.synthesizer,
    this.compaction,
  });
  final int? planner;
  final int? executor;
  final int? replanner;
  final int? synthesizer;
  final int? compaction;

  int? operator [](String stage) => switch (stage) {
    'planner' => planner,
    'executor' => executor,
    'replanner' => replanner,
    'synthesizer' => synthesizer,
    'compaction' => compaction,
    _ => null,
  };
}

class TokenLimits {
  const TokenLimits({
    this.maxInputTokens,
    this.maxOutputTokens,
    this.maxReasoningTokens,
    this.maxTotalTokens,
    this.perCall,
    this.whenThinking,
  });

  /// Cumulative input (prompt) tokens per run.
  final int? maxInputTokens;

  /// Cumulative output tokens per run, thinking included.
  final int? maxOutputTokens;

  /// Cumulative thinking tokens per run.
  final int? maxReasoningTokens;

  /// Cumulative input + output tokens per run.
  final int? maxTotalTokens;
  final PerCallLimits? perCall;

  /// The output cap of a stage that thinks when nothing sets one (`perCall`). `'provider'` (the
  /// default, null): none is sent, the provider's own limit applies - right for the cloud
  /// providers, whose limit is the model's. `'ceiling'`: the largest default cap of the stage is
  /// sent - for servers whose own default is small (some answer 256 tokens when asked for no
  /// limit), where "no cap" would cut a thinking model off sooner than the default cap did.
  final String? whenThinking;
}

/// 'input' | 'output' | 'reasoning' | 'total' | 'tool-calls'
typedef LimitKind = String;

class LimitBreach {
  const LimitBreach({required this.kind, required this.tokens, required this.cap});
  final LimitKind kind;
  final int tokens;
  final int cap;
  Map<String, Object?> toJson() => {'kind': kind, 'tokens': tokens, 'cap': cap};
}

bool _over(int value, int? cap) => cap != null && cap > 0 && value >= cap;

/// The first cap the usage has reached, or null. Order: total, input, output, reasoning - the
/// broadest budget is reported first. Pure.
LimitBreach? checkLimits(Usage usage, TokenLimits? limits) {
  if (limits == null) return null;
  if (_over(usage.totalTokens, limits.maxTotalTokens)) {
    return LimitBreach(kind: 'total', tokens: usage.totalTokens, cap: limits.maxTotalTokens!);
  }
  if (_over(usage.inputTokens, limits.maxInputTokens)) {
    return LimitBreach(kind: 'input', tokens: usage.inputTokens, cap: limits.maxInputTokens!);
  }
  if (_over(usage.outputTokens, limits.maxOutputTokens)) {
    return LimitBreach(kind: 'output', tokens: usage.outputTokens, cap: limits.maxOutputTokens!);
  }
  if (_over(usage.reasoningTokens, limits.maxReasoningTokens)) {
    return LimitBreach(
      kind: 'reasoning',
      tokens: usage.reasoningTokens,
      cap: limits.maxReasoningTokens!,
    );
  }
  return null;
}

/// Raised by a tool call that would exceed `maxToolCalls`.
class ToolBudgetError extends NamedError {
  ToolBudgetError(this.cap);
  final int cap;
  @override
  String get name => 'ToolBudgetError';
  @override
  String get message =>
      'Tool-call budget exhausted ($cap per run). Do not call more tools; report what you have.';
}
