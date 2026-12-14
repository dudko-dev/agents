// Subagents: the rules of `spawn_subagent` (a privilege boundary - every guard below has a
// mutation check), the event tree, and the whole loop with helpers and host-defined subagents
// over real sockets against the scripted OpenAI-compatible endpoint.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

ProviderModelSpec spec(LocalOpenAI s) => ProviderModelSpec(
  providerType: 'openai-compatible',
  baseURL: s.baseURL,
  model: 'scripted',
  apiKey: 'not-a-real-key',
);

AgentTool tool(String description, {bool readOnly = false, void Function()? onCall}) => defineTool(
  description: description,
  readOnly: readOnly,
  inputSchema: const {'type': 'object', 'properties': {}},
  execute: (input, _) {
    onCall?.call();
    return 'done';
  },
);

Matcher throwsSpawn(String part) =>
    throwsA(isA<SubagentSpawnError>().having((e) => e.message, 'message', contains(part)));

void main() {
  group('the rules (dynamic_shared)', () {
    test('settings: defaults, and a bad value is a configuration error', () {
      expect(resolveDynamicSubagents(null), isNull);
      expect(resolveDynamicSubagents(const SubagentsConfig(dynamic: false)), isNull);
      final d = resolveDynamicSubagents(const SubagentsConfig(dynamic: true))!;
      expect(d.maxDepth, 1);
      expect(d.maxChildren, 8);
      expect(d.maxConcurrent, 3);
      expect(d.budgetShare, 0.5);
      expect(d.minTokens, 2000);
      expect(d.timeoutMs, 300000);
      expect(d.defaultTools, 'read-only');
      for (final bad in const [
        DynamicSubagentsConfig(maxDepth: 5),
        DynamicSubagentsConfig(maxDepth: 0),
        DynamicSubagentsConfig(maxChildren: 0),
        DynamicSubagentsConfig(budgetShare: 0),
        DynamicSubagentsConfig(budgetShare: 1.5),
        DynamicSubagentsConfig(timeoutMs: -1),
        DynamicSubagentsConfig(defaultTools: 'everything'),
      ]) {
        expect(() => resolveDynamicSubagents(SubagentsConfig(dynamic: bad)), throwsArgumentError);
      }
    });

    test('the input: unknown keys are refused, never ignored', () {
      expect(
        () => cleanSpawnInput({'task': 'x', 'model': 'gpt-5'}),
        throwsSpawn('unknown parameter(s) "model"'),
      );
      expect(
        () => cleanSpawnInput({'task': 'x', 'toolApproval': 'autopilot', 'limits': {}}),
        throwsSpawn('"toolApproval", "limits"'),
      );
      expect(() => cleanSpawnInput('do it'), throwsSpawn('must be an object'));
      expect(() => cleanSpawnInput({'task': '  '}), throwsSpawn('"task" is required'));
      expect(() => cleanSpawnInput({'task': 'x' * 8001}), throwsSpawn('the limit is 8000'));
      expect(() => cleanSpawnInput({'task': 'x', 'role': 3}), throwsSpawn('"role" must be'));
      expect(
        () => cleanSpawnInput({'task': 'x', 'role': 'r' * 2001}),
        throwsSpawn('the limit is 2000'),
      );
      expect(
        () => cleanSpawnInput({
          'task': 'x',
          'tools': [1],
        }),
        throwsSpawn('list of tool names'),
      );
      expect(
        () => cleanSpawnInput({'task': 'x', 'tools': List.filled(65, 'a')}),
        throwsSpawn('the limit is 64'),
      );
      final ok = cleanSpawnInput({
        'task': ' Find it ',
        'role': '',
        'tools': [' a', 'a', 'b', ''],
      });
      expect(ok.task, 'Find it');
      expect(ok.role, isNull);
      expect(ok.tools, ['a', 'b']);
      expect(
        renderSubagentTask(const SpawnInput(task: 'T', role: 'a reviewer')),
        'Your role for this task, as described by the agent that delegated it to you:\na reviewer\n\nTask:\nT',
      );
    });

    test('narrowing: only the caller\'s tools; read-only by default; the notebook withheld', () {
      const parent = [
        SpawnToolEntry('read', true),
        SpawnToolEntry('write', false),
        SpawnToolEntry('save_skill', false),
        SpawnToolEntry('ask_user', true),
      ];
      List<String> narrow(List<String>? asked, [String d = 'read-only']) => narrowSubagentTools(
        parent,
        asked,
        defaultTools: d,
        implicit: const ['spawn_subagent', 'ask_user'],
        withheld: const ['save_skill', 'forget_skill'],
      );
      expect(narrow(null), ['read']);
      expect(narrow(null, 'all'), ['read', 'write']);
      expect(narrow(['write']), ['write']);
      expect(narrow([]), isEmpty);
      // Naming an implicit tool is harmless and changes nothing.
      expect(narrow(['ask_user', 'read']), ['read']);
      expect(() => narrow(['delete_all']), throwsSpawn('you do not have the tool(s) "delete_all"'));
      expect(() => narrow(['save_skill']), throwsSpawn('notebook of lessons stays with you'));
    });

    test('depth and the per-run count', () {
      assertSpawnAllowed(depth: 0, spawned: 7, maxDepth: 1, maxChildren: 8);
      expect(
        () => assertSpawnAllowed(depth: 1, spawned: 0, maxDepth: 1, maxChildren: 8),
        throwsSpawn('cannot start helpers of its own'),
      );
      expect(
        () => assertSpawnAllowed(depth: 0, spawned: 8, maxDepth: 1, maxChildren: 8),
        throwsSpawn('already started 8 helper(s)'),
      );
    });

    test('budgets: a share of what is LEFT, after what running helpers were promised', () {
      final budget = shareSubagentBudget(
        const SpawnParentBudget(
          limits: TokenLimits(maxTotalTokens: 10000, maxOutputTokens: 4000),
          usage: Usage(inputTokens: 1000, outputTokens: 1000),
          maxToolCalls: 10,
          toolCalls: 2,
          maxIterations: 8,
        ),
        [
          SpawnReservation(
            limits: const TokenLimits(maxTotalTokens: 3000),
            maxToolCalls: 4,
            usage: () => const Usage(inputTokens: 500, outputTokens: 500),
            toolCalls: () => 1,
          ),
        ],
        budgetShare: 0.5,
        minTokens: 2000,
      );
      // total: 10000 - 2000 spent - (3000 - 1000) promised = 6000 -> 3000
      expect(budget.limits.maxTotalTokens, 3000);
      // output: 4000 - 1000 = 3000 -> 1500 (minimum 2000 / 4 = 500)
      expect(budget.limits.maxOutputTokens, 1500);
      expect(budget.limits.maxInputTokens, isNull);
      // calls: 10 - 2 - (4 - 1) = 5 -> 2
      expect(budget.maxToolCalls, 2);
      expect(budget.maxIterations, 4);
      expect(
        () => shareSubagentBudget(
          const SpawnParentBudget(
            limits: TokenLimits(maxTotalTokens: 5000),
            usage: Usage(inputTokens: 1500),
            toolCalls: 0,
            maxIterations: 8,
          ),
          const [],
          budgetShare: 0.5,
          minTokens: 2000,
        ),
        throwsSpawn('not enough of the total-token budget'),
      );
      expect(
        () => shareSubagentBudget(
          const SpawnParentBudget(
            limits: TokenLimits(),
            usage: Usage.empty,
            maxToolCalls: 3,
            toolCalls: 2,
            maxIterations: 1,
          ),
          const [],
          budgetShare: 0.5,
          minTokens: 2000,
        ),
        throwsSpawn('tool-call budget'),
      );
    });

    test('the event tree: each level up adds one, the first one names the parent', () {
      final start = SubagentStartEvent(id: 'c', name: 'n', task: 't', parentId: 'run', depth: 1)
        ..seq = 4;
      final once = adoptSubagentEvent(start, 'b') as SubagentStartEvent;
      expect(once.parentId, 'b');
      expect(once.depth, 2);
      expect(once.seq, 4);
      final wrapped = SubagentEventEvent(id: 'b', name: 'n', event: once);
      final twice = adoptSubagentEvent(wrapped, 'a') as SubagentEventEvent;
      final inner = twice.event as SubagentStartEvent;
      expect(inner.parentId, 'b');
      expect(inner.depth, 3);
      expect(adoptSubagentEvent(FinalEvent('x'), 'a'), isA<FinalEvent>());
    });

    test('a person\'s wait inside a subagent stops the caller\'s clock until it is closed', () {
      final clock = WaitClock();
      final waits = followHumanWaits(clock);
      Map<String, Object?> nested(Map<String, Object?> e) => {
        'type': 'subagent.event',
        'id': 'h1',
        'event': e,
      };
      waits.see(nested({'type': 'tool.approval-requested', 'id': 'q1'}));
      expect(clock.paused, isTrue);
      // An answer to another question (or at another path) changes nothing.
      waits.see({'type': 'tool.approval-resolved', 'id': 'q1'});
      expect(clock.paused, isTrue);
      waits.see(nested({'type': 'tool.approval-resolved', 'id': 'q1'}));
      expect(clock.paused, isFalse);
      waits.see(nested({'type': 'user.question-asked', 'id': 'q2'}));
      expect(clock.paused, isTrue);
      waits.end();
      expect(clock.paused, isFalse);
    });

    test('followClock: the follower stops while the leader does', () {
      final leader = WaitClock();
      final follower = WaitClock();
      final stop = followClock(follower, leader);
      final resume = leader.pause();
      expect(follower.paused, isTrue);
      resume();
      expect(follower.paused, isFalse);
      final again = leader.pause();
      stop();
      expect(follower.paused, isFalse);
      again();
    });

    test('the gate: at most N at once, the rest wait in order', () async {
      final acquire = createSpawnGate(1);
      final first = await acquire();
      var secondIn = false;
      final second = acquire().then((r) {
        secondIn = true;
        return r;
      });
      await Future<void>.delayed(Duration.zero);
      expect(secondIn, isFalse);
      first();
      (await second)();
      expect(secondIn, isTrue);
      final c = AbortController();
      final held = await acquire();
      final waiting = acquire(c.signal);
      c.abort();
      await expectLater(waiting, throwsA(isA<AbortError>()));
      held();
    });
  });

  group('spawn_subagent in a run', () {
    late LocalOpenAI server;
    tearDown(() => server.close());

    Future<LocalOpenAI> helperServer({
      Object? spawnArgs,
      Future<void>? childAfter,
      List<({String name, Object? args})>? childCalls,
    }) => startLocalOpenAI((req) {
      final user = userOf(req);
      if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
      if (user.contains('SUBTASK')) {
        if (childCalls != null && toolResults(req).isEmpty) {
          return ScriptedReply(toolCalls: childCalls);
        }
        return ScriptedReply(text: 'the helper found 42', after: childAfter);
      }
      if (toolResults(req).isEmpty) {
        return ScriptedReply(
          toolCalls: [
            (name: 'spawn_subagent', args: spawnArgs ?? {'task': 'SUBTASK: find it'}),
          ],
        );
      }
      return ScriptedReply(text: 'The answer is ${toolResults(req).first}');
    });

    test('the model starts a helper: nested events, its answer back, its tokens charged', () async {
      server = await helperServer();
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          tools: {'read': tool('Read.', readOnly: true), 'write': tool('Write.')},
          subagents: const SubagentsConfig(dynamic: true),
          logLevel: 'silent',
        ),
      );
      expect(agent.listTools().map((t) => t.name), contains('spawn_subagent'));
      final events = <AgentEvent>[];
      final result = await agent.run('Find the number', RunOptions(onEvent: events.add));
      expect(result.finalText, 'The answer is the helper found 42');
      final start = events.whereType<SubagentStartEvent>().single.toJson();
      expect(start['name'], 'spawn_subagent');
      expect(start['dynamic'], true);
      expect(start['depth'], 1);
      expect(start['parentId'], result.runId);
      expect(start['tools'], ['read']);
      expect(start['task'], 'SUBTASK: find it');
      final nested = events.whereType<SubagentEventEvent>().map((e) => e.event.type).toList();
      expect(nested, containsAllInOrder(['run.start', 'step.start', 'final']));
      final done = events.whereType<SubagentCompleteEvent>().single;
      expect(done.text, 'the helper found 42');
      expect(done.usage.totalTokens, 15);
      // The child's tokens are charged to the parent run as they arrive (phase 'subagent').
      final charged = events.whereType<UsageEvent>().where((u) => u.phase == 'subagent');
      expect(charged.single.usage.totalTokens, 15);
      expect(result.usage.totalTokens, 15 * 3);
      // The helper's prompts: the task only, no spawn tool (depth 1), its own tools.
      final childReq = server.requests.firstWhere((r) => userOf(r).contains('SUBTASK'));
      expect(toolNames(childReq), ['read']);
      // The parent's executor is told about helpers.
      final parentReq = server.requests.first;
      expect(systemOf(parentReq), contains('HELPERS'));
      expect(systemOf(parentReq), contains('spawn_subagent starts a helper agent'));
      expect(systemOf(childReq), isNot(contains('HELPERS')));
    });

    test(
      "thinking: a helper thinks as the run that started it (RunOptions.thinking), else the config's",
      () async {
        server = await helperServer();
        AgentConfig config() => AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          thinking: 'low',
          tools: {'read': tool('Read.', readOnly: true)},
          subagents: const SubagentsConfig(dynamic: true),
          logLevel: 'silent',
        );
        List<Object?> effort(bool helper) => [
          for (final r in server.requests)
            if (userOf(r).contains('SUBTASK') == helper) r['reasoning_effort'],
        ];
        await (await createAgent(config())).run('Find it', const RunOptions(thinking: 'high'));
        expect(effort(false), ['high', 'high']);
        expect(effort(true), isNotEmpty);
        expect(effort(true), everyElement('high'));
        server.requests.clear();
        // false (the provider's default) reaches the helper too: the config's level is not sent.
        await (await createAgent(config())).run('Find it', const RunOptions(thinking: false));
        expect(effort(false), [null, null]);
        expect(effort(true), isNotEmpty);
        expect(effort(true), everyElement(isNull));
        server.requests.clear();
        // Without an override the helper has the config's, as before.
        await (await createAgent(config())).run('Find it');
        expect(effort(true), isNotEmpty);
        expect(effort(true), everyElement('low'));
      },
    );

    test('a refused spawn is a failed tool call the model reads; nothing starts', () async {
      server = await helperServer(spawnArgs: {'task': 'SUBTASK', 'model': 'gpt-5'});
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          subagents: const SubagentsConfig(dynamic: true),
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      await agent.run('Find the number', RunOptions(onEvent: events.add));
      final r = events.whereType<StepToolResultEvent>().single;
      expect(r.ok, isFalse);
      expect('${r.output}', contains('unknown parameter(s) "model"'));
      expect(events.whereType<SubagentStartEvent>(), isEmpty);
      expect(server.requests.where((q) => userOf(q).contains('SUBTASK')), isEmpty);
    });

    test('a helper\'s calls pass the SAME gate, marked with the helper', () async {
      server = await helperServer(
        spawnArgs: {
          'task': 'SUBTASK',
          'tools': ['write'],
        },
        childCalls: [(name: 'write', args: const {})],
      );
      final asked = <ToolApprovalRequest>[];
      var wrote = 0;
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          tools: {'write': tool('Write.', onCall: () => wrote += 1)},
          toolApproval: ToolApprovalConfig(
            mode: ToolApprovalMode.askWrites,
            onRequest: (req, _) {
              asked.add(req);
              return const ToolApprovalDecision.deny('no');
            },
          ),
          subagents: const SubagentsConfig(dynamic: true),
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      await agent.run('Write it', RunOptions(onEvent: events.add));
      // The spawn itself is read-only: only the helper's write was asked.
      expect(asked.single.toolName, 'write');
      final start = events.whereType<SubagentStartEvent>().single;
      expect(asked.single.subagent?.id, start.id);
      expect(asked.single.subagent?.depth, 1);
      expect(wrote, 0);
      final requested = events
          .whereType<SubagentEventEvent>()
          .map((e) => e.event)
          .whereType<ToolApprovalRequestedEvent>()
          .single
          .toJson();
      expect(requested['subagent'], {'id': start.id, 'depth': 1});
    });

    test('a helper\'s calls count on the parent\'s budget', () async {
      server = await helperServer(
        spawnArgs: {
          'task': 'SUBTASK',
          'tools': ['read'],
        },
        childCalls: [(name: 'read', args: const {}), (name: 'read', args: const {})],
      );
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          maxToolCalls: 3,
          tools: {'read': tool('Read.', readOnly: true)},
          subagents: const SubagentsConfig(dynamic: true),
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      await agent.run('Read it', RunOptions(onEvent: events.add));
      // The spawn is 1 of 3; the helper's share of the 2 left is 1 call: its second read is
      // refused - counted on the helper AND on the parent.
      final childResults = events
          .whereType<SubagentEventEvent>()
          .map((e) => e.event)
          .whereType<StepToolResultEvent>()
          .toList();
      expect(childResults.map((r) => r.ok), [true, false]);
      expect('${childResults[1].output}', contains('Tool-call budget exhausted (1 per run)'));
    });

    test('a helper\'s calls are counted on the parent run too', () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        final results = toolResults(req);
        if (userOf(req).contains('SUBTASK')) {
          if (results.isEmpty) {
            return const ScriptedReply(toolCalls: [(name: 'read', args: {})]);
          }
          return const ScriptedReply(text: 'read once');
        }
        if (results.isEmpty) {
          return const ScriptedReply(
            toolCalls: [
              (
                name: 'spawn_subagent',
                args: {
                  'task': 'SUBTASK',
                  'tools': ['read'],
                },
              ),
            ],
          );
        }
        if (results.length == 1) {
          return const ScriptedReply(
            toolCalls: [
              (name: 'read', args: {}),
              (name: 'read', args: {}),
              (name: 'read', args: {}),
            ],
          );
        }
        return const ScriptedReply(text: 'done');
      });
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          maxToolCalls: 4,
          tools: {'read': tool('Read.', readOnly: true)},
          subagents: const SubagentsConfig(dynamic: true),
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      await agent.run('Read it', RunOptions(onEvent: events.add));
      // spawn 1 + the helper's read 1 = 2 of 4: two of the parent's three reads run.
      final reads = events
          .whereType<StepToolResultEvent>()
          .where((r) => r.name == 'read')
          .map((r) => r.ok)
          .toList();
      expect(reads, [true, true, false]);
    });

    test('one consent state: "always allow" given to the parent holds for the helper', () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        final results = toolResults(req);
        if (userOf(req).contains('SUBTASK')) {
          if (results.isEmpty) {
            return const ScriptedReply(toolCalls: [(name: 'write', args: {})]);
          }
          return const ScriptedReply(text: 'wrote');
        }
        if (results.isEmpty) {
          return const ScriptedReply(toolCalls: [(name: 'write', args: {})]);
        }
        if (results.length == 1) {
          return const ScriptedReply(
            toolCalls: [
              (
                name: 'spawn_subagent',
                args: {
                  'task': 'SUBTASK',
                  'tools': ['write'],
                },
              ),
            ],
          );
        }
        return const ScriptedReply(text: 'done');
      });
      var asked = 0;
      var wrote = 0;
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          tools: {'write': tool('Write.', onCall: () => wrote += 1)},
          toolApproval: ToolApprovalConfig(
            mode: ToolApprovalMode.askWrites,
            onRequest: (req, _) {
              asked += 1;
              return const ToolApprovalDecision.allow(remember: true);
            },
          ),
          subagents: const SubagentsConfig(dynamic: true),
          logLevel: 'silent',
        ),
      );
      await agent.run('Write twice');
      expect(wrote, 2);
      expect(asked, 1);
    });

    test('control.stopSubagent stops ONE helper; the run goes on', () async {
      final hold = Completer<void>();
      server = await helperServer(childAfter: hold.future);
      final control = createRunControl();
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          subagents: const SubagentsConfig(dynamic: true),
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      final running = agent.run(
        'Find the number',
        RunOptions(
          control: control,
          onEvent: (e) {
            events.add(e);
            if (e is SubagentStartEvent) {
              scheduleMicrotask(() {
                final subs = control.subagents();
                expect(subs.single.id, e.id);
                expect(subs.single.dynamic, isTrue);
                expect(control.stopSubagent(e.id), isTrue);
                expect(control.stopSubagent('nobody'), isFalse);
              });
            }
          },
        ),
      );
      final result = await running;
      hold.complete();
      final err = events.whereType<SubagentErrorEvent>().single.toJson();
      expect(err['stopped'], true);
      expect(err['error'], contains('stopped by the user'));
      expect(result.stopped, isFalse);
      expect(result.finalText, contains('stopped by the user'));
      expect(control.subagents(), isEmpty);
    });

    test('the time limit fails the helper, not the run', () async {
      server = await helperServer(childAfter: Future<void>.delayed(const Duration(seconds: 3)));
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          subagents: const SubagentsConfig(dynamic: DynamicSubagentsConfig(timeoutMs: 200)),
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      final result = await agent.run('Find the number', RunOptions(onEvent: events.add));
      expect(
        events.whereType<SubagentErrorEvent>().single.error,
        contains('timed out after 200ms'),
      );
      expect(result.finalText, contains('timed out'));
    });

    test('maxDepth 2: a helper may start one of its own; the tree nests', () async {
      server = await startLocalOpenAI((req) {
        final user = userOf(req);
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        if (user.contains('LEVEL2')) return const ScriptedReply(text: 'deep');
        if (user.contains('LEVEL1')) {
          if (toolResults(req).isEmpty) {
            return const ScriptedReply(
              toolCalls: [
                (name: 'spawn_subagent', args: {'task': 'LEVEL2'}),
              ],
            );
          }
          return const ScriptedReply(text: 'middle');
        }
        if (toolResults(req).isEmpty) {
          return const ScriptedReply(
            toolCalls: [
              (name: 'spawn_subagent', args: {'task': 'LEVEL1'}),
            ],
          );
        }
        return const ScriptedReply(text: 'top');
      });
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          subagents: const SubagentsConfig(dynamic: DynamicSubagentsConfig(maxDepth: 2)),
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      await agent.run('Go deep', RunOptions(onEvent: events.add));
      final outer = events.whereType<SubagentStartEvent>().single;
      final inner = events
          .whereType<SubagentEventEvent>()
          .map((e) => e.event)
          .whereType<SubagentStartEvent>()
          .single;
      expect(inner.depth, 2);
      expect(inner.parentId, outer.id);
      // The level-2 helper is at the limit: no spawn tool of its own.
      final deepReq = server.requests.firstWhere((r) => userOf(r).contains('LEVEL2'));
      expect(toolNames(deepReq), isNot(contains('spawn_subagent')));
    });
  });

  group('createSubagentTool (host-defined)', () {
    late LocalOpenAI server;
    tearDown(() => server.close());

    test('a profile is chosen by the parent; an unknown one is a tool error', () async {
      final childModels = <String>[];
      server = await startLocalOpenAI((req) {
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        if (userOf(req).contains('RESEARCH')) {
          childModels.add('${req['model']}');
          return const ScriptedReply(text: 'researched');
        }
        if (toolResults(req).isEmpty) {
          return const ScriptedReply(
            toolCalls: [
              (name: 'researcher', args: {'task': 'RESEARCH x', 'profile': 'deep'}),
              (name: 'researcher', args: {'task': 'RESEARCH y', 'profile': 'nope'}),
            ],
          );
        }
        return ScriptedReply(text: jsonEncode(toolResults(req)));
      });
      final base = AgentConfig(
        model: spec(server),
        planning: false,
        synthesize: false,
        logLevel: 'silent',
      );
      final researcher = createSubagentTool(
        SubagentToolOptions(
          name: 'researcher',
          description: 'Researches a question.',
          config: base,
          readOnly: true,
          profiles: {
            'deep': SubagentProfile(
              description: 'A stronger model for hard questions.',
              apply: (c) => c.copyWith(
                model: ProviderModelSpec(
                  providerType: 'openai-compatible',
                  baseURL: server.baseURL,
                  model: 'strong',
                  apiKey: 'not-a-real-key',
                ),
              ),
            ),
          },
        ),
      );
      expect(researcher.description, contains('- deep: A stronger model for hard questions.'));
      expect(researcher.promptHint, '{ task: string, profile?: "deep" }');
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          tools: {'researcher': researcher},
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      final result = await agent.run('Research two things', RunOptions(onEvent: events.add));
      final start = events.whereType<SubagentStartEvent>().single.toJson();
      expect(start['profile'], 'deep');
      expect(start['depth'], 1);
      expect(start.containsKey('dynamic'), isFalse);
      expect(childModels, ['strong']);
      expect(result.finalText, contains('researched'));
      expect(result.finalText, contains('unknown profile'));
      expect(events.whereType<SubagentCompleteEvent>().single.usage.totalTokens, 15);
      expect(
        events.whereType<UsageEvent>().where((u) => u.phase == 'subagent').single.usage,
        isA<Usage>(),
      );
    });

    test('profiles must be described', () {
      expect(
        () => createSubagentTool(
          SubagentToolOptions(
            name: 'x',
            description: 'x',
            config: AgentConfig(
              model: const ProviderModelSpec(providerType: 'openai', model: 'm'),
            ),
            profiles: {'a': const SubagentProfile(description: ' ')},
          ),
        ),
        throwsArgumentError,
      );
    });

    test('its host tools pass the PARENT\'s gate', () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        if (userOf(req).contains('CHILD')) {
          if (toolResults(req).isEmpty) {
            return const ScriptedReply(toolCalls: [(name: 'host_write', args: {})]);
          }
          return ScriptedReply(text: 'child: ${toolResults(req).first}');
        }
        if (toolResults(req).isEmpty) {
          return const ScriptedReply(
            toolCalls: [
              (name: 'worker', args: {'task': 'CHILD'}),
            ],
          );
        }
        return ScriptedReply(text: toolResults(req).first);
      });
      final asked = <String>[];
      var wrote = 0;
      final worker = createSubagentTool(
        SubagentToolOptions(
          name: 'worker',
          description: 'Works.',
          readOnly: true,
          config: AgentConfig(
            model: spec(server),
            planning: false,
            synthesize: false,
            logLevel: 'silent',
          ),
          tools: {'host_write': tool('Writes.', onCall: () => wrote += 1)},
        ),
      );
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          tools: {'worker': worker},
          toolApproval: ToolApprovalConfig(
            mode: ToolApprovalMode.askWrites,
            onRequest: (req, _) {
              asked.add(req.toolName);
              return const ToolApprovalDecision.deny('not now');
            },
          ),
          logLevel: 'silent',
        ),
      );
      final result = await agent.run('Delegate');
      expect(asked, ['host_write']);
      expect(wrote, 0);
      expect(result.finalText, contains('not now'));
    });
  });
}
