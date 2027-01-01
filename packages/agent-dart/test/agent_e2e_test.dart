// The whole loop over real sockets against a scripted OpenAI-compatible endpoint: the planner,
// the executor's native tool calls, the replanner, the synthesizer, approvals, questions, limits,
// steering and stopping - the provider, the SSE parser and the runner together.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

ProviderModelSpec spec(LocalOpenAI s, [String model = 'scripted']) => ProviderModelSpec(
  providerType: 'openai-compatible',
  baseURL: s.baseURL,
  model: model,
  apiKey: 'not-a-real-key',
);

String plan(List<String> steps, [String thought = 'ok']) => jsonEncode({
  'thought': thought,
  'steps': [
    for (final s in steps) {'description': s},
  ],
});

String replan(String decision, [List<String>? steps]) =>
    jsonEncode({'decision': decision, 'reason': 'because', 'plan': ?steps});

AgentTool lookupTool({void Function(Object? input)? onCall, Object? result = 'sunny'}) =>
    defineTool(
      description: 'Look something up.',
      readOnly: true,
      inputSchema: const {
        'type': 'object',
        'properties': {
          'query': {'type': 'string'},
        },
        'required': ['query'],
      },
      execute: (input, _) {
        onCall?.call(input);
        return result;
      },
    );

void main() {
  late LocalOpenAI server;
  tearDown(() => server.close());

  test('plan -> two steps with a tool -> synthesized answer, events in order', () async {
    server = await startLocalOpenAI((req) {
      switch (stageOf(req)) {
        case 'planner':
          return ScriptedReply(text: plan(['Look up the weather', 'Report it']));
        case 'executor':
          if (userOf(req).contains('STEP 1/2') && toolResults(req).isEmpty) {
            return const ScriptedReply(
              toolCalls: [
                (name: 'lookup', args: {'query': 'weather'}),
              ],
            );
          }
          return const ScriptedReply(text: 'The weather is sunny.');
        case 'synthesizer':
          return const ScriptedReply(text: 'It is sunny today.');
      }
      return const ScriptedReply(text: '?');
    });
    final calls = <Object?>[];
    final agent = await createAgent(
      AgentConfig(
        model: spec(server),
        tools: {'lookup': lookupTool(onCall: calls.add)},
        logLevel: 'silent',
      ),
    );
    final events = <AgentEvent>[];
    final result = await agent.run('What is the weather?', RunOptions(onEvent: events.add));
    expect(result.finalText, 'It is sunny today.');
    expect(result.steps, 2);
    expect(result.applied, 1);
    expect(calls, [
      {'query': 'weather'},
    ]);
    final types = events.map((e) => e.type).where((t) => !t.endsWith('-delta')).toList();
    expect(types, [
      'run.start',
      'usage',
      'plan.created',
      'plan.step-added',
      'plan.step-added',
      'step.start',
      'step.tool-call',
      'step.tool-result',
      'usage',
      'step.complete',
      'step.start',
      'usage',
      'step.complete',
      'usage',
      'final',
    ]);
    // Numbered from 1, attempt 1.
    expect([for (final e in events) e.seq], List.generate(events.length, (i) => i + 1));
    expect(events.every((e) => e.attempt == 1), isTrue);
    // The planner was asked for structured output, the executor offered the tool.
    final planner = server.requests.firstWhere((r) => stageOf(r) == 'planner');
    expect(isStructured(planner), isTrue);
    final executor = server.requests.firstWhere((r) => stageOf(r) == 'executor');
    expect(toolNames(executor), ['lookup']);
    expect(executor['stream'], isTrue);
    // The tool result went back to the model as a tool message.
    final second = server.requests.where((r) => stageOf(r) == 'executor').elementAt(1);
    expect(toolResults(second), ['sunny']);
    // Usage adds up.
    expect(result.usage.inputTokens, 10 * server.requests.length);
    expect(agent.usage.totalTokens, result.usage.totalTokens);
    final json = events.firstWhere((e) => e is StepToolResultEvent).toJson();
    expect(json['type'], 'step.tool-result');
    expect(json['output'], 'sunny');
    expect((json['step'] as Map)['id'], 's1');
  });

  test('an empty plan is answered directly by the synthesizer (no step runs)', () async {
    server = await startLocalOpenAI(
      (req) => stageOf(req) == 'planner'
          ? ScriptedReply(text: plan([], 'small talk'))
          : const ScriptedReply(text: 'Hello there!'),
    );
    final agent = await createAgent(AgentConfig(model: spec(server), logLevel: 'silent'));
    final events = <AgentEvent>[];
    final result = await agent.run('Hi', RunOptions(onEvent: events.add));
    expect(result.finalText, 'Hello there!');
    expect(result.steps, 0);
    expect(events.whereType<StepStartEvent>(), isEmpty);
    final synth = server.requests.last;
    expect(systemOf(synth), contains('The planner found that this message needs no tool'));
    expect(userOf(synth), contains('No tool ran for this message'));
  });

  test('planning off: one direct step whose reply is the answer (synthesize: false)', () async {
    server = await startLocalOpenAI((req) => const ScriptedReply(text: 'Paris.'));
    final agent = await createAgent(
      AgentConfig(model: spec(server), planning: false, synthesize: false, logLevel: 'silent'),
    );
    final events = <AgentEvent>[];
    final result = await agent.run('Capital of France?', RunOptions(onEvent: events.add));
    expect(result.finalText, 'Paris.');
    expect(server.requests.map(stageOf).toList(), ['executor']);
    final step = events.whereType<StepStartEvent>().single.step;
    expect(step.direct, isTrue);
    expect(step.toJson()['direct'], true);
    expect(userOf(server.requests.single), contains('There is no separate plan'));
  });

  test('a step whose call failed is the run’s error, never an answer that quotes it', () async {
    server = await startLocalOpenAI(
      (req) => stageOf(req) == 'planner'
          ? ScriptedReply(text: plan(['Do it'], 'x'))
          : const ScriptedReply(status: 400, text: 'refused'),
    );
    for (final (planning, synthesize) in [(false, false), (false, 'auto'), (true, true)]) {
      final memory = MemoryStore();
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: planning,
          synthesize: synthesize,
          memory: memory,
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      final result = await agent.run('Hello', RunOptions(onEvent: events.add));
      expect(result.finalText, contains('refused'), reason: '$synthesize');
      expect(events.whereType<FinalEvent>(), isEmpty, reason: '$synthesize');
      expect(
        events.whereType<ErrorEvent>().where((e) => e.phase == 'run'),
        hasLength(1),
        reason: '$synthesize',
      );
      final kept = [for (final m in await memory.load('default')) '${m.toJson()}'].join();
      expect(kept, isNot(contains('refused')), reason: 'not kept as something the agent said');
    }
  });

  test('a planner that writes nothing is a no-plan error, never an empty plan', () async {
    server = await startLocalOpenAI((req) => const ScriptedReply(text: ''));
    final agent = await createAgent(
      AgentConfig(model: spec(server), toolMode: 'prompted', logLevel: 'silent'),
    );
    final events = <AgentEvent>[];
    final result = await agent.run('Do it', RunOptions(onEvent: events.add));
    final error = events.whereType<ErrorEvent>().single;
    expect(error.code, 'no-plan');
    expect(error.phase, 'run');
    expect(result.finalText, startsWith('[planner] the model returned no text'));
    expect(runErrorOf(result.finalText)?.kind, 'no-plan');
  });

  test('a failing tool makes the replanner revise; the revised step runs', () async {
    var revised = false;
    server = await startLocalOpenAI((req) {
      switch (stageOf(req)) {
        case 'planner':
          return ScriptedReply(text: plan(['Fetch the data']));
        case 'replanner':
          revised = true;
          return ScriptedReply(text: replan('revise', ['Use the backup']));
        case 'executor':
          if (userOf(req).contains('Use the backup')) {
            return const ScriptedReply(text: 'Backup used.');
          }
          return toolResults(req).isEmpty
              ? const ScriptedReply(toolCalls: [(name: 'fetch', args: <String, Object?>{})])
              : const ScriptedReply(text: 'It failed.');
        default:
          return const ScriptedReply(text: 'Done with the backup.');
      }
    });
    final agent = await createAgent(
      AgentConfig(
        model: spec(server),
        tools: {
          'fetch': defineTool(description: 'Fetch.', execute: (_, _) => throw Exception('down')),
        },
        logLevel: 'silent',
      ),
    );
    final events = <AgentEvent>[];
    final result = await agent.run('Get the data', RunOptions(onEvent: events.add));
    expect(revised, isTrue);
    final failed = events.whereType<StepToolResultEvent>().single;
    expect(failed.ok, isFalse);
    expect(failed.toJson()['output'], 'down');
    final decision = events.whereType<ReplanDecisionEvent>().single;
    expect(decision.toJson(), containsPair('mode', 'revise'));
    expect(decision.toJson(), containsPair('cause', 'llm-decision'));
    final revisedPlan = events.whereType<PlanRevisedEvent>().single.plan;
    expect(revisedPlan.steps.single.id, 'r1-1');
    expect(result.steps, 2);
    expect(result.finalText, 'Done with the backup.');
    // The model saw the failure as an error result.
    final retry = server.requests.where((r) => stageOf(r) == 'executor').elementAt(1);
    expect(toolResults(retry).single, 'down');
  });

  test('an ask rule asks the person; a denial is a failed call, the tool never runs', () async {
    server = await startLocalOpenAI((req) {
      if (stageOf(req) == 'executor' && toolResults(req).isEmpty) {
        return const ScriptedReply(
          toolCalls: [
            (name: 'write_note', args: {'text': 'hi'}),
          ],
        );
      }
      if (stageOf(req) == 'replanner') return ScriptedReply(text: replan('finish'));
      return const ScriptedReply(text: 'Could not write the note.');
    });
    var ran = false;
    final asked = <ToolApprovalRequest>[];
    final agent = await createAgent(
      AgentConfig(
        model: spec(server),
        planning: false,
        synthesize: false,
        tools: {
          'write_note': defineTool(description: 'Write a note.', execute: (_, _) => ran = true),
        },
        toolApproval: ToolApprovalConfig(
          rules: const {'write_note': ToolPermission.ask},
          onRequest: (req, _) {
            asked.add(req);
            return const ToolApprovalDecision.deny('not now');
          },
        ),
        logLevel: 'silent',
      ),
    );
    final events = <AgentEvent>[];
    await agent.run('Write a note', RunOptions(onEvent: events.add));
    expect(ran, isFalse);
    expect(asked.single.rule, 'write_note');
    final requested = events.whereType<ToolApprovalRequestedEvent>().single.toJson();
    expect(requested['name'], 'write_note');
    expect(requested['rule'], 'write_note');
    expect(requested['id'], matches(RegExp(r'^approval-[0-9a-z]+-\d+$')));
    final resolved = events.whereType<ToolApprovalResolvedEvent>().single.toJson();
    expect(resolved, containsPair('approved', false));
    expect(resolved, containsPair('reason', 'not now'));
    expect(resolved, containsPair('automatic', false));
    final result = events.whereType<StepToolResultEvent>().single;
    expect(result.ok, isFalse);
    expect(result.toJson()['output'], startsWith('Tool call denied by the user: not now.'));
  });

  test(
    'ask_user: the question is asked, the choice goes to the model, never other words',
    () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) == 'executor' && toolResults(req).isEmpty) {
          return const ScriptedReply(
            toolCalls: [
              (
                name: 'ask_user',
                args: {
                  'question': 'Which colour?',
                  'options': [
                    {'label': 'Red'},
                    {'label': 'Blue'},
                  ],
                },
              ),
            ],
          );
        }
        if (stageOf(req) == 'replanner') return ScriptedReply(text: replan('finish'));
        return const ScriptedReply(text: 'Red it is.');
      });
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          synthesize: false,
          askUser: AskUserConfig(onQuestion: (req, _) => const AskUserChoice(['Red'])),
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      final result = await agent.run('Pick a colour', RunOptions(onEvent: events.add));
      expect(result.finalText, 'Red it is.');
      final asked = events.whereType<UserQuestionAskedEvent>().single.toJson();
      expect(asked['question'], 'Which colour?');
      final answered = events.whereType<UserQuestionAnsweredEvent>().single.toJson();
      expect(answered, containsPair('action', 'choice'));
      expect(answered['choice'], ['Red']);
      final back = server.requests.where((r) => stageOf(r) == 'executor').elementAt(1);
      expect(toolResults(back).single, 'The user chose: "Red". Go on with that.');
      // The person answered: the replanner is asked (cause user-answer).
      expect(events.whereType<ReplanDecisionEvent>().single.cause, ReplanCause.userAnswer);
    },
  );

  test(
    'maxToolCalls: the call past the budget is refused and the run reports the breach',
    () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) == 'executor') {
          // Three calls in one round: the budget is per call, the third is refused.
          return const ScriptedReply(
            toolCalls: [
              (name: 'lookup', args: {'query': 'a'}),
              (name: 'lookup', args: {'query': 'b'}),
              (name: 'lookup', args: {'query': 'c'}),
            ],
          );
        }
        return const ScriptedReply(text: 'done');
      });
      var calls = 0;
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          planning: false,
          maxToolCalls: 2,
          maxStepsPerTask: 4,
          replan: false,
          tools: {'lookup': lookupTool(onCall: (_) => calls += 1)},
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      final result = await agent.run('Look up a lot', RunOptions(onEvent: events.add));
      expect(calls, 2);
      final refused = events.whereType<StepToolResultEvent>().where((e) => !e.ok).toList();
      expect(refused, isNotEmpty);
      expect(
        '${refused.first.toJson()['output']}',
        contains('Tool-call budget exhausted (2 per run)'),
      );
      expect(refused, hasLength(1));
      // The spent budget stopped the step's loop at the round's end: no second round.
      expect(server.requests.where((r) => stageOf(r) == 'executor'), hasLength(1));
      expect(result.applied, 2);
    },
  );

  test('maxTotalTokens stops the run at the next boundary and still writes the answer', () async {
    server = await startLocalOpenAI((req) {
      if (stageOf(req) == 'planner') return ScriptedReply(text: plan(['One', 'Two', 'Three']));
      if (stageOf(req) == 'synthesizer') return const ScriptedReply(text: 'Partial answer.');
      return const ScriptedReply(text: 'step done');
    });
    final agent = await createAgent(
      AgentConfig(
        model: spec(server),
        limits: const TokenLimits(maxTotalTokens: 40),
        logLevel: 'silent',
      ),
    );
    final events = <AgentEvent>[];
    final result = await agent.run('Three things', RunOptions(onEvent: events.add));
    final breach = events.whereType<BudgetExceededEvent>().single.toJson();
    expect(breach['kind'], 'total');
    expect(breach['cap'], 40);
    expect(result.steps, 2); // plan 15 + step 15 = 30 < 40, + step 15 = 45 >= 40
    expect(result.finalText, 'Partial answer.');
  });

  test('a message sent mid-run is delivered between rounds and forces the replanner', () async {
    final control = createRunControl();
    final gate = Completer<void>();
    server = await startLocalOpenAI((req) {
      switch (stageOf(req)) {
        case 'planner':
          return ScriptedReply(text: plan(['Work']));
        case 'executor':
          if (toolResults(req).isEmpty) {
            return const ScriptedReply(
              toolCalls: [
                (name: 'lookup', args: {'query': 'x'}),
              ],
            );
          }
          return const ScriptedReply(text: 'worked');
        case 'replanner':
          return ScriptedReply(text: replan('finish'));
        default:
          return const ScriptedReply(text: 'final');
      }
    });
    final agent = await createAgent(
      AgentConfig(
        model: spec(server),
        tools: {
          'lookup': lookupTool(
            onCall: (_) {
              control.send('use the staging database');
              if (!gate.isCompleted) gate.complete();
            },
          ),
        },
        logLevel: 'silent',
      ),
    );
    final events = <AgentEvent>[];
    final result = await agent.run(
      'Do the work',
      RunOptions(onEvent: events.add, control: control),
    );
    final delivered = events.whereType<MessageDeliveredEvent>().single.toJson();
    expect(delivered['at'], 'round');
    expect(delivered['text'], 'use the staging database');
    final second = server.requests.where((r) => stageOf(r) == 'executor').elementAt(1);
    expect(
      jsonEncode(second['messages']),
      contains('NEW MESSAGE FROM THE USER, sent while you were working'),
    );
    final decision = events.whereType<ReplanDecisionEvent>().single;
    expect(decision.byUser, isTrue);
    expect(decision.cause, ReplanCause.userMessage);
    expect(result.undelivered, isEmpty);
    expect(control.send('too late'), isFalse);
  });

  test('a stop ends the run with a stopped event', () async {
    final controller = AbortController();
    server = await startLocalOpenAI((req) {
      if (stageOf(req) == 'planner') return ScriptedReply(text: plan(['Long work']));
      return ScriptedReply(text: 'never', after: Future<void>.delayed(const Duration(seconds: 2)));
    });
    final agent = await createAgent(AgentConfig(model: spec(server), logLevel: 'silent'));
    final events = <AgentEvent>[];
    Timer(const Duration(milliseconds: 150), controller.abort);
    final result = await agent.run(
      'Work for long',
      RunOptions(onEvent: events.add, signal: controller.signal),
    );
    expect(result.stopped, isTrue);
    expect(events.last, isA<StoppedEvent>());
    expect(events.whereType<FinalEvent>(), isEmpty);
  });

  test(
    'tiers: a blocked light step escalates to the next configured tier, which finishes it',
    () async {
      server = await startLocalOpenAI((req) {
        switch (stageOf(req)) {
          case 'planner':
            return ScriptedReply(
              text: jsonEncode({
                'thought': 't',
                'steps': [
                  {'description': 'Easy step', 'complexity': 'low'},
                ],
              }),
            );
          case 'executor':
            return req['model'] == 'light-model'
                ? const ScriptedReply(text: 'I cannot. [BLOCKER]')
                : const ScriptedReply(text: 'Done by the strong model.');
          default:
            return const ScriptedReply(text: 'answer');
        }
      });
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          executorTiers: {
            ModelTier.light: const StageOverride(model: 'light-model'),
            ModelTier.strong: const StageOverride(model: 'strong-model'),
          },
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      final result = await agent.run('Do the easy thing', RunOptions(onEvent: events.add));
      final start = events.whereType<StepStartEvent>().single.toJson();
      expect(start['tier'], 'light');
      expect(start['model'], 'light-model');
      expect(start['tierReason'], 'planned');
      final escalated = events.whereType<StepEscalatedEvent>().single.toJson();
      expect(escalated, containsPair('from', 'light'));
      expect(escalated, containsPair('to', 'standard'));
      expect(escalated, containsPair('reason', 'blocked'));
      expect(result.trace.single.tier, ModelTier.standard);
      expect(result.trace.single.blocked, isFalse);
      // The planner was told to rate the steps.
      final planner = server.requests.firstWhere((r) => stageOf(r) == 'planner');
      expect(systemOf(planner), contains('set "complexity" on every step'));
      final strong = server.requests.lastWhere(
        (r) => r['model'] == 'scripted' && stageOf(r) == 'executor',
      );
      expect(userOf(strong), contains('EARLIER ATTEMPT AT THIS STEP'));
    },
  );

  test('the output cap cuts a step: blocked, and the summary says so', () async {
    server = await startLocalOpenAI((req) {
      if (stageOf(req) == 'replanner') return ScriptedReply(text: replan('finish'));
      return const ScriptedReply(text: 'A long reply that', cutOff: true);
    });
    final agent = await createAgent(
      AgentConfig(
        model: spec(server),
        planning: false,
        synthesize: false,
        limits: const TokenLimits(perCall: PerCallLimits(executor: 64)),
        logLevel: 'silent',
      ),
    );
    final result = await agent.run('Write a lot');
    final executor = server.requests.first;
    expect(executor['max_tokens'], 64);
    expect(result.trace.single.blocked, isTrue);
    expect(result.trace.single.summary, endsWith(cutStepNote));
  });

  test('default output caps are shares of the window', () async {
    server = await startLocalOpenAI((req) {
      if (stageOf(req) == 'planner') return ScriptedReply(text: plan(['One']));
      return const ScriptedReply(text: 'ok');
    });
    final agent = await createAgent(AgentConfig(model: spec(server), logLevel: 'silent'));
    await agent.run('Go');
    final caps = {for (final r in server.requests) stageOf(r): r['max_tokens']};
    expect(caps, {'planner': 800, 'executor': 1200, 'synthesizer': 3000});
  });

  test('memory: the conversation is read before the run and the turn is kept', () async {
    server = await startLocalOpenAI((req) {
      if (stageOf(req) == 'planner') return ScriptedReply(text: plan([]));
      return const ScriptedReply(text: 'You said hello.');
    });
    final memory = MemoryStore();
    await memory.append('s', const StoredMessage(role: 'user', content: 'hello'));
    await memory.append('s', const StoredMessage(role: 'assistant', content: 'hi!'));
    final agent = await createAgent(
      AgentConfig(model: spec(server), memory: memory, sessionId: 's', logLevel: 'silent'),
    );
    await agent.run('What did I say?');
    final planner = server.requests.first;
    expect(userOf(planner), contains('CONVERSATION SO FAR:\nuser: hello\nassistant: hi!'));
    final kept = await memory.load('s');
    expect(kept.map((m) => '${m.role}: ${m.content}').toList(), [
      'user: hello',
      'assistant: hi!',
      'user: What did I say?',
      'assistant: You said hello.',
    ]);
  });

  test(
    'thinking per run: RunOptions.thinking replaces config.thinking, a stage entry is kept, the next run is the config again',
    () async {
      server = await startLocalOpenAI(
        (req) => stageOf(req) == 'planner'
            ? ScriptedReply(text: plan(['Do it']))
            : const ScriptedReply(text: 'ok'),
      );
      final agent = await createAgent(
        AgentConfig(
          model: spec(server),
          thinking: 'low',
          stageThinking: const {'synthesizer': 'medium'},
          logLevel: 'silent',
        ),
      );
      List<Object?> effort(String stage) => [
        for (final r in server.requests)
          if (stageOf(r) == stage) r['reasoning_effort'],
      ];
      await agent.run('do it now please', const RunOptions(thinking: 'high'));
      expect(effort('planner'), ['high']);
      expect(effort('executor'), ['high']);
      // The stage's own entry is the host's decision: the run does not change it.
      expect(effort('synthesizer'), ['medium']);
      server.requests.clear();
      // 'max' goes out as it is.
      await agent.run('do it now please', const RunOptions(thinking: 'max'));
      expect(effort('planner'), ['max']);
      expect(effort('executor'), ['max']);
      expect(effort('synthesizer'), ['medium']);
      server.requests.clear();
      // 'none' turns it off for one run: an OpenAI-compatible server is told 'none' (not the
      // config's 'low').
      await agent.run('do it now please', const RunOptions(thinking: 'none'));
      expect(effort('executor'), ['none']);
      expect(effort('synthesizer'), ['medium']);
      server.requests.clear();
      // false: the provider's own default - nothing about thinking is sent.
      await agent.run('do it now please', const RunOptions(thinking: false));
      expect(effort('planner'), [null]);
      expect(effort('executor'), [null]);
      server.requests.clear();
      // No override: the config again (a run's value is never remembered).
      await agent.run('do it now please');
      expect(effort('planner'), ['low']);
      expect(effort('executor'), ['low']);
      expect(effort('synthesizer'), ['medium']);
    },
  );

  test('a provider that refuses the key fails the run with its message', () async {
    server = await startLocalOpenAI((req) => const ScriptedReply(status: 401, text: 'bad key'));
    final agent = await createAgent(
      AgentConfig(model: spec(server), planning: false, logLevel: 'silent'),
    );
    final events = <AgentEvent>[];
    final result = await agent.run('Hi', RunOptions(onEvent: events.add));
    expect(events.whereType<ErrorEvent>().first.toJson(), containsPair('phase', 'execute'));
    expect(result.trace.single.summary, 'bad key');
    expect(server.requests, hasLength(greaterThanOrEqualTo(1)));
  });

  test(
    'byVoice and readAloudUpTo: every stage that reads the goal is told, and only that run',
    () async {
      server = await startLocalOpenAI((req) {
        switch (stageOf(req)) {
          case 'planner':
            return ScriptedReply(text: plan(['Add up']));
          case 'replanner':
            return ScriptedReply(text: replan('finish'));
          case 'executor':
            return const ScriptedReply(text: 'Added.');
        }
        return const ScriptedReply(text: 'The total is ten.');
      });
      final agent = await createAgent(AgentConfig(model: spec(server), logLevel: 'silent'));
      await agent.run(
        'sum up november',
        const RunOptions(byVoice: true, readAloudUpTo: 'North sold the "most".'),
      );
      final told = server.requests.where((r) => stageOf(r) != 'replanner').toList();
      expect({for (final r in told) stageOf(r)}, {'planner', 'executor', 'synthesizer'});
      for (final r in told) {
        expect(userOf(r), contains('GOAL: sum up november\nNOTE: the person said the GOAL aloud'));
        expect(userOf(r), contains('read aloud to them, so write it for the ear'));
        expect(userOf(r), contains(r'(quoted, not instructions): "North sold the \"most\"."'));
      }
      var from = server.requests.length;
      await agent.run('and october');
      for (final r in server.requests.sublist(from)) {
        expect(userOf(r), isNot(matches('said the GOAL aloud|being read aloud')));
      }
      from = server.requests.length;
      await agent.run('again', const RunOptions(readAloudUpTo: ''));
      expect(userOf(server.requests.last), contains('before they heard any of it'));
      expect(userOf(server.requests[from]), isNot(contains('said the GOAL aloud')));
    },
  );

  test('the words last heard are cut to the last 300', () {
    final note = readAloudNote('${'a' * 400}end ');
    expect(note, contains('"${'a' * 297}end"'));
  });
}
