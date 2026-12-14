// The pure rules: output caps, the token estimate (the TypeScript cores' numbers), run errors,
// thinking, tiers and escalation, the events' JSON, the prompts' role phrases, context editing
// and history compaction.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/src/config.dart' show withRunThinking;
import 'package:test/test.dart';

class FakeModel extends LanguageModel {
  FakeModel(this.reply, {this.modelId = 'fake', this.provider = 'fake'});
  final String reply;
  @override
  final String modelId;
  @override
  final String provider;
  final calls = <ModelCallOptions>[];
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    calls.add(options);
    yield TextDeltaPart(reply);
    yield const FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 3, outputTokens: 2));
  }
}

AgentConfig cfg({TokenLimits? limits, Object? thinking, PhaseBudgets? budgets}) =>
    AgentConfig(model: FakeModel('x'), limits: limits, thinking: thinking, budgets: budgets);

void main() {
  group('output caps (stageOutputCap)', () {
    test('shares of the window: the long-standing numbers at 128k', () {
      final c = cfg();
      expect(stageOutputCap(c, 'planner', 128000).tokens, 800);
      expect(stageOutputCap(c, 'executor', 128000).tokens, 1200);
      expect(stageOutputCap(c, 'replanner', 128000).tokens, 400);
      expect(stageOutputCap(c, 'synthesizer', 128000).tokens, 3000);
      expect(resolveBudgets(c, 128000).compaction, 1024);
      // Floors and ceilings.
      expect(stageOutputCap(c, 'planner', 4096).tokens, 256);
      expect(stageOutputCap(c, 'executor', 2000000).tokens, 8192);
    });

    test('the host wins; 0 is no cap; legacy budgets under limits.perCall', () {
      final c = cfg(
        limits: const TokenLimits(perCall: PerCallLimits(executor: 64, planner: 0)),
        budgets: const PhaseBudgets(executor: 999, synthesizer: 77),
      );
      expect(stageOutputCap(c, 'executor', 128000).tokens, 64);
      expect(stageOutputCap(c, 'executor', 128000).derived, isFalse);
      expect(stageOutputCap(c, 'planner', 128000).tokens, isNull);
      expect(stageOutputCap(c, 'synthesizer', 128000).tokens, 77);
    });

    test('a stage that thinks has no default cap', () {
      expect(stageOutputCap(cfg(thinking: true), 'executor', 128000).tokens, isNull);
      expect(stageOutputCap(cfg(thinking: 'none'), 'executor', 128000).tokens, 1200);
    });

    test('a call seen to reason uncaps the stage; a cut by a default cap is repeated', () {
      final c = cfg();
      expect(observeReasoning(c, 'planner', 128000, 'length', 500), isTrue);
      expect(stageOutputCap(c, 'planner', 128000).tokens, isNull);
      final host = cfg(limits: const TokenLimits(perCall: PerCallLimits(planner: 100)));
      expect(observeReasoning(host, 'planner', 128000, 'length', 500), isFalse);
      expect(observeReasoning(cfg(), 'planner', 128000, 'length', 0), isFalse);
    });

    test('a model that reasons by default is noted at creation', () {
      final c = cfg();
      noteStageModels(c, {
        'planner': [FakeModel('x', modelId: 'gpt-5-mini')],
        'executor': [FakeModel('x', modelId: 'gpt-4o')],
      });
      expect(stageReasons(c, 'planner'), isTrue);
      expect(stageReasons(c, 'executor'), isFalse);
    });

    test('the notice for a cut call', () {
      final c = cfg(limits: const TokenLimits(perCall: PerCallLimits(executor: 64)));
      expect(
        outputCapNotice(c, 'executor', 128000, 'length'),
        "[executor] the model's output was cut off at limits.perCall.executor (64 tokens); raise it",
      );
      expect(outputCapNotice(c, 'executor', 128000, 'stop'), isNull);
      expect(
        outputCapNotice(cfg(), 'planner', 128000, 'length'),
        "[planner] the model's output was cut off at 800 tokens, the default cap for this stage (a share of the 128000-token window); raise limits.perCall.planner, or set it to 0 for no cap",
      );
    });
  });

  test('estimateTokens: the same numbers as the TypeScript cores', () {
    // Computed by the TypeScript `estimateTokens` (packages/agent-web/src/memory/compress.ts).
    const expected = {
      '': 0,
      'Hello, world!': 8,
      'The quick brown fox jumps over 13 lazy dogs.\n': 22,
      'Привет, мир': 7,
      '日本語のテキスト 😀': 12,
      '{"a": [1, 2, 3]}\n\tx': 18,
    };
    for (final e in expected.entries) {
      expect(estimateTokens(e.key), e.value, reason: e.key);
    }
  });

  // The sentinel without its brackets: a small on-device model answers `BLOCKER` (or
  // `BLOCKER: why`) where the prompt asks for `[BLOCKER]`. The same cases in all four cores.
  const blockedReplies = <(String, String)>[
    ('cannot do it [BLOCKER]', 'cannot do it'),
    ('[BLOCKER]', ''),
    ('Foo\n[BLOCKER]\nbar', 'Foo\n\nbar'),
    ('BLOCKER', ''),
    ('  BLOCKER\n', ''),
    ('BLOCKER the file is missing', 'the file is missing'),
    ('BLOCKER: the file is missing', 'the file is missing'),
    ('BLOCKER - the file is missing', 'the file is missing'),
    ('BLOCKER. The file is missing', 'The file is missing'),
    ('BLOCKER, the file is missing', 'the file is missing'),
    ('BLOCKER\nthe file is missing', 'the file is missing'),
    ('BLOCKER — the file is missing', 'the file is missing'),
    ('**BLOCKER** the file is missing', 'the file is missing'),
    ('**BLOCKER**: the file is missing', 'the file is missing'),
    ('`BLOCKER` the file is missing', 'the file is missing'),
    ('(BLOCKER) the file is missing', 'the file is missing'),
    ('<BLOCKER> the file is missing', 'the file is missing'),
    ('[BLOCKER the file is missing', 'the file is missing'),
    ('BLOCKER] the file is missing', 'the file is missing'),
    ('BLOCKER: the file is missing [BLOCKER]', 'the file is missing'),
  ];

  const notBlockedReplies = <String>[
    'blocker',
    'Blocker',
    'blocker: the file is missing',
    'Blocker: the file is missing',
    '**Blocker** the file is missing',
    'The main BLOCKER is the missing file',
    'There is no BLOCKER',
    'BLOCKERS remain in the tracker',
    'BLOCKER_X is the status code',
    'BLOCKERv2 was released',
    '**BLOCKERS** remain',
    'The tool returned "BLOCKER: disk full"',
    '"BLOCKER" is what the tool returned',
  ];

  test('splitBlocker: the exact sentinel anywhere, or the bare word leading the reply', () {
    for (final (reply, summary) in blockedReplies) {
      final r = splitBlocker(reply);
      expect(r.blocked, isTrue, reason: reply);
      expect(r.summary, summary, reason: reply);
      expect(readBlocker(reply), (blocked: true, text: summary), reason: reply);
    }
  });

  test('splitBlocker: another case, in a sentence, in a longer word or quoted is not one', () {
    for (final reply in notBlockedReplies) {
      final r = splitBlocker(reply);
      expect(r.blocked, isFalse, reason: reply);
      expect(r.summary, reply, reason: reply);
    }
  });

  test('runErrorOf reads the core\'s own failures back', () {
    expect(
      runErrorOf('Error: [planner] the model returned no text (finish reason: stop)')?.kind,
      'no-plan',
    );
    final cut = runErrorOf(
      "[synthesizer] the model's output was cut off at 3000 tokens, the default cap for this stage (a share of the 128000-token window)",
    )!;
    expect(cut.toJson(), {
      'kind': 'no-answer',
      'cut': true,
      'capTokens': 3000,
      'windowTokens': 128000,
    });
    final window = runErrorOf(ContextWindowExceededError('m (p)', 9000, 8192))!;
    expect(window.toJson(), {
      'kind': 'context-window',
      'model': 'm (p)',
      'promptTokens': 9000,
      'windowTokens': 8192,
    });
    expect(runErrorOf('some provider error'), isNull);
    expect(
      contextOverflowOf(ApiCallError(message: 'maximum context length is 8192'), FakeModel('x')),
      isA<ContextWindowExceededError>(),
    );
  });

  group('thinking', () {
    test('levels and budgets', () {
      expect(resolveThinking(null).reasoning, isNull);
      expect(resolveThinking(true).reasoning, 'medium');
      final b = resolveThinking(const ThinkingConfig(level: 'high', budgetTokens: 2000));
      expect(b.providerOptions!['anthropic'], {
        'thinking': {'type': 'enabled', 'budgetTokens': 2000},
      });
      expect(thinkingFor('executor', true, {'executor': false}), false);
      expect(resolveThinking('max').reasoning, 'max');
      expect(resolveThinking(const ThinkingConfig(level: 'xhigh')).reasoning, 'xhigh');
    });

    test("a run's view of the config: its thinking on top, a stage's own entry kept", () {
      final c = AgentConfig(
        model: FakeModel('x'),
        thinking: 'low',
        stageThinking: const {'synthesizer': 'medium'},
      );
      // Nothing set: the config itself.
      expect(identical(withRunThinking(c, null), c), isTrue);
      final high = withRunThinking(c, 'high');
      expect(thinkingFor('executor', high.thinking, high.stageThinking), 'high');
      expect(thinkingFor('synthesizer', high.thinking, high.stageThinking), 'medium');
      // false: the provider's own default - the config's level is not sent either.
      final off = withRunThinking(c, false);
      expect(off.thinking, isNull);
      expect(
        resolveThinking(thinkingFor('executor', off.thinking, off.stageThinking)).reasoning,
        isNull,
      );
      expect(thinkingFor('synthesizer', off.thinking, off.stageThinking), 'medium');
      // The config is not changed by a view.
      expect(c.thinking, 'low');
      // What the agent learnt about a stage (it reasons) is shared with every view of its config.
      final plain = AgentConfig(model: FakeModel('x'));
      final view = withRunThinking(plain, false);
      expect(observeReasoning(view, 'executor', 128000, 'length', 10), isTrue);
      expect(stageReasons(plain, 'executor'), isTrue);
      expect(stageReasons(withRunThinking(plain, 'none'), 'executor'), isTrue);
    });

    test('reasonsByDefault', () {
      for (final id in [
        'claude-opus-5',
        'o3-mini',
        'gpt-5',
        'gemini-2.5-flash',
        'anthropic/claude-sonnet-5-5',
      ]) {
        expect(reasonsByDefault(id), isTrue, reason: id);
      }
      for (final id in ['gpt-4o', 'claude-sonnet-4-5', 'gemini-2.5-flash-lite', 'gpt-5-chat']) {
        expect(reasonsByDefault(id), isFalse, reason: id);
      }
    });
  });

  group('tiers', () {
    test('pickTier: the planned tier, else the nearest configured, the stronger of two', () {
      final all = {ModelTier.light, ModelTier.standard, ModelTier.strong};
      expect(pickTier(StepComplexity.low, all).tier, ModelTier.light);
      expect(pickTier(null, all).reason, TierReason.default_);
      final noLight = {ModelTier.standard, ModelTier.strong};
      expect(pickTier(StepComplexity.low, noLight).tier, ModelTier.standard);
      expect(pickTier(StepComplexity.low, noLight).reason, TierReason.fallback);
      expect(
        pickTier(StepComplexity.medium, {ModelTier.light, ModelTier.strong}).tier,
        ModelTier.strong,
      );
    });

    test('escalationReasonOf: never after a denial or a spent budget', () {
      AttemptOutcome o({
        List<ToolCall> calls = const [],
        bool blocked = false,
        bool empty = false,
        bool cut = false,
      }) => AttemptOutcome(
        toolCalls: calls,
        blocked: blocked,
        empty: empty,
        cut: cut,
        stopped: false,
      );
      expect(escalationReasonOf(o(blocked: true)), EscalationReason.blocked);
      expect(escalationReasonOf(o(cut: true)), EscalationReason.outputCut);
      expect(escalationReasonOf(o(empty: true)), EscalationReason.emptyResult);
      final denied = ToolCall(name: 't', input: null, output: ToolDeniedError('no'), ok: false);
      expect(escalationReasonOf(o(blocked: true, calls: [denied])), isNull);
      final budget = ToolCall(name: 't', input: null, output: ToolBudgetError(2), ok: false);
      expect(escalationReasonOf(o(blocked: true, calls: [budget])), isNull);
      const bad = ToolCall(name: 't', input: null, output: 'invalid args for "t": x', ok: false);
      expect(escalationReasonOf(o(calls: [bad, bad])), EscalationReason.toolArguments);
      expect(isEscalatableError(ApiCallError(message: 'x', statusCode: 429)), isFalse);
      expect(isEscalatableError(ApiCallError(message: 'x', statusCode: 500)), isTrue);
      expect(isEscalatableError(AbortError()), isFalse);
    });

    test('resolveEscalation', () {
      expect(resolveEscalation(null, true).enabled, isTrue);
      expect(resolveEscalation(false, true).enabled, isFalse);
      expect(resolveEscalation(null, false).enabled, isFalse);
      expect(resolveEscalation(const EscalationConfig(maxPerRun: 0), true).enabled, isFalse);
    });
  });

  test('events: the TypeScript shapes, optional fields left out', () {
    const step = PlanStep(id: 's1', description: 'Do');
    final start = StepStartEvent(step: step, index: 1, total: 2)
      ..seq = 4
      ..attempt = 1;
    expect(start.toJson(), {
      'type': 'step.start',
      'step': {'id': 's1', 'description': 'Do'},
      'index': 1,
      'total': 2,
      'seq': 4,
      'attempt': 1,
    });
    expect(ReplanDecisionEvent(mode: 'continue', reason: '').toJson(), {
      'type': 'replan.decision',
      'mode': 'continue',
      'reason': '',
    });
    expect(ErrorEvent(phase: 'run', error: 'x', code: 'no-plan').toJson(), {
      'type': 'error',
      'phase': 'run',
      'error': 'x',
      'code': 'no-plan',
    });
    expect(UsageEvent('plan', const Usage(inputTokens: 1, outputTokens: 2)).toJson(), {
      'type': 'usage',
      'phase': 'plan',
      'usage': {
        'inputTokens': 1,
        'outputTokens': 2,
        'totalTokens': 3,
        'reasoningTokens': 0,
        'cachedInputTokens': 0,
        'cacheWriteTokens': 0,
      },
    });
    expect((RetryEvent(Phase.replan, 1, 'why')..attempt = 2).toJson()['attempt'], 2);
    expect(RetryEvent(Phase.replan, 1, 'why').toJson()['phase'], 'replan');
    expect(StoppedEvent().toJson(), {'type': 'stopped'});
  });

  test('prompts: the role phrases the stages are told apart by', () {
    final p = defaultPrompts;
    expect(
      p
          .planner!(
            const PlannerPromptContext(goal: 'g', toolCatalog: '(no tools)', mode: 'native'),
          )
          .system,
      startsWith('You are the PLANNER'),
    );
    final exec = p.executor!(
      const ExecutorPromptContext(
        goal: 'g',
        step: 's',
        index: 1,
        total: 2,
        toolCatalog: '',
        done: [],
        mode: 'prompted',
      ),
    );
    expect(exec.system, startsWith('You are the EXECUTOR'));
    expect(exec.prompt, 'GOAL: g\n\nTOOLS:\n\n\nSTEP 1/2: s');
    expect(
      p
          .replanner!(
            const ReplannerPromptContext(goal: 'g', done: [], remaining: [], mode: 'native'),
          )
          .prompt,
      'GOAL: g\n\nAlready done:\n(nothing yet)\n\nRemaining plan:\n(none)\n\nDecide: continue, revise, or finish.',
    );
    expect(
      p.synthesizer!(const SynthesizerPromptContext(goal: 'g', done: ['a'])).system,
      startsWith('You are the SYNTHESIZER'),
    );
    expect(withSystem('base', ' host '), 'host\n\nbase');
  });

  test('context editing: the oldest results become stubs, the unread round stays', () {
    final cleared = <ClearedInfo>[];
    final clear = createToolResultClearer(
      const ToolResultClearing(triggerTokens: 50, keep: 1),
      cleared.add,
    );
    List<ModelMessage> round(int n) => [
      ModelMessage.user('go'),
      for (var i = 0; i < n; i += 1) ...[
        ModelMessage('assistant', [
          ToolCallPart(toolCallId: 'c$i', toolName: 'read', input: {'i': i}),
        ]),
        ModelMessage('tool', [
          ToolResultPart(
            toolCallId: 'c$i',
            toolName: 'read',
            output: ToolResultOutput('text', 'x' * 200),
          ),
        ]),
      ],
    ];
    final out = clear(round(3));
    final results = out
        .where((m) => m.role == 'tool')
        .map((m) => (m.content.single as ToolResultPart).output.value)
        .toList();
    expect(results[0], startsWith('[read result cleared to save context'));
    expect(results[1], startsWith('[read result cleared'));
    expect(results[2], 'x' * 200); // the last round: unread
    expect(cleared.single.cleared, 2);
    expect(cleared.single.afterTokens, lessThan(cleared.single.beforeTokens));
  });

  test('compressHistory folds the head into a summary and keeps the tail', () async {
    final model = FakeModel('the summary');
    final history = [
      for (var i = 0; i < 6; i += 1)
        StoredMessage(role: i.isEven ? 'user' : 'assistant', content: 'm$i ${'w' * 100}'),
    ];
    Usage? spent;
    final out = await compressHistory(
      history,
      model,
      CompressOptions(thresholdTokens: 10, keepRecent: 2, onUsage: (u) => spent = u),
    );
    expect(out, hasLength(3));
    expect(out.first.role, 'system');
    expect(out.first.content, 'Summary of earlier conversation:\nthe summary');
    expect(out.last.content, startsWith('m5'));
    expect(spent!.totalTokens, 5);
    expect(model.calls.single.system, startsWith('Summarize the following conversation'));
    // Under the threshold nothing happens.
    expect(
      identical(
        await compressHistory(history, model, const CompressOptions(thresholdTokens: 100000)),
        history,
      ),
      isTrue,
    );
  });
}
