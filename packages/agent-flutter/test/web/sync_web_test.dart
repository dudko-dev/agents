// The web platform of `sessionLock` / `watchSession` / the notices in a real browser
// (`flutter test --platform chrome test/web`): the page's Web Locks and BroadcastChannel. Two
// "tabs" here are two `SyncTab`s of one page - the browser delivers a BroadcastChannel message to
// every OTHER channel object of the name and queues a second request for a held lock, as it does
// across tabs. A tab that closes is the browser's own business (the React package's e2e).

@TestOn('browser')
library;

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/src/sync/sync_web.dart';
import 'package:flutter_test/flutter_test.dart';

class GateModel extends LanguageModel {
  GateModel({this.answer = 'answer'});
  final String answer;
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
    final g = gate;
    if (g != null) await g.future;
    yield TextDeltaPart(answer);
    yield const FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 1, outputTokens: 1));
  }
}

Future<void> pump([int ms = 30]) => Future<void>.delayed(Duration(milliseconds: ms));

class SharedMemory implements ContextStore, SharedStore {
  SharedMemory(this.data, this.sync);
  final Map<String, List<StoredMessage>> data;
  @override
  final SyncScope? sync;
  @override
  Future<List<StoredMessage>> load(String sessionId) async => List.of(data[sessionId] ?? const []);
  @override
  Future<void> append(String sessionId, StoredMessage message) async =>
      (data[sessionId] ??= []).add(message);
  @override
  Future<void> replace(String sessionId, List<StoredMessage> messages) async =>
      data[sessionId] = List.of(messages);
  @override
  Future<void> clear(String sessionId) async => data.remove(sessionId);
}

void main() {
  var n = 0;
  String db() => 'sync-web-${DateTime.now().microsecondsSinceEpoch}-${n++}';

  test('the page has Web Locks and BroadcastChannel', () {
    final tab = webSyncTab();
    expect(tab.locks, isA<WebSessionLock>());
    expect(tab.canBroadcast, isTrue);
  });

  test('guard: two holders never at once - a held lock is not given, then it is', () async {
    final name = db();
    final a = WebSessionLock();
    final b = WebSessionLock();
    final first = await a.tryAcquire(name);
    expect(first, isNotNull);
    expect(await b.tryAcquire(name), isNull);
    expect(await b.heldExclusively(name), isTrue);
    var got = false;
    final waiting = b.acquire(name).then((h) {
      got = true;
      return h;
    });
    await pump();
    expect(got, isFalse);
    await first!.release();
    final second = await waiting;
    expect(got, isTrue);
    await second.release();
    expect(await a.heldExclusively(name), isFalse);
  });

  test('a stop while it waits ends the wait (AbortError), the lock untouched', () async {
    final name = db();
    final locks = WebSessionLock();
    final first = (await locks.tryAcquire(name))!;
    final stop = AbortController();
    final waiting = locks.acquire(name, signal: stop.signal);
    await pump();
    stop.abort();
    await expectLater(waiting, throwsA(isA<AbortError>()));
    expect(await locks.heldExclusively(name), isTrue);
    await first.release();
  });

  test("an agent's run waits for another tab's, which is watched live and stopped", () async {
    final name = db();
    final data = <String, List<StoredMessage>>{};
    Future<Agent> agentOn(SyncTab tab, LanguageModel m) => createAgent(
      AgentConfig(
        model: m,
        memory: SharedMemory(data, SyncScope(tab, name)),
        sessionId: 's1',
        planning: false,
        synthesize: false,
        logLevel: 'silent',
      ),
    );
    final a = GateModel(answer: 'first')..gate = Completer<void>();
    final agentA = await agentOn(webSyncTab(), a);
    final seen = <String>[];
    // How each run of the session ended, in order: the watch follows the session, so the waiting
    // run's end is told too, and may be there before this test looks.
    final ended = <String>[];
    final watch = watchSession(
      SyncScope(webSyncTab(), name),
      sessionId: 's1',
      onEvent: (e) => seen.add(e.type),
      onState: (s) {
        if (!s.running && s.ended != null) ended.add(s.ended!);
      },
    );
    final runA = agentA.run('one', RunOptions(control: createRunControl()));
    await a.started.stream.first;
    final b = GateModel(answer: 'second');
    final agentB = await agentOn(webSyncTab(), b);
    final events = <AgentEvent>[];
    final runB = agentB.run('two', RunOptions(onEvent: events.add));
    while (seen.isEmpty) {
      await pump();
    }
    expect(seen.first, 'run.start');
    expect(events.firstWhere((e) => e.type == 'session.busy').toJson()['heldBy'], 'another-tab');
    expect(b.calls, isEmpty);
    expect(await watch.send('hello from the other tab'), isTrue);
    expect(await watch.stop(), isTrue);
    a.gate!.complete();
    expect((await runA).stopped, isTrue);
    expect((await runB).finalText, 'second');
    while (ended.isEmpty) {
      await pump();
    }
    expect(ended.first, 'stopped');
    watch.close();
  });

  test('notices cross between tabs, never to the tab that posted them', () async {
    final name = db();
    final a = SyncScope(webSyncTab(), name);
    final b = SyncScope(webSyncTab(), name);
    final heardA = <StorageChange>[];
    final heardB = <StorageChange>[];
    final offA = onStorageChange(a, heardA.add);
    final offB = onStorageChange(b, heardB.add);
    postStorageChange(
      a,
      const StorageChange(kind: 'files', op: 'put', key: '/a.md', namespace: 'ws'),
    );
    postStorageChange(a, const StorageChange(kind: 'credentials', op: 'put', key: 'https://x?k=1'));
    while (heardB.length < 2) {
      await pump();
    }
    expect(heardB, [
      const StorageChange(kind: 'files', op: 'put', key: '/a.md', namespace: 'ws'),
      const StorageChange(kind: 'credentials', op: 'put'),
    ]);
    expect(heardA, isEmpty);
    offA();
    offB();
  });
}
