// The saved chat bound to the app (`ChatBinding`, a port of agent-web-ui's `createChatBinding`):
// the app names a chat (a deep link of its own routing), the chat opens it when it is on this
// device and says so in words when it is not - nothing created -, and tells the app which saved
// chat is shown, with why. A value that is not a chat id is never read. And `AgentChat`'s
// `chatId` / `onChatChange` on a real store.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/fake_controller.dart';

const a = '0b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f';
const b = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70';
const absent = '5ac16217-8e5d-41df-b293-6f708192a3b4';
const fresh = '2d9e3f84-5b2a-4eac-9f60-3c4d5e6f7081';
const fresh2 = '3eaf4095-6c3b-4fbd-a071-4d5e6f708192';

/// A stand-in history: what is saved, what is open, `open` / `newChat` as `AgentChat` does.
class _History {
  _History(List<String> saved, this.current) : store = {...saved} {
    binding = ChatBinding(
      open: (id) async {
        reads.add(id);
        if (!store.contains(id)) return false;
        current = id;
        push();
        return true;
      },
      newChat: () {
        current = fresh2;
        push();
      },
      onChange: (id, cause) => changes.add((id, cause)),
    );
  }
  final Set<String> store;
  String current;
  bool loading = false;
  final reads = <String>[];
  final changes = <(String?, String)>[];
  late final ChatBinding binding;

  void push() =>
      binding.update(ChatBindingView(loading: loading, currentId: current, saved: store.contains));
}

Future<void> tick() => Future<void>.delayed(Duration.zero);

/// A controller whose session follows `loadChat` (the fake's is fixed).
class _SessionController extends FakeController {
  String session = fresh;

  @override
  Json snapshotOf(Json s) => {...super.snapshotOf(s), 'sessionId': session};

  @override
  void loadChat(String sessionId, {List<Json>? messages, Json? totalUsage}) {
    super.loadChat(sessionId, messages: messages, totalUsage: totalUsage);
    session = sessionId;
    apply(LoadAction(messages ?? const []));
  }
}

void main() {
  test('the chat-id rule: a lower-case UUID or the legacy shape, exactly', () {
    for (final id in [a, 'chat-lx3k2m1a-9f8e7d6c', newChatId(), 'chat-a-b']) {
      expect(isChatId(id), isTrue, reason: id);
    }
    for (final id in <Object?>[
      a.toUpperCase(),
      '$a ',
      '$a\n',
      '$a/',
      '../$a',
      'chat-',
      'chat-ABC-def',
      '<img src=x>',
      'a' * (maxChatId + 1),
      '',
      null,
      42,
    ]) {
      expect(isChatId(id), isFalse, reason: '$id');
    }
  });

  test('open by id once the list is read; an absent id is said, nothing created', () async {
    final h = _History([a, b], fresh)..loading = true;
    h.push();
    h.binding.request(a);
    expect(h.binding.opening, isTrue);
    await tick();
    expect(h.reads, isEmpty, reason: 'nothing is read before the list is');
    h.loading = false;
    h.push();
    await tick();
    expect(h.current, a);
    expect(h.changes, isEmpty);
    h.binding.request(absent);
    await tick();
    expect(h.binding.notHere, isTrue);
    expect(h.current, a, reason: 'the chat shown stays');
    expect(h.store, {a, b}, reason: 'nothing saved');
    expect(h.changes, [(a, ChatChangeCause.notHere)]);
    h.binding.dismiss();
    expect(h.binding.notHere, isFalse);
  });

  test('hostile ids are ignored: never read, nothing said', () async {
    final h = _History([a], fresh);
    h.push();
    for (final v in <Object?>['../../etc', a.toUpperCase(), '__proto__', '<script>', 42]) {
      h.binding.request(v);
    }
    await tick();
    expect(h.reads, isEmpty);
    expect(h.binding.notHere, isFalse);
    expect(h.changes, isEmpty);
  });

  test('the causes: pick, new, saved, delete, other', () async {
    final h = _History([a, b], fresh);
    h.push();
    h.binding.intend(ChatChangeCause.pick, b);
    h.current = b;
    h.push();
    h.binding.intend(ChatChangeCause.newChat);
    h.current = fresh;
    h.push();
    h.store.add(fresh);
    h.push();
    h.binding.intend(ChatChangeCause.delete, fresh);
    h.store.remove(fresh);
    h.current = fresh2;
    h.push();
    h.binding.intend(ChatChangeCause.pick, a);
    h.current = a;
    h.push();
    h.store.remove(a);
    h.push();
    expect(h.changes, [
      (b, ChatChangeCause.pick),
      (null, ChatChangeCause.newChat),
      (fresh, ChatChangeCause.saved),
      (null, ChatChangeCause.delete),
      (a, ChatChangeCause.pick),
      (null, ChatChangeCause.other),
    ]);
  });

  test('null after an id is a new chat; a person move wins over a read under way', () async {
    final h = _History([a], a);
    h.push();
    h.binding.request(null);
    expect(h.current, a, reason: 'no id named yet');
    h.binding.request(a);
    await tick();
    h.binding.request(null);
    expect(h.current, fresh2);
    final slow = Completer<bool>();
    final s = ChatBinding(open: (_) => slow.future, newChat: () {});
    s.update(ChatBindingView(loading: false, currentId: fresh, saved: (_) => false));
    s.request(absent);
    s.intend(ChatChangeCause.newChat);
    slow.complete(false);
    await tick();
    expect(s.notHere, isFalse, reason: 'the stale miss is not said');
    s.dispose();
  });

  Future<(ChatStore, Database)> storeWith(WidgetTester tester) async {
    final db = await tester.runAsync(() => databaseFactoryMemory.openDatabase(newChatId()));
    final store = ChatStore(db!);
    await tester.runAsync(() async {
      for (final (id, text) in [(a, 'older topic'), (b, 'newer topic')]) {
        await store.save(id, [
          {'id': '$id-0', 'role': 'user', 'content': text},
          {'id': '$id-1', 'role': 'assistant', 'content': 'Noted.'},
        ]);
      }
    });
    return (store, db);
  }

  Future<void> pump(WidgetTester tester, Widget chat) async {
    tester.view.physicalSize = const Size(1280, 800) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: chat)));
  }

  // The store's reads run on the test's clock and on the real one: both are let go.
  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 50));
    }
  }

  testWidgets('AgentChat opens the chat the app names, and tells the person moves', (tester) async {
    final (store, db) = await storeWith(tester);
    final c = _SessionController();
    final changes = <(String?, String)>[];
    Widget chat(String? id) => AgentChat(
      controller: c,
      history: store,
      chatId: id,
      onChatChange: (id, cause) => changes.add((id, cause)),
    );
    await pump(tester, chat(a));
    await settle(tester);
    expect(c.calls, contains('load:$a'));
    expect(find.text('older topic'), findsNWidgets(2), reason: 'the list and the transcript');
    expect(changes, isEmpty);
    // The app names another.
    await pump(tester, chat(b));
    await settle(tester);
    expect(c.session, b);
    // The person's moves.
    await tester.tap(find.text('older topic'));
    await settle(tester);
    expect(changes.last, (a, ChatChangeCause.pick));
    await tester.tap(find.text('New chat'));
    await settle(tester);
    expect(changes.last, (null, ChatChangeCause.newChat));
    expect(tester.takeException(), isNull);
    c.dispose();
    await tester.runAsync(db.close);
  });

  testWidgets('AgentChat: a chat not on this device is said in words; nothing is created', (
    tester,
  ) async {
    final (store, db) = await storeWith(tester);
    final c = _SessionController();
    final changes = <(String?, String)>[];
    await pump(
      tester,
      AgentChat(
        controller: c,
        history: store,
        chatId: absent,
        onChatChange: (id, cause) => changes.add((id, cause)),
      ),
    );
    await settle(tester);
    expect(find.textContaining('This chat is not on this device'), findsOneWidget);
    expect(c.calls.where((x) => x.startsWith('load:')), isEmpty);
    expect((await tester.runAsync(store.list))!.map((r) => r.id), [b, a]);
    expect(changes, [(null, ChatChangeCause.notHere)]);
    await tester.tap(find.byTooltip('Dismiss'));
    await tester.pump();
    expect(find.textContaining('This chat is not on this device'), findsNothing);
    c.dispose();
    await tester.runAsync(db.close);
  });

  testWidgets('AgentChat: a hostile chat id is never read', (tester) async {
    final (store, db) = await storeWith(tester);
    final c = _SessionController();
    await pump(tester, AgentChat(controller: c, history: store, chatId: '../../$a'));
    await settle(tester);
    expect(c.calls.where((x) => x.startsWith('load:')), isEmpty);
    expect(find.textContaining('This chat is not on this device'), findsNothing);
    c.dispose();
    await tester.runAsync(db.close);
  });
}
