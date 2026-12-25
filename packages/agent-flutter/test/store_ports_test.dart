// The device's stores on the storage ports (`PortChatStore`, `PortContextStore`,
// `PortSkillStore`, `PortRunStore`, `PortVfsStore`): the same behaviour the sembast stores had
// (`store_test.dart`), over the REAL SQLite backend of the contract (`dudko_agent_store_sqlite`),
// and what the contract adds - a chat saved with `messages.saveChat` and the base of its last
// read or save, only the messages that changed written, two windows on one database merged.

import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_store_sqlite/dudko_agent_store_sqlite.dart' show SqliteStorage;
import 'package:flutter_test/flutter_test.dart';

import 'helpers/sqlite_backend.dart';

Json user(String id, String text, {int? at}) => {
  'id': id,
  'role': 'user',
  'content': text,
  'pending': false,
  'startedAt': ?at,
};

Json answer(String id, String text, {bool pending = false, int? at}) => {
  'id': id,
  'role': 'assistant',
  'content': text,
  'pending': pending,
  'startedAt': ?at,
};

RunSnapshot run(String id, String status, {int startedAt = 1, String session = 's'}) => RunSnapshot(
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

List<String> ids(ChatRecord r) => [for (final m in r.messages) m['id'] as String];

void main() {
  late SqliteBackend backend;
  setUp(() => backend = SqliteBackend.open());
  tearDown(() => backend.dispose());

  group('PortChatStore', () {
    test('a chat is saved, listed newest first, read back and deleted', () async {
      final store = PortChatStore(backend);
      await store.save('a', [
        user('msg-0', 'First question'),
        answer('msg-1', 'One'),
      ], now: () => 1000);
      await store.save('b', [user('msg-0', 'Second'), answer('msg-1', 'Two')], now: () => 2000);
      final listed = await store.list();
      expect(listed.map((c) => c.id), ['b', 'a']);
      expect(listed.last.title, 'First question');
      expect(listed.first.updatedAt, 2000);
      final a = await store.get('a');
      expect(a!.messages.last['content'], 'One');
      expect(a.loaded, isTrue);
      expect(await store.get('none'), isNull);
      await store.delete('a');
      expect((await store.list()).map((c) => c.id), ['b']);
      expect(await store.get('a'), isNull);
      // A chat that is not there is not an error to rename or delete.
      await store.delete('a');
      await store.rename('a', 'x');
    });

    test("a message another writer stored without its id is read with its row's", () async {
      final store = PortChatStore(backend);
      await store.save('a', [user('msg-0', 'Q')], now: () => 1);
      await backend.call('messages.put', {
        'chatId': 'a',
        'msgId': 'msg-7',
        'ord': 7,
        'json': {'role': 'assistant', 'content': 'written by another'},
        'contentAt': 2,
      });
      final read = await store.get('a');
      expect(ids(read!), ['msg-0', 'msg-7']);
      expect(read.messages.last['content'], 'written by another');
    });

    test('a listing is headers: no message of any chat is read', () async {
      final store = PortChatStore(backend);
      await store.save('a', [user('msg-0', 'Hello'), answer('msg-1', 'Hi')], now: () => 5);
      backend.log.clear();
      final listed = await store.list();
      expect(listed.single.loaded, isFalse);
      expect(listed.single.messages, isEmpty);
      expect(listed.single.title, 'Hello');
      expect(backend.calls, ['chats.list'], reason: 'headers only');
    });

    test("the list is ordered by the chats' own times, never by their ids", () async {
      final store = PortChatStore(backend);
      // A chat saved by an earlier version keeps its `chat-<time>-<random>` id beside the UUIDs.
      const legacy = 'chat-mgx3k2a1-0a1b2c3d4e5f';
      const older = '00000000-0000-4000-8000-000000000000';
      const newer = 'ffffffff-ffff-4fff-bfff-ffffffffffff';
      const first = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
      await store.save(legacy, [user('msg-0', 'legacy')], now: () => 50);
      await store.save(older, [user('msg-0', 'older')], now: () => 10);
      await store.save(older, [user('msg-0', 'older'), answer('msg-1', 'x')], now: () => 30);
      await store.save(newer, [user('msg-0', 'newer')], now: () => 30);
      await store.save(first, [user('msg-0', 'first')], now: () => 20);
      // Equal times: the more recently created first (`older` was created at 10, `newer` at 30).
      expect((await store.list()).map((c) => c.id), [legacy, newer, older, first]);
      expect((await store.watch().first).map((c) => c.id), [legacy, newer, older, first]);
      expect((await store.get(legacy))!.title, 'legacy');
    });

    test('a save keeps the creation time and the source, takes the new title and usage', () async {
      final store = PortChatStore(backend);
      await store.save('a', [user('msg-0', 'Old')], source: 'https://gw.example', now: () => 1);
      final again = await store.save(
        'a',
        [user('msg-0', 'New words'), answer('msg-1', 'x')],
        totalUsage: {'inputTokens': 1, 'outputTokens': 2, 'totalTokens': 3},
        now: () => 5,
      );
      expect(again.createdAt, 1);
      expect(again.updatedAt, 5);
      expect(again.title, 'New words');
      expect(again.merged, isFalse);
      final read = await store.get('a');
      expect(read!.totalUsage!['totalTokens'], 3);
      expect(read.source, 'https://gw.example', reason: 'not named again: kept');
    });

    test(
      "a save sends the base of the last answer: the header's changeSeq, and what it knew",
      () async {
        final store = PortChatStore(backend);
        final first = await store.save('a', [user('msg-0', 'Q')], now: () => 10);
        var args = backend.argsOf('messages.saveChat');
        expect((args.single['base'] as Map)['changeSeq'], 0, reason: 'nothing read yet');
        expect((args.single['base'] as Map)['known'], <int>[]);
        final header = await backend.call('chats.get', {'id': 'a'}) as Map;
        final second = await store.save('a', [
          user('msg-0', 'Q'),
          answer('msg-1', 'A'),
        ], now: () => 20);
        args = backend.argsOf('messages.saveChat');
        final base = args.last['base'] as Map;
        expect(base['changeSeq'], header['changeSeq'], reason: "the answer of the last save's");
        expect(base['known'], [
          0,
        ], reason: 'the first message was saved as it is; the second is new');
        expect(second.merged, isFalse);
        expect(first.merged, isFalse);
        // A chat read is a base too: what it read is known.
        final window = SqliteBackend.open(dir: backend.dir);
        addTearDown(window.close);
        final other = PortChatStore(window);
        final read = (await backend.call('chats.get', {'id': 'a'}) as Map)['changeSeq'];
        await other.get('a');
        await other.save('a', [user('msg-0', 'Q'), answer('msg-1', 'A'), user('msg-2', 'More')]);
        final theirs = window.argsOf('messages.saveChat').single['base'] as Map;
        expect(theirs['changeSeq'], read);
        expect(theirs['known'], [0, 1]);
      },
    );

    test('only the messages that changed are written', () async {
      final store = PortChatStore(backend);
      await store.save('a', [
        user('msg-0', 'Q'),
        answer('msg-1', 'half', pending: true),
      ], now: () => 10);
      final before = {for (final r in await backend.messageRows('a')) r['msgId']: r['changeSeq']};
      backend.advance(5);
      await store.save('a', [
        user('msg-0', 'Q'),
        answer('msg-1', 'half and more'),
        user('msg-2', 'Next'),
      ], now: () => 20);
      final after = {for (final r in await backend.messageRows('a')) r['msgId']: r['changeSeq']};
      expect(after['msg-0'], before['msg-0'], reason: 'unchanged: not written');
      expect(after['msg-1'], greaterThan(before['msg-1'] as int), reason: 'edited: written');
      expect(after['msg-2'], isNotNull, reason: 'new: written');
      expect((await store.get('a'))!.messages[1]['content'], 'half and more');
    });

    test('a save that changes nothing writes nothing and tells nobody', () async {
      final store = PortChatStore(backend);
      final view = [user('msg-0', 'Q'), answer('msg-1', 'A')];
      final first = await store.save('a', view, now: () => 10);
      final head = await backend.call('chats.get', {'id': 'a'}) as Map;
      final heard = <StorageNotice>[];
      final sub = backend.notices.listen(heard.add);
      addTearDown(sub.cancel);
      final origin = MemorySyncOrigin();
      final others = <StorageChange>[];
      final off = onStorageChange(SyncScope(origin.tab(), 'app.db'), others.add);
      addTearDown(off);
      final shared = PortChatStore(backend, sync: SyncScope(origin.tab(), 'app.db'));
      final again = await shared.save('a', view, now: () => 10);
      await pumpEvents();
      expect(others, isEmpty, reason: 'the other windows are not told of what did not change');
      expect(
        ((await backend.call('chats.get', {'id': 'a'}) as Map))['changeSeq'],
        head['changeSeq'],
      );
      expect(heard, isEmpty);
      expect(again.updatedAt, first.updatedAt);
    });

    test('saves started together run one after another: no message twice, never merged', () async {
      final store = PortChatStore(backend);
      final saves = [
        for (var n = 1; n <= 5; n++)
          store.save('a', [for (var i = 0; i < n; i++) user('msg-$i', 'turn $i')], now: () => n),
      ];
      final answers = await Future.wait(saves);
      expect(answers.map((r) => r.merged), everyElement(isFalse));
      final read = await store.get('a');
      expect(ids(read!), ['msg-0', 'msg-1', 'msg-2', 'msg-3', 'msg-4']);
      // The same through two instances over one backend: they share what they know.
      final one = PortChatStore(backend);
      final two = PortChatStore(backend);
      await Future.wait([
        one.save('b', [user('msg-0', 'q')], now: () => 1),
        two.save('b', [user('msg-0', 'q'), answer('msg-1', 'a')], now: () => 2),
      ]);
      expect(ids((await one.get('b'))!), ['msg-0', 'msg-1']);
    });

    test('another window saved since: the stored chat is the truth, this view\'s own turn goes '
        'after it, and the answer says so', () async {
      final a = PortChatStore(backend);
      final other = SqliteBackend.open(dir: backend.dir);
      addTearDown(other.close);
      final b = PortChatStore(other);
      await a.save('c', [user('msg-0', 'Q1', at: 1), answer('msg-1', 'A1', at: 1)], now: () => 10);
      await b.get('c');
      // Window B runs a turn and saves it.
      await b.save('c', [
        user('msg-0', 'Q1', at: 1),
        answer('msg-1', 'A1', at: 1),
        user('msg-2', 'from B', at: 5),
        answer('msg-3', 'B answers', at: 5),
      ], now: () => 20);
      // Window A, which has not heard of it, runs a turn of its own and saves.
      final merged = await a.save('c', [
        user('msg-0', 'Q1', at: 1),
        answer('msg-1', 'A1', at: 1),
        user('msg-2', 'from A', at: 9),
        answer('msg-3', 'A answers', at: 9),
      ], now: () => 30);
      expect(merged.merged, isTrue);
      expect(
        [for (final m in merged.messages) m['content']],
        ['Q1', 'A1', 'from B', 'B answers', 'from A', 'A answers'],
      );
      expect(ids(merged), [
        'msg-0',
        'msg-1',
        'msg-2',
        'msg-3',
        'msg-4',
        'msg-5',
      ], reason: 'renumbered');
      expect(merged.updatedAt, 30);
      // And that is what is stored.
      expect(
        [for (final m in (await b.get('c'))!.messages) m['content']],
        [for (final m in merged.messages) m['content']],
      );
      // The merged chat is this window's base now: a save of it is no merge.
      final next = await a.save('c', merged.messages, now: () => 40);
      expect(next.merged, isFalse);
      expect(ids(next), ids(merged));
    });

    test('a message this window edited since it last saw it is its own in a merge: added after, '
        'never dropped for the stored one', () async {
      final a = PortChatStore(backend);
      final other = SqliteBackend.open(dir: backend.dir);
      addTearDown(other.close);
      final b = PortChatStore(other);
      await a.save('c', [user('msg-0', 'Q', at: 1), answer('msg-1', 'half', pending: true, at: 1)]);
      await b.get('c');
      await b.save('c', [
        user('msg-0', 'Q', at: 1),
        answer('msg-1', 'half', pending: true, at: 1),
        user('msg-2', 'from b', at: 5),
      ]);
      // A's answer finished meanwhile: the same id, other words.
      final merged = await a.save('c', [
        user('msg-0', 'Q', at: 1),
        answer('msg-1', 'the whole answer', at: 1),
      ]);
      expect(merged.merged, isTrue);
      final contents = [for (final m in merged.messages) m['content']];
      expect(contents, contains('the whole answer'));
      expect(contents, contains('from b'));
    });

    test(
      "a window with a slow clock neither moves the chat back nor loses the other's turn",
      () async {
        final a = PortChatStore(backend);
        final other = SqliteBackend.open(dir: backend.dir);
        addTearDown(other.close);
        final b = PortChatStore(other);
        await a.save('c', [user('msg-0', 'Q')], now: () => 100);
        await b.get('c');
        await a.save('c', [user('msg-0', 'Q'), answer('msg-1', 'A from a')], now: () => 500);
        // B's clock is behind (300 < 500), and it saves what it has.
        final saved = await b.save('c', [
          user('msg-0', 'Q'),
          user('msg-1', 'from b'),
        ], now: () => 300);
        expect(saved.merged, isTrue);
        expect(saved.updatedAt, 500, reason: 'the greater of the stored time and the new one');
        expect([for (final m in saved.messages) m['content']], ['Q', 'A from a', 'from b']);
      },
    );

    // Two windows number their messages alike (`msg-2` of one is not `msg-2` of the other), which
    // is how a merge goes wrong when ids are taken for identities - so the ids collide below.
    Future<
      ({PortChatStore a, PortChatStore b, List<Json> q1a1, List<Json> mine, ChatRecord merged})
    >
    twoWindowsMerged() async {
      final a = PortChatStore(backend);
      final other = SqliteBackend.open(dir: backend.dir);
      addTearDown(other.close);
      final b = PortChatStore(other);
      final q1a1 = [user('msg-0', 'Q1', at: 1), answer('msg-1', 'A1', at: 1)];
      await a.save('c', q1a1, now: () => 10);
      await b.get('c');
      await b.save('c', [
        ...q1a1,
        user('msg-2', 'from B', at: 5),
        answer('msg-3', 'B answers', at: 5),
      ], now: () => 20);
      // This window's run goes on from where it was: its turn, and the answer still streaming.
      final mine = [...q1a1, user('msg-2', 'from A', at: 9)];
      final merged = await a.save('c', [
        ...mine,
        answer('msg-3', 'half', pending: true, at: 9),
      ], now: () => 30);
      return (a: a, b: b, q1a1: q1a1, mine: mine, merged: merged);
    }

    test('a merge the view has not taken is not undone by the next save of the run: the other '
        "window's turns stay, and a partial answer may be there twice - on purpose", () async {
      final w = await twoWindowsMerged();
      expect(w.merged.merged, isTrue);
      // The run saves again: the answer is whole now. The view still has not taken B's turn.
      final next = await w.a.save('c', [
        ...w.mine,
        answer('msg-3', 'the whole answer', at: 9),
      ], now: () => 40);
      expect(next.merged, isTrue, reason: 'B\'s turn is still not in what this window shows');
      final stored = [for (final m in (await w.b.get('c'))!.messages) m['content']];
      expect(
        stored,
        containsAll(['Q1', 'A1', 'from B', 'B answers', 'from A', 'the whole answer']),
      );
      expect(stored.where((c) => c == 'from A'), hasLength(1), reason: 'sent once, kept once');
      expect(stored.where((c) => c == 'the whole answer'), hasLength(1));
      // The partial answer was stored by the merge before the whole one: a duplicate, never a loss.
      expect(stored.where((c) => c == 'half'), hasLength(1));
      expect(stored, hasLength(7));
      // The second save went on from the base the first one sent, and knew what it had sent.
      final saves = backend.argsOf('messages.saveChat');
      final firstBase = saves[1]['base'] as Map;
      final secondBase = saves[2]['base'] as Map;
      expect(secondBase['changeSeq'], firstBase['changeSeq']);
      expect(secondBase['known'], [0, 1, 2]);
    });

    test('a merge the view has not taken stays a merge through a run of many saves, and ends when '
        'the view shows the saved chat', () async {
      final w = await twoWindowsMerged();
      final view = [...w.mine, answer('msg-3', 'half', pending: true, at: 9)];
      for (var n = 0; n < 3; n++) {
        final saved = await w.a.save('c', view, now: () => 40 + n);
        expect(saved.merged, isTrue);
      }
      final stored = [for (final m in (await w.b.get('c'))!.messages) m['content']];
      expect(stored.where((c) => c == 'from A'), hasLength(1));
      expect(stored.where((c) => c == 'half'), hasLength(1), reason: 'the same view is known');
      expect(stored, containsAll(['from B', 'B answers']));
      // The host shows the chat as saved; from then on a save of it is a save as it is.
      final shown = (await w.a.get('c'))!;
      final plain = await w.a.save('c', shown.messages, now: () => 50);
      expect(plain.merged, isFalse);
      expect(ids(plain), ids(shown));
      expect((backend.argsOf('messages.saveChat').last['base'] as Map)['known'], [
        for (var i = 0; i < shown.messages.length; i++) i,
      ]);
    });

    test('the merged chat shown, the other window saves, the view saves: no turn twice', () async {
      final w = await twoWindowsMerged();
      // The host shows the saved chat (what the chat widget does when the run is over).
      final shown = w.merged.messages;
      expect(
        [for (final m in shown) m['content']],
        ['Q1', 'A1', 'from B', 'B answers', 'from A', 'half'],
      );
      // B saves one more turn on top of what it read.
      await w.b.save('c', [
        ...(await w.b.get('c'))!.messages,
        user('msg-9', 'B again', at: 50),
      ], now: () => 50);
      // This window saves what it shows. It is a merge (B saved since), and a merge adds only what
      // the view did not already have: nothing here is new.
      final again = await w.a.save('c', shown, now: () => 60);
      expect(again.merged, isTrue, reason: 'B\'s newest turn is not in the view');
      final contents = [for (final m in again.messages) m['content']];
      expect(contents, ['Q1', 'A1', 'from B', 'B answers', 'from A', 'half', 'B again']);
      expect((backend.argsOf('messages.saveChat').last['base'] as Map)['known'], [
        0,
        1,
        2,
        3,
        4,
        5,
      ]);
    });

    test(
      'a view that holds the other window\'s rows, but not the ones the merge numbered anew, is '
      'saved as it is: a merge is kept only while the view lacks the other window\'s turn',
      () async {
        final w = await twoWindowsMerged();
        // The host took what the other window saved (ids as stored) and keeps its own message under
        // an id of its own: every row of the other window is there, the renumbered ones are not.
        final view = [
          for (final m in w.merged.messages)
            if (m['content'] != 'from A' && m['content'] != 'half') m,
          user('msg-9', 'from A', at: 9),
        ];
        final saved = await w.a.save('c', view, now: () => 40);
        expect(saved.merged, isFalse);
        expect(
          [for (final m in saved.messages) m['content']],
          ['Q1', 'A1', 'from B', 'B answers', 'from A'],
          reason: 'the view, as it is: nothing added a second time, the partial answer gone',
        );
      },
    );

    test('a streaming message the view shows finished is the row it was: no copy of it', () async {
      final w = await twoWindowsMerged();
      // What the transcript shows after loading the saved chat: `half` is not streaming any more.
      final shown = [
        for (final m in w.merged.messages) m['pending'] == true ? {...m, 'pending': false} : m,
      ];
      final saved = await w.a.save('c', shown, now: () => 40);
      expect(
        [for (final m in saved.messages) m['content']],
        ['Q1', 'A1', 'from B', 'B answers', 'from A', 'half'],
      );
      expect(saved.merged, isFalse, reason: 'the view holds every row: this is a save as it is');
    });

    test('a turn followed from another window is never saved from this one', () async {
      final store = PortChatStore(backend);
      final saved = await store.save('a', [
        user('msg-0', 'mine'),
        {...answer('msg-1', 'theirs'), 'remote': true},
      ], now: () => 1);
      expect(ids(saved), ['msg-0']);
      expect(ids((await store.get('a'))!), ['msg-0']);
    });

    test('a chat that is stored and this process never read (a reopen) is merged, not replaced: '
        'nothing stored is lost', () async {
      final first = PortChatStore(backend);
      await first.save('c', [user('msg-0', 'old'), answer('msg-1', 'old answer')], now: () => 10);
      // A new process: its own database connection, and nothing known of the chat.
      final other = SqliteBackend.open(dir: backend.dir);
      addTearDown(other.close);
      final reopened = PortChatStore(other);
      final saved = await reopened.save('c', [user('msg-0', 'new view')], now: () => 20);
      expect(saved.createdAt, 10, reason: 'the chat\'s own creation time');
      expect(
        [for (final m in (await first.get('c'))!.messages) m['content']],
        ['old', 'old answer', 'new view'],
        reason: 'the view\'s own message is added; what was stored stays',
      );
      expect(
        saved.merged,
        isFalse,
        reason: 'no other window\'s turn came: the one new message is this view\'s own',
      );
      // The base said "nothing seen", and which of the view's messages are the stored ones.
      final base = other.argsOf('messages.saveChat').single['base'] as Map;
      expect(base['changeSeq'], 0);
      expect(base['contentAt'], 0);
      expect(base['known'], isEmpty);
    });

    test('a view that is the stored chat, built elsewhere, is known whole: no message is '
        'written again, none is added', () async {
      final first = PortChatStore(backend);
      final view = [user('msg-0', 'Q'), answer('msg-1', 'A')];
      await first.save('c', view, now: () => 10);
      final before = await backend.messageRows('c');
      final other = SqliteBackend.open(dir: backend.dir);
      addTearDown(other.close);
      final saved = await PortChatStore(other).save('c', view, now: () => 10);
      expect(saved.merged, isFalse);
      expect(ids(saved), ['msg-0', 'msg-1']);
      expect((other.argsOf('messages.saveChat').single['base'] as Map)['known'], [0, 1]);
      expect(await other.messageRows('c'), before, reason: 'rows as they were, none new');
    });

    test('a chat that is not stored is saved as it is, whatever the base', () async {
      final store = PortChatStore(backend);
      final saved = await store.save('new', [user('msg-7', 'first')], now: () => 5);
      expect(ids(saved), ['msg-7'], reason: 'not renumbered: nothing was stored to merge into');
    });

    test('a rename keeps the content time and does not touch this window\'s base: the next save '
        'merges, adds nothing the view knew, and loses nothing another window saved', () async {
      final store = PortChatStore(backend);
      await store.save('a', [user('msg-0', 'Q')], now: () => 10);
      backend.log.clear();
      await store.rename('a', 'Mine');
      expect(backend.calls, ['chats.rename'], reason: 'no read to follow the counter');
      final renamed = await backend.call('chats.get', {'id': 'a'}) as Map;
      expect(renamed['title'], 'Mine');
      expect(renamed['contentAt'], 10, reason: 'a rename does not lift the chat');
      // The rename moved the header's counter; the base did not follow: the save merges.
      final saved = await store.save('a', [
        user('msg-0', 'Q'),
        answer('msg-1', 'A'),
      ], now: () => 11);
      final base = backend.argsOf('messages.saveChat').last['base'] as Map;
      expect(base['changeSeq'], lessThan(renamed['changeSeq'] as int));
      expect(base['known'], [0], reason: 'the first message is the one it saved');
      expect(saved.merged, isFalse, reason: 'no other window\'s turn came in');
      expect([for (final m in saved.messages) m['content']], ['Q', 'A']);
      // Another window saved in between: a rename does not hide it.
      final other = SqliteBackend.open(dir: backend.dir);
      addTearDown(other.close);
      final b = PortChatStore(other);
      await b.get('a');
      await b.save('a', [...saved.messages, user('msg-2', 'from b')], now: () => 12);
      await store.rename('a', 'Mine again');
      final after = await store.save('a', saved.messages, now: () => 13);
      expect(after.merged, isTrue, reason: 'b\'s save is not lost to a rename');
      expect([for (final m in after.messages) m['content']], ['Q', 'A', 'from b']);
    });

    test('stores over one backend are one history, and share what they know', () async {
      final one = PortChatStore(backend);
      final two = PortChatStore(backend);
      expect(one, two);
      expect(one.hashCode, two.hashCode);
      final window = SqliteBackend.open(dir: backend.dir);
      addTearDown(window.close);
      expect(one == PortChatStore(window), isFalse);
      final scope = SyncScope(MemorySyncOrigin().tab(), 'x.db');
      expect(one == PortChatStore(backend, sync: scope), isFalse);
      await one.save('a', [user('msg-0', 'Q')], now: () => 1);
      // The instance a host builds each frame saves on from where the last one left off.
      final next = await two.save('a', [user('msg-0', 'Q'), answer('msg-1', 'A')], now: () => 2);
      expect(next.merged, isFalse);
    });

    test('clear removes every chat, delete forgets what was known of one', () async {
      final store = PortChatStore(backend);
      await store.save('a', [user('msg-0', 'a')], now: () => 1);
      await store.save('b', [user('msg-0', 'b')], now: () => 2);
      await store.delete('a');
      // A chat saved again under the same id is a new chat.
      final again = await store.save('a', [user('msg-0', 'again')], now: () => 3);
      expect(again.merged, isFalse);
      expect(again.createdAt, 3, reason: 'a new chat: not the creation time of the one deleted');
      await store.clear();
      expect(await store.list(), isEmpty);
      expect(await store.get('b'), isNull);
    });

    test('clear is one call per chat and is NOT atomic: an error half way leaves the chats not '
        'reached, and says so', () async {
      final store = PortChatStore(backend);
      for (var n = 0; n < 4; n++) {
        await store.save('chat-$n', [user('msg-0', 'q $n')], now: () => n + 1);
      }
      var deletes = 0;
      backend.interceptor = (op, args) => op == 'chats.delete' && ++deletes == 3
          ? Future<Object?>.error(StorageError('crashed', 'the disk went away'))
          : null;
      await expectLater(store.clear(), throwsA(isA<StorageError>()));
      backend.interceptor = null;
      expect(await store.list(), hasLength(2), reason: 'two went, two were not reached');
      await store.clear();
      expect(await store.list(), isEmpty, reason: 'and a second clear finishes it');
    });

    test('a chat that does not fit the contract is refused, not half saved', () async {
      final store = PortChatStore(backend);
      await expectLater(
        store.save('a', [
          {'role': 'user', 'content': 'no id'},
        ]),
        throwsA(
          isA<StorageError>().having((e) => e.code, 'code', StorageErrorCode.invalidArgument),
        ),
      );
      expect(await store.list(), isEmpty);
      // The next save is not blocked by the one that failed.
      await store.save('a', [user('msg-0', 'fine')], now: () => 1);
      expect((await store.list()).single.id, 'a');
    });

    test('watch: the list, and again after each save, rename and delete', () async {
      final store = PortChatStore(backend);
      final seen = <List<String>>[];
      final sub = store.watch().listen((l) => seen.add([for (final c in l) c.id]));
      await pumpEvents();
      expect(seen.last, isEmpty);
      await store.save('a', [user('msg-0', 'a')], now: () => 1);
      await pumpEvents();
      expect(seen.last, ['a']);
      await store.save('b', [user('msg-0', 'b')], now: () => 2);
      await pumpEvents();
      expect(seen.last, ['b', 'a']);
      await store.delete('b');
      await pumpEvents();
      expect(seen.last, ['a']);
      // Something else changed (the agent's memory): the list is not read again for it.
      final listings = backend.calls.where((c) => c == 'chats.list').length;
      await PortContextStore(backend).append('s', const StoredMessage(role: 'user', content: 'x'));
      await pumpEvents();
      expect(backend.calls.where((c) => c == 'chats.list').length, listings);
      await sub.cancel();
      final count = seen.length;
      await store.save('c', [user('msg-0', 'c')], now: () => 3);
      await pumpEvents();
      expect(seen.length, count, reason: 'nothing after the listener left');
      expect(
        backend.calls.where((c) => c == 'chats.list').length,
        listings,
        reason: 'and no list is read for it',
      );
    });

    test('watch follows another instance of the app through the sync scope', () async {
      final origin = MemorySyncOrigin();
      final mine = PortChatStore(backend, sync: SyncScope(origin.tab(), 'app.db'));
      final other = SqliteBackend.open(dir: backend.dir);
      addTearDown(other.close);
      final theirs = PortChatStore(other, sync: SyncScope(origin.tab(), 'app.db'));
      final seen = <List<String>>[];
      final sub = mine.watch().listen((l) => seen.add([for (final c in l) c.id]));
      addTearDown(sub.cancel);
      await pumpEvents();
      await theirs.save('x', [user('msg-0', 'from the other window')], now: () => 1);
      await pumpEvents();
      expect(seen.last, ['x'], reason: 'the other window\'s save: listed here');
    });
  });

  group('PortContextStore', () {
    test('the memory store keeps a session transcript per session', () async {
      final memory = PortContextStore(backend);
      await memory.append('s1', const StoredMessage(role: 'user', content: 'hi', ts: 7));
      await memory.append('s1', const StoredMessage(role: 'assistant', content: 'hello'));
      await memory.append('s2', const StoredMessage(role: 'user', content: 'other'));
      final s1 = await memory.load('s1');
      expect(s1.map((m) => m.content), ['hi', 'hello']);
      expect(s1.first.ts, 7);
      expect(s1.last.ts, isNull);
      await memory.replace('s1', const [StoredMessage(role: 'system', content: 'summary')]);
      expect((await memory.load('s1')).single.role, 'system');
      await memory.clear('s1');
      expect(await memory.load('s1'), isEmpty);
      expect((await memory.load('s2')).single.content, 'other');
      await memory.clear('s1');
    });

    test('a transcript longer than a page is read whole, in order', () async {
      final memory = PortContextStore(backend);
      await backend.call('session.append', {
        'sessionId': 'long',
        'items': [
          for (var i = 0; i < 1203; i++) {'role': 'user', 'content': 'm$i'},
        ],
      });
      final all = await memory.load('long');
      expect(all.length, 1203);
      expect([for (final m in all) m.content], [for (var i = 0; i < 1203; i++) 'm$i']);
    });

    test('an item that is not a message is skipped when read', () async {
      final memory = PortContextStore(backend);
      await backend.call('session.append', {
        'sessionId': 's',
        'items': [
          {'role': 'user', 'content': 'ok'},
          {'role': 1},
          'text',
        ],
      });
      expect((await memory.load('s')).map((m) => m.content), ['ok']);
    });
  });

  group('PortSkillStore', () {
    Skill lesson(String name, {String content = 'Do the careful thing every single time.'}) =>
        Skill(
          name: name,
          description: 'About $name',
          content: content,
          origin: SkillOrigin(at: 5, revision: 2, runId: 'r1'),
        );

    test('lessons are kept, listed by name, replaced and removed', () async {
      final store = PortSkillStore(backend);
      await store.save(lesson('b-lesson'));
      await store.save(lesson('a-lesson'));
      await store.save(lesson('a-lesson', content: 'A longer lesson, rewritten in full.'));
      final listed = await store.list();
      expect(listed.map((s) => s.name), ['a-lesson', 'b-lesson']);
      expect(listed.first.content, 'A longer lesson, rewritten in full.');
      expect(listed.first.origin!.revision, 2);
      expect(listed.first.origin!.runId, 'r1');
      expect(listed.first.learned, isTrue);
      expect(await store.remove('a-lesson'), isTrue);
      expect(await store.remove('a-lesson'), isFalse);
      expect(await store.remove('no such lesson'), isFalse);
      expect(await store.remove('bad\nname'), isFalse);
      expect((await store.list()).map((s) => s.name), ['b-lesson']);
    });

    test(
      'a name that is no skill name is refused, and a record that is no skill is skipped',
      () async {
        final store = PortSkillStore(backend);
        expect(() => store.save(lesson('Not A Name')), throwsArgumentError);
        expect(await store.list(), isEmpty);
        await backend.call('lessons.put', {
          'id': 'strange',
          'json': {'name': 'Strange Name!', 'description': 'x', 'content': 'y'},
        });
        await store.save(lesson('good-one'));
        expect((await store.list()).map((s) => s.name), ['good-one']);
      },
    );

    test('lessons live in the notebook, not among the person\'s skills', () async {
      await PortSkillStore(backend).save(lesson('mine'));
      final skills = await backend.call('skills.list', {}) as Map;
      expect(skills['items'], isEmpty);
      final lessons = await backend.call('lessons.list', {}) as Map;
      expect((lessons['items'] as List).length, 1);
    });
  });

  group('PortRunStore', () {
    test('run checkpoints: the latest per run, the interrupted ones newest first', () async {
      final runs = PortRunStore(backend);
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
      expect(await runs.load('a'), isNull);
      await runs.delete('a');
    });

    test(
      'newest first is by when a run started, whatever order its checkpoints were saved in',
      () async {
        final runs = PortRunStore(backend);
        await runs.persistence.onRunStart!(run('old', 'executing', startedAt: 10));
        await runs.persistence.onRunStart!(run('new', 'executing', startedAt: 20));
        backend.advance(5);
        // The older run is checkpointed last: the backend lists it first, the store does not.
        await runs.persistence.onStepComplete!(run('old', 'executing', startedAt: 10));
        expect((await runs.interrupted()).map((s) => s.runId), ['new', 'old']);
      },
    );

    test('a run that completed after a step is no longer offered; a failed one is', () async {
      final runs = PortRunStore(backend);
      await runs.persistence.onStepComplete!(run('r', 'executing'));
      expect((await runs.interrupted()).map((s) => s.runId), ['r']);
      await runs.persistence.onRunComplete!(run('r', 'complete'));
      expect(await runs.interrupted(), isEmpty);
      await runs.persistence.onRunComplete!(run('f', 'failed'));
      expect((await runs.interrupted()).map((s) => s.runId), ['f']);
      final stored = await backend.call('runs.get', {'runId': 'f'}) as Map;
      expect(stored['resumable'], isTrue);
      expect(stored['status'], 'failed');
      expect(stored['sessionId'], 's');
    });

    test('a run with no step left is never offered to resume, whatever its status', () async {
      final runs = PortRunStore(backend);
      final none = run('none', 'failed');
      await runs.persistence.onRunComplete!(
        RunSnapshot(
          runId: none.runId,
          startedAt: 1,
          status: 'failed',
          goal: 'g',
          sessionId: 's',
          plan: none.plan,
          remaining: const [],
          trace: const [],
          done: const ['s1'],
          findings: const [],
          usage: const Usage(),
          iterations: 1,
          revisions: 0,
          toolCalls: 0,
          applied: 0,
        ),
      );
      expect(await runs.interrupted(), isEmpty);
      expect(((await backend.call('runs.get', {'runId': 'none'}) as Map))['resumable'], isFalse);
    });

    test('the snapshots of the runs a resume can continue are asked for a few at a time', () async {
      final runs = PortRunStore(backend);
      for (var n = 0; n < 20; n++) {
        await runs.persistence.onRunStart!(run('r$n', 'executing', startedAt: n + 1));
      }
      var inFlight = 0;
      var most = 0;
      backend.interceptor = (op, args) {
        if (op != 'runs.get') return null;
        inFlight++;
        if (inFlight > most) most = inFlight;
        return Future<void>.delayed(const Duration(milliseconds: 5)).then((_) {
          inFlight--;
          return backend.store.call(op, args);
        });
      };
      final found = await runs.interrupted();
      expect(found.map((s) => s.startedAt), [for (var n = 20; n >= 1; n--) n], reason: 'newest');
      expect(most, greaterThan(1));
      expect(most, lessThanOrEqualTo(8));
    });

    test('a record it cannot read is not a snapshot, and not a crash', () async {
      final runs = PortRunStore(backend);
      await runs.persistence.onRunStart!(run('ok', 'executing', startedAt: 5));
      await backend.call('runs.save', {
        'runId': 'bad',
        'sessionId': 's',
        'status': 'executing',
        'resumable': true,
        'snapshot': {'runId': 'bad'},
      });
      expect(await runs.load('bad'), isNull);
      expect((await runs.interrupted()).map((s) => s.runId), ['ok']);
    });
  });

  group('PortVfsStore', () {
    VirtualFile file(String path, String content, {String encoding = 'utf8', String? mime}) =>
        VirtualFile(
          path: path,
          content: content,
          encoding: encoding,
          mimeType: mime ?? mimeFromPath(path),
          size: encoding == 'base64' ? base64Decode(content).length : utf8.encode(content).length,
          updatedAt: 1,
        );

    test('the workspace on the device: files by namespace, in the order of their paths', () async {
      final a = VirtualFileSystem(store: PortVfsStore(backend), namespace: 'a');
      final b = VirtualFileSystem(store: PortVfsStore(backend), namespace: 'b');
      await a.write('/docs/x.md', '# X');
      await a.writeDataUrl('/p.png', 'data:image/png;base64,iVBORw0KGgo=');
      await b.write('/y.txt', 'y');
      expect([for (final f in await a.list()) f.path], ['/docs/x.md', '/p.png']);
      expect([for (final f in await b.list()) f.path], ['/y.txt']);
      final png = await a.read('/p.png');
      expect(png!.encoding, 'base64');
      expect(png.mimeType, 'image/png');
      // Reopened over the same database, the files are there.
      final again = VirtualFileSystem(store: PortVfsStore(backend), namespace: 'a');
      expect((await again.read('/docs/x.md'))!.content, '# X');
      expect((await again.read('/docs/x.md'))!.mimeType, 'text/markdown');
      expect(await again.delete('/docs/x.md'), isTrue);
      expect(await again.read('/docs/x.md'), isNull);
      expect(await again.delete('/docs/x.md'), isFalse);
      expect([for (final f in await again.list()) f.path], ['/p.png']);
    });

    test('a file written in base64 without padding is stored, and comes back padded', () async {
      final workspace = VirtualFileSystem(store: PortVfsStore(backend), namespace: 'a');
      // A model's `fs_write` and a data URL, both without the `=` `atob` can do without.
      await workspace.write('/hello.bin', 'aGVsbG8', encoding: 'base64');
      await workspace.writeDataUrl('/p.png', 'data:image/png;base64,iVBORw0KGgo');
      expect(
        [for (final f in await workspace.list()) '${f.path} ${f.size}'],
        ['/hello.bin 5', '/p.png 8'],
      );
      final hello = (await workspace.read('/hello.bin'))!;
      expect(hello.content, 'aGVsbG8=');
      expect(hello.bytes, utf8.encode('hello'));
      expect((await workspace.read('/p.png'))!.content, 'iVBORw0KGgo=');
      // Past what an entry holds: the blob is the decoded bytes too.
      final big = Uint8List.fromList([for (var i = 0; i < 70000; i++) (i * 7 + 1) & 255]);
      final bare = base64Encode(big).replaceAll('=', '');
      expect(bare.length % 4, isNot(0));
      await workspace.write('/big.bin', bare, encoding: 'base64');
      expect((await workspace.read('/big.bin'))!.bytes, big);
      // What is not base64 is refused as before, and what was there stays.
      await expectLater(
        workspace.write('/hello.bin', 'not base64!', encoding: 'base64'),
        throwsFormatException,
      );
      expect((await workspace.read('/hello.bin'))!.content, 'aGVsbG8=');
    });

    test('a file past what an entry holds is a blob, and comes back byte for byte', () async {
      final store = PortVfsStore(backend);
      final big = Uint8List.fromList([for (var i = 0; i < 2500000; i++) (i * 31 + i ~/ 7) & 255]);
      await store.put('ns:/big.bin', file('/big.bin', base64Encode(big), encoding: 'base64'));
      final entry = await backend.call('files.get', {'ns': 'ns', 'path': '/big.bin'}) as Map;
      expect(entry['inline'], isNull);
      expect(entry['sha256'], isA<String>());
      expect(entry['size'], big.length);
      final back = await store.get('ns:/big.bin');
      expect(back!.bytes, big);
      expect(back.size, big.length);
      // The same bytes under another path are one blob: nothing is sent twice.
      backend.log.clear();
      await store.put('ns:/copy.bin', file('/copy.bin', base64Encode(big), encoding: 'base64'));
      expect(backend.calls.where((c) => c == 'blobs.putPart'), isEmpty);
      // At the limit: inline; one byte past it: a blob.
      await store.put('ns:/at.txt', file('/at.txt', 'x' * 65536));
      await store.put('ns:/past.txt', file('/past.txt', 'x' * 65537));
      expect(
        ((await backend.call('files.get', {'ns': 'ns', 'path': '/at.txt'}) as Map))['inline'],
        isNotNull,
      );
      expect(
        ((await backend.call('files.get', {'ns': 'ns', 'path': '/past.txt'}) as Map))['inline'],
        isNull,
      );
      expect((await store.get('ns:/past.txt'))!.content, 'x' * 65537);
    });

    test('a big file is read in ranges of a part, never as one blob across the port', () async {
      final store = PortVfsStore(backend);
      final big = Uint8List.fromList([for (var i = 0; i < 2500000; i++) (i * 13 + i ~/ 5) & 255]);
      await store.put('ns:/big.bin', file('/big.bin', base64Encode(big), encoding: 'base64'));
      backend.log.clear();
      expect((await store.get('ns:/big.bin'))!.bytes, big);
      final reads = backend.argsOf('blobs.get');
      expect(reads, hasLength(3), reason: '2.5 MB in parts of a megabyte');
      expect(reads.map((r) => r['offset']), [0, 1048576, 2097152]);
      expect(reads.map((r) => r['length']), everyElement(1048576));
      // A file of exactly one part is read in one call, and no call asks past the size.
      final one = Uint8List.fromList([for (var i = 0; i < 1048576; i++) i & 255]);
      await store.put('ns:/one.bin', file('/one.bin', base64Encode(one), encoding: 'base64'));
      backend.log.clear();
      expect((await store.get('ns:/one.bin'))!.bytes, one);
      expect(backend.argsOf('blobs.get'), hasLength(1));
    });

    test('an upload that stopped half way is carried on from the parts the store holds', () async {
      final store = PortVfsStore(backend);
      final big = Uint8List.fromList([for (var i = 0; i < 2500000; i++) (i * 7 + i ~/ 3) & 255]);
      final sha = sha256.convert(big).toString();
      // An earlier try: the set begun and its first two parts written (a megabyte each).
      await backend.call('blobs.begin', {'sha256': sha, 'size': big.length});
      for (var index = 0; index < 2; index++) {
        await backend.call('blobs.putPart', {
          'sha256': sha,
          'index': index,
          'data': base64Encode(big.sublist(index * 1048576, (index + 1) * 1048576)),
        });
      }
      backend.log.clear();
      await store.put('ns:/big.bin', file('/big.bin', base64Encode(big), encoding: 'base64'));
      expect(backend.argsOf('blobs.putPart').map((a) => a['index']), [2], reason: 'only the rest');
      expect((await store.get('ns:/big.bin'))!.bytes, big);
    });

    test('parts another writer cut differently are not the bytes: every part is written again, '
        'once', () async {
      final store = PortVfsStore(backend);
      final big = Uint8List.fromList([for (var i = 0; i < 2500000; i++) (i * 5 + i ~/ 11) & 255]);
      final sha = sha256.convert(big).toString();
      await backend.call('blobs.begin', {'sha256': sha, 'size': big.length});
      // Part 0 of a set in 1000-byte parts: not what this writer's part 0 is.
      await backend.call('blobs.putPart', {
        'sha256': sha,
        'index': 0,
        'data': base64Encode(big.sublist(0, 1000)),
      });
      backend.log.clear();
      await store.put('ns:/big.bin', file('/big.bin', base64Encode(big), encoding: 'base64'));
      expect(
        backend.calls.where((c) => c == 'blobs.commit'),
        hasLength(2),
        reason: 'refused, once',
      );
      expect(backend.argsOf('blobs.putPart').map((a) => a['index']), [1, 2, 0, 1, 2]);
      expect((await store.get('ns:/big.bin'))!.bytes, big);
    });

    test('a listing asks for the files a few at a time, in the order of their paths', () async {
      final store = PortVfsStore(backend);
      for (var n = 0; n < 20; n++) {
        await store.put('ns:/f${n.toString().padLeft(2, '0')}.txt', file('/f$n.txt', 'body $n'));
      }
      var inFlight = 0;
      var most = 0;
      backend.interceptor = (op, args) {
        if (op != 'files.get') return null;
        inFlight++;
        if (inFlight > most) most = inFlight;
        return Future<void>.delayed(const Duration(milliseconds: 5)).then((_) {
          inFlight--;
          return backend.store.call(op, args);
        });
      };
      final listed = await store.all('ns:');
      expect(listed, hasLength(20));
      expect([for (final f in listed) f.path], [for (final f in listed) f.path]..sort());
      expect(most, greaterThan(1), reason: 'not one trip at a time');
      expect(most, lessThanOrEqualTo(8), reason: 'and not all at once');
    });

    test('a file keeps the type it was given, not the one its name says', () async {
      final store = PortVfsStore(backend);
      await store.put('ns:/data.txt', file('/data.txt', '{}', mime: 'application/vnd.custom+json'));
      expect((await store.get('ns:/data.txt'))!.mimeType, 'application/vnd.custom+json');
      expect((await store.all('ns:')).single.mimeType, 'application/vnd.custom+json');
    });

    test('text is text and binary is binary: UTF-8 content and base64 round trip', () async {
      final store = PortVfsStore(backend);
      await store.put('ns:/t.txt', file('/t.txt', 'Привет, мир! ✓ 😀'));
      final text = await store.get('ns:/t.txt');
      expect(text!.content, 'Привет, мир! ✓ 😀');
      expect(text.encoding, 'utf8');
      expect(text.size, utf8.encode('Привет, мир! ✓ 😀').length);
      await store.put('ns:/e.txt', file('/e.txt', ''));
      expect((await store.get('ns:/e.txt'))!.content, '');
      await store.put(
        'ns:/b.bin',
        file('/b.bin', base64Encode([0, 255, 1, 254]), encoding: 'base64'),
      );
      final binary = await store.get('ns:/b.bin');
      expect(binary!.encoding, 'base64');
      expect(binary.content, 'AP8B/g==');
      expect(binary.bytes, [0, 255, 1, 254]);
    });

    test('a listing reads the entries only: no file\'s content is asked for', () async {
      final workspace = VirtualFileSystem(store: PortVfsStore(backend), namespace: 'a');
      await workspace.write('/small.txt', 'abc');
      await workspace.write('/big.bin', Uint8List(70000));
      await workspace.write('/odd\tname.txt', 'x');
      backend.log.clear();
      final listed = await workspace.list();
      expect(backend.calls, ['files.list']);
      expect(
        [for (final f in listed) '${f.path} ${f.encoding} ${f.mimeType} ${f.size}'],
        [
          '/big.bin base64 application/octet-stream 70000',
          '/odd\tname.txt utf8 text/plain 1',
          '/small.txt utf8 text/plain 3',
        ],
      );
      // The same entries a read of each gives.
      for (final f in listed) {
        expect((await workspace.read(f.path))!.info.toJson(), f.toJson());
      }
    });

    test('a file whose blob is gone fails no listing: it can still be deleted', () async {
      final store = PortVfsStore(backend);
      await store.put('ns:/a.txt', file('/a.txt', 'a'));
      final big = base64Encode(Uint8List(70000));
      await store.put('ns:/big.bin', file('/big.bin', big, encoding: 'base64'));
      final entry = await backend.call('files.get', {'ns': 'ns', 'path': '/big.bin'}) as Map;
      final sha = entry['sha256'] as String;
      final removed = <String>[];
      // Remove the blob's bytes from under the entry: its file on disk.
      for (final f in backend.dir.listSync(recursive: true)) {
        if (f.path.contains(sha) && f.path.endsWith('.part')) {
          f.deleteSync();
          removed.add(f.path);
        }
      }
      expect(removed, isNotEmpty);
      expect([for (final f in await store.all('ns:')) f.path], ['/a.txt']);
      await expectLater(
        store.get('ns:/big.bin'),
        throwsA(isA<StorageError>().having((e) => e.code, 'code', StorageErrorCode.blobMissing)),
      );
      // The listing is of the entries: the file is there, and can be removed.
      final workspace = VirtualFileSystem(store: store, namespace: 'ns');
      expect([for (final f in await workspace.list()) f.path], ['/a.txt', '/big.bin']);
      expect(await workspace.delete('/big.bin'), isTrue);
      expect([for (final f in await workspace.list()) f.path], ['/a.txt']);
    });

    test('a path that is not an id of the contract keeps its own spelling', () async {
      final store = PortVfsStore(backend);
      await store.put('ns:/odd\tname.txt', file('/odd\tname.txt', 'x'));
      final listed = await store.all('ns:');
      expect(listed.single.path, '/odd\tname.txt');
      expect((await store.get('ns:/odd\tname.txt'))!.content, 'x');
      expect(await backend.call('files.get', {'ns': 'ns', 'path': '/odd%09name.txt'}), isNotNull);
      // The namespace ends at the FIRST colon: a colon in a path is the path's.
      await store.put('ns:/a:b.txt', file('/a:b.txt', 'colon'));
      expect((await store.get('ns:/a:b.txt'))!.content, 'colon');
      expect(await store.get('ns:/a'), isNull);
      await store.delete('ns:/a:b.txt');
      await store.delete('ns:/odd\tname.txt');
      expect(await store.all('ns:'), isEmpty);
    });

    test('a prefix lists the files under it, and a key with no namespace names nothing', () async {
      final store = PortVfsStore(backend);
      await store.put('ns:/docs/a.md', file('/docs/a.md', 'a'));
      await store.put('ns:/docs/b.md', file('/docs/b.md', 'b'));
      await store.put('ns:/other.md', file('/other.md', 'c'));
      await store.put('other:/docs/z.md', file('/docs/z.md', 'z'));
      expect([for (final f in await store.all('ns:/docs/')) f.path], ['/docs/a.md', '/docs/b.md']);
      expect([for (final f in await store.all('ns:')) f.path].length, 3);
      expect(await store.get('no-namespace'), isNull);
      expect(await store.all('no-namespace'), isEmpty);
      await store.delete('no-namespace');
    });
  });

  group('notices to the app\'s other instances', () {
    test('the stores name the record and never its data', () async {
      final origin = MemorySyncOrigin();
      final heard = <StorageChange>[];
      final raw = <Object?>[];
      final listener = SyncScope(origin.tab(), 'app.db');
      final off = onStorageChange(listener, heard.add);
      final offRaw = listener.tab.hubOf(storageChannelName('app.db'))!.listen(raw.add);
      final scope = SyncScope(origin.tab(), 'app.db');
      await PortContextStore(
        backend,
        sync: scope,
      ).append('chat-1', const StoredMessage(role: 'user', content: 'my secret words'));
      await PortChatStore(backend, sync: scope).save('chat-1', [user('msg-0', 'my secret words')]);
      await PortVfsStore(backend, sync: scope).put(
        'ns:/notes.md',
        VirtualFile(
          path: '/notes.md',
          content: 'file body',
          encoding: 'utf8',
          mimeType: 'text/markdown',
          size: 9,
          updatedAt: 1,
        ),
      );
      await PortSkillStore(backend, sync: scope).save(
        Skill(name: 'a-lesson', description: 'd', content: 'Remember the hidden detail always.'),
      );
      await PortRunStore(backend, sync: scope).persistence.onRunStart!(
        RunSnapshot(
          runId: 'run-1',
          startedAt: 1,
          status: 'executing',
          goal: 'secret goal',
          sessionId: 'chat-1',
          plan: const Plan(thought: 't', steps: []),
          remaining: const [],
          trace: const [],
          done: const [],
          findings: const [],
          usage: const Usage(),
          iterations: 0,
          revisions: 0,
          toolCalls: 0,
          applied: 0,
        ),
      );
      await pumpEvents();
      expect(heard, [
        const StorageChange(kind: 'session', op: 'put', key: 'chat-1'),
        const StorageChange(kind: 'chats', op: 'put', key: 'chat-1'),
        const StorageChange(kind: 'files', op: 'put', key: '/notes.md', namespace: 'ns'),
        const StorageChange(kind: 'skills', op: 'put', key: 'a-lesson'),
        const StorageChange(kind: 'runs', op: 'put', key: 'run-1'),
      ]);
      final text = jsonEncode(raw);
      for (final secret in ['my secret words', 'file body', 'hidden detail', 'secret goal']) {
        expect(text, isNot(contains(secret)));
      }
      off();
      offRaw();
    });

    test('deletes and no-ops: a delete is told, what was not there is not', () async {
      final origin = MemorySyncOrigin();
      final heard = <StorageChange>[];
      final listener = SyncScope(origin.tab(), 'app.db');
      final off = onStorageChange(listener, heard.add);
      addTearDown(off);
      final scope = SyncScope(origin.tab(), 'app.db');
      final chats = PortChatStore(backend, sync: scope);
      await chats.save('c', [user('msg-0', 'q')], now: () => 1);
      await chats.save('c', [user('msg-0', 'q')], now: () => 1);
      await chats.rename('c', 'new title');
      await chats.delete('c');
      await chats.delete('c');
      await chats.rename('c', 'gone');
      final memory = PortContextStore(backend, sync: scope);
      await memory.append('s', const StoredMessage(role: 'user', content: 'x'));
      await memory.replace('s', const [StoredMessage(role: 'system', content: 'y')]);
      await memory.clear('s');
      await memory.clear('s');
      final vfs = PortVfsStore(backend, sync: scope);
      await vfs.put(
        'ns:/f',
        VirtualFile(
          path: '/f',
          content: 'x',
          encoding: 'utf8',
          mimeType: 'text/plain',
          size: 1,
          updatedAt: 1,
        ),
      );
      await vfs.delete('ns:/f');
      await vfs.delete('ns:/f');
      final lessons = PortSkillStore(backend, sync: scope);
      await lessons.save(
        Skill(name: 'l', description: 'd', content: 'Content long enough to keep.'),
      );
      expect(await lessons.remove('l'), isTrue);
      expect(await lessons.remove('l'), isFalse);
      final runs = PortRunStore(backend, sync: scope);
      await runs.persistence.onRunStart!(run('r', 'executing'));
      await runs.delete('r');
      await runs.delete('r');
      await PortChatStore(backend, sync: scope).clear();
      await pumpEvents();
      expect(heard.map((c) => '${c.kind}:${c.op}:${c.key}'), [
        'chats:put:c',
        'chats:put:c',
        'chats:delete:c',
        'session:put:s',
        'session:put:s',
        'session:delete:s',
        'files:put:/f',
        'files:delete:/f',
        'skills:put:l',
        'skills:delete:l',
        'runs:put:r',
        'runs:delete:r',
        'chats:clear:null',
      ]);
    });
  });

  group('SqliteStorage, the backend a host opens (answers cross an isolate\'s port)', () {
    test('chats, memory, notebook, runs and files work through it', () async {
      final storage = await SqliteStorage.open(
        '${backend.dir.path}/isolate.db',
        busyTimeoutMs: 2000,
      );
      addTearDown(storage.close);
      final chats = PortChatStore(storage);
      final saved = await chats.save('a', [user('msg-0', 'Hello'), answer('msg-1', 'Hi')]);
      expect(saved.merged, isFalse);
      final next = await chats.save('a', [
        user('msg-0', 'Hello'),
        answer('msg-1', 'Hi'),
        user('msg-2', 'More'),
      ]);
      expect(next.merged, isFalse);
      expect(ids((await chats.get('a'))!), ['msg-0', 'msg-1', 'msg-2']);
      expect((await chats.list()).single.title, 'Hello');
      await chats.rename('a', 'Renamed');
      expect((await chats.get('a'))!.title, 'Renamed');
      final heard = <List<String>>[];
      final sub = chats.watch().listen((l) => heard.add([for (final c in l) c.id]));
      await pumpEvents();
      await chats.delete('a');
      await pumpEvents();
      expect(heard.last, isEmpty);
      await sub.cancel();

      final memory = PortContextStore(storage);
      await memory.append('s', const StoredMessage(role: 'user', content: 'hi'));
      expect((await memory.load('s')).single.content, 'hi');

      final lessons = PortSkillStore(storage);
      await lessons.save(
        Skill(name: 'a-lesson', description: 'd', content: 'A lesson that is long enough.'),
      );
      expect((await lessons.list()).single.name, 'a-lesson');

      final vfs = VirtualFileSystem(store: PortVfsStore(storage));
      final big = base64Encode(Uint8List.fromList([for (var i = 0; i < 200000; i++) i & 255]));
      await vfs.writeDataUrl('/big.bin', 'data:application/octet-stream;base64,$big');
      expect((await vfs.read('/big.bin'))!.content, big);
      expect([for (final f in await vfs.list()) f.path], ['/big.bin']);
    });
  });
}

/// Let the events a store posts (notices, a listing in flight) run: real time, a little of it.
Future<void> pumpEvents() async {
  for (var i = 0; i < 5; i++) {
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
}
