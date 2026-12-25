// Saved chats and the agent's memory on the device (sembast; here its in-memory factory, the same
// code as the io and web ones).

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

void main() {
  late Database db;
  setUp(() async => db = await databaseFactoryMemory.openDatabase(newChatId()));
  tearDown(() => db.close());

  Json user(String text) => {'id': 'msg-0', 'role': 'user', 'content': text, 'pending': false};
  Json answer(String text, {bool pending = false}) => {
    'id': 'msg-1',
    'role': 'assistant',
    'content': text,
    'pending': pending,
  };

  RunSnapshot run(String id, String status, {int startedAt = 1, String session = 's'}) =>
      RunSnapshot(
        runId: id,
        startedAt: startedAt,
        status: status,
        goal: 'g',
        sessionId: session,
        plan: const Plan(
          thought: 't',
          steps: [PlanStep(id: 's1', description: 'One')],
        ),
        remaining: status == 'complete' ? const [] : const [PlanStep(id: 's1', description: 'One')],
        trace: const [],
        done: const [],
        findings: const [],
        usage: const Usage(inputTokens: 1),
        iterations: 0,
        revisions: 0,
        toolCalls: 0,
        applied: 0,
        attempt: 1,
      );

  test('run checkpoints: the latest per run, the interrupted ones newest first', () async {
    final runs = SembastRunStore(db);
    final p = runs.persistence;
    await p.onRunStart!(run('a', 'executing', startedAt: 1));
    await p.onRunComplete!(run('a', 'cancelled', startedAt: 1));
    await p.onRunStart!(run('b', 'executing', startedAt: 2, session: 'other'));
    await p.onRunComplete!(run('c', 'complete', startedAt: 3));
    expect((await p.loadRun!('a'))!.status, 'cancelled');
    expect((await p.loadRun!('a'))!.usage.inputTokens, 1);
    expect(await p.loadRun!('none'), isNull);
    expect((await runs.interrupted()).map((s) => s.runId), ['b', 'a']);
    expect((await runs.interrupted(sessionId: 's')).map((s) => s.runId), ['a']);
    await runs.delete('a');
    expect((await runs.interrupted()).map((s) => s.runId), ['b']);
    // A record it cannot read is not a snapshot (and not a crash).
    await stringMapStoreFactory.store('runs').record('bad').put(db, {'runId': 'bad'});
    expect(await runs.load('bad'), isNull);
    expect((await runs.interrupted()).map((s) => s.runId), ['b']);
  });

  test('a chat is saved, listed newest first, read back and deleted', () async {
    final store = ChatStore(db);
    var t = 1000;
    await store.save('a', [user('First question'), answer('One')], now: () => t);
    t = 2000;
    await store.save('b', [user('Second'), answer('Two')], now: () => t);
    final listed = await store.list();
    expect(listed.map((c) => c.id), ['b', 'a']);
    expect(listed.last.title, 'First question');
    final a = await store.get('a');
    expect(a!.messages.last['content'], 'One');
    await store.delete('a');
    expect((await store.list()).map((c) => c.id), ['b']);
  });

  test("newChatId is a lower-case UUID (agent-web-ui's), unique", () {
    final uuid = RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$');
    final ids = <String>{};
    for (var i = 0; i < 2000; i++) {
      final id = newChatId();
      expect(uuid.hasMatch(id), isTrue, reason: id);
      ids.add(id);
    }
    expect(ids.length, 2000);
    // Every hex digit but the version's takes more than one value: the bits come from the source.
    for (var at = 0; at < 36; at++) {
      if ([8, 13, 14, 18, 23].contains(at)) continue;
      expect(ids.map((id) => id[at]).toSet().length, greaterThan(1), reason: 'position $at');
    }
  });

  test(
    "the list is ordered by the records' own times, never by their ids (both id shapes)",
    () async {
      final store = ChatStore(db);
      // A chat saved by an earlier version keeps its `chat-<time>-<random>` id beside the UUIDs.
      const legacy = 'chat-mgx3k2a1-0a1b2c3d4e5f';
      const older = '00000000-0000-4000-8000-000000000000';
      const newer = 'ffffffff-ffff-4fff-bfff-ffffffffffff';
      const first = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
      await store.save(legacy, [user('legacy')], now: () => 50);
      await store.save(older, [user('older')], now: () => 10);
      await store.save(older, [user('older'), answer('x')], now: () => 30);
      await store.save(newer, [user('newer')], now: () => 30);
      await store.save(first, [user('first')], now: () => 20);
      expect((await store.list()).map((c) => c.id), [legacy, newer, older, first]);
      expect((await store.watch().first).map((c) => c.id), [legacy, newer, older, first]);
      expect((await store.get(legacy))!.title, 'legacy');
    },
  );

  test('a save keeps the creation time, takes the new title and usage', () async {
    final store = ChatStore(db);
    await store.save('a', [user('Old')], now: () => 1);
    final again = await store.save(
      'a',
      [user('New words'), answer('x')],
      totalUsage: {'inputTokens': 1, 'outputTokens': 2, 'totalTokens': 3},
      source: 'https://gw.example',
      now: () => 5,
    );
    expect(again.createdAt, 1);
    expect(again.updatedAt, 5);
    expect(again.title, 'New words');
    expect((await store.get('a'))!.totalUsage!['totalTokens'], 3);
    expect((await store.get('a'))!.source, 'https://gw.example');
  });

  test('a saved chat loads into a controller: pending turns finished, ids do not collide', () {
    var state = createInitialAgentState();
    state = agentStateReducer(state, LoadAction([user('Q'), answer('half', pending: true)]));
    final view = AgentUiState(state);
    expect(view.messages.last.pending, isFalse);
    expect(view.seq, 2);
  });

  test('chatTitle: one line, at most 60 characters, a fallback', () {
    expect(chatTitle([user('  a\n b  ')]), 'a b');
    expect(chatTitle([user('x' * 80)]).length, 60);
    expect(chatTitle(const []), 'New chat');
    // Pasted terminal or PDF text leaves no control character in a title.
    expect(
      chatTitle([user('\u001b[31mERROR\u001b[0m in the\u0002 build')]),
      '[31mERROR[0m in the build',
    );
  });

  test('the memory store keeps a session transcript per session', () async {
    final memory = SembastContextStore(db);
    await memory.append('s1', const StoredMessage(role: 'user', content: 'hi'));
    await memory.append('s1', const StoredMessage(role: 'assistant', content: 'hello'));
    await memory.append('s2', const StoredMessage(role: 'user', content: 'other'));
    expect((await memory.load('s1')).map((m) => m.content), ['hi', 'hello']);
    await memory.replace('s1', const [StoredMessage(role: 'system', content: 'summary')]);
    expect((await memory.load('s1')).single.role, 'system');
    await memory.clear('s1');
    expect(await memory.load('s1'), isEmpty);
    expect((await memory.load('s2')).single.content, 'other');
  });

  test('the agent continues from the device memory (the core reads it)', () async {
    final memory = SembastContextStore(db);
    await memory.append('s', const StoredMessage(role: 'user', content: 'My name is Ada.'));
    final store = ChatStore(db);
    await store.save('s', [user('My name is Ada.')]);
    // Both live in one database, apart.
    expect(await memory.load('s'), hasLength(1));
    expect(await store.get('s'), isNotNull);
  });

  test(
    'the workspace on the device: files by namespace, a record that is not a file skipped',
    () async {
      final a = VirtualFileSystem(store: SembastVfsStore(db), namespace: 'a');
      final b = VirtualFileSystem(store: SembastVfsStore(db), namespace: 'b');
      await a.write('/docs/x.md', '# X');
      await a.writeDataUrl('/p.png', 'data:image/png;base64,iVBORw0KGgo=');
      await b.write('/y.txt', 'y');
      expect([for (final f in await a.list()) f.path], ['/docs/x.md', '/p.png']);
      expect([for (final f in await b.list()) f.path], ['/y.txt']);
      expect((await a.read('/p.png'))!.encoding, 'base64');
      // Reopened over the same database, the files are there.
      final again = VirtualFileSystem(store: SembastVfsStore(db), namespace: 'a');
      expect((await again.read('/docs/x.md'))!.content, '# X');
      await stringMapStoreFactory.store('files').record('a:/bad').put(db, {'path': 1});
      expect([for (final f in await again.list()) f.path], ['/docs/x.md', '/p.png']);
      expect(await again.delete('/docs/x.md'), isTrue);
      expect(await again.read('/docs/x.md'), isNull);
    },
  );
}
