// Two runs at once (lib/app/runs.dart): each keeps what is its own - what its code reports, its
// id, its helpers' ids and its SQL database - and ending one leaves the other's.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/gateway_model.dart';
import 'package:dudko_agent_app/app/runs.dart';
import 'package:dudko_agent_app/engines/sql.dart';
import 'package:dudko_agent_app/privacy/consent.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_sqlite/sql_tools.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/scripted_gateway.dart' show retired410;

/// Calls `run_sql`, then `wait`, then answers: a run that stays going until it is let on.
class _Model extends LanguageModel {
  _Model(this.table);

  final String table;

  @override
  String get provider => 'google.generative-ai';

  @override
  String get modelId => 'scripted';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final done = {
      for (final m in options.messages)
        for (final p in m.content.whereType<ToolResultPart>()) p.toolName,
    };
    final next = !done.contains(runSqlTool)
        ? (runSqlTool, {'sql': 'CREATE TABLE $table (x INTEGER)'})
        : !done.contains('wait')
        ? ('wait', const <String, Object?>{})
        : null;
    if (next != null) {
      yield ToolCallStreamPart(
        toolCallId: 'call-${done.length}',
        toolName: next.$1,
        inputText: jsonEncode(next.$2),
      );
      yield const FinishPart(finishReason: 'tool-calls', usage: Usage.empty);
      return;
    }
    yield const TextDeltaPart('done');
    yield const FinishPart(finishReason: 'stop', usage: Usage.empty);
  }
}

/// A gateway model that is not there: every call of it is refused, after [both] calls are out.
class _Retired extends LanguageModel {
  _Retired(this.both);

  final Future<void> Function() both;

  @override
  String get provider => 'cloudflare-gateway.chat';

  @override
  String get modelId => 'old';

  Future<Never> _refuse() async {
    await both();
    throw ApiCallError(
      message: 'gone',
      statusCode: retired410.status,
      responseBody: jsonEncode(retired410.body),
    );
  }

  @override
  Future<ModelResponse> doGenerate(ModelCallOptions options) => _refuse();

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    await _refuse();
  }
}

/// One run held inside its `wait` tool.
class _Held {
  final here = Completer<void>();
  final go = Completer<void>();

  /// What the app said the run was, asked from inside the tool: before and after the wait.
  AppRun? before;
  AppRun? after;
  String? toolRunId;
}

void main() {
  test('two runs at once: each has its own reports, id and database', () async {
    final consent = ConsentStore(
      SembastRecords.main(await databaseFactoryMemory.openDatabase('runs')),
    );
    await consent.load();
    final sql = createSqlTools(worker: sqlWorker());
    addTearDown(sql.closeAll);
    final ended = <AppRun>[];
    final sizes = <int>[];
    late final AppRuns runs;
    runs = AppRuns(
      ended: (run) {
        closeDatabasesOf(sql, run, idle: runs.idle);
        ended.add(run);
        sizes.add(sql.sessions.size);
      },
    );

    (ConsentedAgentController, _Held) start(String name) {
      final held = _Held();
      final wait = AgentTool(
        description: 'wait',
        inputSchema: const {'type': 'object', 'properties': <String, Object?>{}},
        readOnly: true,
        execute: (_, options) async {
          held.before = runs.current;
          held.toolRunId = toolRunContextOf(options)?.runId;
          // What the app's clients and tools report while a run goes.
          runs.current?.unavailable.add((provider: 'p', id: name));
          held.here.complete();
          await held.go.future;
          held.after = runs.current;
          runs.current?.refused.add(name);
          return 'ok';
        },
      );
      final model = _Model(name);
      final controller = ConsentedAgentController(
        AgentConfig(
          model: model,
          synthesizer: model,
          planning: false,
          synthesize: false,
          tools: {...sql.tools, 'wait': wait},
        ),
        gate: ConsentGate(store: consent, recipients: () => const [], ask: (_) async => true),
        runs: runs,
      );
      addTearDown(controller.dispose);
      return (controller, held);
    }

    final (a, heldA) = start('a');
    final (b, heldB) = start('b');
    await pumpEventQueue();

    final runA = a.run('go');
    await heldA.here.future;
    final runB = b.run('go');
    await heldB.here.future;
    expect(runs.idle, isFalse);
    expect(sql.sessions.size, 2);
    // Each run is told apart, by the id its own tools are told.
    expect(heldA.before, isNot(same(heldB.before)));
    expect(heldA.before!.id, heldA.toolRunId);
    expect(heldB.before!.id, heldB.toolRunId);
    expect(heldA.before!.id, isNot(heldB.before!.id));
    // Outside a run there is none.
    expect(runs.current, isNull);

    heldA.go.complete();
    await runA;
    // A is over: its database is gone, B's is kept, and B still has what is B's.
    expect(ended, [same(heldA.before)]);
    expect(sizes, [1]);
    expect(runs.idle, isFalse);
    expect([for (final u in ended.single.unavailable) u.id], ['a']);
    expect(ended.single.refused, {'a'});
    expect([for (final u in heldB.before!.unavailable) u.id], ['b']);
    expect(heldB.before!.refused, isEmpty);

    heldB.go.complete();
    await runB;
    expect(heldB.after, same(heldB.before));
    expect(ended.last.refused, {'b'});
    expect(sizes, [1, 0]);
    expect(runs.idle, isTrue);
  });

  test(
    'a helper\'s run id is its caller\'s to close; what starts late belongs to no run',
    () async {
      final ended = <AppRun>[];
      final runs = AppRuns(ended: ended.add);
      final gate = Completer<void>();
      late Future<AppRun?> late;
      await runs.track(() async {
        runs.observe(RunStartEvent(goal: 'g', runId: 'mine'));
        runs.observe(
          SubagentEventEvent(
            id: 's1',
            name: 'ask_model',
            event: RunStartEvent(goal: 'g', runId: 'helper'),
          ),
        );
        late = gate.future.then((_) => runs.current);
      });
      expect(ended.single.id, 'mine');
      expect(ended.single.ids, {'mine', 'helper'});
      gate.complete();
      expect(await late, isNull);
    },
  );

  test('a controller disposed with a run that never settles takes its record with it', () async {
    final consent = ConsentStore(
      SembastRecords.main(await databaseFactoryMemory.openDatabase('dropped')),
    );
    await consent.load();
    final ended = <AppRun>[];
    final runs = AppRuns(ended: ended.add);
    final here = Completer<void>();
    final go = Completer<void>();
    final model = _Model('t');
    final controller = ConsentedAgentController(
      AgentConfig(
        model: model,
        synthesizer: model,
        planning: false,
        synthesize: false,
        tools: {
          // Ignores the stop: the run does not settle while it goes.
          runSqlTool: AgentTool(
            description: 'waits',
            inputSchema: const {'type': 'object', 'properties': <String, Object?>{}},
            readOnly: true,
            execute: (_, _) async {
              runs.current?.unavailable.add((provider: 'p', id: 'm'));
              here.complete();
              await go.future;
              return 'ok';
            },
          ),
        },
      ),
      gate: ConsentGate(store: consent, recipients: () => const [], ask: (_) async => true),
      runs: runs,
    );
    await pumpEventQueue();
    final run = controller.run('go');
    await here.future;
    var told = 0;
    controller.dispose();
    expect(ended, isEmpty, reason: 'not in the middle of what disposes it');
    await pumpEventQueue();
    told = ended.length;
    expect(runs.idle, isTrue);
    expect(ended.first.ids, isNotEmpty);
    // It settles after all: what it opened since can be closed, and no failure is told twice.
    go.complete();
    await run;
    expect(ended.length, greaterThanOrEqualTo(told));
    expect({for (final r in ended) r}, hasLength(1));
    expect(ended.first.unavailable, isEmpty);
  });

  const call = ModelCallOptions(messages: []);
  Future<void> generate(LanguageModel model) => model.doGenerate(call);
  Future<void> stream(LanguageModel model) => model.doStream(call).toList();

  for (final (how, ask) in [('generate', generate), ('stream', stream)]) {
    test('a gone model no one takes over: each run that called it is told ($how)', () async {
      final ended = <AppRun>[];
      final runs = AppRuns(ended: ended.add);
      var calls = 0;
      var asked = 0;
      final both = Completer<void>();
      // One model object for both runs, as an agent has it.
      final model = GatewayModel(
        id: 'old',
        build: () async => _Retired(() {
          if (++calls == 2) both.complete();
          return both.future;
        }),
        successor: (_) async {
          asked++;
          await pumpEventQueue();
          return null;
        },
        onStanding: (_) => runs.current?.unavailable.add((provider: 'p', id: 'old')),
      );
      Future<void> run(String id) => runs.track(() async {
        runs.observe(RunStartEvent(goal: 'g', runId: id));
        await expectLater(ask(model), throwsA(isA<ApiCallError>()));
      });
      await Future.wait([run('a'), run('b')]);
      expect({for (final r in ended) r.id: r.unavailable.length}, {'a': 1, 'b': 1});
      expect(asked, 1);
      // A later run is told too, with nothing asked again.
      await run('c');
      expect(ended.last.unavailable, hasLength(1));
      expect(asked, 1);
    });

    test('the run that asked first is over while the successor is looked up ($how)', () async {
      final ended = <AppRun>[];
      final runs = AppRuns(ended: ended.add);
      final looking = Completer<void>();
      final found = Completer<LanguageModel?>();
      final model = GatewayModel(
        id: 'old',
        build: () async => _Retired(() async {}),
        successor: (_) {
          looking.complete();
          return found.future;
        },
        onStanding: (_) => runs.current?.unavailable.add((provider: 'p', id: 'old')),
      );
      final first = Completer<void>();
      // A run that ends without waiting for its call, as a stopped one does.
      await runs.track(() async {
        unawaited(ask(model).then((_) {}, onError: (_) {}).whenComplete(first.complete));
        await looking.future;
      });
      final second = runs.track(() => expectLater(ask(model), throwsA(isA<ApiCallError>())));
      await pumpEventQueue();
      found.complete(null);
      await second;
      await first.future;
      expect(ended.first.unavailable, isEmpty);
      expect([for (final u in ended.last.unavailable) u.id], ['old']);
    });
  }
}
