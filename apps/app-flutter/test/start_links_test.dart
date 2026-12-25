// What a link's start-up options may do by themselves (`start_options.dart`, `demo_app.dart`):
// nothing that reaches another machine without the person's yes, nothing kept that they did not
// add, no tool called. The build's own options (--dart-define) act as before.

import 'dart:convert';

import 'package:dudko_agent_app/app/i18n.dart';
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/mcp_address.dart';
import 'package:dudko_agent_app/search/index.dart' show SearchSources;
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/settings/models.dart' show serverModelOptionId;
import 'package:dudko_agent_app/start_options.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart' show PlatformException;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart'
    show Harness, fakeKey, harness, openConnect, openSettings, pumpApp, settle, tap, type;

const _backend = 'https://agents.example/api';
const _mcp = 'https://mcp.example/mcp';
final _dialog = find.byKey(const ValueKey('confirm-dialog'));
final _yes = find.byKey(const ValueKey('confirm-yes'));

/// An MCP server with one tool, `ping`; every method it was asked is kept.
class _Server {
  final asked = <String>[];
  late final client = MockClient((request) async {
    if (request.method != 'POST') return http.Response('', 405);
    final msg = (jsonDecode(request.body) as Map).cast<String, Object?>();
    final method = '${msg['method']}';
    asked.add(method);
    if (msg['id'] == null) return http.Response('', 202);
    final result = switch (method) {
      'initialize' => {
        'protocolVersion': '2025-11-25',
        'capabilities': {'tools': <String, Object?>{}},
        'serverInfo': {'name': 'fake', 'version': '1'},
      },
      'tools/list' => {
        'tools': [
          {
            'name': 'ping',
            'inputSchema': {'type': 'object'},
          },
        ],
      },
      'tools/call' => {
        'content': [
          {'type': 'text', 'text': 'pong'},
        ],
      },
      _ => null,
    };
    return http.Response(
      jsonEncode({
        'jsonrpc': '2.0',
        'id': msg['id'],
        'result': ?result,
        if (result == null) 'error': {'code': -32601, 'message': 'no such method'},
      }),
      200,
      headers: {'content-type': 'application/json'},
    );
  });
}

AppMcpServers _servers(_Server server, [MemoryVaultForTests? vault]) => AppMcpServers(
  vault: vault ?? MemoryVaultForTests(),
  redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
  httpClient: server.client,
);

Future<ModelChoice> _saved(WidgetTester tester, Harness h) async =>
    (await tester.runAsync(() => SettingsStore(SembastRecords.main(h.db)).loadModel()))!;

Future<void> _save(WidgetTester tester, Harness h, ModelChoice choice) async =>
    tester.runAsync(() => SettingsStore(SembastRecords.main(h.db)).saveModel(choice));

/// Every request a server would have had.
MockClient _agent(List<Uri> seen) => MockClient((request) async {
  seen.add(request.url);
  return http.Response('{}', 500);
});

Future<DemoAppState> _open(
  WidgetTester tester,
  Harness h, {
  Map<String, String> options = const {},
  bool link = true,
  McpServers? servers,
  http.Client? remoteClient,
}) async {
  final app = await pumpApp(
    tester,
    h,
    options: options,
    linked: link ? options.keys.toSet() : const {},
    servers: servers,
    remoteClient: remoteClient ?? _agent([]),
  );
  await settle(tester);
  return app;
}

void main() {
  test('the options a link gave are told apart from the build\'s', () {
    final launch = startOptions(
      Uri.parse('https://x.example/?backend=https://a.example&mcp=open&context=page&lang='),
      {'mcp': 'https://b.example'},
    );
    expect(launch.options['backend'], 'https://a.example');
    expect(launch.options['mcp'], 'https://b.example', reason: 'the caller\'s on top');
    expect(launch.options.containsKey('context'), isFalse, reason: 'never from the address');
    expect(launch.linked, {'backend'});
  });

  testWidgets('a link\'s server: asked with its address; a no connects to nothing', (tester) async {
    final h = await harness(tester);
    final seen = <Uri>[];
    final app = await _open(
      tester,
      h,
      options: const {'backend': _backend, 'ask': 'hello'},
      remoteClient: _agent(seen),
    );
    expect(_dialog, findsOneWidget);
    expect(find.textContaining(_backend), findsOneWidget);
    expect(app.controller, isA<LocalAgentController>());
    expect(seen, isEmpty, reason: 'nothing before the answer');
    await tap(tester, find.text('Cancel'));
    expect(app.controller, isA<LocalAgentController>());
    expect(seen, isEmpty);
    expect((await _saved(tester, h)).backend, isEmpty);
  });

  testWidgets('a link\'s server: a yes connects for the visit, never kept', (tester) async {
    final h = await harness(tester);
    await _save(tester, h, const ModelChoice(backend: 'https://mine.example'));
    final kept = await _saved(tester, h);
    final app = await _open(tester, h, options: const {'backend': _backend});
    await tap(tester, _yes);
    expect(app.controller, isA<RemoteAgentController>());
    var saved = await _saved(tester, h);
    expect((saved.id, saved.backend), (kept.id, 'https://mine.example'));
    // Disconnect and a key change: still not kept.
    await openConnect(tester, 'backend');
    await tap(tester, find.text('Disconnect'));
    saved = await _saved(tester, h);
    expect(saved.backend, 'https://mine.example');
    // The person's own press on Connect makes it theirs.
    await tap(tester, find.text('Connect'));
    saved = await _saved(tester, h);
    expect((saved.id, saved.backend), (serverModelOptionId, _backend));
  });

  testWidgets('a link to the server already saved is not asked about', (tester) async {
    final h = await harness(tester);
    await _save(tester, h, const ModelChoice(backend: _backend));
    final app = await _open(tester, h, options: const {'backend': _backend});
    expect(_dialog, findsNothing);
    expect(app.controller, isA<RemoteAgentController>());
  });

  testWidgets('the build\'s server is connected to without a question', (tester) async {
    final h = await harness(tester);
    final app = await _open(tester, h, options: const {'backend': _backend}, link: false);
    expect(_dialog, findsNothing);
    expect(app.controller, isA<RemoteAgentController>());
  });

  testWidgets('a link\'s MCP server: asked with its address; a no adds nothing', (tester) async {
    final h = await harness(tester);
    final server = _Server();
    final vault = MemoryVaultForTests();
    final servers = _servers(server, vault);
    await _open(tester, h, options: const {'mcp': _mcp, 'mcpTry': 'ping'}, servers: servers);
    expect(_dialog, findsOneWidget);
    expect(find.textContaining(_mcp), findsOneWidget);
    expect(server.asked, isEmpty, reason: 'not even connected');
    await tap(tester, find.text('Cancel'));
    expect(servers.servers, isEmpty);
    expect(vault.raw, isEmpty);
    expect(server.asked, isEmpty);
  });

  testWidgets('a link\'s MCP server added on a yes: its tool picked, never called', (tester) async {
    final h = await harness(tester);
    final server = _Server();
    final servers = _servers(server);
    await _open(tester, h, options: const {'mcp': _mcp, 'mcpTry': 'ping'}, servers: servers);
    await tap(tester, _yes);
    await settle(tester);
    expect(servers.server('demo')?.spec.url, _mcp);
    expect(server.asked, contains('tools/list'));
    expect(find.text('demo__ping'), findsWidgets, reason: 'the tool is picked');
    expect(server.asked, isNot(contains('tools/call')));
    await tap(tester, find.text('Call'));
    expect(server.asked.where((m) => m == 'tools/call'), hasLength(1));
  });

  testWidgets('a link\'s mcpTry never calls a tool of a server already there', (tester) async {
    final h = await harness(tester);
    final server = _Server();
    final servers = _servers(server);
    await tester.runAsync(
      () => servers.add(const McpServerSpec(name: 'demo', url: _mcp, protocol: 'auto')),
    );
    await _open(tester, h, options: const {'mcp': 'open', 'mcpTry': 'ping'}, servers: servers);
    expect(find.text('demo__ping'), findsWidgets);
    expect(server.asked, isNot(contains('tools/call')));
  });

  testWidgets('the build\'s MCP server is added and its tool called, as before', (tester) async {
    final h = await harness(tester);
    final server = _Server();
    final servers = _servers(server);
    await _open(
      tester,
      h,
      options: const {'mcp': _mcp, 'mcpTry': 'ping'},
      link: false,
      servers: servers,
    );
    await settle(tester);
    expect(_dialog, findsNothing);
    expect(server.asked.where((m) => m == 'tools/call'), hasLength(1));
  });

  test('plain http is asked about beyond this device and the local network only', () {
    for (final url in [
      'http://localhost:1',
      'http://127.0.0.1/mcp',
      'http://[::1]/mcp',
      'http://10.1.2.3',
      'http://172.31.0.1',
      'http://192.168.1.20:8080',
      'http://169.254.1.1',
      'http://[fd00::1]',
      'http://[fe80::1]',
      'http://[::ffff:192.168.0.1]',
      'http://nas.local',
      'http://box.home.arpa',
      'https://example.com',
    ]) {
      expect(plainHttpBeyondLocal(url), isFalse, reason: url);
    }
    for (final url in [
      'http://example.com/mcp',
      'http://172.32.0.1',
      'http://8.8.8.8',
      'http://[2001:db8::1]',
      'http://[::ffff:8.8.8.8]',
      'http://localhost.example.com',
      'http://192.168.1.20.example.com',
    ]) {
      expect(plainHttpBeyondLocal(url), isTrue, reason: url);
    }
  });

  testWidgets('a plain http server elsewhere is added only on a yes', (tester) async {
    final h = await harness(tester);
    final server = _Server();
    final servers = _servers(server);
    await _open(tester, h, servers: servers);
    const spec = McpServerSpec(name: 'far', url: 'http://mcp.example/mcp');
    Object? refused;
    var adding = servers.add(spec).catchError((Object e) => refused = e);
    await settle(tester);
    expect(_dialog, findsOneWidget);
    expect(find.textContaining('http://mcp.example/mcp'), findsOneWidget);
    await tap(tester, find.text('Cancel'));
    await tester.runAsync(() => adding);
    expect(refused, isA<McpNotAdded>());
    expect('$refused', tr('fl.mcp.notAdded'));
    expect(servers.servers, isEmpty);
    expect(server.asked, isEmpty);
    adding = servers.add(spec);
    await settle(tester);
    await tap(tester, _yes);
    await tester.runAsync(() => adding);
    expect(servers.server('far'), isNotNull);
    // On the local network: no question.
    await tester.runAsync(
      () => servers.add(const McpServerSpec(name: 'near', url: 'http://192.168.0.2/mcp')),
    );
    expect(_dialog, findsNothing);
    expect(servers.server('near'), isNotNull);
  });

  testWidgets('saved MCP servers that cannot be read are said, and not written over', (
    tester,
  ) async {
    final h = await harness(tester);
    final vault = MemoryVaultForTests();
    final server = _Server();
    // What `McpServers` keeps its list under, damaged.
    await tester.runAsync(() async {
      final first = _servers(server, vault);
      await first.add(const McpServerSpec(name: 'mine', url: _mcp));
      for (final id in await vault.listSecretIds()) {
        await vault.setSecret(id, '{damaged');
      }
    });
    final before = Map.of(vault.raw);
    await _open(
      tester,
      h,
      options: const {'mcp': 'https://other.example/mcp'},
      link: false,
      servers: _servers(server, vault),
    );
    expect(find.text(tr('fl.mcp.loadFailed')), findsOneWidget);
    expect(vault.raw, before);
  });

  testWidgets('a vault that refuses: the key is not reported as saved', (tester) async {
    final db = await harness(tester, googleKey: false);
    final refusing = _RefusingVault();
    final h = Harness(db.db, refusing);
    final app = await pumpApp(tester, h);
    // Nothing connected: the start screen's Google.
    await tap(tester, find.byKey(const ValueKey('provider-google')));
    await type(tester, 'key-input', fakeKey);
    await tap(tester, find.byKey(const ValueKey('key-connect')));
    await settle(tester);
    expect(refusing.refused, 1, reason: 'the save was tried');
    expect(find.text(tr('fl.key.saveFailed')), findsOneWidget);
    expect(find.byKey(const ValueKey('roles-continue')), findsNothing, reason: 'not connected');
    expect(refusing.raw, isEmpty);
    expect(app.controller, isA<LocalAgentController>());
  });

  testWidgets('delete everything says what a refusing vault still holds', (tester) async {
    final first = await harness(tester, googleKey: false);
    final vault = _NoDelete();
    final h = Harness(first.db, vault);
    await tester.runAsync(
      () => h.keys.saveKey(ref: 'google', providerType: 'google', apiKey: fakeKey),
    );
    await pumpApp(tester, h);
    await openSettings(tester, 'app');
    await tap(tester, find.byKey(const ValueKey('delete-all')));
    await tap(tester, _yes);
    await settle(tester);
    expect(find.text(tr('fl.storage.deleteFailedTitle')), findsOneWidget);
    expect(find.textContaining(tr('fl.delete.leftKeys')), findsOneWidget);
    expect(vault.raw, isNotEmpty);
    // It lets go now: trying again removes what was left.
    vault.refuses = false;
    await tap(tester, _yes);
    await settle(tester);
    expect(vault.raw, isEmpty);
    expect(_dialog, findsNothing);
  });

  testWidgets('delete everything removes what a damaged vault record hides', (tester) async {
    final h = await harness(tester);
    final vault = MemoryVaultForTests();
    await tester.runAsync(() => vault.setSecret('mcp:left-behind', '{damaged'));
    await pumpApp(tester, h, servers: _servers(_Server(), vault));
    await openSettings(tester, 'app');
    await tap(tester, find.byKey(const ValueKey('delete-all')));
    await tap(tester, _yes);
    await settle(tester);
    expect(vault.raw, isEmpty);
    expect(h.vault.raw, isEmpty);
  });

  testWidgets('the files and chats are read when search by meaning is shown, not at each build', (
    tester,
  ) async {
    final first = await harness(tester);
    final storage = _CountingStorage(first.db);
    final h = Harness(first.db, first.vault, storage: storage);
    final app = await pumpApp(tester, h);
    await openSettings(tester, 'memory');
    final shown = storage.passes;
    expect(shown, greaterThan(0));
    for (var i = 0; i < 3; i++) {
      // ignore: invalid_use_of_protected_member
      app.setState(() {});
      await settle(tester);
    }
    expect(storage.passes, shown);
    // Turned on again: read again.
    await tap(tester, find.byKey(const ValueKey('check-localSearch')));
    await tap(tester, find.byKey(const ValueKey('check-localSearch')));
    expect(storage.passes, greaterThan(shown));
  });
}

/// A keychain that refuses every write, as macOS does a build without the entitlement to it.
class _RefusingVault extends MemoryVaultForTests {
  var refused = 0;

  @override
  Future<void> setSecret(String id, String value) async {
    refused += 1;
    throw PlatformException(code: 'Unexpected security result code', details: -34018);
  }
}

/// A vault that lets nothing be removed while [refuses].
class _NoDelete extends MemoryVaultForTests {
  var refuses = true;

  @override
  Future<void> deleteSecret(String id) async {
    if (refuses) throw PlatformException(code: 'refused');
    await super.deleteSecret(id);
  }
}

/// The storage, counting how often the search reads the files over.
class _CountingStorage extends SembastStorage {
  _CountingStorage(super.db);
  var passes = 0;

  @override
  SearchSources searchSources(VirtualFileSystem files) {
    final s = super.searchSources(files);
    return SearchSources(
      listFiles: () {
        passes += 1;
        return s.listFiles();
      },
      readFile: s.readFile,
      listChats: s.listChats,
      chat: s.chat,
      sigNow: s.sigNow,
    );
  }
}
