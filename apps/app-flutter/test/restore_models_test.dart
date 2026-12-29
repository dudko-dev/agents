// A backup made on one device and restored on another: every provider's models are there after
// "Restart the app", the chat answers with what it answered with, and a list of models that could
// not be read is said, and read again by itself.

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent_app/backup/format.dart';
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/start.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show McpServerSpec, McpServers, MemoryVaultForTests;
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'demo_app_test.dart' show Harness, harness, openSettings, pumpApp, settle, tap, type;
import 'helpers/scripted_gateway.dart';

const _passphrase = 'correct horse battery staple';
const _anthropicKey = 'sk-ant-not-a-key-0001';

Finder _secret(String key) =>
    find.descendant(of: find.byKey(ValueKey(key)), matching: find.byType(EditableText));

/// The phone: Google AI and Anthropic connected.
Future<(Harness, DemoAppState, Uint8List Function())> _phone(WidgetTester tester) async {
  Uint8List? file;
  final h = await harness(tester);
  await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: _anthropicKey);
  final app = await pumpApp(
    tester,
    h,
    saveBackup: (_, bytes) async {
      file = bytes;
      return true;
    },
  );
  return (h, app, () => file!);
}

Future<void> _backUp(WidgetTester tester) async {
  await openSettings(tester, 'app');
  await tap(tester, find.byKey(const ValueKey('backup-open')));
  await tester.enterText(_secret('backup-passphrase'), _passphrase);
  await tester.enterText(_secret('backup-passphrase-again'), _passphrase);
  await tap(tester, find.byKey(const ValueKey('backup-download')));
  await settle(tester);
}

Future<void> _restore(WidgetTester tester) async {
  await tap(tester, find.byKey(const ValueKey('restore-start-open')));
  await tap(tester, find.byKey(const ValueKey('restore-choose')));
  await tester.enterText(_secret('restore-passphrase'), _passphrase);
  await tap(tester, find.byKey(const ValueKey('restore-now')));
  await settle(tester);
  await tap(tester, find.byKey(const ValueKey('restore-restart')));
  await settle(tester);
}

/// The harness's listings, with Anthropic's refused while [refused] says so.
http.Client _flaky(Harness h, http.Response? Function() refused) => MockClient((request) async {
  if (request.url.host == 'api.anthropic.com') {
    if (refused() case final answer?) return answer;
  }
  return http.Response.fromStream(await h.listings.client.send(_copy(request)));
});

http.Request _copy(http.Request r) => http.Request(r.method, r.url)
  ..headers.addAll(r.headers)
  ..bodyBytes = r.bodyBytes;

/// A vault that refuses to remove, [refusals] times.
class _Refusing extends MemoryVaultForTests {
  int refusals = 0;

  @override
  Future<void> deleteSecret(String id) async {
    if (refusals > 0) {
      refusals--;
      throw StateError('busy');
    }
    await super.deleteSecret(id);
  }
}

void main() {
  testWidgets('restored: every provider has its models, the chat is on what it was on', (
    tester,
  ) async {
    final (_, phone, file) = await _phone(tester);
    await openSettings(tester, 'providers');
    await tap(tester, find.byKey(const ValueKey('use-anthropic')));
    final model = phone.listings.of('anthropic')!.models.first.id;
    await tester.runAsync(() async {
      await phone.listings.choose('smart', (provider: 'anthropic', id: model));
      await phone.listings.setChatModel((provider: 'anthropic', id: model));
      await phone.listings.tune('anthropic', model, {'window': 50000});
    });
    await _backUp(tester);

    final h = await harness(tester, googleKey: false);
    final app = await pumpApp(tester, h, pickBackup: () async => file());
    await _restore(tester);
    expect(app.choice.id, 'anthropic');
    expect(app.listings.wasRead('google'), isTrue);
    expect(app.listings.wasRead('anthropic'), isTrue);
    expect(app.listings.across, isFalse, reason: 'not Auto across providers: Anthropic alone');
    expect(app.listings.choices, {'smart': (provider: 'anthropic', id: model)});
    expect(app.listings.chatModel, (provider: 'anthropic', id: model));
    expect(app.listings.tuningOf('anthropic', model).window, 50000);
  });

  testWidgets('models that could not be read: why, with the provider, and read on a press', (
    tester,
  ) async {
    final (_, _, file) = await _phone(tester);
    await openSettings(tester, 'providers');
    await tap(tester, find.byKey(const ValueKey('use-anthropic')));
    await _backUp(tester);

    final h = await harness(tester, googleKey: false);
    var down = true;
    final app = await pumpApp(
      tester,
      h,
      pickBackup: () async => file(),
      listingClient: _flaky(h, () => down ? http.Response('{}', 403) : null),
    );
    await _restore(tester);
    const why = ValueKey('unread-providers-anthropic');
    await openSettings(tester, 'providers');
    expect(find.byKey(why), findsOneWidget);
    expect(find.byKey(const ValueKey('unread-providers-google')), findsNothing);
    expect(find.textContaining('Anthropic: '), findsOneWidget);
    // The chat's own waits for it: not told to connect what is connected.
    await openSettings(tester, 'models');
    expect(find.byKey(const ValueKey('unread-models-anthropic')), findsOneWidget);
    expect(find.textContaining('connect Anthropic in Providers'), findsNothing);
    // A refusal is not asked again by itself.
    await tester.pump(const Duration(minutes: 5));
    await settle(tester);
    expect(app.listings.wasRead('anthropic'), isFalse);
    down = false;
    await tap(tester, find.byKey(const ValueKey('read-models-anthropic')));
    expect(app.listings.wasRead('anthropic'), isTrue);
    expect(find.byKey(const ValueKey('unread-models-anthropic')), findsNothing);
  });

  testWidgets('a key refused while its models are still listed: said on that device too', (
    tester,
  ) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: _anthropicKey);
    http.Response? answer;
    final app = await pumpApp(tester, h, listingClient: _flaky(h, () => answer));
    expect(app.listings.wasRead('anthropic'), isTrue);
    await openSettings(tester, 'providers');
    const why = ValueKey('unread-providers-anthropic');
    // Not reached for a moment: the models are there, nothing to say.
    for (final (status, said) in [(503, findsNothing), (401, findsOneWidget)]) {
      answer = http.Response('{}', status);
      await app.refreshModels('anthropic').catchError((Object _) {});
      await settle(tester);
      expect(find.byKey(why), said, reason: '$status');
      expect(app.listings.wasRead('anthropic'), isTrue);
    }
    answer = null;
    await tap(tester, find.byKey(const ValueKey('read-providers-anthropic')));
    expect(find.byKey(why), findsNothing);
  });

  testWidgets('three keys, one of the gateway: over real files, after "Delete everything", and at '
      'the next start', (tester) async {
    final gateway = ScriptedGateway();
    http.Client both(Harness h) => MockClient((request) async {
      final own = request.url.host == Uri.parse(gatewayRoot).host;
      return http.Response.fromStream(
        await (own ? gateway.client : h.listings.client).send(_copy(request)),
      );
    });
    Uint8List? file;
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: _anthropicKey);
    await pumpApp(
      tester,
      h,
      listingClient: both(h),
      modelClient: both(h),
      saveBackup: (_, bytes) async {
        file = bytes;
        return true;
      },
    );
    await openSettings(tester, 'providers');
    await tap(tester, find.byKey(const ValueKey('connect-cloudflare-gateway')));
    await type(tester, 'gateway-url', '$gatewayRoot/compat');
    await type(tester, 'gateway-token', 'Bearer $gwToken');
    await tap(tester, find.byKey(const ValueKey('gateway-connect')));
    await settle(tester);
    await tap(tester, find.byKey(const ValueKey('roles-continue')));
    await openSettings(tester, 'providers');
    await tap(tester, find.byKey(const ValueKey('use-anthropic')));
    await _backUp(tester);

    final dir = Directory.systemTemp.createTempSync('restore-models-');
    addTearDown(() => dir.deleteSync(recursive: true));
    Future<AppStorage> open() async => (await tester.runAsync(
      () => startStorage(
        databaseName: 'dudko-agent-demo.db',
        options: StorageStartOptions(supportPath: dir.path, log: (_) {}),
      ),
    ))!.storage;
    Future<void> disk() async {
      for (var i = 0; i < 6; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
        await settle(tester);
      }
    }

    void whole(DemoAppState app) {
      expect(app.choice.id, 'anthropic');
      expect(app.listings.across, isFalse);
      for (final p in ['google', 'anthropic', 'cloudflare-gateway']) {
        expect(app.listings.wasRead(p), isTrue, reason: p);
        expect(app.listings.errorOf(p), isNull, reason: p);
      }
    }

    var storage = await open();
    final to = await harness(tester, storage: storage);
    var app = await pumpApp(
      tester,
      to,
      listingClient: both(to),
      modelClient: both(to),
      pickBackup: () async => file,
    );
    await disk();
    await openSettings(tester, 'app');
    await tap(tester, find.byKey(const ValueKey('delete-all')));
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    await disk();
    await tap(tester, find.byKey(const ValueKey('restore-start-open')));
    await tap(tester, find.byKey(const ValueKey('restore-choose')));
    await disk();
    await tester.enterText(_secret('restore-passphrase'), _passphrase);
    await tap(tester, find.byKey(const ValueKey('restore-now')));
    await disk();
    await tap(tester, find.byKey(const ValueKey('restore-restart')));
    await disk();
    whole(app);

    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(storage.close);
    storage = await open();
    final again = Harness(to.db, to.vault, storage: storage);
    app = await pumpApp(tester, again, listingClient: both(again), modelClient: both(again));
    await disk();
    whole(app);
    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(storage.close);
  });

  testWidgets('a failure that passes is read again by itself', (tester) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: _anthropicKey);
    var tries = 0;
    final app = await pumpApp(
      tester,
      h,
      listingClient: _flaky(h, () => ++tries <= 2 ? http.Response('{}', 503) : null),
    );
    expect(app.listings.errorOf('anthropic')?.code, 'server');
    await tester.pump(const Duration(seconds: 2));
    await settle(tester);
    expect((tries, app.listings.wasRead('anthropic')), (2, false));
    await tester.pump(const Duration(seconds: 10));
    await settle(tester);
    expect(app.listings.wasRead('anthropic'), isTrue);
    expect(app.listings.errorOf('anthropic'), isNull);
  });

  testWidgets('delete everything: a keychain that refuses for a moment is asked again', (
    tester,
  ) async {
    final h = await harness(tester, googleKey: false);
    final vault = _Refusing();
    final again = Harness(h.db, vault);
    await again.keys.saveKey(ref: 'google', providerType: 'google', apiKey: 'not-a-key');
    final servers = McpServers(vault: vault, redirectUrl: 'dudkoagent://oauth');
    addTearDown(servers.dispose);
    await servers.add(
      const McpServerSpec(name: 'docs', url: 'https://docs.example/mcp', enabled: false),
    );
    await pumpApp(tester, again, servers: servers);
    await openSettings(tester, 'app');
    // The server's own removal is refused, then the sweep's first tries.
    vault.refusals = 3;
    await tap(tester, find.byKey(const ValueKey('delete-all')));
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    await settle(tester);
    expect(vault.refusals, 0);
    expect(vault.raw, isEmpty);
    expect(find.byKey(const ValueKey('confirm-dialog')), findsNothing, reason: 'nothing to ask');
    expect(servers.servers, isEmpty, reason: 'nor is a server left on the screen');
    expect(find.byKey(const ValueKey('start-screen')), findsOneWidget);
  });

  testWidgets('delete everything: a keychain that goes on refusing is told with its own words', (
    tester,
  ) async {
    final h = await harness(tester, googleKey: false);
    final vault = _Refusing();
    final again = Harness(h.db, vault);
    await again.keys.saveKey(ref: 'google', providerType: 'google', apiKey: 'not-a-key');
    await pumpApp(tester, again);
    await openSettings(tester, 'app');
    vault.refusals = 1000;
    await tap(tester, find.byKey(const ValueKey('delete-all')));
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    await settle(tester);
    await settle(tester);
    expect(find.textContaining('Bad state: busy'), findsOneWidget);
    // Asked again, and it goes this time.
    vault.refusals = 0;
    await tap(tester, find.byKey(const ValueKey('confirm-yes')));
    await settle(tester);
    expect(vault.raw, isEmpty);
    expect(find.byKey(const ValueKey('start-screen')), findsOneWidget);
  });

  test('the role choices are in the settings: what is not a choice is left out', () {
    final settings = withRoleSettings(
      {
        'v': 2,
        'set': {'lang': 'en'},
      },
      {
        'roles': {
          'smart': {'provider': 'anthropic', 'id': 'a'},
          'medium': {'provider': 'nobody', 'id': 'a'},
          'cheap': {'provider': 'google', 'id': 'x' * 201},
          'other': {'provider': 'google', 'id': 'a'},
        },
        'across': true,
        'chat': 'text',
      },
      {
        'google|m': {'window': 50000},
        'broken': {'window': 50000},
      },
    );
    final read = jsonDecode(jsonEncode(settings));
    expect(roleSettingsOf(read), {
      'roles': {
        'smart': {'provider': 'anthropic', 'id': 'a'},
      },
      'across': true,
    });
    expect(tuningSettingsOf(read), {
      'google|m': {'window': 50000},
    });
    // The settings themselves are read as before.
    expect(checkSettings(read).value, {'lang': 'en'});
    // A backup of an earlier version has none.
    expect(roleSettingsOf({'v': 2, 'set': <String, Object?>{}}), isNull);
  });
}
