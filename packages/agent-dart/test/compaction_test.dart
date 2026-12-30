// A summary that comes back empty (a model that thinks, cut off by the summary's cap) or does not
// come back at all, and the room compaction leaves for the answer (the web core's
// `compaction-fallback.test.ts`, the Node core's `compaction-shared.test.ts`).

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/src/config.dart' show summaryCallOptions, summaryTokens;
import 'package:dudko_agent/src/memory/compaction_shared.dart';
import 'package:test/test.dart';

typedef Reply = ({String text, bool cut, int reasoning});

Reply say(String text, {bool cut = false, int reasoning = 0}) =>
    (text: text, cut: cut, reasoning: reasoning);

Never down() => throw StateError('the summariser is down');

// A model that answers from a script and keeps what it was asked.
class Scripted extends LanguageModel {
  Scripted(this.answer, {this.provider = 'scripted', this.modelId = 'scripted-1'});
  final FutureOr<Reply> Function(ModelCallOptions o) answer;
  @override
  final String provider;
  @override
  final String modelId;
  final calls = <ModelCallOptions>[];

  Iterable<ModelCallOptions> get summaries => calls.where(isSummary);

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final r = await doGenerate(options);
    yield TextDeltaPart(r.text);
    yield FinishPart(finishReason: r.finishReason, usage: r.usage);
  }

  @override
  Future<ModelResponse> doGenerate(ModelCallOptions options) async {
    calls.add(options);
    final r = await answer(options);
    return ModelResponse(
      text: r.text,
      finishReason: r.cut ? 'length' : 'stop',
      usage: Usage(inputTokens: 10, outputTokens: 5 + r.reasoning, reasoningTokens: r.reasoning),
    );
  }
}

String promptOf(ModelCallOptions o) => [
  for (final m in o.messages)
    for (final p in m.content)
      if (p is TextPart) p.text,
].join('\n');

bool stageIs(ModelCallOptions o, String stage) => stage == 'step'
    ? !isSummary(o) &&
          !RegExp('You are the (PLANNER|REPLANNER|SYNTHESIZER)').hasMatch(o.system ?? '')
    : (o.system ?? '').contains('You are the $stage');

bool isSummary(ModelCallOptions o) =>
    (o.system ?? '').startsWith('Summarize the following conversation') ||
    (o.system ?? '').startsWith('Summarize these completed agent steps');

const gemini = (provider: 'google.generative-ai', modelId: 'gemini-2.5-flash');

// As the API answers: unless thinking is switched off, the thoughts count against the cap, and a
// capped summary comes back empty, cut off.
Reply thinks(ModelCallOptions o) {
  final cap = o.maxOutputTokens;
  if (o.reasoning != 'none' && cap != null) return say('', cut: true, reasoning: cap);
  return say('the summary');
}

String plan(int n) => jsonEncode({
  'thought': 'ok',
  'steps': [
    for (var i = 1; i <= n; i += 1) {'description': 'Step $i'},
  ],
});

/// The stages of a run, scripted; the summaries by [summary].
Scripted runModel(
  FutureOr<Reply> Function(ModelCallOptions o) summary, {
  int steps = 1,
  String stepText = 'ok',
  String answer = 'Done.',
  String provider = 'scripted',
  String modelId = 'scripted-1',
}) => Scripted(
  (o) {
    if (isSummary(o)) return summary(o);
    final system = o.system ?? '';
    if (system.contains('You are the PLANNER')) return say(plan(steps));
    if (system.contains('You are the REPLANNER')) {
      return say('{"mode":"continue","reason":"on"}');
    }
    if (system.contains('You are the SYNTHESIZER')) return say(answer);
    return say(stepText);
  },
  provider: provider,
  modelId: modelId,
);

List<StoredMessage> transcript([int n = 8, int chars = 2000]) => [
  for (var i = 0; i < n; i += 1)
    StoredMessage(role: i.isOdd ? 'assistant' : 'user', content: 'message $i ${'x' * chars}'),
];

Future<MemoryStore> stored(List<StoredMessage> messages) async {
  final memory = MemoryStore();
  for (final m in messages) {
    await memory.append('default', m);
  }
  return memory;
}

/// One run: the compactions it announced.
Future<List<ContextCompactedEvent>> run(Agent agent, {Object? thinking}) async {
  final events = <AgentEvent>[];
  await agent.run('hello', RunOptions(onEvent: events.add, thinking: thinking));
  return events.whereType<ContextCompactedEvent>().toList();
}

List<(String, bool)> scopes(List<ContextCompactedEvent> events) => [
  for (final e in events) (e.scope, e.fallback),
];

void main() {
  group('the shared rules', () {
    test("takesNoThinking: the providers that map 'none', never an OpenAI-compatible server", () {
      Scripted at(String provider) => Scripted((_) => say(''), provider: provider);
      for (final p in ['anthropic.messages', 'openai.chat', 'google.generative-ai', 'xai.chat']) {
        expect(takesNoThinking(at(p)), isTrue, reason: p);
      }
      expect(takesNoThinking('openai/gpt-5'), isTrue);
      for (final p in ['my-server.chat', 'agent-web.chat', 'on-device.llama', 'openaiish.chat']) {
        expect(takesNoThinking(at(p)), isFalse, reason: p);
      }
      expect(takesNoThinking(null), isFalse);
    });

    test('summaryText: inline thoughts are not a summary, finished or cut off', () {
      expect(summaryText('  the facts  '), 'the facts');
      expect(summaryText('<think>hm</think>the facts'), 'the facts');
      expect(summaryText('<thinking>a\nb</thinking>\nthe facts'), 'the facts');
      expect(summaryText('<think>Okay, let me'), '');
      expect(summaryText('thoughts with no opener</think>the facts'), 'the facts');
      expect(summaryText(null), '');
    });

    // What writeSummary asked for, over answers from a script (an Exception is thrown).
    ({
      Future<({String? text, bool stopped})> Function() run,
      List<(int?, bool)> calls,
      List<int> reasoned,
    })
    scripted(
      List<Object> answers, {
      bool reasons = false,
      int? summaryMaxTokens,
      int? defaultMaxTokens = 600,
      int? thinkingMaxTokens,
      String provider = 'google.generative-ai',
      bool Function()? stopped,
      bool Function(Object error)? isFinal,
    }) {
      final calls = <(int?, bool)>[];
      final reasoned = <int>[];
      Future<({String? text, bool stopped})> go() => writeSummary(
        model: Scripted((_) => say(''), provider: provider),
        reasons: reasons,
        summaryMaxTokens: summaryMaxTokens,
        defaultMaxTokens: defaultMaxTokens,
        thinkingMaxTokens: thinkingMaxTokens,
        call: (c) async {
          calls.add((c.maxTokens, c.noThinking));
          final a = calls.length <= answers.length ? answers[calls.length - 1] : say('');
          if (a is Exception) throw a;
          final r = a as Reply;
          return SummaryAnswer(text: r.text, cut: r.cut, reasoned: r.reasoning > 0);
        },
        stopped: stopped ?? () => false,
        isFinal: isFinal,
        onReasoned: () => reasoned.add(1),
      );
      return (run: go, calls: calls, reasoned: reasoned);
    }

    test('writeSummary: a cap for a model that does not reason, none for one that does', () async {
      final plain = scripted([say('S')]);
      expect(await plain.run(), (text: 'S', stopped: false));
      expect(plain.calls, [(600, false)]);
      final quiet = scripted([say('S')], reasons: true);
      await quiet.run();
      expect(quiet.calls, [(null, true)]);
      final local = scripted([say('S')], reasons: true, provider: 'srv.chat');
      await local.run();
      expect(local.calls, [(null, false)]);
      final ceiling = scripted([say('S')], reasons: true, thinkingMaxTokens: 4096);
      await ceiling.run();
      expect(ceiling.calls, [(4096, true)]);
    });

    test('writeSummary: an empty answer is tried once more without the cap that cut it', () async {
      final s = scripted([say('', cut: true, reasoning: 600), say('S')]);
      expect((await s.run()).text, 'S');
      expect(s.calls, [(600, false), (null, true)]);
      expect(s.reasoned.length, 1);
      final empty = scripted([say('', cut: true), say('', cut: true), say('late')]);
      expect(await empty.run(), (text: null, stopped: false));
      expect(empty.calls, [(600, false), (null, true)]);
      expect(empty.reasoned.length, 2);
    });

    test("writeSummary: the host's cap is never lifted", () async {
      final capped = scripted([say('')], summaryMaxTokens: 300, defaultMaxTokens: 0);
      expect(await capped.run(), (text: null, stopped: false));
      expect(capped.calls, [(300, false)]);
      final thinking = scripted(
        [say('', cut: true, reasoning: 300), say('S')],
        summaryMaxTokens: 300,
        defaultMaxTokens: 0,
      );
      expect((await thinking.run()).text, 'S');
      expect(thinking.calls, [(300, false), (300, true)]);
      final both = scripted(
        [say('', cut: true), say('S')],
        provider: 'srv.chat',
        summaryMaxTokens: 4000,
        defaultMaxTokens: 1024,
      );
      await both.run();
      expect(both.calls, [(1024, false), (4000, false)]);
    });

    test("writeSummary: after a failure the retry drops the default cap and 'none'", () async {
      final s = scripted([Exception('400'), say('S')], reasons: true);
      expect((await s.run()).text, 'S');
      expect(s.calls, [(null, true), (null, false)]);
      final twice = scripted([Exception('500'), Exception('500'), say('late')]);
      expect(await twice.run(), (text: null, stopped: false));
      expect(twice.calls, [(600, false), (null, false)]);
    });

    test('writeSummary: a refused call is not repeated, and a stop is not a failure', () async {
      final refused = scripted([Exception('no'), say('S')], isFinal: (_) => true);
      expect(await refused.run(), (text: null, stopped: false));
      expect(refused.calls.length, 1);
      final before = scripted([say('S')], stopped: () => true);
      expect(await before.run(), (text: null, stopped: true));
      expect(before.calls, isEmpty);
      var asked = 0;
      final during = scripted([Exception('aborted')], stopped: () => asked++ > 0);
      expect(await during.run(), (text: null, stopped: true));
    });

    test('fallbackSummary: says what it is; keeps the first request, names, latest lines', () {
      final lines = [
        'user: build the report from data/sales-2026.csv for bob@example.com',
        for (var i = 0; i < 40; i += 1) 'assistant: working on part $i ${'x' * 200}',
        'assistant: wrote out/report.md (see https://example.com/r/1, ticket ABC-12)\n[done: fs_write ok]',
        'user: now shorten the summary',
      ];
      final out = fallbackSummary(lines, first: lines.first.substring('user: '.length));
      expect(out, startsWith('$fallbackSummaryNote\n'));
      expect(out, contains('First request: build the report from data/sales-2026.csv'));
      final names = out.split('Names, paths and links: ')[1].split('\n').first;
      for (final name in [
        'data/sales-2026.csv',
        'bob@example.com',
        'out/report.md',
        'https://example.com/r/1',
        'ABC-12',
      ]) {
        expect(names, contains(name));
      }
      expect(out, endsWith('user: now shorten the summary'));
      expect(out, isNot(contains('[done:')));
      expect(out.length, lessThanOrEqualTo(4000));
    });

    test('fallbackSummary: the budget follows the room, between a floor and a ceiling', () {
      final lines = [for (var i = 0; i < 200; i += 1) 'assistant: line $i ${'y' * 300}'];
      int size(int room) => fallbackSummary(lines, roomTokens: room).length;
      expect(size(1), inInclusiveRange(400, 800));
      expect(size(2000), inInclusiveRange(1500, 2000));
      expect(size(1000000), inInclusiveRange(3200, 4000));
      expect(fallbackSummary(['user: ${'z' * 50000}']), endsWith('…'));
      for (var pad = 0; pad < 4; pad += 1) {
        final out = fallbackSummary(['u: ${'a' * pad}${'😀' * 3000}']);
        // Never half of a surrogate pair.
        expect(out.runes.where((r) => r >= 0xd800 && r <= 0xdfff), isEmpty, reason: '$pad');
      }
      final names = [for (var i = 0; i < 80; i += 1) 'out/report-$i.md'].join(' ');
      final crowded = fallbackSummary(
        [names, 'user: ${'z' * 5000}'],
        earlier: 'kept ${'w' * 5000}',
        roomTokens: 1,
      );
      expect(crowded, contains('The latest of them:\nuser: zzz'));
    });

    test('fallbackSummary: an earlier summary is kept, and its note is not repeated', () {
      final earlier = fallbackSummary(['user: find the invoice 42'], first: 'find the invoice 42');
      final out = fallbackSummary(['user: and the next'], earlier: earlier, first: 'and the next');
      expect(out.split(fallbackSummaryNote), hasLength(2));
      expect(out, matches(RegExp('Before these: .*First request: find the invoice 42')));
      expect(out, isNot(contains('\nFirst request: and the next')));
    });

    test('thinkingTokens and thresholdWithReserve', () {
      expect(
        [
          for (final l in ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
            thinkingTokens(l),
        ],
        [0, 1024, 2048, 8192, 16384, 24576, 32768],
      );
      expect(thinkingTokens(null), 8192);
      expect(thinkingTokens('high', 5000), 5000);
      expect(thinkingTokens('none', 5000), 0);
      expect(thresholdWithReserve(108800, 128000, 8000), 108800);
      expect(thresholdWithReserve(6963, 8192, 2048), 6144);
      expect(thresholdWithReserve(6963, 8192, 40000), 4096);
      expect(thresholdWithReserve(3481, 4096, 10), 3072);
      expect(thresholdWithReserve(850, 1000, 10), 500);
      expect(thresholdWithReserve(2000, 8192, 2048), 2000);
    });

    test('reachableThreshold: the reserve only where a fold can get under it', () {
      // What stays fits, and more is folded than the summary may take.
      expect(reachableThreshold(4096, 6963, 3000, 900, 256), 4096);
      expect(reachableThreshold(4096, 6963, 4096, 900, 256), 4096);
      // What stays is over it already, or the summary would be no smaller than what it replaces.
      expect(reachableThreshold(4096, 6963, 4097, 900, 256), 6963);
      expect(reachableThreshold(4096, 6963, 3000, 256, 256), 6963);
    });

    test("summaryTokens: the cap, else (none, or 0) the window's share", () {
      int of(int? cap) => summaryTokens(
        AgentConfig(
          model: Scripted((_) => say('')),
          compaction: CompactionConfig(summaryMaxTokens: cap),
        ),
        128000,
      );
      expect(of(300), 300);
      expect(of(null), greaterThan(0));
      expect(of(0), of(null));
    });
  });

  group('compressHistory and compactSteps', () {
    test('a thinking model writes the summaries: they are not lost to the cap', () async {
      final m = Scripted(thinks, provider: gemini.provider, modelId: gemini.modelId);
      final history = transcript();
      final out = await compressHistory(
        history,
        m,
        const CompressOptions(thresholdTokens: 10, keepRecent: 2),
      );
      expect(out, hasLength(3));
      expect((m.calls.single.reasoning, m.calls.single.maxOutputTokens), ('none', null));
      final done = [for (var i = 0; i < 6; i += 1) 'step $i ${'y' * 500}'];
      final steps = await compactSteps(done, m, 10, const CompressOptions(keepRecent: 2));
      expect(steps, hasLength(3));
    });

    test('an empty answer with reasoning tokens shows a model that thinks', () async {
      var seen = 0;
      final m = Scripted(
        (o) => o.reasoning == 'none' ? say('the summary') : say('', reasoning: 100),
        provider: 'openai.chat',
      );
      final out = await compressHistory(
        transcript(),
        m,
        CompressOptions(thresholdTokens: 10, keepRecent: 2, onReasoned: () => seen += 1),
      );
      expect([for (final c in m.calls) c.reasoning], [null, 'none']);
      expect(seen, 1);
      expect(out.first.content, contains('the summary'));
    });

    test('without a summary the older part is shortened, and says so', () async {
      final m = Scripted((_) => down());
      final history = [
        const StoredMessage(role: 'user', content: 'compare data/a.csv and data/b.csv', ts: 7),
        StoredMessage(
          role: 'assistant',
          content: 'Done. ${'x' * 5000}\n[done: fs_read data/a.csv ok]',
        ),
        StoredMessage(role: 'user', content: 'and ${'y' * 5000}'),
        const StoredMessage(role: 'assistant', content: 'recent answer'),
        const StoredMessage(role: 'user', content: 'recent question'),
      ];
      final seen = <String>[];
      final opts = CompressOptions(
        thresholdTokens: 1000,
        keepRecent: 2,
        onSummaryFailed: () => seen.add('failed'),
        onFallback: () => seen.add('fallback'),
      );
      final out = await compressHistory(history, m, opts);
      expect(seen, ['failed', 'fallback']);
      expect(m.calls, hasLength(2));
      expect(out, hasLength(3));
      expect((out.first.role, out.first.ts), ('system', 7));
      expect(out.first.content, startsWith('Summary of earlier conversation:\n('));
      expect(out.first.content, contains('First request: compare data/a.csv and data/b.csv'));
      expect(out.first.content, endsWith('\n[done: fs_read data/a.csv ok]'));
      final again = await compressHistory([...out, ...transcript(4, 3000)], m, opts);
      expect(again.first.content.split(fallbackSummaryNote), hasLength(2));
      expect(again.first.content, matches(RegExp('Before these: .*compare data/a.csv')));
    });

    test('a forced call, a stop and the chars threshold fold nothing', () async {
      final history = transcript();
      final m = Scripted((_) => down());
      const forced = CompressOptions(force: true, keepRecent: 2);
      expect(await compressHistory(history, m, forced), same(history));
      const chars = CompressOptions(maxChars: 10, keepRecent: 2);
      expect(await compressHistory(history, m, chars), same(history));
      final stop = AbortController();
      var failures = 0;
      final stopping = Scripted((_) {
        stop.abort();
        down();
      });
      final opts = CompressOptions(
        thresholdTokens: 10,
        keepRecent: 2,
        abortSignal: stop.signal,
        onSummaryFailed: () => failures += 1,
      );
      expect(await compressHistory(history, stopping, opts), same(history));
      expect(stopping.calls, hasLength(1));
      expect(failures, 0);
      final done = [for (final m in history) m.content];
      expect(await compactSteps(done, stopping, 10, opts), same(done));
      // Steps so small that a fallback would only grow them stay, and so does such a transcript.
      final small = ['a', 'b', 'c', 'd', 'e', 'f'];
      const two = CompressOptions(keepRecent: 2);
      expect(await compactSteps(small, m, 1, two), same(small));
      final tiny = transcript(6, 4);
      const low = CompressOptions(thresholdTokens: 1, keepRecent: 2);
      expect(await compressHistory(tiny, m, low), same(tiny));
      // A forced fold of the steps says nothing was done.
      expect(
        await compactSteps(done, m, 10, const CompressOptions(keepRecent: 2, force: true)),
        same(done),
      );
    });

    test('the older steps are shortened without a summary', () async {
      final done = [for (var i = 0; i < 6; i += 1) 'step $i wrote out/$i.md ${'y' * 900}'];
      final m = Scripted((_) => down());
      const opts = CompressOptions(keepRecent: 2);
      final out = await compactSteps(done, m, 100, opts);
      expect(out, hasLength(3));
      expect(out.first, startsWith('Summary of 4 earlier step(s): $fallbackSummaryNote'));
      expect(out.first, contains('out/0.md'));
      final again = await compactSteps([...out, ...done], m, 100, opts);
      expect(again.first.split(fallbackSummaryNote), hasLength(2));
      expect(again.first, matches(RegExp(r'Before these: .*out/0\.md')));
    });

    test('a summary out of time is not asked for again; a given cap stays', () async {
      final slow = Scripted((o) async {
        final done = Completer<Reply>();
        o.abortSignal?.addListener(() => done.completeError(StateError('aborted')));
        return done.future.timeout(const Duration(seconds: 5));
      });
      await compressHistory(
        transcript(),
        slow,
        const CompressOptions(thresholdTokens: 10, keepRecent: 2, timeoutMs: 20),
      );
      expect(slow.calls, hasLength(1));
      final m = Scripted((_) => say('S'));
      const opts = CompressOptions(thresholdTokens: 10, keepRecent: 2, summaryMaxTokens: 700);
      await compressHistory(transcript(), m, opts);
      expect(m.calls.single.maxOutputTokens, 700);
      const skip = CompressOptions(thresholdTokens: 10, keepRecent: 2, skipModel: true);
      await compressHistory(transcript(), m, skip);
      expect(m.calls, hasLength(1));
    });
  });

  group('the agent', () {
    AgentConfig config(
      Scripted model, {
      int window = 10000,
      MemoryStore? memory,
      Object? thinking,
      TokenLimits? limits,
      CompactionConfig? compaction,
      String? systemPrompt,
      Object? replanAfter,
      RunPersistence? persistence,
      DecisionModel? decisionModel,
    }) => AgentConfig(
      model: model,
      toolMode: 'native',
      memory: memory,
      thinking: thinking,
      limits: limits,
      systemPrompt: systemPrompt,
      replanAfter: replanAfter,
      persistence: persistence,
      decisionModel: decisionModel,
      compaction: compaction ?? CompactionConfig(contextWindowTokens: window, keepRecentSteps: 1),
    );

    test('on the wire: no thinking and no default cap for a model that reasons', () async {
      Future<(int?, String?)> sent({
        String provider = 'scripted',
        String modelId = 'scripted-1',
        TokenLimits? limits,
        int? summaryMaxTokens,
      }) async {
        final m = Scripted((_) => say('the summary'), provider: provider, modelId: modelId);
        final agent = await createAgent(
          config(
            m,
            memory: await stored(transcript(8, 3000)),
            limits: limits,
            compaction: CompactionConfig(
              contextWindowTokens: 8000,
              summaryMaxTokens: summaryMaxTokens,
            ),
          ),
        );
        await agent.compact();
        return (m.calls.first.maxOutputTokens, m.calls.first.reasoning);
      }

      expect(await sent(), (256, null));
      expect(await sent(provider: gemini.provider, modelId: gemini.modelId), (null, 'none'));
      expect(await sent(provider: 'openai.chat', modelId: 'gpt-4o-mini'), (256, null));
      expect(await sent(provider: 'srv.chat', modelId: 'gpt-oss-20b'), (null, null));
      expect(
        await sent(provider: gemini.provider, modelId: gemini.modelId, summaryMaxTokens: 700),
        (700, 'none'),
      );
      expect(await sent(limits: const TokenLimits(perCall: PerCallLimits(compaction: 900))), (
        900,
        null,
      ));
      expect(await sent(limits: const TokenLimits(perCall: PerCallLimits(compaction: 0))), (
        null,
        null,
      ));
      expect(
        await sent(
          provider: gemini.provider,
          modelId: gemini.modelId,
          limits: const TokenLimits(whenThinking: 'ceiling'),
        ),
        (4000, 'none'),
      );
    });

    test('a model seen to reason is not capped again: the next run asks once', () async {
      final caps = <int?>[];
      final memory = MemoryStore();
      final m = runModel(
        (o) {
          caps.add(o.maxOutputTokens);
          final cap = o.maxOutputTokens;
          return cap == null ? say('the summary') : say('', cut: true, reasoning: cap);
        },
        provider: 'srv.chat',
        modelId: 'unknown-thinker',
      );
      final agent = await createAgent(config(m, memory: memory));
      await memory.replace('default', transcript(8, 3000));
      await run(agent);
      expect(caps, [256, null]);
      await memory.replace('default', transcript(8, 3000));
      await run(agent);
      expect(caps, [256, null, null]);
    });

    test("the summaries' model seen to think as the synthesizer gets no cap", () async {
      for (final own in [false, true]) {
        final memory = MemoryStore();
        final m = runModel((_) => say('the summary'));
        final other = Scripted((_) => say('the summary'), modelId: 'another');
        final c = config(
          m,
          memory: memory,
          compaction: CompactionConfig(
            contextWindowTokens: 10000,
            thresholdTokens: 8500,
            model: own ? other : null,
          ),
        );
        // What a run's synthesizer call shows (`observeReasoning`).
        observeReasoning(c, 'synthesizer', 10000, 'stop', 10);
        expect(summaryCallOptions(c, 10000).reasons, !own);
      }
    });

    test('a run without a summary: the memory stays whole, the next run summarises it', () async {
      final seed = transcript(8, 3000);
      final memory = await stored(seed);
      var failing = true;
      final m = runModel((_) => failing ? down() : say('the summary'));
      final agent = await createAgent(config(m, window: 12000, memory: memory));
      expect(scopes(await run(agent)), [('history', true)]);
      final planner = m.calls.firstWhere((o) => (o.system ?? '').contains('You are the PLANNER'));
      // What the run sends is shortened; the call and its retry, none after the run.
      expect(promptOf(planner), contains(fallbackSummaryNote));
      expect(m.summaries, hasLength(2));
      final kept = await memory.load('default');
      expect(
        [for (final x in kept.take(seed.length)) x.content],
        [for (final x in seed) x.content],
      );
      expect(kept.any((x) => x.content.contains(fallbackSummaryNote)), isFalse);

      failing = false;
      await run(agent);
      final asked = promptOf(m.summaries.elementAt(2));
      // The original messages, not a shortened copy.
      expect(asked, contains('message 2 ${'x' * 3000}'));
      expect(asked, isNot(contains(fallbackSummaryNote)));
      final after = await memory.load('default');
      expect(after.first.content, contains('the summary'));
      expect(after.length, lessThan(kept.length));
    });

    test('the step log: one attempt a run, then shortened, for the calls alone', () async {
      var checkpoint = <String>[];
      final questions = <String>[];
      final m = runModel((_) => down(), steps: 6, stepText: 'y' * 2000);
      final agent = await createAgent(
        config(
          m,
          systemPrompt: 'p' * 16000,
          replanAfter: 'always',
          persistence: RunPersistence(onStepComplete: (s) => checkpoint = [...s.done]),
          // Never sure, so that the replanner is asked too.
          decisionModel: FunctionDecisionModel((q, o) {
            questions.add('${q.prompt}\n${q.context}');
            return const DecisionAnswer(choice: 'continue', confidence: 0);
          }),
        ),
      );
      final events = await run(agent);
      expect(m.summaries, hasLength(2));
      expect(events.length, greaterThanOrEqualTo(2));
      expect(events.every((e) => e.scope == 'trace' && e.fallback), isTrue);
      // The later steps, what is asked about them and the answer are sent the shortened log.
      for (final stage in ['step', 'REPLANNER', 'SYNTHESIZER']) {
        final last = m.calls.lastWhere((o) => stageIs(o, stage));
        expect(promptOf(last), contains(fallbackSummaryNote), reason: stage);
      }
      expect(questions.last, contains(fallbackSummaryNote), reason: 'the decision model');
      // The checkpoint keeps every step as it was.
      expect(checkpoint, hasLength(6));
      expect(checkpoint.join('\n'), isNot(contains(fallbackSummaryNote)));
    });

    test('no paid call: a large fixed prompt in a small window, as without a reserve', () async {
      // 8k window, ~3 500 tokens of fixed prompt, medium thinking, 8 steps: what a fold of the
      // step log keeps is more than the room for the answer leaves.
      final m = runModel((_) => say('the summary'), steps: 8, stepText: 'word ' * 120);
      final agent = await createAgent(
        config(
          m,
          systemPrompt: 'p' * 5000,
          thinking: 'medium',
          compaction: const CompactionConfig(contextWindowTokens: 8192),
        ),
      );
      await run(agent);
      expect(m.summaries, isEmpty);
    });

    test('no paid call: a step log with no room for its summary and new steps', () async {
      // ~3 600 tokens of fixed prompt: the newest step fits under the 4 096 that the room for
      // the answer leaves, a summary and as many new steps beside it do not.
      final m = runModel((_) => say('the summary'), steps: 6, stepText: 'y' * 300);
      final agent = await createAgent(config(m, window: 8192, systemPrompt: 'p' * 5250));
      await run(agent, thinking: 'high');
      expect(m.summaries, isEmpty);
    });

    test('no paid call: recent messages that fill the room, or too little to fold', () async {
      // What a run of high thinking in an 8k window asks of its history before the plan.
      Future<bool> beforePlan(List<StoredMessage> seed) async {
        final m = runModel((_) => say('the summary'));
        final agent = await createAgent(config(m, window: 8192, memory: await stored(seed)));
        final types = <String>[];
        await agent.run('hello', RunOptions(onEvent: (e) => types.add(e.type), thinking: 'high'));
        return types.take(types.indexOf('plan.created')).contains('context.compacted');
      }

      // The four recent messages are over the threshold on their own.
      expect(await beforePlan(transcript(6, 1800)), isFalse);
      // ...and here what could be folded is less than a summary may take.
      expect(await beforePlan([...transcript(2, 200), ...transcript(4, 1400)]), isFalse);
      expect(await beforePlan(transcript(8, 1400)), isTrue, reason: 'a fold that gets under');
      // A compaction by hand that is not forced judges the same way, the transcript alone.
      Future<bool> byHand(List<StoredMessage> seed) async {
        final m = Scripted((_) => say('the summary'));
        final agent = await createAgent(
          config(m, window: 8192, memory: await stored(seed), thinking: 'high'),
        );
        final r = await agent.compact(force: false);
        expect(m.calls.isNotEmpty, r.compacted);
        return r.compacted;
      }

      expect(await byHand([...transcript(2, 200), ...transcript(4, 2600)]), isFalse);
      expect(await byHand(transcript(8, 1400)), isTrue);
    });

    test('after the run: without a summary the transcript is left whole', () async {
      final memory = await stored(transcript(8, 3000));
      final m = runModel((_) => down(), answer: 'z' * 20000);
      final agent = await createAgent(config(m, window: 12000, memory: memory));
      expect(scopes(await run(agent)), [('history', true)]);
      // Both before planning, none after the run.
      expect(m.summaries, hasLength(2));
      expect(await memory.load('default'), hasLength(10));
    });

    test('after the run: a summariser that fails there leaves the transcript whole', () async {
      final memory = await stored(transcript(8, 1000));
      final m = runModel((_) => down(), answer: 'z' * 20000);
      final agent = await createAgent(config(m, window: 8192, memory: memory));
      expect(scopes(await run(agent)), isEmpty);
      // The call and its retry, both after the run.
      expect(m.summaries, hasLength(2));
      expect(await memory.load('default'), hasLength(10));
    });

    test('agent.compact(): without a summary nothing was compacted, forced or not', () async {
      final seed = transcript(8, 4000);
      final memory = await stored(seed);
      final m = Scripted((_) => down());
      final agent = await createAgent(config(m, memory: memory));
      for (final force in [true, false]) {
        final r = await agent.compact(force: force);
        expect(r.compacted, isFalse);
        expect(r.afterTokens, r.beforeTokens);
      }
      expect(m.calls, hasLength(4));
      expect(
        [for (final x in await memory.load('default')) x.content],
        [for (final x in seed) x.content],
      );
    });

    int at(
      int window, {
      Object? thinking,
      TokenLimits? limits,
      Map<String, Object?>? stageThinking,
      int? thresholdTokens,
      double? thresholdRatio,
    }) => compactionThresholdTokens(
      AgentConfig(
        model: const ProviderModelSpec(providerType: 'openai-compatible', model: 'm'),
        thinking: thinking,
        stageThinking: stageThinking,
        limits: limits,
        compaction: CompactionConfig(
          contextWindowTokens: window,
          thresholdTokens: thresholdTokens,
          thresholdRatio: thresholdRatio,
        ),
      ),
    );

    test('compactionThresholdTokens: the numbers of the web core', () {
      const windows = [8192, 16384, 32768, 128000, 200000, 1000000];
      expect([for (final w in windows) at(w)], [6963, 13926, 27852, 108800, 170000, 850000]);
      expect(
        [for (final w in windows) at(w, thinking: 'medium')],
        [4096, 8192, 23808, 108800, 170000, 850000],
      );
      expect(
        [for (final w in windows) at(w, thinking: 'max')],
        [4096, 8192, 16384, 92232, 162544, 850000],
      );
      expect(at(8192, limits: const TokenLimits(perCall: PerCallLimits(executor: 8000))), 4096);
      expect(
        at(32768, limits: const TokenLimits(perCall: PerCallLimits(synthesizer: 8000))),
        24768,
      );
      expect(at(4096), 3072);
      expect(at(32768, thinking: const ThinkingConfig(level: 'high', budgetTokens: 2000)), 27852);
      expect(at(8192, thinking: 'none'), 6963);
      expect(at(8192, stageThinking: {'synthesizer': 'high'}), 4096);
      expect(
        at(
          128000,
          thinking: 'max',
          limits: const TokenLimits(whenThinking: 'ceiling'),
        ),
        108800,
      );
      expect(at(8192, thinking: 'max', thresholdTokens: 7000), 7000);
      expect(at(32768, thresholdRatio: 0.5), 16384);
      expect(
        compactionThresholdTokens(
          AgentConfig(
            model: const ProviderModelSpec(providerType: 'openai', model: 'm'),
          ),
          8192,
        ),
        6963,
      );
    });

    test('the agent shows the threshold its runs use; a run of its own thinking follows', () async {
      final plain = await createAgent(config(Scripted((_) => say('x')), window: 8192));
      expect(plain.compactionThresholdTokens, 6963);
      final reasons = await createAgent(
        config(
          Scripted((_) => say('x'), provider: gemini.provider, modelId: gemini.modelId),
          window: 8192,
        ),
      );
      expect(reasons.compactionThresholdTokens, 4096);
      final thinker = await createAgent(
        config(Scripted((_) => say('x')), window: 8192, thinking: 'high'),
      );
      expect(thinker.compactionThresholdTokens, 4096);
    });

    test("the room for the answer: the run's own thinking and the step log", () async {
      Future<List<ContextCompactedEvent>> ran(
        List<StoredMessage> seed, {
        Object? thinking,
        int steps = 1,
        String stepText = 'ok',
        String answer = 'Done.',
        String? systemPrompt,
        CompactionConfig? compaction,
      }) async {
        final m = runModel(
          (_) => say('the summary'),
          steps: steps,
          stepText: stepText,
          answer: answer,
        );
        final agent = await createAgent(
          config(
            m,
            window: 8192,
            memory: await stored(seed),
            systemPrompt: systemPrompt,
            compaction: compaction,
          ),
        );
        return run(agent, thinking: thinking);
      }

      final seed = transcript(8, 1400);
      expect(await ran(seed), isEmpty);
      final asked = await ran(seed, thinking: 'high');
      expect(asked.first.scope, 'history');
      // The step log, folded only because room is kept for the answer. (A small summary cap: a
      // fold must have room to get under.)
      final steps = 'y' * 500;
      final system = 'p' * 4500;
      const small = CompactionConfig(
        contextWindowTokens: 8192,
        keepRecentSteps: 1,
        summaryMaxTokens: 100,
      );
      expect(
        await ran([], steps: 6, stepText: steps, systemPrompt: system, compaction: small),
        isEmpty,
      );
      final folded = await ran(
        [],
        steps: 6,
        stepText: steps,
        systemPrompt: system,
        compaction: small,
        thinking: 'high',
      );
      expect(folded.first.scope, 'trace');
      // After the run nothing is sent: the room for the answer is the next run's to keep.
      expect(await ran(transcript(8, 500), answer: 'z' * 3000, thinking: 'high'), isEmpty);
    });

    test('a fallback event is written only when there was no summary', () {
      final plain = ContextCompactedEvent(scope: 'history', beforeTokens: 2, afterTokens: 1);
      expect(plain.body().containsKey('fallback'), isFalse);
      final fallen = ContextCompactedEvent(
        scope: 'trace',
        beforeTokens: 2,
        afterTokens: 1,
        fallback: true,
      );
      expect(fallen.body()['fallback'], true);
    });
  });
}
