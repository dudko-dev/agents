// Several chats answered at once, in the app: a chat left goes on answering and the list says
// what each does; and every question the app asks about "is a run going on" is asked of all the
// chats - the message box's limit, the model and the key, deleting, restoring, quitting, the
// update, the web page and Android's Back - with what was answered kept.

// The saved chats are read from the sembast store the app keeps them in (deprecated: see
// demo_app_test.dart).
// ignore_for_file: deprecated_member_use

import 'dart:async';
import 'dart:convert';
import 'dart:ui' show AppExitResponse;

import 'package:archive/archive.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/mac_menu.dart';
import 'package:dudko_agent_app/backup/backup_section.dart';
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/distribution.dart';
import 'package:dudko_agent_app/mcp_screen.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/update/web_update.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;
import 'package:sembast/utils/database_utils.dart' show getNonEmptyStoreNames;

import 'demo_app_test.dart';
import 'helpers/fake_updater.dart';
import 'helpers/scripted_server.dart';
import 'helpers/tagged_model.dart';

const phone = Size(390, 844);
const desktop = Size(1280, 800);

Finder _key(String key) => find.byKey(ValueKey(key));
Finder get _input => _key('composer-input');
String get _box => (_input.evaluate().single.widget as TextField).controller!.text;
Finder _row(String id) => _key('history-$id');
Finder _mark(String id, ChatActivity mark) =>
    find.descendant(of: _row(id), matching: _key('chat-mark-${mark.name}'));
Finder _said(String words) => find.descendant(
  of: find.byType(MessageList),
  matching: find.textContaining(words, findRichText: true),
);
String _dialogText(WidgetTester tester) => [
  for (final t in tester.widgetList<Text>(
    find.descendant(of: _key('confirm-dialog'), matching: find.byType(Text)),
  ))
    t.data ?? '',
].join('\n');

/// The agent's memory, whose writes of an answer's turn wait when told to.
class _HeldMemory extends SembastContextStore {
  _HeldMemory(super.db);
  Completer<void>? hold;

  @override
  Future<void> append(String sessionId, StoredMessage message) async {
    if (message.role == 'assistant') await hold?.future;
    await super.append(sessionId, message);
  }
}

/// A storage whose wipe waits for the test.
class _HeldWipe extends SembastStorage {
  _HeldWipe(super.db);
  final go = Completer<void>();
  bool asked = false;

  late final _HeldMemory memory = _HeldMemory(db);

  @override
  _HeldMemory get context => memory;

  @override
  Future<AppStorage> deleteEverything() async {
    asked = true;
    await go.future;
    return super.deleteEverything();
  }
}

/// What `web_fetch` read, over a transport of the test's own, and the hosts "Always" handed the
/// app. The policy is the app's otherwise.
class Sites {
  final read = <String>[];
  final kept = <String>[];

  EgressPolicy? over(Object? policy) => policy is! EgressPolicy
      ? null
      : EgressPolicy(
          allow: policy.allow,
          ask: policy.ask,
          onAllowHost: (host) {
            kept.add(host);
            return policy.onAllowHost?.call(host);
          },
          fetch: (request) async {
            read.add('${request.url}');
            return EgressResponse(
              status: 200,
              headers: const {'content-type': 'text/plain'},
              url: '${request.url}',
              body: Stream.value(utf8.encode('The page.')),
            );
          },
        );
}

/// The app on a scripted model, and what the person does with several chats.
class Lanes {
  Lanes(this.tester, this.h, this.app, this.model, this.notes);
  final WidgetTester tester;
  final Harness h;
  final DemoAppState app;
  final TaggedModel model;
  final Notes notes;

  LocalAgentController get c => app.controller! as LocalAgentController;
  String get shown => c.value.sessionId;

  /// Frames until [ok], the consent before the first message answered on the way.
  Future<void> until(bool Function() ok, String what) async {
    for (var i = 0; i < 300; i++) {
      final consent = _key('consent-continue');
      // (The dialog grows into its place, and one answered leaves slowly.)
      if (consent.evaluate().isNotEmpty) await tester.pump(const Duration(milliseconds: 400));
      if (consent.evaluate().isNotEmpty) {
        await tester.ensureVisible(consent);
        await tester.pump();
        await tester.tap(consent);
        await tester.pump();
      }
      if (ok()) return settle(tester);
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    fail('timed out waiting for $what');
  }

  Future<void> say(String text) async {
    await tester.enterText(_input, text);
    await tester.pump();
    await tap(tester, _key('composer-send'));
  }

  /// Asks the chat on screen `[tag]` and waits until its answer is being written. Its id.
  Future<String> ask(String tag) async {
    await say('[$tag] go');
    await until(() => model.writing(tag), 'the answer of $tag');
    return shown;
  }

  /// Asks the chat on screen `[w…]` and waits for its consent card. Its id.
  Future<String> waits(String tag) async {
    await say('[$tag] go');
    await until(() => c.value.pendingApprovals.isNotEmpty, 'the card of $tag');
    return shown;
  }

  Future<void> approve() => tap(tester, _key('approve-${c.value.pendingApprovals.single.id}'));

  /// The list over a narrow chat is opened first.
  Future<void> history() async {
    if (_key('history-new').evaluate().isEmpty) await tap(tester, _key('history-toggle'));
  }

  Future<void> newChat() async {
    await history();
    await tap(tester, _key('history-new'));
  }

  Future<void> open(String id) async {
    await history();
    await tap(tester, _row(id));
    expect(shown, id);
  }

  Future<void> finish(String tag) async {
    model.end(tag);
    await settle(tester);
  }

  /// Two chats answering, neither over: `a` (left) and `b` (shown), each with words so far.
  Future<(String, String)> two() async {
    final a = await ask('a');
    await newChat();
    final b = await ask('b');
    model.push('a', 'so far in a');
    model.push('b', 'so far in b');
    await settle(tester);
    return (a, b);
  }

  Future<String> stored(String id) async =>
      jsonEncode((await tester.runAsync(() => ChatStore(h.db).get(id)))?.messages);

  /// Every record of every store.
  Future<String> everything() async => (await tester.runAsync(() async {
    final all = <Object?>[];
    for (final name in getNonEmptyStoreNames(h.db)) {
      for (final r in await StoreRef<Object?, Object?>(name).find(h.db)) {
        all.add('${r.value}');
      }
    }
    return all.join('\n');
  }))!;

  Future<void> close() async {
    notes.hold?.complete();
    notes.hold = null;
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
  }
}

Future<Lanes> lanes(
  WidgetTester tester, {
  Size size = desktop,
  Distribution? distribution,
  FakeUpdater? updater,
  WebBuild? webBuild,
  SaveBackupFile? saveBackup,
  PickBackupFile? pickBackup,
  void Function()? Function(bool Function() losing)? askBeforeLeaving,
  McpServers? servers,
  Map<String, String> options = const {},
  ScriptedServer? server,
  // Another provider connected besides.
  bool second = false,
  // "Delete everything" waits at the wipe for the test.
  bool heldWipe = false,
  // The transport of `web_fetch`.
  Sites? sites,
}) async {
  var h = await harness(tester, googleKey: server == null);
  if (heldWipe) h = Harness(h.db, h.vault, storage: _HeldWipe(h.db));
  if (second) {
    await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: fakeKey);
  }
  final model = TaggedModel();
  final notes = Notes();
  final app = await pumpApp(
    tester,
    h,
    size: size,
    distribution: distribution,
    updater: updater,
    appVersion: updater == null ? null : () async => '0.0.3',
    webBuild: webBuild,
    saveBackup: saveBackup,
    pickBackup: pickBackup,
    askBeforeLeaving: askBeforeLeaving,
    servers: servers,
    options: options,
    listingClient: server?.client,
    modelClient: server?.client,
    alter: (c) => c.copyWith(
      model: model,
      planner: model,
      synthesizer: model,
      planning: false,
      synthesize: true,
      tools: {...?c.tools, ...notes.tools},
      clear: const {'executorTiers'},
      egress: sites?.over(c.egress),
    ),
  );
  return Lanes(tester, h, app, model, notes);
}

/// The app on a server of the person's own, its chat on screen; and the server's provider.
Future<(Lanes, String)> onOwnServer(WidgetTester tester, {bool second = false}) async {
  final l = await lanes(
    tester,
    server: ScriptedServer(gatewayIds(count: 12, groups: 2)),
    second: second,
  );
  if (second) {
    // (With a provider connected there is no start screen: from Settings.)
    await openSettings(tester, 'providers');
    await tap(tester, _key('connect-add-server'));
  } else {
    await tap(tester, _key('provider-add-server'));
  }
  await type(tester, 'server-url', 'https://gateway.test/compat');
  await tap(tester, _key('server-connect'));
  if (l.app.screens.isNotEmpty) await tap(tester, _key('screen-close'));
  return (l, l.app.choice.servers.single.provider);
}

/// Whether the quit the system asks for was answered, and how.
class _Quit {
  _Quit(WidgetTester tester) {
    unawaited(tester.binding.handleRequestAppExit().then((r) => answer = r));
  }
  AppExitResponse? answer;
}

/// The calls of `SystemNavigator.pop` (the app left).
List<String> _leftApp(WidgetTester tester) {
  final calls = <String>[];
  tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (
    call,
  ) async {
    if (call.method == 'SystemNavigator.pop') calls.add(call.method);
    return null;
  });
  addTearDown(
    () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      null,
    ),
  );
  return calls;
}

class _Page implements WebBuild {
  @override
  String? running = 'a1';
  String? server = 'a1';
  int reloads = 0;

  @override
  Future<String?> latest() async => server;

  @override
  void reload() => reloads++;

  @override
  bool takeTurn(String build) => true;
}

/// Hidden, then what `flutter` says of a phone's app put away.
Future<void> _putAway(WidgetTester tester) async {
  tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
  tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
  tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
  await settle(tester);
}

Future<void> _back(WidgetTester tester) async {
  unawaited(
    tester.binding.defaultBinaryMessenger.handlePlatformMessage(
      'flutter/navigation',
      const JSONMethodCodec().encodeMethodCall(const MethodCall('popRoute')),
      (_) {},
    ),
  );
  await settle(tester);
}

/// The Mac menu's [item] picked.
Future<void> _macMenuPick(WidgetTester tester, String item) async {
  await tester.binding.defaultBinaryMessenger.handlePlatformMessage(
    macMenuChannel,
    const StandardMethodCodec().encodeMethodCall(MethodCall('pick', item)),
    (_) {},
  );
  await settle(tester);
}

/// Runs [body] as on a Mac, its menu there.
Future<void> _onMac(WidgetTester tester, Future<void> Function() body) async {
  debugDefaultTargetPlatformOverride = TargetPlatform.macOS;
  const channel = MethodChannel(macMenuChannel);
  tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, (_) async => null);
  try {
    await body();
  } finally {
    debugDefaultTargetPlatformOverride = null;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, null);
  }
}

const _mac = Distribution(store: false, platform: TargetPlatform.macOS);

/// The newer web build is found: the page is looked at again, which is when it asks the server.
Future<void> _lookAgain(WidgetTester tester) async {
  for (final state in [
    AppLifecycleState.inactive,
    AppLifecycleState.hidden,
    AppLifecycleState.inactive,
    AppLifecycleState.resumed,
  ]) {
    tester.binding.handleAppLifecycleStateChanged(state);
  }
  await tester.pump(const Duration(seconds: 3));
  await settle(tester);
}

/// The app on an agent on a server, its answer on the screen: its events are the test's to give.
/// [posted]: what the app asked of the server.
Future<(DemoAppState, Completer<http.Response>)> _serverAnswering(
  WidgetTester tester, {
  FakeUpdater? updater,
  WebBuild? webBuild,
  void Function()? Function(bool Function() losing)? askBeforeLeaving,
  List<String>? posted,
}) async {
  final h = await harness(tester);
  final reply = Completer<http.Response>();
  final app = await pumpApp(
    tester,
    h,
    size: desktop,
    distribution: updater == null
        ? null
        : const Distribution(store: false, platform: TargetPlatform.linux),
    updater: updater,
    appVersion: updater == null ? null : () async => '0.0.3',
    webBuild: webBuild,
    askBeforeLeaving: askBeforeLeaving,
    remoteClient: MockClient((request) {
      if (request.method != 'POST') return reply.future;
      posted?.add(request.url.path);
      return Future.value(http.Response('{"sessionId":"s1"}', 200));
    }),
  );
  await openConnect(tester, 'backend');
  await type(tester, 'backend', 'https://agents.example/api');
  await tap(tester, find.text('Connect'));
  if (app.screens.isNotEmpty) await tap(tester, _key('screen-close'));
  final remote = app.controller! as RemoteAgentController;
  await tester.runAsync(() async {
    unawaited(remote.run('hello').then((_) {}, onError: (Object _) {}));
    await Future<void>.delayed(const Duration(milliseconds: 50));
  });
  await settle(tester);
  expect(remote.value.isRunning, isTrue);
  return (app, reply);
}

/// MCP servers that ask the person the questions named [ids].
class _Servers extends McpServers {
  _Servers()
    : super(vault: MemoryVaultForTests(), redirectUrl: 'https://agent.dudko.dev/app-flutter/o');

  final ids = <String>[];
  void ask(List<String> more) {
    ids.addAll(more);
    notifyListeners();
  }

  @override
  List<PendingElicitation> get pendingElicitations => [
    for (final id in ids)
      PendingElicitation(
        McpElicitationRequest(
          id: id,
          server: 'demo',
          tool: 'form',
          mode: 'form',
          message: 'Question $id',
          requestedSchema: const {'type': 'object', 'properties': <String, Object?>{}},
        ),
        null,
      ),
  ];
}

void main() {
  for (final (width, size) in [('phone', phone), ('desktop', desktop)]) {
    testWidgets('$width: a chat left goes on answering, and the list says what each does', (
      tester,
    ) async {
      final l = await lanes(tester, size: size);
      final a = await l.ask('a');
      l.model.push('a', 'Half');
      await l.newChat();
      expect(l.model.writing('a'), isTrue, reason: 'leaving stops nothing');
      final w = await l.waits('w');
      await l.newChat();
      final b = await l.ask('b');
      await l.newChat();
      await l.finish('b');
      await l.until(() => l.c.value.chats[b] == ChatActivity.unseen, 'the answer of b');
      final f = await l.ask('f');
      await l.newChat();
      l.model.fail('f');
      // (The answer about the step that could not be done is refused too.)
      await l.until(() => l.model.writing('blocked'), 'the answer after the failure');
      l.model.fail('blocked');
      await l.until(() => l.c.value.chats[f] == ChatActivity.failed, 'the failure of f');
      await l.history();
      expect(_mark(a, ChatActivity.working), findsOneWidget);
      expect(_mark(w, ChatActivity.waiting), findsOneWidget);
      expect(_mark(b, ChatActivity.unseen), findsOneWidget);
      expect(_mark(f, ChatActivity.failed), findsOneWidget);
      expect(tester.takeException(), isNull);

      await l.open(a);
      l.model.push('a', ' and the rest');
      await settle(tester);
      expect(_said('Half and the rest'), findsOneWidget);
      await l.finish('a');
      await l.until(() => !l.c.value.isRunning, 'the run over');
      expect(await l.stored(a), contains('Half and the rest'));
      await l.close();
    });
  }

  testWidgets('a consent asked in a chat that is not shown waits there, its own', (tester) async {
    final l = await lanes(tester);
    final w1 = await l.waits('w1');
    final card = l.c.value.pendingApprovals.single.id;
    await l.newChat();
    expect(_key('approve-$card'), findsNothing);
    await l.waits('w2');
    await l.approve();
    await l.until(() => l.model.writing('w2'), 'the answer of w2');
    expect(l.notes.written, ['w2'], reason: 'the other chat was not answered for');
    await l.open(w1);
    expect(_key('approve-$card'), findsOneWidget);
    await l.approve();
    await l.until(() => l.model.writing('w1'), 'the answer of w1');
    expect(l.notes.written, ['w2', 'w1']);
    await l.finish('w1');
    await l.finish('w2');
    await l.close();
  });

  testWidgets('a site question and a write card raised in a chat that is not shown wait there; '
      '"Always" is kept once', (tester) async {
    final sites = Sites();
    final l = await lanes(tester, sites: sites);
    const listed = 'en.wikipedia.org, api.github.com';
    expect(l.app.settings.egressAllow, listed);
    Finder button(String which) => find.byWidgetPredicate(
      (w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith(which),
    );
    Future<void> always() async {
      // The card rises in, and the chat scrolls to its end: still before the tap.
      await settle(tester);
      await tester.ensureVisible(button('always-'));
      await settle(tester);
      await tap(tester, button('always-'));
    }

    // Each chat is left before its model uses the tool: the question comes when nobody looks.
    Future<String> left(String tag) async {
      final gate = l.model.gates[tag] = Completer<void>();
      await l.say('[$tag] go');
      await l.until(() => l.model.asked.contains(tag), 'the call of $tag');
      final id = l.shown;
      await l.newChat();
      gate.complete();
      await l.until(() => l.c.value.chats[id] == ChatActivity.waiting, 'the question of $tag');
      return id;
    }

    final a = await left('sa');
    final w = await left('wb');
    expect(l.c.value.pendingApprovals, isEmpty);
    expect(find.byType(SiteConsentCard), findsNothing);
    expect(button('approve-'), findsNothing);
    await l.history();
    expect(_mark(a, ChatActivity.waiting), findsOneWidget);
    expect(_mark(w, ChatActivity.waiting), findsOneWidget);

    // A third chat asks about the same site, on screen: "Always" there is its own answer.
    await l.say('[sc] go');
    await l.until(() => find.byType(SiteConsentCard).evaluate().isNotEmpty, 'the card of sc');
    await always();
    await l.until(() => l.model.writing('sc'), 'the answer of sc');
    expect(sites.read, ['https://example.com/sc']);
    expect(sites.kept, ['example.com']);
    expect(l.app.settings.egressAllow, '$listed, example.com');
    expect(l.app.settings.egressFromChat, ['example.com']);
    expect(l.c.value.chats[a], ChatActivity.waiting);
    expect(l.c.value.chats[w], ChatActivity.waiting);
    // Its Stop ends its own run, not the questions of the other chats.
    await tap(tester, _key('composer-stop'));
    await l.until(() => !l.c.value.isRunning, 'sc stopped');
    expect(l.c.value.chats[a], ChatActivity.waiting);
    expect(l.c.value.chats[w], ChatActivity.waiting);

    await l.open(a);
    expect(find.byType(SiteConsentCard), findsOneWidget);
    await always();
    await l.until(() => l.model.writing('sa'), 'the answer of sa');
    expect(sites.read, ['https://example.com/sc', 'https://example.com/sa']);
    expect(l.app.settings.egressAllow, '$listed, example.com');
    expect(l.app.settings.egressFromChat, ['example.com']);
    expect(l.c.value.chats[w], ChatActivity.waiting);
    expect(l.notes.written, isEmpty);

    await l.open(w);
    expect(find.byType(SiteConsentCard), findsNothing);
    await l.approve();
    await l.until(() => l.model.writing('wb'), 'the answer of wb');
    expect(l.notes.written, ['wb']);
    await l.finish('sa');
    await l.finish('wb');
    expect(tester.takeException(), isNull);
    await l.close();
  });

  testWidgets('the fourth chat is refused, its words kept, /orchestrate too', (tester) async {
    final l = await lanes(tester);
    for (final tag in ['a', 'b', 'c']) {
      await l.ask(tag);
      await l.newChat();
    }
    // The suggestions of the new chat are dimmed: nothing is asked.
    final suggestion = find.descendant(of: _key('try-0'), matching: find.byType(ChatPressable));
    expect(tester.widget<ChatPressable>(suggestion).onPressed, isNull);
    await tap(tester, _key('try-0'));
    expect(l.c.value.messages, isEmpty);
    await l.say('[d] go');
    expect(find.textContaining('3 chats are answering'), findsOneWidget);
    expect(_box, '[d] go');
    await l.say('/orchestrate [e] do it');
    expect(_box, '/orchestrate [e] do it');
    expect(l.c.value.messages, isEmpty);
    expect(l.model.asked, ['a', 'b', 'c']);
    await l.finish('a');
    await l.until(() => l.c.runRefusal() == null, 'room for one more');
    await l.say('[d] go');
    await l.until(() => l.model.writing('d'), 'the answer of d');
    expect(_box, isEmpty);
    for (final tag in ['b', 'c', 'd']) {
      await l.finish(tag);
    }
    await l.close();
  });

  testWidgets('a setting that builds the agent again stops neither of two answers', (tester) async {
    final l = await lanes(tester);
    final (a, b) = await l.two();
    await l.newChat();
    final built = l.h.built.length;
    await openSettings(tester, 'tools');
    await tap(tester, _key('runsql-switch'));
    await tap(tester, _key('screen-close'));
    expect(l.h.built.length, greaterThan(built), reason: 'the next run is on the new agent');
    expect(l.model.writing('a') && l.model.writing('b'), isTrue);
    l.model.push('a', ', and the end');
    l.model.push('b', ', and the end');
    await l.finish('a');
    await l.finish('b');
    await l.until(() => l.c.value.chats[b] == ChatActivity.unseen, 'both over');
    expect(await l.stored(a), contains('so far in a, and the end'));
    expect(await l.stored(b), contains('so far in b, and the end'));
    await l.close();
  });

  testWidgets('a role\'s thinking level changed while chats answer reaches each from its next '
      'answer, and ends none', (tester) async {
    final l = await lanes(tester);
    // The levels of the calls that answering `[tag]` on screen makes: the step's two and the final
    // one.
    Future<List<String?>> levelsOf(String tag) async {
      final from = l.model.levels.length;
      await l.ask(tag);
      return l.model.levels.sublist(from);
    }

    Future<void> roleLevel(String role, String level) async {
      await openSettings(tester, 'models');
      await tap(tester, _key('roles-open'));
      await choose(tester, 'thinking-$role', level);
      await tap(tester, _key('roles-continue'));
    }

    void stillAnswering(String tag, String id) {
      expect(l.model.writing(tag), isTrue, reason: '$tag was ended');
      expect(
        l.shown == id ? l.c.value.isRunning : l.c.value.chats[id] == ChatActivity.working,
        isTrue,
        reason: 'the run of $tag',
      );
    }

    expect(await levelsOf('a'), [null, null, null]);
    final a = l.shown;
    await l.newChat();
    final b = await l.ask('b');
    final built = l.h.built.length;

    // While the chat on screen answers, the new agent waits.
    await roleLevel('smart', 'High');
    await roleLevel('medium', 'Low');
    expect(l.h.built.length, built);
    stillAnswering('a', a);
    stillAnswering('b', b);
    // Another chat is shown: it is made, and neither answer ends.
    await l.newChat();
    await l.until(() => l.h.built.length == built + 1, 'the agent with the levels');
    expect(l.h.config.stageThinking?['synthesizer'], 'high');
    expect(l.h.config.stageThinking?['executor'], 'low');
    stillAnswering('a', a);
    stillAnswering('b', b);
    expect(await levelsOf('c'), ['low', 'low', 'high']);
    await l.finish('c');

    // The chat on screen is idle, the two that answer are not shown: applied at once.
    await roleLevel('smart', 'Medium');
    await l.until(() => l.h.built.length == built + 2, 'the agent with the next level');
    stillAnswering('a', a);
    stillAnswering('b', b);
    // A chat that answered at the old level asks its next at the new one.
    await l.finish('a');
    await l.open(a);
    expect(await levelsOf('d'), ['low', 'low', 'medium']);

    // The chip in the chat is over both roles, for the next answer anywhere.
    l.c.setThinking('high');
    await l.newChat();
    await l.until(() => l.h.config.stageThinking == null, 'the agent without the levels');
    stillAnswering('b', b);
    stillAnswering('d', a);
    await l.finish('d');
    expect(await levelsOf('e'), ['high', 'high', 'high']);
    for (final tag in ['b', 'e']) {
      await l.finish(tag);
    }
    expect(tester.takeException(), isNull);
    await l.close();
  });

  testWidgets('a key removed: asked, every answer stopped, what was answered kept', (tester) async {
    final l = await lanes(tester, second: true);
    final (a, b) = await l.two();
    await openSettings(tester, 'providers');
    await tap(tester, _key('remove-key-google'));
    expect(_dialogText(tester), contains('The answers being written stop.'));
    await tap(tester, find.text('Cancel'));
    expect(l.model.writing('a') && l.model.writing('b'), isTrue);
    await tap(tester, _key('remove-key-google'));
    await tap(tester, _key('confirm-yes'));
    await l.until(() => !l.model.writing('a') && !l.model.writing('b'), 'both stopped');
    expect(await l.stored(a), contains('so far in a'));
    expect(await l.stored(b), contains('so far in b'));
    expect([for (final k in (await tester.runAsync(l.h.keys.bindings))!) k.ref], ['openai']);
    await tap(tester, _key('screen-close'));
    expect(_input, findsOneWidget, reason: 'the chat goes on with the other provider');
    await l.close();
  });

  testWidgets('a server removed: asked, every answer stopped, what was answered kept', (
    tester,
  ) async {
    final (l, provider) = await onOwnServer(tester, second: true);
    final (a, b) = await l.two();
    await openSettings(tester, 'providers');
    await tap(tester, _key('remove-key-$provider'));
    expect(_dialogText(tester), contains('The answers being written stop.'));
    await tap(tester, _key('confirm-yes'));
    await l.until(() => !l.model.writing('a') && !l.model.writing('b'), 'both stopped');
    expect(await l.stored(a), contains('so far in a'));
    expect(await l.stored(b), contains('so far in b'));
    await l.close();
  });

  testWidgets('no model of the server in use: its agent is kept while another chat answers', (
    tester,
  ) async {
    final (l, provider) = await onOwnServer(tester);
    final a = await l.ask('a');
    final agent = l.c;
    await l.newChat();
    await openSettings(tester, 'providers');
    await tap(tester, _key('server-models-$provider'));
    await tap(tester, _key('choose-models-$provider'));
    await tap(tester, _key('inuse-none'));
    expect(l.app.controller, same(agent));
    expect(l.model.writing('a'), isTrue);
    l.model.push('a', 'said to the end');
    await l.finish('a');
    // Then it goes: nothing is asked on a model that is off.
    await l.until(() => l.app.controller != agent, 'the agent let go');
    expect(await l.stored(a), contains('said to the end'));
    await l.close();
  });

  testWidgets('delete everything: asked, every run over before the wipe, nothing comes back', (
    tester,
  ) async {
    await _onMac(tester, () async {
      final l = await lanes(tester, distribution: _mac, heldWipe: true);
      final wipe = l.h.storage! as _HeldWipe;
      // A turn with a tool done: stopped, it is still kept in the agent's memory.
      final w = await l.waits('w');
      await l.approve();
      await l.until(() => l.model.writing('w'), 'the answer of w');
      await l.newChat();
      final (a, b) = await l.two();
      await openSettings(tester, 'app');
      // By the keyboard: the button keeps the focus.
      await tester.ensureVisible(_key('delete-all'));
      final label = find.descendant(of: _key('delete-all'), matching: find.byType(Text));
      Focus.of(tester.element(label)).requestFocus();
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await settle(tester);
      expect(_dialogText(tester), contains('The answers being written stop.'));
      l.model.push('a', ' and last');
      l.model.push('b', ' and last');
      await settle(tester);
      expect(await l.everything(), isNot(contains('and last')), reason: 'not written yet');
      final memory = wipe.memory.hold = Completer<void>();
      await tap(tester, _key('confirm-yes'));
      expect(l.model.writing('a') || l.model.writing('b') || l.model.writing('w'), isFalse);
      expect(wipe.asked, isFalse, reason: 'not while a run is still writing');
      memory.complete();
      await l.until(() => wipe.asked, 'the wipe');
      expect(await l.everything(), contains('[a] go'));
      expect(await l.everything(), isNot(contains('and last')), reason: 'no write from the press');

      // Meanwhile: no second press, no way out of the screen, no new chat to send in.
      final screens = l.app.screens;
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await settle(tester);
      expect(_key('confirm-dialog'), findsNothing, reason: 'by the keyboard');
      await tester.tap(_key('delete-all'), warnIfMissed: false);
      await settle(tester);
      expect(_key('confirm-dialog'), findsNothing, reason: 'by a press');
      await tester.tap(_key('screen-close'), warnIfMissed: false);
      await settle(tester);
      expect(l.app.screens, screens, reason: 'Close');
      await _back(tester);
      expect(l.app.screens, screens, reason: 'Back');
      await _macMenuPick(tester, 'newChat');
      expect(l.app.screens, screens, reason: 'the menu');

      wipe.go.complete();
      await l.until(() => _key('start-screen').evaluate().isNotEmpty, 'the start screen');
      await settle(tester);
      final left = await l.everything();
      for (final words in ['[a] go', '[b] go', '[w] go', 'so far in']) {
        expect(left, isNot(contains(words)));
      }
      for (final id in [a, b, w]) {
        expect(await tester.runAsync(() => ChatStore(l.h.db).get(id)), isNull);
      }
      // Over: the app takes presses again.
      await tap(tester, _key('provider-add-server'));
      expect(l.app.screens, isNotEmpty);
      await l.close();
    });
  });

  testWidgets('restore: asked, every chat stopped and saved, nothing written after', (
    tester,
  ) async {
    Uint8List? file;
    final l = await lanes(
      tester,
      saveBackup: (_, bytes) async {
        file = bytes;
        return true;
      },
      pickBackup: () async => file,
    );
    await openSettings(tester, 'app');
    await tap(tester, _key('backup-open'));
    await tap(tester, _key('backup-download'));
    await settle(tester);
    expect(file, isNotNull);
    await tap(tester, _key('backup-cancel'));
    await tap(tester, _key('screen-close'));
    final (a, b) = await l.two();
    await openSettings(tester, 'app');
    await tap(tester, _key('restore-open'));
    await tap(tester, _key('restore-choose'));
    await tap(tester, _key('restore-now'));
    await tap(tester, find.text('Cancel').last);
    expect(_key('restore-result'), findsNothing, reason: 'declined: nothing restored');
    expect(l.model.writing('a') && l.model.writing('b'), isTrue);
    await tap(tester, _key('restore-now'));
    await tap(tester, _key('confirm-yes'));
    await l.until(() => _key('restore-result').evaluate().isNotEmpty, 'restored');
    expect(l.model.writing('a') || l.model.writing('b'), isFalse);
    await tap(tester, _key('restore-restart'));
    await l.until(() => _input.evaluate().isNotEmpty, 'the app again');
    for (final (id, tag) in [(a, 'a'), (b, 'b')]) {
      final kept = await l.stored(id);
      expect(kept, contains('so far in $tag'), reason: 'saved before the restore wrote');
      expect(kept, isNot(contains('"stopped":true')), reason: 'nothing written after it');
    }
    await l.close();
  });

  testWidgets('restore: Back on its result restarts the app, and chats are saved again', (
    tester,
  ) async {
    Uint8List? file;
    final l = await lanes(
      tester,
      size: phone,
      saveBackup: (_, bytes) async {
        file = bytes;
        return true;
      },
      pickBackup: () async => file,
    );
    await openSettings(tester, 'app');
    await tap(tester, _key('backup-open'));
    await tap(tester, _key('backup-download'));
    await settle(tester);
    await tap(tester, _key('backup-cancel'));
    await tap(tester, _key('restore-open'));
    await tap(tester, _key('restore-choose'));
    await tap(tester, _key('restore-now'));
    await l.until(() => _key('restore-result').evaluate().isNotEmpty, 'restored');
    final before = l.app.controller;
    await _back(tester);
    await l.until(
      () => l.app.controller != before && _input.evaluate().isNotEmpty,
      'the app started again',
    );
    final c = await l.ask('c');
    l.model.push('c', 'kept after the restore');
    await l.finish('c');
    await l.until(() => !l.c.value.isRunning, 'the run over');
    expect(await l.stored(c), contains('kept after the restore'));
    await l.close();
  });

  testWidgets('quit: asked while a chat that is not shown answers', (tester) async {
    final l = await lanes(tester);
    final a = await l.ask('a');
    await l.newChat();
    l.model.push('a', 'so far in a');
    await settle(tester);
    expect(await l.stored(a), isNot(contains('so far in a')), reason: 'not written yet');
    var quit = _Quit(tester);
    await settle(tester);
    expect(find.text('Quit now?'), findsOneWidget);
    await tap(tester, find.text('Cancel'));
    expect(quit.answer, AppExitResponse.cancel);
    expect(l.model.writing('a'), isTrue);
    quit = _Quit(tester);
    await settle(tester);
    // Asked again meanwhile: the dialog open decides.
    final again = _Quit(tester);
    await settle(tester);
    expect(again.answer, AppExitResponse.cancel);
    expect(_key('confirm-dialog'), findsOneWidget);
    await tap(tester, _key('confirm-yes'));
    await l.until(() => quit.answer != null, 'the answer');
    expect(quit.answer, AppExitResponse.exit);
    expect(await l.stored(a), contains('so far in a'));
    // Nothing left to lose: it quits without a question.
    final idle = _Quit(tester);
    await settle(tester);
    expect(idle.answer, AppExitResponse.exit);
    expect(_key('confirm-dialog'), findsNothing);
    await l.close();
  });

  testWidgets('quit: words typed in a chat that is not shown are asked about', (tester) async {
    final l = await lanes(tester, size: phone);
    final a = await l.ask('a');
    await l.finish('a');
    await tester.enterText(_input, 'typed and not sent');
    await settle(tester);
    await l.newChat();
    expect(_box, isEmpty);
    final quit = _Quit(tester);
    await settle(tester);
    expect(_key('confirm-dialog'), findsOneWidget);
    await tap(tester, find.text('Cancel'));
    expect(quit.answer, AppExitResponse.cancel);
    await l.open(a);
    expect(_box, 'typed and not sent');
    await l.close();
  });

  testWidgets('the web page asks before it goes while a hidden chat answers or holds words', (
    tester,
  ) async {
    bool Function()? losing;
    var taken = false;
    final l = await lanes(
      tester,
      askBeforeLeaving: (ask) {
        losing = ask;
        return () => taken = true;
      },
    );
    expect(losing!(), isFalse);
    await l.ask('a');
    await l.newChat();
    expect(losing!(), isTrue, reason: 'a run that is not shown');
    await l.finish('a');
    await l.until(() => !losing!(), 'the run over');
    final a = l.c.value.chats.keys.single;
    await tester.enterText(_input, 'left here');
    await settle(tester);
    await l.open(a);
    expect(_box, isEmpty);
    expect(losing!(), isTrue, reason: 'words that are not on the screen');
    await l.close();
    expect(taken, isTrue, reason: 'the question is taken back with the app');
  });

  testWidgets('a newer web build waits for a chat that is not shown', (tester) async {
    final page = _Page();
    final l = await lanes(tester, webBuild: page);
    await l.ask('a');
    await l.newChat();
    page.server = 'b2';
    await _lookAgain(tester);
    expect(page.reloads, 0);
    await l.finish('a');
    await tester.pump(const Duration(seconds: 2));
    await l.until(() => page.reloads == 1, 'the page loaded again');
    await l.close();
  });

  testWidgets('the person\'s Reload is not asked about by the browser as well', (tester) async {
    final page = _Page();
    bool Function()? losing;
    final l = await lanes(
      tester,
      webBuild: page,
      askBeforeLeaving: (ask) {
        losing = ask;
        return () {};
      },
    );
    await l.ask('a');
    await l.newChat();
    page.server = 'b2';
    await _lookAgain(tester);
    expect(losing!(), isTrue);
    await tap(tester, _key('web-update-reload'));
    await l.until(() => page.reloads == 1, 'the page loaded again');
    expect(losing!(), isFalse);
    await l.close();
  });

  testWidgets('an update waits for a chat that is not shown', (tester) async {
    final updater = FakeUpdater();
    final l = await lanes(
      tester,
      distribution: const Distribution(store: false, platform: TargetPlatform.linux),
      updater: updater,
    );
    await l.ask('a');
    await l.newChat();
    await tap(tester, _key('update-now'));
    expect(tester.widget<Text>(_key('update-text')).data, contains('Let what is running finish'));
    expect(updater.done, isNot(contains('quit')));
    await l.finish('a');
    await l.close();
  });

  testWidgets('Android\'s Back asks while a chat answers', (tester) async {
    final left = _leftApp(tester);
    final l = await lanes(tester, size: phone);
    final a = await l.ask('a');
    await l.newChat();
    l.model.push('a', 'so far in a');
    await settle(tester);
    expect(await l.stored(a), isNot(contains('so far in a')), reason: 'not written yet');
    await _back(tester);
    expect(find.text('Leave the app?'), findsOneWidget);
    await tap(tester, find.text('Cancel'));
    expect(left, isEmpty);
    expect(l.model.writing('a'), isTrue);
    await _back(tester);
    await tap(tester, _key('confirm-yes'));
    await l.until(() => left.isNotEmpty, 'the app left');
    expect(await l.stored(a), contains('so far in a'));
    // Nothing answering: Back is the system's, with no question.
    await _back(tester);
    expect(_key('confirm-dialog'), findsNothing);
    expect(left, hasLength(2));
    await l.close();
  });

  testWidgets('saved chats off: asked, the chats left stop, the one shown goes on', (tester) async {
    final l = await lanes(tester);
    final a = await l.ask('a');
    await l.newChat();
    await l.ask('b');
    l.model.push('a', 'so far in a');
    await settle(tester);
    expect(await l.stored(a), isNot(contains('so far in a')), reason: 'not written yet');
    await openSettings(tester, 'app');
    await tap(tester, _key('check-history'));
    expect(_dialogText(tester), contains('other chats cannot be opened'));
    await tap(tester, find.text('Cancel'));
    expect(l.app.settings.history, isTrue);
    expect(l.model.writing('a'), isTrue);
    await tap(tester, _key('check-history'));
    await tap(tester, _key('confirm-yes'));
    expect(l.app.settings.history, isFalse);
    await l.until(() => !l.model.writing('a'), 'stopped');
    expect(await l.stored(a), contains('so far in a'));
    expect(l.model.writing('b'), isTrue, reason: 'the one shown');
    expect(l.c.value.isRunning, isTrue);
    await l.finish('b');
    await l.close();
  });

  testWidgets('saved chats off: words typed in another chat alone are asked about as such', (
    tester,
  ) async {
    final l = await lanes(tester);
    await l.ask('a');
    await l.finish('a');
    await tester.enterText(_input, 'typed and not sent');
    await settle(tester);
    await l.newChat();
    await openSettings(tester, 'app');
    await tap(tester, _key('check-history'));
    expect(find.text('Drop what is typed?'), findsOneWidget);
    expect(_dialogText(tester), isNot(contains('answer')));
    await tap(tester, find.text('Cancel'));
    expect(l.app.settings.history, isTrue);
    await tap(tester, _key('check-history'));
    await tap(tester, _key('confirm-yes'));
    expect(l.app.settings.history, isFalse);
    await l.close();
  });

  testWidgets('the app put away writes what a chat that is not shown has so far', (tester) async {
    final l = await lanes(tester, size: phone);
    final a = await l.ask('a');
    await l.newChat();
    l.model.push('a', 'said while hidden');
    await settle(tester);
    expect(await l.stored(a), isNot(contains('said while hidden')));
    await _putAway(tester);
    expect(await l.stored(a), contains('said while hidden'));
    expect(l.model.writing('a'), isTrue, reason: 'it goes on, as the shown one does');
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await l.finish('a');
    await l.close();
  });

  testWidgets('a server connected while words wait in another chat: asked first', (tester) async {
    final l = await lanes(tester);
    await l.ask('a');
    await l.finish('a');
    await tester.enterText(_input, 'typed and not sent');
    await settle(tester);
    await l.newChat();
    await openConnect(tester, 'backend');
    await type(tester, 'backend', 'https://agents.example/api');
    await tap(tester, find.text('Connect'));
    expect(find.text('Drop what is typed?'), findsOneWidget);
    expect(_dialogText(tester), contains('What is typed in other chats is lost.'));
    expect(_dialogText(tester), isNot(contains('answer')));
    await tap(tester, find.text('Cancel'));
    expect(l.app.controller, isA<LocalAgentController>());
    await tap(tester, find.text('Connect'));
    await tap(tester, _key('confirm-yes'));
    await l.until(() => l.app.controller is RemoteAgentController, 'the server');
    await l.close();
  });

  testWidgets('an answer of an agent on a server: not asked about, a newer web build waits', (
    tester,
  ) async {
    final page = _Page();
    bool Function()? losing;
    final posted = <String>[];
    final (app, reply) = await _serverAnswering(
      tester,
      posted: posted,
      webBuild: page,
      askBeforeLeaving: (ask) {
        losing = ask;
        return () {};
      },
    );
    expect(losing!(), isFalse);
    page.server = 'b2';
    await _lookAgain(tester);
    expect(page.reloads, 0, reason: 'the page is not loaded again under an answer');
    final quit = _Quit(tester);
    await settle(tester);
    expect(_key('confirm-dialog'), findsNothing);
    expect(quit.answer, AppExitResponse.exit);
    final remote = app.controller! as RemoteAgentController;
    expect(remote.value.isRunning, isTrue);
    expect(posted.where((p) => p.endsWith('/stop')), isEmpty, reason: 'it goes on without the app');
    await tester.pumpWidget(const SizedBox());
    reply.complete(http.Response('{}', 500));
    await settle(tester);
  });

  testWidgets('an update waits for an answer of an agent on a server', (tester) async {
    final updater = FakeUpdater();
    final (_, reply) = await _serverAnswering(tester, updater: updater);
    await tap(tester, _key('update-now'));
    expect(tester.widget<Text>(_key('update-text')).data, contains('Let what is running finish'));
    expect(updater.done, isNot(contains('quit')));
    await tester.pumpWidget(const SizedBox());
    reply.complete(http.Response('{}', 500));
    await settle(tester);
  });

  testWidgets('a backup made first has what every chat has so far', (tester) async {
    Uint8List? file;
    final l = await lanes(
      tester,
      saveBackup: (_, bytes) async {
        file = bytes;
        return true;
      },
    );
    await l.two();
    await openSettings(tester, 'app');
    await tap(tester, _key('delete-all'));
    await tap(tester, find.text('Back up first'));
    l.model.push('a', ' and just now');
    l.model.push('b', ' and just now');
    await settle(tester);
    await tap(tester, _key('backup-download'));
    await settle(tester);
    final all = [
      for (final f in ZipDecoder().decodeBytes(file!))
        if (f.isFile) utf8.decode(f.content, allowMalformed: true),
    ].join('\n');
    expect(all, contains('so far in a and just now'));
    expect(all, contains('so far in b and just now'));
    await tap(tester, _key('backup-cancel'));
    if (_key('confirm-dialog').evaluate().isNotEmpty) await tap(tester, find.text('Cancel'));
    await l.finish('a');
    await l.finish('b');
    await l.close();
  });

  testWidgets('a server connected while chats answer: asked first', (tester) async {
    final l = await lanes(tester);
    final (a, b) = await l.two();
    await openConnect(tester, 'backend');
    await type(tester, 'backend', 'https://agents.example/api');
    await tap(tester, find.text('Connect'));
    expect(find.text('Stop the answers?'), findsOneWidget);
    await tap(tester, find.text('Cancel'));
    expect(l.app.controller, isA<LocalAgentController>());
    expect(l.model.writing('a') && l.model.writing('b'), isTrue);
    await tap(tester, find.text('Connect'));
    l.model.push('a', ' and last');
    l.model.push('b', ' and last');
    await settle(tester);
    await tap(tester, _key('confirm-yes'));
    await l.until(() => l.app.controller is RemoteAgentController, 'the server');
    expect(l.model.writing('a') || l.model.writing('b'), isFalse);
    expect(await l.stored(a), contains('so far in a and last'));
    expect(await l.stored(b), contains('so far in b and last'));
    await l.close();
  });

  testWidgets('the Mac menu\'s New Chat stops nothing', (tester) async {
    await _onMac(tester, () async {
      final l = await lanes(tester, distribution: _mac);
      final a = await l.ask('a');
      await _macMenuPick(tester, 'newChat');
      expect(l.shown, isNot(a));
      expect(l.model.writing('a'), isTrue);
      await l.finish('a');
      await l.close();
    });
  });

  testWidgets('saved chats off: the Mac menu\'s New Chat stops the answer, the words stay', (
    tester,
  ) async {
    await _onMac(tester, () async {
      final l = await lanes(tester, distribution: _mac);
      await openSettings(tester, 'app');
      await tap(tester, _key('check-history'));
      await tap(tester, _key('screen-close'));
      expect(l.app.settings.history, isFalse);
      final a = await l.ask('a');
      await tester.enterText(_input, 'typed meanwhile');
      await settle(tester);
      await _macMenuPick(tester, 'newChat');
      expect(l.shown, isNot(a));
      await l.until(() => !l.model.writing('a'), 'stopped: there is no way back to it');
      expect(_box, 'typed meanwhile', reason: 'no chat to go back to holds it');
      // Cleared, nothing is left to lose.
      await tester.enterText(_input, '');
      await settle(tester);
      final quit = _Quit(tester);
      await settle(tester);
      expect(_key('confirm-dialog'), findsNothing);
      expect(quit.answer, AppExitResponse.exit);
      await l.close();
    });
  });

  testWidgets('the MCP screen leaves a question of a chat that is not shown in that chat', (
    tester,
  ) async {
    final servers = _Servers();
    addTearDown(servers.dispose);
    final l = await lanes(
      tester,
      servers: servers,
      options: {'mcp': 'https://mcp.example.test/mcp', 'mcpTry': 'form'},
    );
    expect(find.byType(McpScreen), findsOneWidget);
    // The chats are driven under the screen; a consent's id stands for any request of a run.
    unawaited(l.c.run('[w1] go'));
    await l.until(() => l.c.value.pendingApprovals.isNotEmpty, 'the card of w1');
    final card = l.c.value.pendingApprovals.single.id;
    l.c.loadChat('another', messages: const []);
    await settle(tester);
    servers.ask([card, 'of-nobody']);
    await settle(tester);
    expect(find.textContaining('Question of-nobody'), findsOneWidget);
    expect(find.textContaining('Question $card'), findsNothing);
    await l.close();
  });
}
