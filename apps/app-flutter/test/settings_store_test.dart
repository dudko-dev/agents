// GUARD: a key is only ever in the vault. What the settings write to the demo's database is
// built field by field from the known settings, an address is stored without credentials, and a
// text that looks like a credential is not written down - whatever was put into the settings.
// The widget half (a key typed into the page's key form) is in `demo_app_test.dart`.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/look.dart';
import 'package:dudko_agent_app/app/providers.dart';
import 'package:dudko_agent_app/servers/own_server.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

// Shaped like keys, made here: no real credential is in this file.
final fakeKey = 'sk-${'t3st' * 8}';
final fakeGoogleKey = 'AIza${'Zz09' * 9}';

Future<String> dump(Database db) async {
  final records = await StoreRef<String, Object?>.main().find(db);
  return jsonEncode({for (final r in records) r.key: r.value});
}

void main() {
  late Database db;
  var n = 0;
  setUp(() async => db = await databaseFactoryMemory.openDatabase('settings-${n++}'));
  tearDown(() => db.close());

  test('the settings come back as they were saved', () async {
    final store = SettingsStore(SembastRecords.main(db));
    final s = DemoSettings({'maxIterations': 9, 'lang': 'de', 'helpers': false, 'skin': 'glass'});
    await store.save(s);
    final back = await store.load();
    expect(back.overrides, s.overrides);
    await store.saveModel(
      const ModelChoice(
        id: 'own-server',
        customModelIds: {'own-server': 'llama3'},
        ownServerUrl: 'http://localhost:11434/v1',
        backend: 'https://agents.example/api',
      ),
    );
    final model = await store.loadModel();
    expect(model.id, 'own-server');
    expect(model.customModelIds, {'own-server': 'llama3'});
    expect(model.ownServerUrl, 'http://localhost:11434/v1');
    expect(model.backend, 'https://agents.example/api');
  });

  test('your servers come back as they were saved, in their order', () async {
    final store = SettingsStore(SembastRecords.main(db));
    const servers = [
      OwnServer(id: 'main', name: 'Home', url: 'http://localhost:11434/v1'),
      OwnServer(
        id: 'ab12cd',
        name: 'Gateway',
        url: 'https://gateway.example.test/compat',
        nativeTools: true,
        vision: true,
        window: 32000,
        imageModel: 'vendor/draw',
        imageEdits: true,
        speechModel: 'vendor/say',
        model: 'vendor/family/model',
      ),
    ];
    await store.saveModel(const ModelChoice(id: 'local:ab12cd', servers: servers));
    final back = await store.loadModel();
    expect(back.id, 'local:ab12cd');
    expect([for (final s in back.servers) s.toStored()], [for (final s in servers) s.toStored()]);
  });

  test('a record from before several servers reads as it did, with none', () async {
    await StoreRef<String, Object?>.main().record('model').put(db, {
      'id': 'own-server',
      'customModelIds': {'own-server': 'llama3'},
      'ownServerUrl': 'http://localhost:11434/v1',
      'backend': '',
    });
    final model = await SettingsStore(SembastRecords.main(db)).loadModel();
    expect(model.servers, isEmpty);
    expect((model.id, model.ownServerUrl), ('own-server', 'http://localhost:11434/v1'));
    expect(model.customModelIds, {'own-server': 'llama3'});
  });

  test(
    'the assistant\'s switch and its tools off are kept; a list of anything else is not',
    () async {
      final store = SettingsStore(SembastRecords.main(db));
      expect(DemoSettings().selfSettings, isTrue);
      expect(DemoSettings().selfSettingsOff, isEmpty);
      await store.save(
        DemoSettings({
          'selfSettings': false,
          'selfSettingsOff': ['connect_mcp_server'],
        }),
      );
      final back = await store.load();
      expect(back.selfSettings, isFalse);
      expect(back.selfSettingsOff, ['connect_mcp_server']);
      for (final bad in <Object>[
        [1],
        [fakeKey.padRight(80, 'x')],
        ['two words'],
        List.generate(51, (i) => 'tool$i'),
      ]) {
        await store.save(DemoSettings({'selfSettingsOff': bad}));
        expect((await store.load()).selfSettingsOff, isEmpty, reason: '$bad');
      }
      expect(await dump(db), isNot(contains(fakeKey)));
    },
  );

  test('only the changed, known settings are written', () async {
    await SettingsStore(SembastRecords.main(db)).save(DemoSettings({'maxIterations': 9}));
    final raw = await StoreRef<String, Object?>.main().record('settings').get(db);
    expect(raw, {
      'v': settingsVersion,
      'set': {'maxIterations': 9},
      // Saved since the decision model is off by default: no record of before is read into it.
      'decisionDefault': 'off',
    });
  });

  test('a field that is not a setting never reaches the database', () async {
    final stored = storableSettings({
      'maxIterations': 9,
      'apiKey': fakeKey,
      'credentials': {'google': fakeGoogleKey},
    });
    expect(stored, {'maxIterations': 9});
    // And not through the settings object either.
    await SettingsStore(
      SembastRecords.main(db),
    ).save(DemoSettings({'apiKey': fakeKey, 'lang': 'de'}));
    expect(await dump(db), isNot(contains(fakeKey)));
  });

  test('a version 1 record is read: what it lacks follows the defaults', () async {
    await StoreRef<String, Object?>.main().record('settings').put(db, {
      'v': 1,
      'set': {'maxIterations': 9, 'history': false},
    });
    final s = await SettingsStore(SembastRecords.main(db)).load();
    expect(s.maxIterations, 9);
    expect(s.history, isFalse);
    expect(s.thinkingChip && s.attachments && s.dictation && s.commands, isTrue);
    expect(s.orchestrate && s.contextMeter && s.mcp && s.mcpApps, isTrue);
    // Saved again, it is this version's record, the new switches kept.
    await SettingsStore(SembastRecords.main(db)).save(DemoSettings({...s.overrides, 'mcp': false}));
    final stored = await StoreRef<String, Object?>.main().record('settings').get(db) as Map;
    expect(stored['v'], settingsVersion);
    final again = await SettingsStore(SembastRecords.main(db)).load();
    expect(again.mcp, isFalse);
    expect(again.maxIterations, 9);
  });

  // The version before the three choices reads `voiceTurnsBargeIn` as a boolean, and nothing else.
  test('barge-in was a switch once: on is "Always"; the choice wins, and writes the switch', () {
    for (final (stored, choice) in [
      ({'voiceTurnsBargeIn': true}, 'confirmed'),
      ({'voiceTurnsBargeIn': false}, 'off'),
      ({'voiceTurnsBargeIn': 'auto'}, 'off'),
      ({'voiceTurnsBargeIn': 1}, 'off'),
      // `auto`, the library's, is not offered: off.
      ({'voiceTurnsBargeInMode': 'auto', 'voiceTurnsBargeIn': false}, 'off'),
      ({'voiceTurnsBargeInMode': 'auto', 'voiceTurnsBargeIn': true}, 'off'),
      ({'voiceTurnsBargeInMode': 'confirmed'}, 'confirmed'),
      ({'voiceTurnsBargeInMode': 'off', 'voiceTurnsBargeIn': true}, 'off'),
      ({'voiceTurnsBargeInMode': 'instant', 'voiceTurnsBargeIn': true}, 'confirmed'),
      ({'voiceTurnsBargeInMode': 'instant'}, 'off'),
    ]) {
      final settings = DemoSettings(stored);
      expect(settings.voiceTurnsBargeInMode, choice, reason: '$stored');
      expect(settings.voiceTurnsBargeIn, choice == 'confirmed', reason: '$stored');
      final kept = storableSettings(stored);
      expect(kept['voiceTurnsBargeInMode'] ?? 'off', choice, reason: '$stored');
      expect(kept['voiceTurnsBargeIn'] ?? false, choice == 'confirmed', reason: '$stored');
    }
  });

  test('barge-in chosen over a stored choice is the later one, by either name', () {
    final closed = DemoSettings().update({'voiceTurnsBargeInMode': 'auto'});
    expect((closed.voiceTurnsBargeInMode, closed.voiceTurnsBargeIn), ('off', false));
    expect(closed.update({'voiceTurnsBargeIn': true}).voiceTurnsBargeInMode, 'confirmed');
    final always = closed.update({'voiceTurnsBargeInMode': 'confirmed'});
    expect((always.voiceTurnsBargeInMode, always.voiceTurnsBargeIn), ('confirmed', true));
    // Something else changed: the choice stays.
    expect(always.update({'maxIterations': 9}).voiceTurnsBargeInMode, 'confirmed');
  });

  test('a record of a newer version is not guessed at', () async {
    await StoreRef<String, Object?>.main().record('settings').put(db, {
      'v': settingsVersion + 1,
      'set': {'maxIterations': 9},
    });
    expect(
      (await SettingsStore(SembastRecords.main(db)).load()).maxIterations,
      defaultSettings['maxIterations'],
    );
  });

  test('a server\'s session is kept by its address; a credential in its place is not', () async {
    const url = 'https://agents.example/api';
    final store = SettingsStore(SembastRecords.main(db));
    await store.saveModel(const ModelChoice(backend: url, sessions: {url: 'sess-1'}));
    expect((await store.loadModel()).sessions, {url: 'sess-1'});
    await store.saveModel(ModelChoice(backend: url, sessions: {url: fakeKey}));
    expect((await store.loadModel()).sessions, isEmpty);
    expect(await dump(db), isNot(contains(fakeKey)));
  });

  test('a server\'s token is bound to https, or http on this computer', () {
    expect(serverOriginOf('https://agents.example/api'), 'https://agents.example');
    expect(serverOriginOf('http://127.0.0.1:8787'), 'http://127.0.0.1:8787');
    expect(serverOriginOf('http://agents.example'), isNull);
    expect(serverOriginOf('https://user:pass@agents.example'), isNull);
    expect(serverOriginOf('ftp://agents.example'), isNull);
  });

  test('a key pasted into the allowed hosts is not written', () async {
    expect(storableSettings({'egressAllow': 'example.com, $fakeKey'}), isEmpty);
    expect(storableSettings({'egressAllow': 'example.com'}), {'egressAllow': 'example.com'});
    await SettingsStore(SembastRecords.main(db)).save(DemoSettings({'egressAllow': fakeGoogleKey}));
    expect(await dump(db), isNot(contains(fakeGoogleKey)));
  });

  test('a skill that holds a credential is not written', () async {
    final stored = storableSettings({
      'customSkills': [
        {'name': 'deploy', 'description': 'How to deploy.', 'content': 'Use the key $fakeKey.'},
        {'name': 'tone', 'description': 'Be brief.', 'content': 'Short answers.'},
      ],
    });
    expect((stored['customSkills']! as List).map((s) => (s as Map)['name']), ['tone']);
    await SettingsStore(SembastRecords.main(db)).save(
      DemoSettings({
        'customSkills': [
          {'name': 'deploy', 'description': 'How to deploy.', 'content': 'Use $fakeGoogleKey.'},
        ],
      }),
    );
    expect(await dump(db), isNot(contains(fakeGoogleKey)));
  });

  test('a skill is written as its three texts only', () {
    final stored = storableSettings({
      'customSkills': [
        {
          'name': 'tone',
          'description': 'Be brief.',
          'content': 'Short answers.',
          'files': [
            {'path': '../../secrets', 'content': 'x'},
          ],
          'token': fakeKey,
        },
      ],
    });
    expect(stored['customSkills'], [
      {'name': 'tone', 'description': 'Be brief.', 'content': 'Short answers.'},
    ]);
  });

  test('a key pasted where a model id or an address goes is not written', () async {
    await SettingsStore(SembastRecords.main(db)).saveModel(
      ModelChoice(
        id: 'own-server',
        customModelIds: {'own-server': fakeKey},
        ownServerUrl: 'https://user:$fakeKey@models.example/v1',
        backend: 'https://agents.example/api?key=$fakeGoogleKey',
      ),
    );
    final text = await dump(db);
    expect(text, isNot(contains(fakeKey)));
    expect(text, isNot(contains(fakeGoogleKey)));
    final back = await SettingsStore(SembastRecords.main(db)).loadModel();
    expect(back.customModelIds, isEmpty);
    expect(back.ownServerUrl, '');
    expect(back.backend, '');
  });

  test('a key pasted into a server\'s fields is not written', () async {
    await SettingsStore(SembastRecords.main(db)).saveModel(
      ModelChoice(
        servers: [
          OwnServer(id: 'a', name: 'A', url: 'https://user:$fakeKey@models.example/v1'),
          OwnServer(
            id: 'b',
            name: 'B',
            url: 'https://models.example/v1',
            model: fakeKey,
            imageModel: fakeGoogleKey,
            speechModel: fakeKey,
          ),
        ],
      ),
    );
    final text = await dump(db);
    expect(text, isNot(contains(fakeKey)));
    expect(text, isNot(contains(fakeGoogleKey)));
    final back = await SettingsStore(SembastRecords.main(db)).loadModel();
    expect([for (final s in back.servers) s.id], ['b']);
  });

  test('an address is http(s) without a user part', () {
    expect(storableAddress('https://models.example/v1'), 'https://models.example/v1');
    expect(storableAddress('http://localhost:11434/v1'), 'http://localhost:11434/v1');
    expect(storableAddress('https://user:pass@models.example/v1'), isNull);
    expect(storableAddress('https://token@models.example/v1'), isNull);
    expect(storableAddress('file:///etc/passwd'), isNull);
    expect(storableAddress('javascript:alert(1)'), isNull);
    expect(storableAddress('not an address'), isNull);
  });

  test('a database of another version or shape gives the defaults', () async {
    final records = StoreRef<String, Object?>.main();
    await records.record('settings').put(db, {
      'v': 99,
      'set': {'maxIterations': 9},
    });
    expect((await SettingsStore(SembastRecords.main(db)).load()).maxIterations, 8);
    await records.record('settings').put(db, 'nonsense');
    await records.record('model').put(db, ['nonsense']);
    expect((await SettingsStore(SembastRecords.main(db)).load()).overrides, isEmpty);
    expect((await SettingsStore(SembastRecords.main(db)).loadModel()).id, 'google');
  });

  test('guard: a region is one the core knows for that provider, or it is not written', () async {
    final store = SettingsStore(SembastRecords.main(db));
    await store.saveModel(const ModelChoice(regions: {'qwen': 'cn', 'kimi': 'intl'}));
    expect((await store.loadModel()).regions, {'qwen': 'cn', 'kimi': 'intl'});
    // Another provider, a region nobody has, a key pasted in its place: none is written.
    await store.saveModel(ModelChoice(regions: {'openai': 'cn', 'kimi': 'mars', 'qwen': fakeKey}));
    expect((await store.loadModel()).regions, isEmpty);
    expect(await dump(db), isNot(contains(fakeKey)));
    // ... nor read back from a record that has them.
    await StoreRef<String, Object?>.main().record('model').put(db, {
      'id': 'qwen',
      'regions': {'qwen': 'https://evil.example', 'kimi': 'cn', 'openai': 'cn'},
    });
    expect((await store.loadModel()).regions, {'kimi': 'cn'});
  });

  test('the regions offered are the app\'s, and the core\'s own', () {
    for (final provider in regionProviders) {
      final choices = regionChoicesOf(provider);
      expect(choices, isNotEmpty, reason: provider);
      for (final c in choices) {
        expect(regionValid(provider, c.value), isTrue, reason: '$provider ${c.value}');
        // The app's endpoint for the region is the core's.
        expect(regionBaseUrl(provider, c.value), c.baseUrl, reason: '$provider ${c.value}');
      }
      // The first is the core's default: a key made without a choice goes there.
      expect(regionBaseUrl(provider, choices.first.value), regionBaseUrl(provider, null));
    }
  });

  test(
    'Glass is the look of a first start and of whoever never picked one; a pick is kept',
    () async {
      expect(appearanceOf(DemoSettings()), Appearance.glass);
      final store = SettingsStore(SembastRecords.main(db));
      expect(appearanceOf(await store.load()), Appearance.glass, reason: 'a fresh install');
      // Someone who changed other settings but never the look: nothing stored for it.
      await store.save(DemoSettings({'lang': 'de', 'helpers': false}));
      final untouched = await store.load();
      expect(untouched.overrides.containsKey('skin'), isFalse);
      expect(appearanceOf(untouched), Appearance.glass);
      // A look picked is stored, Standard included, and comes back as it was.
      for (final a in Appearance.values) {
        await store.save(untouched.update(a.patch));
        expect(appearanceOf(await store.load()), a, reason: a.label);
      }
    },
  );

  test('a look is a combination of the settings, and none is guessed', () {
    for (final a in Appearance.values) {
      expect(appearanceOf(DemoSettings(a.patch)), a, reason: a.label);
    }
    expect(appearanceOf(DemoSettings({'preset': 'terminal', 'theme': 'dark'})), isNull);
    expect(appearanceOf(DemoSettings({'theme': 'light'})), isNull);
  });
}
