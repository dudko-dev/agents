// A subagent that runs isolated (`createSubagentTool(worker: ...)`): the protocol of the
// browser core's Web Worker subagent, on the VM in an isolate per task. Every test named
// `guard: ...` is a security guard with a mutation check: the key resolved here and posted for
// one task only, the parent's host tools run HERE behind the parent's consent gate, the worker's
// consent mode never one that asks, a stop or a crash ends the task and frees the worker.

import 'dart:async';
import 'dart:convert';
import 'dart:isolate';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

const secret = 'sk-child-secret';

/// A worker-local tool: it says which isolate it ran in.
final AgentTool whereTool = defineTool(
  description: 'Say where this runs.',
  readOnly: true,
  execute: (_, _) => 'ran in ${Isolate.current.debugName}',
);

/// A port in memory, to drive the parent's side message by message.
class FakeWorker extends SubagentWorkerPort {
  final posted = <Map<Object?, Object?>>[];
  void Function(Object? message)? on;
  void Function(String reason)? onClose;
  bool terminated = false;
  @override
  void post(Object? message) => posted.add(message as Map<Object?, Object?>);
  @override
  void listen(void Function(Object? message) onMessage, [void Function(String reason)? onClose]) {
    on = onMessage;
    this.onClose = onClose;
  }

  @override
  void terminate() => terminated = true;
}

ToolCallOptions runOptions({
  AbortSignal? signal,
  Set<String> deny = const {},
  List<AgentEvent>? events,
  WaitClock? clock,
}) => ToolCallOptions(
  toolCallId: 't1',
  abortSignal: signal,
  agentRun: ToolRunContext(
    emit: (e) => events?.add(e),
    addUsage: (_, [_]) {},
    clock: clock,
    approve: (name, input, readOnly, [_]) async {
      if (deny.contains(name)) throw StateError('"$name" was refused');
    },
  ),
);

void main() {
  group('the options', () {
    final spec = const ProviderModelSpec(providerType: 'openai-compatible', model: 'm');
    test('exactly one of config and worker; a worker needs its config; profiles fit', () {
      expect(
        () => createSubagentTool(const SubagentToolOptions(name: 'a', description: 'd')),
        throwsArgumentError,
      );
      expect(
        () => createSubagentTool(
          SubagentToolOptions(name: 'a', description: 'd', worker: FakeWorker.new),
        ),
        throwsArgumentError,
      );
      expect(
        () => createSubagentTool(
          SubagentToolOptions(
            name: 'a',
            description: 'd',
            worker: FakeWorker.new,
            workerConfig: SubagentWorkerConfig(model: spec),
            profiles: {'deep': SubagentProfile(description: 'x', apply: (c) => c)},
          ),
        ),
        throwsArgumentError,
      );
      expect(
        () => createSubagentTool(
          SubagentToolOptions(
            name: 'a',
            description: 'd',
            config: AgentConfig(model: spec),
            profiles: {
              'deep': SubagentProfile(
                description: 'x',
                workerConfig: SubagentWorkerConfig(model: spec),
              ),
            },
          ),
        ),
        throwsArgumentError,
      );
    });

    test('guard: inside a worker nobody can be asked: autopilot or read-only, allow / deny', () {
      final c = workerAgentConfig({
        'toolApproval': {
          'mode': 'ask-all',
          'rules': {'a': 'allow', 'b': 'deny', 'c': 'ask'},
        },
      }, model: const ProviderModelSpec(providerType: 'openai', model: 'm'));
      expect(c.toolApproval!.mode, ToolApprovalMode.readOnly);
      expect(c.toolApproval!.rules, {'a': ToolPermission.allow, 'b': ToolPermission.deny});
      final auto = workerAgentConfig({
        'toolApproval': {'mode': 'autopilot'},
      }, model: const ProviderModelSpec(providerType: 'openai', model: 'm'));
      expect(auto.toolApproval!.mode, ToolApprovalMode.autopilot);
    });
  });

  group('the parent\'s side', () {
    AgentTool make(FakeWorker w, {ToolSet? tools, CredentialStore? credentials, String? ref}) =>
        createSubagentTool(
          SubagentToolOptions(
            name: 'helper',
            description: 'Helps.',
            worker: () => w,
            workerConfig: SubagentWorkerConfig(
              model: ProviderModelSpec(
                providerType: 'openai-compatible',
                model: 'm',
                baseURL: 'http://127.0.0.1:9/v1',
                credentialRef: ref,
              ),
              toolApprovalMode: ToolApprovalMode.autopilot,
            ),
            credentials: credentials,
            tools: tools,
          ),
        );

    test('guard: the key is read here for the task and posted to that worker only', () async {
      final w = FakeWorker();
      final events = <AgentEvent>[];
      final tool = make(w, credentials: MemoryCredentialStore({'k': secret}), ref: 'k');
      final run = Future.sync(() => tool.execute!({'task': 'go'}, runOptions(events: events)));
      await pumpEventQueue();
      final start = w.posted.firstWhere((m) => m['type'] == 'run');
      expect(((start['config'] as Map)['model'] as Map)['apiKey'], secret);
      w.on!({
        'type': 'done',
        'text': 'ok',
        'usage': {'inputTokens': 3, 'outputTokens': 2},
        'steps': 1,
      });
      expect(await run, 'ok');
      expect(jsonEncode([for (final e in events) e.toJson()]), isNot(contains(secret)));
      expect(w.terminated, isTrue, reason: 'single-use');
      final missing = make(FakeWorker(), credentials: MemoryCredentialStore(), ref: 'k');
      await expectLater(
        Future.sync(() => missing.execute!({'task': 'go'}, runOptions())),
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('no API key'))),
      );
    });

    test('guard: a host tool the child calls runs here, behind the parent\'s gate', () async {
      final ran = <Object?>[];
      final w = FakeWorker();
      final tool = make(
        w,
        tools: {
          'lookup': defineTool(
            description: 'Look up.',
            readOnly: true,
            execute: (input, _) {
              ran.add(input);
              return 'found';
            },
          ),
        },
      );
      final run = Future.sync(() => tool.execute!({'task': 'go'}, runOptions(deny: {'lookup'})));
      await pumpEventQueue();
      final start = w.posted.firstWhere((m) => m['type'] == 'run');
      expect((start['proxied'] as List).single['name'], 'lookup');
      w.on!({
        'type': 'tool-call',
        'callId': 'c1',
        'name': 'lookup',
        'input': {'q': 'x'},
      });
      w.on!({'type': 'tool-call', 'callId': 'c2', 'name': 'not_mine', 'input': {}});
      await pumpEventQueue();
      final results = w.posted.where((m) => m['type'] == 'tool-result').toList();
      expect(results, hasLength(2));
      expect(results.every((r) => r['ok'] == false), isTrue);
      final lookup = results.firstWhere((r) => r['callId'] == 'c1');
      expect('${lookup['output']}', contains('refused'));
      expect(ran, isEmpty, reason: 'a refused call never runs');
      w.on!({'type': 'done', 'text': 'x', 'usage': {}, 'steps': 1});
      await run;
    });

    test('guard: a stop tells the worker and frees it; a crash ends the task', () async {
      final w = FakeWorker();
      final stop = AbortController();
      final run = Future.sync(
        () => make(w).execute!({'task': 'go'}, runOptions(signal: stop.signal)),
      );
      await pumpEventQueue();
      stop.abort();
      await expectLater(run, throwsA(anything));
      expect(w.posted.map((m) => m['type']), contains('abort'));
      expect(w.terminated, isTrue);
      final crashed = FakeWorker();
      final run2 = Future.sync(() => make(crashed).execute!({'task': 'go'}, runOptions()));
      await pumpEventQueue();
      crashed.onClose!('boom');
      await expectLater(
        run2,
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('boom'))),
      );
      expect(crashed.terminated, isTrue);
    });

    test('the worker is told while the calling run waits for a person', () async {
      final w = FakeWorker();
      final clock = WaitClock();
      final run = Future.sync(() => make(w).execute!({'task': 'go'}, runOptions(clock: clock)));
      await pumpEventQueue();
      final resume = clock.pause();
      resume();
      final waits = [
        for (final m in w.posted)
          if (m['type'] == 'tool-wait') m['waiting'],
      ];
      expect(waits, [true, false]);
      w.on!({'type': 'error', 'error': 'it failed'});
      await expectLater(run, throwsA(isA<StateError>()));
    });
  });

  group('in an isolate', () {
    test('guard: the child runs in its own isolate, the key in its header; host tools run here and '
        'its events and tokens come back', () async {
      final server = await startLocalOpenAI((req) {
        if (stageOf(req) == 'planner' && req['model'] == 'child') {
          return ScriptedReply(
            text: jsonEncode({
              'thought': 'ok',
              'steps': [
                {'description': 'SUBTASK: look it up'},
              ],
            }),
          );
        }
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        final results = toolResults(req);
        if (userOf(req).contains('SUBTASK')) {
          if (results.isEmpty) {
            return const ScriptedReply(
              toolCalls: [
                (name: 'where', args: {}),
                (name: 'lookup', args: {'q': 'x'}),
              ],
            );
          }
          return ScriptedReply(text: 'child says ${results.join(' / ')}');
        }
        if (results.isEmpty) {
          return const ScriptedReply(
            toolCalls: [
              (name: 'helper', args: {'task': 'SUBTASK: look'}),
            ],
          );
        }
        return const ScriptedReply(text: 'done');
      });
      addTearDown(server.close);
      final ranIn = <String?>[];
      final events = <AgentEvent>[];
      final agent = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            model: 'parent',
            baseURL: server.baseURL,
          ),
          tools: {
            'helper': createSubagentTool(
              SubagentToolOptions(
                name: 'helper',
                description: 'Helps.',
                worker: subagentIsolateWorker(tools: {'where': whereTool}),
                workerConfig: SubagentWorkerConfig(
                  model: ProviderModelSpec(
                    providerType: 'openai-compatible',
                    model: 'child',
                    baseURL: server.baseURL,
                    credentialRef: 'k',
                  ),
                  replan: false,
                  synthesize: false,
                  logLevel: 'silent',
                  toolApprovalMode: ToolApprovalMode.autopilot,
                ),
                credentials: MemoryCredentialStore({'k': secret}),
                tools: {
                  'lookup': defineTool(
                    description: 'Look up.',
                    readOnly: true,
                    execute: (_, _) {
                      ranIn.add(Isolate.current.debugName);
                      return 'found it';
                    },
                  ),
                },
              ),
            ),
          },
          toolApproval: const ToolApprovalConfig(mode: ToolApprovalMode.autopilot),
          planning: false,
          synthesize: false,
          logLevel: 'silent',
        ),
      );
      final result = await agent.run('Go', RunOptions(onEvent: events.add));
      expect(result.finalText, 'done');
      final child = [
        for (var i = 0; i < server.requests.length; i++)
          if (server.requests[i]['model'] == 'child') i,
      ];
      expect(child, isNotEmpty);
      for (final i in child) {
        expect(server.authorizations[i], 'Bearer $secret');
      }
      for (var i = 0; i < server.requests.length; i++) {
        if (!child.contains(i)) expect(server.authorizations[i], isNot(contains(secret)));
      }
      final answer = toolResults(server.requests.last).join();
      expect(answer, contains('ran in subagent'));
      expect(answer, contains('found it'));
      expect(ranIn, [Isolate.current.debugName], reason: 'the host tool ran here');
      expect(events.whereType<SubagentEventEvent>(), isNotEmpty);
      final complete = events.whereType<SubagentCompleteEvent>().single;
      expect(complete.usage.totalTokens, greaterThan(0));
      expect(jsonEncode([for (final e in events) e.toJson()]), isNot(contains(secret)));
    });
  });
}
