// Two runs at once (lib/app/runs.dart): each keeps what is its own - what its code reports, its
// id, its helpers' ids and its SQL database - and ending one leaves the other's.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/runs.dart';
import 'package:dudko_agent_app/engines/sql.dart';
import 'package:dudko_agent_app/privacy/consent.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_sqlite/sql_tools.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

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
}
