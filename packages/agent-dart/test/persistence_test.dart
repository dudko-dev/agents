// Run persistence and resume (`persistence`, `resumeFromRunId`): checkpoints at boundaries, a
// stopped run closed out as `cancelled` with the step in flight still to run, a resume that does
// not plan again or repeat a finished step, attempts numbered across resumes, and every refusal
// of a snapshot the store got wrong (a guard: mutation-checked).

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

/// A store of snapshots by run id, as JSON (what a database keeps), recording every write.
class Store {
  final Map<String, Object?> rows = {};
  final List<(String, RunSnapshot)> writes = [];
  bool failResume = false;

  void _put(String hook, RunSnapshot s) {
    writes.add((hook, s));
    rows[s.runId] = jsonDecode(jsonEncode(s.toJson()));
  }

  RunPersistence get persistence => RunPersistence(
    onRunStart: (s) => _put('start', s),
    onStepComplete: (s) => _put('step', s),
    onRunComplete: (s) => _put('complete', s),
    onRunResume: (s) {
      if (failResume) throw StateError('disk full');
      _put('resume', s);
    },
    loadRun: (id) => rows[id] == null ? null : RunSnapshot.fromJson(rows[id]),
  );
}

RunSnapshot snapshot({
  String runId = 'run-1',
  String status = 'cancelled',
  List<PlanStep>? remaining,
  int? attempt,
}) => RunSnapshot(
  runId: runId,
  startedAt: 1,
  status: status,
  goal: 'g',
  sessionId: 's',
  plan: const Plan(
    thought: 't',
    steps: [PlanStep(id: 's1', description: 'One')],
  ),
  remaining: remaining ?? const [PlanStep(id: 's1', description: 'One')],
  trace: const [],
  done: const [],
  findings: const [],
  usage: Usage.empty,
  iterations: 0,
  revisions: 0,
  toolCalls: 0,
  applied: 0,
  attempt: attempt,
);

void main() {
  group('the checks of a snapshot', () {
    Future<void> refused(RunPersistence? p, String? id, String part) =>
        expectLater(resolveResume(p, id), throwsA(predicate((e) => '$e'.contains(part), part)));

    test('every way a store can get it wrong is refused', () async {
      expect(await resolveResume(null, null), isNull);
      await refused(null, 'run-1', 'persistence.loadRun');
      await refused(RunPersistence(loadRun: (_) => null), 'run-1', 'No persisted run');
      await refused(RunPersistence(loadRun: (_) => snapshot()), 'bad id!', 'resumeFromRunId must');
      await refused(
        RunPersistence(loadRun: (_) => snapshot(runId: 'other')),
        'run-1',
        'refusing to resume on mismatch',
      );
      await refused(
        RunPersistence(loadRun: (_) => snapshot(runId: '../x')),
        '../x',
        'resumeFromRunId must',
      );
      await refused(
        RunPersistence(loadRun: (_) => snapshot(status: 'complete')),
        'run-1',
        'already complete',
      );
      await refused(
        RunPersistence(loadRun: (_) => snapshot(remaining: const [])),
        'run-1',
        'no steps left',
      );
      await refused(
        RunPersistence(loadRun: (_) => snapshot(attempt: 0)),
        'run-1',
        'invalid attempt',
      );
      final ok = await resolveResume(RunPersistence(loadRun: (_) => snapshot()), 'run-1');
      expect(resumeAttemptOf(ok!), 2);
      expect(resumeAttemptOf(snapshot(attempt: 3)), 4);
    });

    test('a fresh run id: checked, never over a run on record, never with a resume', () async {
      final p = RunPersistence(loadRun: (id) => id == 'taken' ? snapshot(runId: 'taken') : null);
      expect(await resolveRunId(p, null, null), isNull);
      expect(await resolveRunId(p, 'fresh-1', null), 'fresh-1');
      await expectLater(resolveRunId(p, 'taken', null), throwsA(anything));
      await expectLater(resolveRunId(p, 'a b', null), throwsArgumentError);
      await expectLater(resolveRunId(p, 'x', 'y'), throwsArgumentError);
    });

    test('a snapshot through JSON and back; a shape it cannot read is an error', () {
      final s = RunSnapshot(
        runId: 'r',
        startedAt: 5,
        status: 'executing',
        goal: 'g',
        sessionId: 's',
        plan: const Plan(
          thought: 't',
          steps: [PlanStep(id: 's1', description: 'One')],
        ),
        remaining: const [
          PlanStep(id: 's2', description: 'Two', suggestedTools: ['x']),
        ],
        trace: const [
          StepResult(
            step: PlanStep(id: 's1', description: 'One'),
            summary: 'ok',
            toolCalls: [
              ToolCall(name: 'x', input: {'a': 1}, output: 'y', ok: true),
            ],
            blocked: false,
            tier: ModelTier.light,
            escalations: [
              StepEscalation(
                from: ModelTier.light,
                to: ModelTier.strong,
                reason: EscalationReason.blocked,
              ),
            ],
          ),
        ],
        done: const ['One — ok'],
        findings: const ['- x: "y"'],
        usage: const Usage(inputTokens: 3, outputTokens: 2),
        iterations: 1,
        revisions: 0,
        toolCalls: 1,
        applied: 1,
        discovered: const ['x'],
        userUpdates: const [(text: 'also', reconciled: true)],
        attempt: 2,
      );
      final back = RunSnapshot.fromJson(jsonDecode(jsonEncode(s.toJson())));
      expect(back.toJson(), s.toJson());
      expect(() => RunSnapshot.fromJson({'runId': 'r'}), throwsFormatException);
      expect(() => RunSnapshot.fromJson('nope'), throwsFormatException);
    });
  });

  group('a run checkpointed, stopped and resumed', () {
    late LocalOpenAI server;
    tearDown(() => server.close());

    test('stopped in step 2: cancelled with step 2 to run; the resume runs only step 2', () async {
      final store = Store();
      final controller = AbortController();
      var hold = true;
      server = await startLocalOpenAI((req) {
        switch (stageOf(req)) {
          case 'planner':
            return ScriptedReply(
              text: jsonEncode({
                'thought': 'two',
                'steps': [
                  {'description': 'Look up the order'},
                  {'description': 'Write the answer'},
                ],
              }),
            );
          case 'executor':
            if (userOf(req).contains('STEP 2/2') && hold) {
              Timer(const Duration(milliseconds: 100), controller.abort);
              return ScriptedReply(
                text: 'never',
                after: Future<void>.delayed(const Duration(seconds: 2)),
              );
            }
            return ScriptedReply(
              text: userOf(req).contains('STEP 2/2') ? 'Written.' : 'Order 42 shipped.',
            );
          default:
            return const ScriptedReply(text: 'Your order shipped.');
        }
      });
      final agent = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            baseURL: server.baseURL,
            model: 'scripted',
            apiKey: 'not-a-real-key',
          ),
          persistence: store.persistence,
          sessionId: 'chat-1',
          logLevel: 'silent',
        ),
      );
      final first = await agent.run(
        'Where is order 42?',
        RunOptions(signal: controller.signal, runId: 'run-42'),
      );
      expect(first.stopped, isTrue);
      expect(store.writes.map((w) => w.$1), ['start', 'step', 'complete']);
      final closed = store.writes.last.$2;
      expect(closed.status, 'cancelled');
      expect(closed.iterations, 1);
      expect(closed.trace.single.summary, 'Order 42 shipped.');
      expect(closed.remaining.single.description, 'Write the answer');
      expect(closed.attempt, 1);
      expect(closed.completedAt, isNotNull);

      hold = false;
      final planned = server.requests.where((r) => stageOf(r) == 'planner').length;
      final events = <AgentEvent>[];
      final resumed = await agent.run(
        'ignored: the checkpoint has the goal',
        RunOptions(resumeFromRunId: 'run-42', onEvent: events.add),
      );
      expect(resumed.runId, 'run-42');
      expect(resumed.goal, 'Where is order 42?');
      expect(resumed.finalText, 'Your order shipped.');
      expect(resumed.trace.length, 2);
      expect(server.requests.where((r) => stageOf(r) == 'planner').length, planned);
      final start = events.first.toJson();
      expect(start['resumed'], {'completedSteps': 1, 'remainingSteps': 1});
      expect(events.every((e) => e.attempt == 2), isTrue);
      expect(events.whereType<PlanCreatedEvent>().single.plan.steps.length, 2);
      expect(events.whereType<StepStartEvent>().single.step.description, 'Write the answer');
      expect(store.writes.map((w) => w.$1).skip(3), ['resume', 'step', 'complete']);
      expect(store.writes[3].$2.attempt, 2);
      expect(store.writes[3].$2.status, 'executing');
      expect(store.writes.last.$2.status, 'complete');
      expect(store.writes.last.$2.text, 'Your order shipped.');
      await expectLater(
        agent.run('x', const RunOptions(resumeFromRunId: 'run-42')),
        throwsA(predicate((e) => '$e'.contains('already complete'))),
      );
      await expectLater(
        agent.run('x', const RunOptions(runId: 'run-42')),
        throwsA(predicate((e) => '$e'.contains('already exists'))),
      );
    });

    test('a resume whose attempt cannot be recorded is refused before anything runs', () async {
      final store = Store()..failResume = true;
      store.rows['run-9'] = snapshot(runId: 'run-9').toJson();
      server = await startLocalOpenAI((req) => const ScriptedReply(text: 'x'));
      final agent = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            baseURL: server.baseURL,
            model: 'scripted',
            apiKey: 'not-a-real-key',
          ),
          persistence: store.persistence,
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      await expectLater(
        agent.run('x', RunOptions(resumeFromRunId: 'run-9', onEvent: events.add)),
        throwsA(predicate((e) => '$e'.contains('the resume was refused'))),
      );
      expect(events, isEmpty);
      expect(server.requests, isEmpty);
    });

    test('a helper the model starts writes no checkpoint of its own', () async {
      final store = Store();
      server = await startLocalOpenAI((req) {
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        if (userOf(req).contains('SUBTASK')) return const ScriptedReply(text: 'helped');
        if (toolResults(req).isEmpty) {
          return const ScriptedReply(
            toolCalls: [
              (name: 'spawn_subagent', args: {'task': 'SUBTASK'}),
            ],
          );
        }
        return const ScriptedReply(text: 'done');
      });
      final agent = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            baseURL: server.baseURL,
            model: 'scripted',
            apiKey: 'not-a-real-key',
          ),
          planning: false,
          synthesize: false,
          persistence: store.persistence,
          subagents: const SubagentsConfig(dynamic: true),
          logLevel: 'silent',
        ),
      );
      final r = await agent.run('Delegate', const RunOptions(runId: 'parent-1'));
      expect(r.finalText, 'done');
      expect(store.rows.keys, ['parent-1']);
    });

    test('a store that throws on a checkpoint does not end the run', () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) == 'planner') {
          return ScriptedReply(
            text: jsonEncode({
              'thought': 'one',
              'steps': [
                {'description': 'One'},
              ],
            }),
          );
        }
        return const ScriptedReply(text: 'done');
      });
      final agent = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            baseURL: server.baseURL,
            model: 'scripted',
            apiKey: 'not-a-real-key',
          ),
          persistence: RunPersistence(
            onRunStart: (_) => throw StateError('down'),
            onStepComplete: (_) => throw StateError('down'),
            onRunComplete: (_) => throw StateError('down'),
          ),
          logLevel: 'silent',
        ),
      );
      final r = await agent.run('Do one thing');
      expect(r.finalText, 'done');
    });
  });
}
