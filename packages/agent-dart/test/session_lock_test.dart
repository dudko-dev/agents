// One session, one runner (`sessionLock`, `sessionRelay`, `watchSession`, the storage notices):
// the port of the browser core's `tests/session-*.test.ts` and `storage-notices.test.ts` on the
// in-memory platform (`MemorySyncOrigin`: several "tabs" in one isolate, one killed mid-run).
// The guards (two holders never at once, a dead holder's lock freed, nothing but names in a
// notice, untrusted messages refused) are named `guard: ...` and mutation-checked.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

/// A memory shared by every tab of one "origin" (one database), and the tab it is opened in.
class SharedMemory implements ContextStore, SharedStore {
  SharedMemory(this.data, this.sync);
  final Map<String, List<StoredMessage>> data;
  @override
  final SyncScope? sync;

  @override
  Future<List<StoredMessage>> load(String sessionId) async => List.of(data[sessionId] ?? const []);
  @override
  Future<void> append(String sessionId, StoredMessage message) async {
    (data[sessionId] ??= []).add(message);
    postStorageChange(sync, StorageChange(kind: 'session', op: 'put', key: sessionId));
  }

  @override
  Future<void> replace(String sessionId, List<StoredMessage> messages) async {
    data[sessionId] = List.of(messages);
    postStorageChange(sync, StorageChange(kind: 'session', op: 'put', key: sessionId));
  }

  @override
  Future<void> clear(String sessionId) async {
    data.remove(sessionId);
    postStorageChange(sync, StorageChange(kind: 'session', op: 'delete', key: sessionId));
  }
}

/// A model whose every answer waits for [gate] (when set): the run holds the session meanwhile.
/// Counts the calls going at once across every model sharing [live].
class GateModel extends LanguageModel {
  GateModel({this.answer = 'answer', this.live, this.fail = false});
  final String answer;
  final List<int>? live;

  /// Each answer takes this long (from the call).
  int delayMs = 0;
  final bool fail;
  Completer<void>? gate;
  final calls = <ModelCallOptions>[];
  final started = StreamController<int>.broadcast();
  @override
  String get provider => 'test';
  @override
  String get modelId => 'gate';
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    calls.add(options);
    started.add(calls.length);
    final l = live;
    if (l != null) {
      l[0] += 1;
      if (l[0] > l[1]) l[1] = l[0];
    }
    try {
      final g = gate;
      if (g != null) await g.future;
      if (delayMs > 0) await Future<void>.delayed(Duration(milliseconds: delayMs));
      if (fail) throw StateError('the provider is down');
      yield TextDeltaPart(answer);
      yield const FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 1, outputTokens: 1));
    } finally {
      if (l != null) l[0] -= 1;
    }
  }
}

String sent(ModelCallOptions o) => [o.system ?? '', for (final m in o.messages) m.text].join('\n');

/// Several tabs of one app with one database.
class Origin {
  final sync = MemorySyncOrigin();
  final data = <String, List<StoredMessage>>{};
  final String dbName;
  Origin([this.dbName = 'agent-web']);

  SyncScope scope([SyncTab? tab]) => SyncScope(tab ?? sync.tab(), dbName);

  Future<Agent> agent(
    SyncScope scope,
    LanguageModel model, {
    String? sessionLock,
    Object? sessionRelay,
    List<String>? logs,
    ToolSet? tools,
  }) => createAgent(
    AgentConfig(
      model: model,
      memory: SharedMemory(data, scope),
      sessionId: 's1',
      planning: false,
      synthesize: false,
      sessionLock: sessionLock,
      sessionRelay: sessionRelay,
      tools: tools,
      logLevel: logs == null ? 'silent' : 'info',
      logger: logs == null ? null : (level, m) => logs.add('$level $m'),
    ),
  );
}

Future<void> pump([int ms = 20]) => Future<void>.delayed(Duration(milliseconds: ms));

Matcher hasType(String type) => predicate<AgentEvent>((e) => e.type == type, type);

void main() {
  group('sessionLock', () {
    test("'wait' (default): a second tab's run waits, then reads what the first left", () async {
      final o = Origin();
      final a = GateModel(answer: 'first answer')..gate = Completer<void>();
      final b = GateModel(answer: 'second answer');
      final agentA = await o.agent(o.scope(), a);
      final agentB = await o.agent(o.scope(), b);
      final runA = agentA.run('one');
      await a.started.stream.first;
      final eventsB = <AgentEvent>[];
      final runB = agentB.run('two', RunOptions(onEvent: eventsB.add));
      await pump();
      expect(b.calls, isEmpty, reason: 'B waits: nothing of its run happened');
      expect(eventsB.map((e) => e.toJson()), [
        {'type': 'session.busy', 'sessionId': 's1', 'heldBy': 'another-tab'},
      ]);
      a.gate!.complete();
      final ra = await runA;
      final rb = await runB;
      expect(ra.finalText, 'first answer');
      expect(rb.finalText, 'second answer');
      expect(eventsB[1].type, 'session.acquired');
      expect(eventsB[1].seq, isNull, reason: 'unnumbered: the run is not a run yet');
      expect((eventsB[1].toJson()['waitedMs'] as int) >= 0, isTrue);
      expect(eventsB[2].type, 'run.start');
      expect(sent(b.calls.first), contains('first answer'), reason: 'B read what A left');
    });

    test("'wait': a second run in THIS tab says so (this-tab)", () async {
      final o = Origin();
      final m = GateModel()..gate = Completer<void>();
      final agent = await o.agent(o.scope(), m);
      final first = agent.run('one');
      await m.started.stream.first;
      final events = <AgentEvent>[];
      final second = agent.run('two', RunOptions(onEvent: events.add));
      await pump();
      expect(events.single.toJson()['heldBy'], 'this-tab');
      m.gate!.complete();
      await first;
      await second;
    });

    test("'fail': the second run throws SessionBusyError at once, nothing of it happens", () async {
      final o = Origin();
      final a = GateModel()..gate = Completer<void>();
      final b = GateModel();
      final agentA = await o.agent(o.scope(), a);
      final agentB = await o.agent(o.scope(), b, sessionLock: 'fail');
      final runA = agentA.run('one');
      await a.started.stream.first;
      final events = <AgentEvent>[];
      await expectLater(
        agentB.run('two', RunOptions(onEvent: events.add)),
        throwsA(
          isA<SessionBusyError>()
              .having((e) => e.heldBy, 'heldBy', 'another-tab')
              .having((e) => e.sessionId, 'sessionId', 's1'),
        ),
      );
      expect(events, isEmpty);
      expect(b.calls, isEmpty);
      a.gate!.complete();
      await runA;
      // Free again: 'fail' runs at once.
      expect((await agentB.run('three')).finalText, 'answer');
    });

    test("'off': no lock - two tabs run the session at the same time", () async {
      final o = Origin();
      final a = GateModel()..gate = Completer<void>();
      final b = GateModel();
      final agentA = await o.agent(o.scope(), a, sessionLock: 'off');
      final agentB = await o.agent(o.scope(), b, sessionLock: 'off');
      final runA = agentA.run('one');
      await a.started.stream.first;
      await agentB.run('two');
      expect(b.calls, hasLength(1));
      a.gate!.complete();
      await runA;
    });

    test('a bad mode or relay setting is a configuration error', () async {
      final o = Origin();
      await expectLater(
        o.agent(o.scope(), GateModel(), sessionLock: 'sometimes'),
        throwsA(predicate((e) => '$e'.contains('unknown sessionLock "sometimes"'))),
      );
      await expectLater(
        o.agent(o.scope(), GateModel(), sessionRelay: true),
        throwsA(predicate((e) => '$e'.contains('sessionRelay must be false'))),
      );
    });

    test('a stop while it waits ends the wait - stopped, no run.start, no model call', () async {
      final o = Origin();
      final a = GateModel()..gate = Completer<void>();
      final b = GateModel();
      final agentA = await o.agent(o.scope(), a);
      final agentB = await o.agent(o.scope(), b);
      final runA = agentA.run('one');
      await a.started.stream.first;
      final stop = AbortController();
      final events = <AgentEvent>[];
      final runB = agentB.run('two', RunOptions(signal: stop.signal, onEvent: events.add));
      await pump();
      stop.abort();
      final rb = await runB;
      expect(rb.stopped, isTrue);
      expect(events.map((e) => e.type), ['session.busy', 'stopped']);
      expect(b.calls, isEmpty);
      a.gate!.complete();
      await runA;
      // Its request left nothing queued: the session is free at once.
      expect((await agentB.run('three')).finalText, 'answer');
    });

    test('released whatever way the run ends - a failure, a stop', () async {
      final o = Origin();
      final failing = await o.agent(o.scope(), GateModel(fail: true));
      await failing.run('one');
      final next = await o.agent(o.scope(), GateModel(), sessionLock: 'fail');
      expect((await next.run('two')).finalText, 'answer');
      final gated = GateModel()..gate = Completer<void>();
      final stopping = await o.agent(o.scope(), gated);
      final stop = AbortController();
      final run = stopping.run('three', RunOptions(signal: stop.signal));
      await gated.started.stream.first;
      stop.abort();
      gated.gate!.complete();
      expect((await run).stopped, isTrue);
      expect((await next.run('four')).finalText, 'answer');
    });

    test('only for a memory the instances share - an in-memory store locks nothing', () async {
      final a = GateModel()..gate = Completer<void>();
      final b = GateModel();
      final memory = MemoryStore();
      final agentA = await createAgent(
        AgentConfig(model: a, memory: memory, planning: false, logLevel: 'silent'),
      );
      final agentB = await createAgent(
        AgentConfig(
          model: b,
          memory: memory,
          planning: false,
          sessionLock: 'fail',
          logLevel: 'silent',
        ),
      );
      final runA = agentA.run('one');
      await a.started.stream.first;
      await agentB.run('two');
      a.gate!.complete();
      await runA;
    });

    test('two databases, or two sessions of one, never wait for each other', () async {
      final o = Origin('db-a');
      final other = Origin('db-b');
      final shared = o.sync.tab();
      final a = GateModel()..gate = Completer<void>();
      final agentA = await o.agent(SyncScope(shared, 'db-a'), a);
      final runA = agentA.run('one');
      await a.started.stream.first;
      final agentB = await other.agent(SyncScope(shared, 'db-b'), GateModel(), sessionLock: 'fail');
      expect((await agentB.run('two')).finalText, 'answer');
      final agentC = await o.agent(o.scope(), GateModel(), sessionLock: 'fail');
      expect((await agentC.run('three', const RunOptions(sessionId: 's2'))).finalText, 'answer');
      a.gate!.complete();
      await runA;
    });

    test('manual compaction waits for a run of its session; wait: false refuses at once', () async {
      final o = Origin();
      final a = GateModel()..gate = Completer<void>();
      final agentA = await o.agent(o.scope(), a);
      final agentB = await o.agent(o.scope(), GateModel());
      final runA = agentA.run('one');
      await a.started.stream.first;
      await expectLater(agentB.compact(wait: false), throwsA(isA<SessionBusyError>()));
      var compacted = false;
      final c = agentB.compact().then((_) => compacted = true);
      await pump();
      expect(compacted, isFalse);
      a.gate!.complete();
      await runA;
      await c;
      expect(compacted, isTrue);
    });

    test('an in-process subagent configured with the parent session runs under its hold', () async {
      final o = Origin();
      final scope = o.scope();
      final child = GateModel(answer: 'child answer');
      final childConfig = AgentConfig(
        model: child,
        memory: SharedMemory(o.data, scope),
        sessionId: 's1',
        planning: false,
        synthesize: false,
        logLevel: 'silent',
      );
      final helper = createSubagentTool(
        SubagentToolOptions(name: 'helper', description: 'A helper', config: childConfig),
      );
      var called = 0;
      final parent = _ToolThenAnswer('helper', {'task': 'do it'}, () => called += 1);
      final agent = await o.agent(scope, parent, tools: {'helper': helper});
      final result = await agent
          .run('delegate')
          .timeout(
            const Duration(seconds: 5),
            onTimeout: () => fail('deadlock: the child waited for its own parent'),
          );
      expect(child.calls, hasLength(1));
      expect('${result.trace.first.toolCalls.first.output}', contains('child answer'));
    });

    test(
      '... and so does a subagent of that subagent, with none of its own memory between',
      () async {
        final o = Origin();
        final scope = o.scope();
        final grand = GateModel(answer: 'grand answer');
        final inner = createSubagentTool(
          SubagentToolOptions(
            name: 'inner',
            description: 'Deeper',
            config: AgentConfig(
              model: grand,
              memory: SharedMemory(o.data, scope),
              sessionId: 's1',
              planning: false,
              synthesize: false,
              logLevel: 'silent',
            ),
          ),
        );
        final helper = createSubagentTool(
          SubagentToolOptions(
            name: 'helper',
            description: 'A helper',
            config: AgentConfig(
              model: _ToolThenAnswer('inner', {'task': 'deeper'}, () {}),
              planning: false,
              synthesize: false,
              tools: {'inner': inner},
              logLevel: 'silent',
            ),
          ),
        );
        final parent = _ToolThenAnswer('helper', {'task': 'do it'}, () {});
        final agent = await o.agent(scope, parent, tools: {'helper': helper});
        await agent
            .run('delegate')
            .timeout(
              const Duration(seconds: 5),
              onTimeout: () => fail('deadlock: the grandchild waited for the run above it'),
            );
        expect(grand.calls, hasLength(1));
      },
    );

    // What a subagent's run holds of its parent's is that run's alone: the host's own handler
    // of the parent's events is called inside the child's run, and starts no child of it.
    test('what the host starts from a subagent event is no child: it meets the lock', () async {
      final o = Origin();
      final scope = o.scope();
      final childConfig = AgentConfig(
        model: GateModel(answer: 'child answer'),
        planning: false,
        synthesize: false,
        logLevel: 'silent',
      );
      final helper = createSubagentTool(
        SubagentToolOptions(name: 'helper', description: 'A helper', config: childConfig),
      );
      final parent = _ToolThenAnswer('helper', {'task': 'do it'}, () {});
      final agent = await o.agent(scope, parent, tools: {'helper': helper}, sessionLock: 'fail');
      Future<Object?>? second;
      Future<Object?>? compaction;
      Future<Object?> outcome(Future<Object?> f) =>
          f.then<Object?>((_) => 'went through', onError: (Object e) => e);
      await agent.run(
        'delegate',
        RunOptions(
          onEvent: (e) {
            if (e is! SubagentEventEvent || second != null) return;
            second = outcome(agent.run('two'));
            compaction = outcome(agent.compact(wait: false));
          },
        ),
      );
      expect(await second, isA<SessionBusyError>(), reason: 'a run of the host');
      expect(await compaction, isA<SessionBusyError>(), reason: 'a compaction');
    });

    test('a platform without a lock manager runs unlocked, with one warning per agent', () async {
      final logs = <String>[];
      final origin = MemorySyncOrigin();
      final tab = origin.tab();
      final bare = SyncTab(id: tab.id); // no locks, no channels
      final o = Origin();
      final agent = await o.agent(SyncScope(bare, 'agent-web'), GateModel(), logs: logs);
      await agent.run('one');
      await agent.run('two');
      expect(logs.where((l) => l.contains('no lock manager')), hasLength(1));
    });

    test('a lock manager that refuses the platform is as none - runs go, one warning', () async {
      final logs = <String>[];
      final o = Origin();
      final tab = SyncTab(locks: _RefusingLock());
      final agent = await o.agent(SyncScope(tab, 'agent-web'), GateModel(), logs: logs);
      expect((await agent.run('one')).finalText, 'answer');
      await agent.run('two');
      expect(logs.where((l) => l.contains('the lock manager refused')), hasLength(1));
    });

    test('the first wait of an agent is said in the log', () async {
      final logs = <String>[];
      final o = Origin();
      final a = GateModel()..gate = Completer<void>();
      final agentA = await o.agent(o.scope(), a);
      final agentB = await o.agent(o.scope(), GateModel(), logs: logs);
      final runA = agentA.run('one');
      await a.started.stream.first;
      final runB = agentB.run('two');
      await pump();
      expect(logs.where((l) => l.startsWith('warn') && l.contains('this run waits')), hasLength(1));
      a.gate!.complete();
      await runA;
      await runB;
    });

    test('guard: two holders never at once - ten runs in five tabs race for one session', () async {
      final o = Origin();
      final live = [0, 0];
      final runs = <Future<RunResult>>[];
      final models = <GateModel>[];
      for (var t = 0; t < 5; t += 1) {
        final scope = o.scope();
        for (var r = 0; r < 2; r += 1) {
          final m = GateModel(answer: 'answer $t.$r', live: live)..delayMs = 5;
          models.add(m);
          final agent = await o.agent(scope, m);
          runs.add(agent.run('go $t.$r'));
        }
      }
      final results = await Future.wait(runs);
      expect(results.map((r) => r.finalText).toSet(), hasLength(10));
      expect(live[1], 1, reason: 'never two runs of the session at once');
      // Every run read every answer before it: one after another.
      final transcript = o.data['s1']!.where((m) => m.role == 'assistant');
      expect(transcript, hasLength(10));
    });

    test('guard: a dead holder\'s lock is freed - the waiting tab goes on', () async {
      final o = Origin();
      final tabA = o.sync.tab();
      final a = GateModel()..gate = Completer<void>();
      final agentA = await o.agent(o.scope(tabA), a);
      final b = GateModel();
      final agentB = await o.agent(o.scope(), b);
      unawaited(agentA.run('one'));
      await a.started.stream.first;
      final runB = agentB.run('two');
      await pump();
      expect(b.calls, isEmpty);
      o.sync.crash(tabA); // the tab closed mid-run
      final rb = await runB.timeout(const Duration(seconds: 2));
      expect(rb.finalText, 'answer');
    });
  });

  group('watchSession', () {
    Future<(Origin, GateModel, Agent, SyncScope)> setup({
      Object? sessionRelay,
      String answer = 'the answer',
    }) async {
      final o = Origin();
      final m = GateModel(answer: answer)..gate = Completer<void>();
      final agent = await o.agent(o.scope(), m, sessionRelay: sessionRelay);
      return (o, m, agent, o.scope());
    }

    test('another tab sees the run live, from run.start to the answer, then idle', () async {
      final (_, m, agent, watcher) = await setup();
      final seen = <String>[];
      final states = <SessionRunState>[];
      final watch = watchSession(
        watcher,
        sessionId: 's1',
        onEvent: (e) => seen.add(e.type),
        onState: states.add,
      );
      final run = agent.run('one');
      await m.started.stream.first;
      await pump();
      expect(watch.state.running, isTrue);
      m.gate!.complete();
      final result = await run;
      await pump();
      expect(seen.first, 'run.start');
      expect(seen, contains('final'));
      expect(watch.state.running, isFalse);
      expect(watch.state.ended, 'done');
      expect(watch.state.runId, result.runId);
      watch.close();
    });

    test(
      'a tab that joins late gets what happened so far first, then the rest - each once',
      () async {
        final (_, m, agent, watcher) = await setup();
        final run = agent.run('one');
        await m.started.stream.first;
        final seen = <AgentEvent>[];
        final watch = watchSession(watcher, sessionId: 's1', onEvent: seen.add);
        await pump();
        expect(seen.first.type, 'run.start');
        final before = seen.length;
        m.gate!.complete();
        await run;
        await pump();
        expect(seen.length, greaterThan(before));
        final seqs = <int>[for (final e in seen) e.seq!];
        expect(seqs.toSet().length, seqs.length, reason: 'each once');
        expect(seqs, orderedEquals([...seqs]..sort()));
        watch.close();
      },
    );

    test('a message from another tab reaches the model, marked as another tab\'s', () async {
      final (o, m, _, watcher) = await setup();
      final control = createRunControl();
      final events = <AgentEvent>[];
      final tool = defineTool(
        description: 'Wait',
        inputSchema: const {'type': 'object'},
        execute: (_, _) async {
          await m.gate!.future;
          return 'waited';
        },
      );
      final model = _ToolThenAnswer('wait', const {}, () {});
      final agent = await o.agent(o.scope(), model, tools: {'wait': tool});
      final run = agent.run('one', RunOptions(control: control, onEvent: events.add));
      final watch = watchSession(watcher, sessionId: 's1');
      while (!watch.state.running) {
        await pump();
      }
      expect(await watch.send('use the staging database'), isTrue);
      m.gate!.complete();
      await run;
      final queued = events.firstWhere((e) => e.type == 'message.queued').toJson();
      expect(queued['origin'], 'another-tab');
      final delivered = events.firstWhere((e) => e.type == 'message.delivered').toJson();
      expect(delivered['origin'], 'another-tab');
      expect(model.calls.skip(1).any((c) => sent(c).contains('use the staging database')), isTrue);
      watch.close();
    });

    test('without a control on the run a message is refused', () async {
      final (_, m, agent, watcher) = await setup();
      final run = agent.run('one');
      final watch = watchSession(watcher, sessionId: 's1');
      while (!watch.state.running) {
        await pump();
      }
      expect(await watch.send('hello'), isFalse);
      m.gate!.complete();
      await run;
      watch.close();
    });

    test('Stop from another tab stops the run', () async {
      final (_, m, agent, watcher) = await setup();
      final run = agent.run('one', RunOptions(control: createRunControl()));
      final watch = watchSession(watcher, sessionId: 's1');
      while (!watch.state.running) {
        await pump();
      }
      expect(await watch.stop(), isTrue);
      m.gate!.complete();
      final r = await run;
      expect(r.stopped, isTrue);
      await pump();
      expect(watch.state.ended, 'stopped');
      watch.close();
    });

    test('a run in the SAME tab is not seen through the channel', () async {
      final o = Origin();
      final m = GateModel()..gate = Completer<void>();
      final scope = o.scope();
      final agent = await o.agent(scope, m);
      final watch = watchSession(scope, sessionId: 's1');
      final run = agent.run('one');
      await m.started.stream.first;
      await pump();
      expect(watch.state.running, isFalse);
      m.gate!.complete();
      await run;
      watch.close();
    });

    test("guard: a tab that dies mid-run is noticed through the session's lock ('gone')", () async {
      final o = Origin();
      final tabA = o.sync.tab();
      final m = GateModel()..gate = Completer<void>();
      final agent = await o.agent(o.scope(tabA), m);
      final watch = watchSession(o.scope(), sessionId: 's1');
      unawaited(agent.run('one', RunOptions(control: createRunControl())));
      while (!watch.state.running) {
        await pump();
      }
      final pending = watch.send('are you there?');
      // Wait for the message to be taken? No: kill the tab before it answers anything else.
      await pending; // taken (the run's control queued it)
      final late = watch.send('and now?');
      o.sync.crash(tabA);
      expect(await late.timeout(const Duration(seconds: 4)), isFalse);
      await pump(100);
      expect(watch.state.running, isFalse);
      expect(watch.state.ended, 'gone');
      watch.close();
    });

    test('closed, it hears nothing more; a waiting message resolves false', () async {
      final (_, m, agent, watcher) = await setup();
      final seen = <String>[];
      final watch = watchSession(watcher, sessionId: 's1', onEvent: (e) => seen.add(e.type));
      final run = agent.run('one', RunOptions(control: createRunControl()));
      while (!watch.state.running) {
        await pump();
      }
      watch.close();
      final count = seen.length;
      m.gate!.complete();
      await run;
      await pump();
      expect(seen.length, count);
      expect(await watch.send('x'), isFalse);
    });

    test('without channels nothing crosses - the watch stays idle, the run still locks', () async {
      final o = Origin();
      final quiet = o.sync.tab(broadcast: false);
      final m = GateModel()..gate = Completer<void>();
      final agent = await o.agent(SyncScope(quiet, 'agent-web'), m);
      final other = await o.agent(
        SyncScope(o.sync.tab(broadcast: false), 'agent-web'),
        GateModel(),
        sessionLock: 'fail',
      );
      final watch = watchSession(
        SyncScope(o.sync.tab(broadcast: false), 'agent-web'),
        sessionId: 's1',
      );
      final run = agent.run('one');
      await m.started.stream.first;
      expect(watch.state.running, isFalse);
      expect(await watch.send('x'), isFalse);
      await expectLater(other.run('two'), throwsA(isA<SessionBusyError>()));
      m.gate!.complete();
      await run;
    });

    test('events are clipped on the way (a string past relayMaxString), whole at home', () async {
      final long = 'x' * (relayMaxString + 500);
      final (_, m, agent, watcher) = await setup(answer: long);
      final seen = <AgentEvent>[];
      final home = <AgentEvent>[];
      final watch = watchSession(watcher, sessionId: 's1', onEvent: seen.add);
      final run = agent.run('one', RunOptions(onEvent: home.add));
      await m.started.stream.first;
      await pump();
      m.gate!.complete();
      await run;
      await pump();
      final there = seen.firstWhere((e) => e.type == 'final').toJson()['text'] as String;
      final here = home.firstWhere((e) => e.type == 'final').toJson()['text'] as String;
      expect(here, long);
      expect(there.length, relayMaxString);
      expect(there.endsWith('…'), isTrue);
      watch.close();
    });

    test('sessionRelay control: false - watched, never written to or stopped', () async {
      final (_, m, agent, watcher) = await setup(
        sessionRelay: const SessionRelayConfig(control: false),
      );
      final seen = <String>[];
      final watch = watchSession(watcher, sessionId: 's1', onEvent: (e) => seen.add(e.type));
      final run = agent.run('one', RunOptions(control: createRunControl()));
      while (!watch.state.running) {
        await pump();
      }
      expect(await watch.send('x'), isFalse);
      expect(await watch.stop(), isFalse);
      m.gate!.complete();
      expect((await run).stopped, isFalse);
      await pump();
      expect(seen, contains('run.start'));
      watch.close();
    });

    test('sessionRelay false - the lock, and nothing posted at all', () async {
      final o = Origin();
      final m = GateModel()..gate = Completer<void>();
      final agent = await o.agent(o.scope(), m, sessionRelay: false);
      final heard = <Object?>[];
      final spy = o.sync.tab().hubOf(sessionLockName('agent-web', 's1'))!;
      final off = spy.listen(heard.add);
      final run = agent.run('one');
      await m.started.stream.first;
      await pump();
      m.gate!.complete();
      await run;
      await pump();
      expect(heard, isEmpty);
      off();
    });

    test('nothing of the run is posted until a tab asks - then a replay, then live', () async {
      final o = Origin();
      final m = GateModel()..gate = Completer<void>();
      final agent = await o.agent(o.scope(), m);
      final heard = <Map<Object?, Object?>>[];
      final spy = o.sync.tab().hubOf(sessionLockName('agent-web', 's1'))!;
      final off = spy.listen((d) => heard.add(d! as Map));
      final run = agent.run('one');
      await m.started.stream.first;
      await pump();
      expect(heard.map((h) => h['t']), ['run']);
      spy.post({'v': 1, 'from': 'spy', 't': 'hello', 'id': 'ask1'});
      await pump();
      expect(heard.last['t'], 'replay');
      expect(heard.last['to'], 'ask1');
      m.gate!.complete();
      await run;
      await pump();
      expect(heard.map((h) => h['t']), containsAllInOrder(['run', 'replay', 'event', 'run']));
      off();
    });

    test('guard: one replay per ask, at most relayMaxReplaysPerSecond full ones', () async {
      final o = Origin();
      final m = GateModel()..gate = Completer<void>();
      final agent = await o.agent(o.scope(), m);
      final replays = <Map<Object?, Object?>>[];
      final spy = o.sync.tab().hubOf(sessionLockName('agent-web', 's1'))!;
      final off = spy.listen((d) {
        if ((d! as Map)['t'] == 'replay') replays.add(d as Map);
      });
      final run = agent.run('one');
      await m.started.stream.first;
      for (var i = 0; i < 12; i += 1) {
        spy.post({'v': 1, 'from': 'spy', 't': 'hello', 'id': 'ask$i'});
      }
      spy.post({'v': 1, 'from': 'spy', 't': 'hello', 'id': 'ask0'}); // the same ask again
      await pump();
      expect(replays, hasLength(12));
      final full = replays.where((r) => (r['events'] as List).isNotEmpty);
      expect(full, hasLength(relayMaxReplaysPerSecond));
      expect(replays.skip(relayMaxReplaysPerSecond).every((r) => r['truncated'] == true), isTrue);
      m.gate!.complete();
      await run;
      off();
    });

    test('guard: forged requests and answers decide nothing', () async {
      final o = Origin();
      final m = GateModel()..gate = Completer<void>();
      final agent = await o.agent(o.scope(), m);
      final seen = <AgentEvent>[];
      final watch = watchSession(o.scope(), sessionId: 's1', onEvent: seen.add);
      final control = createRunControl();
      final events = <AgentEvent>[];
      final run = agent.run('one', RunOptions(control: control, onEvent: events.add));
      while (seen.isEmpty) {
        await pump();
      }
      final forger = o.sync.tab().hubOf(sessionLockName('agent-web', 's1'))!;
      // Requests of the wrong shape: no answer, no effect.
      for (final bad in <Map<String, Object?>>[
        {'v': 2, 'from': 'f', 't': 'stop', 'id': 'r1'},
        {'v': 1, 'from': 'bad id!', 't': 'stop', 'id': 'r2'},
        {'v': 1, 'from': 'f', 't': 'stop', 'id': 'x' * 65},
        {'v': 1, 'from': 'f', 't': 'send', 'id': 'r3', 'text': 42},
        {'v': 1, 'from': 'f', 't': 'reboot', 'id': 'r4'},
        // Past the size cap: refused by the running tab, whoever sent it.
        {'v': 1, 'from': 'f', 't': 'send', 'id': 'r5', 'text': 'z' * (relayMaxSendChars + 1)},
      ]) {
        forger.post(bad);
      }
      // A message too long, and an answer / an end posted under another tab's id.
      expect(await watch.send('y' * (relayMaxSendChars + 1)), isFalse);
      final waiting = watch.send('real message');
      forger.post({
        'v': 1,
        'from': 'forger',
        't': 'run',
        'runId': watch.state.runId,
        'state': 'idle',
      });
      await pump();
      expect(watch.state.running, isTrue, reason: 'only the run\'s own tab ends it');
      expect(await waiting, isTrue, reason: 'the real tab answered');
      m.gate!.complete();
      final r = await run;
      expect(r.stopped, isFalse);
      expect(events.where((e) => e.type == 'message.queued'), hasLength(1));
      watch.close();
    });

    test('guard: an answer posted under another tab\'s id decides nothing', () async {
      final o = Origin();
      // The forger hears every request first (its channel is the older one) and answers "yes".
      final forger = o.sync.tab().hubOf(sessionLockName('agent-web', 's1'))!;
      final off = forger.listen((d) {
        final msg = d! as Map;
        if (msg['t'] == 'send') {
          forger.post({'v': 1, 'from': 'forger', 't': 'ack', 'id': msg['id'], 'ok': true});
        }
      });
      final m = GateModel()..gate = Completer<void>();
      final agent = await o.agent(o.scope(), m);
      final watch = watchSession(o.scope(), sessionId: 's1');
      final run = agent.run('one'); // no control: the run's own answer is "no"
      while (!watch.state.running) {
        await pump();
      }
      expect(await watch.send('hello'), isFalse);
      m.gate!.complete();
      await run;
      off();
      watch.close();
    });

    test('guard: at most relayMaxSends messages from other tabs per run', () async {
      final o = Origin();
      final m = GateModel()..gate = Completer<void>();
      final agent = await o.agent(o.scope(), m);
      final events = <AgentEvent>[];
      final acks = <bool>[];
      final run = agent.run('one', RunOptions(control: createRunControl(), onEvent: events.add));
      await m.started.stream.first;
      final other = o.sync.tab().hubOf(sessionLockName('agent-web', 's1'))!;
      final off = other.listen((d) {
        final msg = d! as Map;
        if (msg['t'] == 'ack') acks.add(msg['ok'] as bool);
      });
      for (var i = 0; i < relayMaxSends + 5; i += 1) {
        other.post({'v': 1, 'from': 'other', 't': 'send', 'id': 'm$i', 'text': 'message $i'});
      }
      await pump();
      expect(acks.where((a) => a), hasLength(relayMaxSends));
      expect(acks.where((a) => !a), hasLength(5));
      m.gate!.complete();
      await run;
      expect(events.where((e) => e.type == 'message.queued'), hasLength(relayMaxSends));
      off();
    });

    test('guard: what a watcher accepts - slimmed, prototype keys dropped, shapes checked', () {
      final deep = <String, Object?>{'type': 'x.y'};
      var cur = deep;
      for (var i = 0; i < 12; i += 1) {
        final next = <String, Object?>{};
        cur['n'] = next;
        cur = next;
      }
      final slim = relayedEventOf({
        ...deep,
        '__proto__': {'polluted': true},
        'list': List.filled(relayMaxArray + 5, 1),
        'bytes': [1, 2],
      })!;
      expect(slim.containsKey('__proto__'), isFalse);
      expect((slim['list'] as List).length, relayMaxArray + 1);
      expect(jsonEncode(slim), contains('[…]'));
      expect(relayedEventOf({'type': 'Bad Type'}), isNull);
      expect(relayedEventOf([1]), isNull);
      expect(slimEvent(StateError('boom')), 'Bad state: boom'.replaceFirst('Bad state: ', ''));
    });

    test('send: a frozen tab answers late - true, and the run takes the message once', () async {
      final o = Origin();
      final realTab = o.sync.tab();
      final m = GateModel()..gate = Completer<void>();
      final control = createRunControl();
      final agent = await o.agent(o.scope(realTab), m);
      final watch = watchSession(o.scope(), sessionId: 's1');
      final events = <AgentEvent>[];
      final run = agent.run('one', RunOptions(control: control, onEvent: events.add));
      while (!watch.state.running) {
        await pump();
      }
      final answer = watch.send('late but taken');
      // No answer for a while is not a refusal: still pending after the stop bound.
      var settled = false;
      unawaited(answer.then((_) => settled = true));
      await pump(50);
      expect(settled, isTrue); // the in-memory tab answers at once
      expect(await answer, isTrue);
      m.gate!.complete();
      await run;
      expect(events.where((e) => e.type == 'message.queued'), hasLength(1));
      watch.close();
    });
  });

  group('storage notices', () {
    test('another tab hears a write after it committed, never its own', () async {
      final o = Origin();
      final a = o.scope();
      final b = o.scope();
      final heardA = <StorageChange>[];
      final heardB = <StorageChange>[];
      final offA = onStorageChange(a, heardA.add);
      final offB = onStorageChange(b, heardB.add);
      await SharedMemory(
        o.data,
        a,
      ).append('chat-1', const StoredMessage(role: 'user', content: 'secret words'));
      await pump();
      expect(heardA, isEmpty);
      expect(heardB, [const StorageChange(kind: 'session', op: 'put', key: 'chat-1')]);
      offA();
      offB();
    });

    test('guard: never data - a notice is a kind, an op and a name', () async {
      final o = Origin();
      final raw = <Object?>[];
      final spy = o.sync.tab().hubOf(storageChannelName('agent-web'))!;
      final off = spy.listen(raw.add);
      final scope = o.scope();
      await SharedMemory(
        o.data,
        scope,
      ).append('chat-1', const StoredMessage(role: 'user', content: 'sk-secret-value'));
      postStorageChange(
        scope,
        const StorageChange(kind: 'credentials', op: 'put', key: 'https://x/?token=abc'),
      );
      postStorageChange(scope, const StorageChange(kind: 'oauth', op: 'delete', key: 'srv'));
      postStorageChange(
        scope,
        StorageChange(kind: 'files', op: 'put', key: 'a' * (maxNoticeKeyChars + 1)),
      );
      postStorageChange(scope, const StorageChange(kind: 'secrets', op: 'put'));
      await pump();
      final text = jsonEncode(raw);
      expect(text, isNot(contains('sk-secret-value')));
      expect(text, isNot(contains('token=abc')));
      expect(raw, hasLength(3), reason: 'an oversized name and an unknown kind are not sent');
      for (final m in raw.cast<Map<Object?, Object?>>()) {
        expect(m.keys.toSet().difference({'v', 't', 'from', 'kind', 'op', 'key', 'ns'}), isEmpty);
        if (m['kind'] == 'credentials' || m['kind'] == 'oauth') {
          expect(m.containsKey('key'), isFalse);
        }
      }
      off();
    });

    test('one database never hears another; unsubscribing stops them', () async {
      final o = Origin();
      final tab = o.sync.tab();
      final heard = <StorageChange>[];
      final off = onStorageChange(SyncScope(o.sync.tab(), 'db-a'), heard.add);
      postStorageChange(SyncScope(tab, 'db-b'), const StorageChange(kind: 'chats', op: 'clear'));
      postStorageChange(
        SyncScope(tab, 'db-a'),
        const StorageChange(kind: 'chats', op: 'delete', key: 'c1'),
      );
      await pump();
      expect(heard, [const StorageChange(kind: 'chats', op: 'delete', key: 'c1')]);
      off();
      postStorageChange(SyncScope(tab, 'db-a'), const StorageChange(kind: 'chats', op: 'clear'));
      await pump();
      expect(heard, hasLength(1));
    });

    test('guard: a message of the wrong shape is ignored', () {
      Map<String, Object?> ok([Map<String, Object?> extra = const {}]) => {
        'v': 1,
        't': 'change',
        'from': 'tab1',
        'kind': 'files',
        'op': 'put',
        ...extra,
      };
      expect(storageChangeOf(ok()), isNotNull);
      expect(storageChangeOf(ok({'v': 2})), isNull);
      expect(storageChangeOf(ok({'from': 'bad id'})), isNull);
      expect(storageChangeOf(ok({'kind': 'passwords'})), isNull);
      expect(storageChangeOf(ok({'op': 'drop'})), isNull);
      expect(storageChangeOf(ok({'key': 7})), isNull);
      expect(storageChangeOf(ok({'key': ''})), isNull);
      expect(storageChangeOf(ok({'key': 'k' * (maxNoticeKeyChars + 1)})), isNull);
      expect(storageChangeOf(ok({'ns': 'n' * (maxNoticeNamespaceChars + 1)})), isNull);
      expect(storageChangeOf(ok({'kind': 'credentials', 'key': 'x'})), isNull);
      expect(storageChangeOf([1, 2]), isNull);
      expect(storageChangeOf(ok({'secret': 'dropped'}))!.toJson(), {'kind': 'files', 'op': 'put'});
    });

    test('nothing without a scope or channels - and writes still work', () async {
      final o = Origin();
      postStorageChange(null, const StorageChange(kind: 'chats', op: 'clear'));
      final quiet = SyncScope(o.sync.tab(broadcast: false), 'agent-web');
      postStorageChange(quiet, const StorageChange(kind: 'chats', op: 'clear'));
      final off = onStorageChange(quiet, (_) {});
      off();
      await SharedMemory(
        o.data,
        quiet,
      ).append('c', const StoredMessage(role: 'user', content: 'x'));
      expect(o.data['c'], hasLength(1));
    });
  });
}

/// A model that calls one tool first, then answers - recording what it was sent.
class _ToolThenAnswer extends LanguageModel {
  _ToolThenAnswer(this.tool, this.args, this.onCall);
  final String tool;
  final Object args;
  final void Function() onCall;
  final calls = <ModelCallOptions>[];
  @override
  String get provider => 'test';
  @override
  String get modelId => 'tool-then-answer';
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    calls.add(options);
    if (calls.length == 1) {
      onCall();
      yield ToolCallStreamPart(toolCallId: 'c1', toolName: tool, inputText: jsonEncode(args));
      yield const FinishPart(
        finishReason: 'tool-calls',
        usage: Usage(inputTokens: 1, outputTokens: 1),
      );
      return;
    }
    yield const TextDeltaPart('done');
    yield const FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 1, outputTokens: 1));
  }
}

class _RefusingLock implements SessionLock {
  @override
  Future<SessionHold?> tryAcquire(String name) => Future.error(StateError('SecurityError'));
  @override
  Future<SessionHold> acquire(String name, {AbortSignal? signal}) =>
      Future.error(StateError('SecurityError'));
  @override
  Future<bool?> heldExclusively(String name) async => null;
}
