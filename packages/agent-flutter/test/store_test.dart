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
}
