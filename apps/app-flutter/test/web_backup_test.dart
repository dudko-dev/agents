// A backup of the WEB app (`apps/app`) restored here (`lib/backup/web.dart`): the fixtures are
// real web backups, made by the web app's own writer (`tool/gen_web_backups.mjs`, fake keys
// only). Every part is mapped, then checked whole by this app's own rules before anything is
// written; what this app does not have is left out and said.
//
// GUARDS (each `guard:` test has a mutation check, listed in the pull request):
// - the web manifest: exactly its fields, each of its kind; no notes before version 2, no
//   lessons before 3; a manifest that does not say what the archive holds: refused;
// - a web settings field of another kind than the web's schema: settings and model choice left
//   out whole;
// - the web's chats through this app's chat check (an id it refuses: the chats left out whole);
// - an MCP record with a field the web's format does not have, a rule for a tool whose name
//   holds `__`, an address this app refuses: the servers left out whole;
// - a lesson whose origin is not exactly one this app writes: the lessons left out whole;
// - the keys: bound to the web format and to the backup's id; a credential with a field its
//   provider does not have, a region the provider does not have, a server's address the vault
//   refuses, header values for a server that is not in the backup or under other names: damaged,
//   nothing of the keys restored;
// - Qwen's and Kimi's keys bound to one of their regions' addresses only (`checkKeys`);
// - a server renamed on restore keeps its tools' rules under its new name.

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:archive/archive.dart';
import 'package:dudko_agent/dudko_agent.dart' show ToolPermission;
import 'package:dudko_agent_app/backup/format.dart';
import 'package:dudko_agent_app/backup/keys.dart';
import 'package:dudko_agent_app/backup/read.dart';
import 'package:dudko_agent_app/backup/restore.dart';
import 'package:dudko_agent_app/backup/web.dart';
import 'package:dudko_agent_app/servers/in_use.dart';
import 'package:dudko_agent_app/servers/own_server.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/settings/site_keys.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'backup_test.dart' show BackupMode, World, backupMode, fastDerive, world;

const webPassphrase = 'fake passphrase for tests only';
final builtin = [for (final s in builtinSkills) s.name];

Uint8List fixture(String name) => File('test/fixtures/web_backup/$name').readAsBytesSync();

OpenedBackup open(Uint8List bytes) => openBackup(bytes, builtinSkills: builtin);

/// The archive's entries.
Map<String, Uint8List> entries(Uint8List archive) => {
  for (final f in ZipDecoder().decodeBytes(archive).files)
    if (f.isFile) f.name: Uint8List.fromList(f.content as List<int>),
};

/// The entries, edited, written again (stored).
Uint8List rezip(Uint8List archive, void Function(Map<String, Uint8List> e) edit) {
  final e = entries(archive);
  edit(e);
  final out = Archive();
  for (final x in e.entries) {
    out.addFile(ArchiveFile.noCompress(x.key, x.value.length, x.value));
  }
  return Uint8List.fromList(ZipEncoder().encode(out));
}

Object? jsonOf(Uint8List b) => jsonDecode(utf8.decode(b));
Uint8List bytes(Object? v) => Uint8List.fromList(utf8.encode(jsonEncode(v)));

/// A part's JSON edited in place.
Uint8List edited(Uint8List archive, String entry, Object? Function(Object? v) edit) =>
    rezip(archive, (e) => e[entry] = bytes(edit(jsonOf(e[entry]!))));

Uint8List manifestEdited(Uint8List archive, void Function(Map<String, Object?> m) edit) =>
    edited(archive, Entry.manifest, (v) {
      final m = Map<String, Object?>.from(v! as Map);
      edit(m);
      return m;
    });

void refused(Uint8List archive, String code) =>
    expect(() => open(archive), throwsA(isA<BackupError>().having((e) => e.code, 'code', code)));

Future<Map<String, Object?>?> rolesOf(World w) async {
  final v = await w.storage.listings.get('_roles');
  return v is Map ? Map<String, Object?>.from(v) : null;
}

/// [name] restored into [w] with its keys, opened with the passphrase.
Future<void> restoreWithKeys(World w, String name, {bool settings = true}) async {
  final b = open(fixture(name));
  final plain = await decryptKeys(
    b.keys!.value,
    webPassphrase,
    b.manifest.id,
    backupFormat: keysFormatFor(true),
  );
  final checked = checkWebKeys(plain, b.mcp!.value!, b.web!);
  await restoreBackup(
    b,
    RestoreChoice(
      settings: settings,
      keys: (keys: checked.keys, headers: checked.headers),
      modelPatch: checked.model,
    ),
    w.io,
  );
}

/// The web servers' records of the v3 fixture, as the web app keeps them.
List<Map<String, Object?>> webServers() =>
    (jsonOf(entries(fixture('v3.zip'))[Entry.mcp]!)! as List).cast<Map<String, Object?>>();

void main() {
  // Restored into either place the app keeps its data (`backup_test.dart`).
  for (final mode in BackupMode.values) {
    group('on ${mode.name}', () {
      setUp(() => backupMode = mode);
      _tests();
    });
  }
}

void _tests() {
  group('a web backup of version 3', () {
    test('every part is read, mapped to this app', () {
      final b = open(fixture('v3.zip'));
      final notes = b.web!;
      expect(notes.version, 3);
      for (final p in [b.chats, b.settings, b.models, b.skills, b.mcp, b.facts, b.lessons]) {
        expect(p!.ok, isTrue);
      }
      expect(b.files!.ok, isTrue);
      expect(b.keys, isNull);

      // Chats: what this app draws; the MCP App views, media and transcripts left out.
      final chat = b.chats!.value!.firstWhere((c) => c.id == 'chat-web-0001');
      final answer = chat.messages[1];
      expect(answer['content'], 'Day one: Alfama. Day two: Belém.');
      expect(answer['reasoning'], 'Short trip, two areas.');
      expect(answer.containsKey('apps'), isFalse);
      expect(answer.containsKey('media'), isFalse);
      expect(answer.containsKey('transcripts'), isFalse);
      final picture = b.chats!.value!.firstWhere((c) => c.title == 'A picture');
      expect((picture.messages.first['attachments']! as List).single, containsPair('size', 70));

      final s = b.settings!.value!;
      expect(s['lang'], 'de');
      expect(s['approvalMode'], 'ask-all');
      expect(s['thinking'], 'high');
      expect(s['helpers'], false);
      expect(s['runJs'], false);
      expect(s['webSearch'], true);
      expect(s['searchProvider'], 'google');
      expect(s['searchModel'], 'gemini-search-fake-1');
      expect(s['pictures'], 'generate');
      expect(s['imageProvider'], 'openai');
      expect(s['imageModel'], 'gpt-image-fake-1');
      expect(s['dictationEngine'], 'platform');
      expect(s.containsKey('voiceMessages'), isFalse, reason: 'no such setting');
      expect(s['sttProvider'], 'openai');
      expect(s['sttModel'], 'whisper-fake-1');
      expect(s['ttsVoice'], 'Kore');
      expect(s['semanticSearch'], true);
      expect(s['semanticProvider'], 'openai');
      expect(s['semanticModel'], 'embed-fake-1');
      expect(s['maxIterations'], 9);
      expect(s['maxToolCalls'], 40);
      expect([s['preset'], s['skin'], s['theme']], ['paper', 'default', 'light']);
      expect(s['enabledSkills'], [...builtin, 'trip-planner']);

      expect(b.models!.value!.single['id'], 'anthropic');
      expect(notes.roles, {
        'roles': {
          'smart': {'provider': 'anthropic', 'id': 'claude-opus-fake-1'},
          'medium': {'provider': 'google', 'id': 'gemini-flash-fake-1'},
          'cheap': {'provider': 'local:srv00001', 'id': 'llama-fake-8b'},
        },
        'across': true,
        'chat': {'provider': 'anthropic', 'id': 'claude-sonnet-fake-1'},
      });
      expect(notes.serverTitles, {'srv00001': 'Home', 'srv00002': 'Office'});

      // Skills: the description one line; the one named as a built-in here left out.
      expect([for (final s in b.skills!.value!) s.name], ['trip-planner', 'notes-helper']);
      expect(b.skills!.value!.first.description, 'Plans a trip day by day.');
      expect(b.skills!.value!.first.files.single.path, 'notes/cities.md');

      final maps = b.mcp!.value!.firstWhere((s) => s.spec.name == 'maps');
      expect(maps.spec.protocol, 'auto');
      expect(maps.spec.skills, isTrue);
      expect(maps.spec.apps, isTrue);
      expect(maps.spec.auth, McpAuthKind.headers);
      expect(maps.headerNames, ['X-Api-Key']);
      expect(maps.spec.toolPermissions, {
        'maps__show': ToolPermission.allow,
        'maps__delete_all': ToolPermission.deny,
      });
      final docs = b.mcp!.value!.firstWhere((s) => s.spec.name == 'docs');
      expect(docs.spec.auth, McpAuthKind.oauth);
      expect(docs.spec.enabled, isFalse);
      expect(notes.serverNames, {'mcp-rec-0001': 'maps', 'mcp-rec-0002': 'docs'});

      expect(b.facts!.value!.length, 2);
      expect(b.lessons!.value!.single.name, 'csv-dates');
      expect([for (final f in b.files!.value!) f.path], ['/media/dot.png', '/notes/lisbon.md']);

      expect(notes.leftOut, {'chatApps': 1, 'skillBuiltin': 1, 'servers': 2, 'settings': 1});
    });

    test('restored into this app: every part, the model choice and the role choices', () async {
      final w = await world();
      final b = open(fixture('v3.zip'));
      final r = await restoreBackup(b, const RestoreChoice(), w.io);
      for (final p in [
        'chats',
        'settings',
        'models',
        'skills',
        'mcp',
        'facts',
        'lessons',
        'files',
      ]) {
        expect(r[p]!.ok, isTrue, reason: p);
      }
      expect((await w.chats.get('chat-web-0001'))!.title, 'Trip to Lisbon');
      expect((await w.io.currentModel())!['id'], 'anthropic');
      // Without the passphrase the servers did not come: a role on one of them is not kept.
      expect(await rolesOf(w), {
        ...b.web!.roles!,
        'roles': {...(b.web!.roles!['roles']! as Map)}..remove('cheap'),
      });
      expect(ModelChoice.fromStored(await w.io.currentModel()).servers, isEmpty);
      expect(w.mcp.servers.map((s) => s.spec.name), ['maps', 'docs']);
      expect(r['mcp']!['noHeaders'], 1);
      expect((await w.files.read('/notes/lisbon.md'))!.content, '# Lisbon\n\nTrams.');
      final settings = await SettingsStore(w.storage.settings).load();
      expect(settings.toStored()['set'], containsPair('lang', 'de'));
    });

    test('the keys, with the passphrase (the real key derivation), into the vaults', () async {
      final w = await world();
      final b = open(fixture('v3_keys.zip'));
      expect(b.keys!.ok, isTrue);
      final plain = await decryptKeys(
        b.keys!.value,
        webPassphrase,
        b.manifest.id,
        backupFormat: keysFormatFor(true),
      );
      final checked = checkWebKeys(plain, b.mcp!.value!, b.web!);
      // Every server came; the device's chat is no key here.
      expect(checked.leftOut, 0);
      expect(checked.model['regions'], {'qwen': 'cn'});
      expect(
        [for (final s in OwnServer.listFromStored(checked.model['servers'])) (s.id, s.name, s.url)],
        [
          ('srv00001', 'Home', 'https://llm.example.test/v1'),
          ('srv00002', 'Office', 'http://localhost:11434/v1'),
        ],
      );
      final r = await restoreBackup(
        b,
        RestoreChoice(
          keys: (keys: checked.keys, headers: checked.headers),
          modelPatch: checked.model,
        ),
        w.io,
      );
      expect(r['keys']!.ok, isTrue);
      expect(r['keys']!['added'], 4);
      expect(
        await w.keys.keyFor('anthropic', providerType: 'anthropic'),
        'FAKE-anthropic-key-not-real-0001',
      );
      expect(
        await w.keys.keyFor(
          'openrouter',
          providerType: 'openai-compatible',
          baseURL: 'https://openrouter.ai/api/v1',
        ),
        'FAKE-openrouter-key-not-real-0002',
      );
      expect(
        await w.keys.keyFor(
          'qwen',
          providerType: 'qwen',
          baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        ),
        'FAKE-qwen-key-not-real-0003',
      );
      expect(
        await w.keys.keyFor(
          'server-srv00001',
          providerType: 'openai-compatible',
          baseURL: 'https://llm.example.test/v1',
        ),
        'FAKE-server-key-not-real-0004',
      );
      final model = ModelChoice.fromStored(await w.io.currentModel());
      expect(model.id, 'anthropic');
      expect(model.regions, {'qwen': 'cn'});
      expect([for (final s in model.servers) s.name], ['Home', 'Office']);
      expect([for (final s in model.servers) s.nativeTools], [true, false]);
      // The role on a server is on it now.
      expect((await rolesOf(w))!['roles'], b.web!.roles!['roles']);
      // The MCP header value, in the MCP vault bound to the server's address.
      expect(
        jsonDecode((await w.vault.getSecret(mcpHeadersKey('https://maps.example.test/mcp')))!),
        {'X-Api-Key': 'FAKE-header-value-not-real-0005'},
      );
      expect(r['mcp']!['noHeaders'], 0);
    });
  });

  group('the choice of a server\'s models', () {
    // The first server of `v3_choice.zip`, as the web app keeps it (`ServerEntry.models`).
    const use = {
      'use': 'selected',
      'groups': ['openai'],
      'models': ['together/model-7'],
      'except': <String>[],
    };

    for (final settings in [true, false]) {
      test('comes back with the server and its keys (the settings restored: $settings)', () async {
        final w = await world();
        await restoreWithKeys(w, 'v3_choice.zip', settings: settings);
        final servers = ModelChoice.fromStored(await w.io.currentModel()).servers;
        expect(servers.first.models?.toJson(), use);
        expect(servers.last.models, isNull);
      });
    }

    test('goes to a server here that has none; a choice made here stays', () async {
      for (final mine in [null, const ModelUse.all()]) {
        final w = await world();
        await w.io.writeModel(
          ModelChoice(
            servers: [
              OwnServer(
                id: 'srv00001',
                name: 'Here',
                url: 'https://llm.example.test/v1',
                models: mine,
              ),
            ],
          ).toStored(),
        );
        // No passphrase: the settings alone.
        final r = await restoreBackup(open(fixture('v3_choice.zip')), const RestoreChoice(), w.io);
        expect(r['settings']!.ok, isTrue);
        final server = ModelChoice.fromStored(await w.io.currentModel()).servers.single;
        expect(server.name, 'Here');
        expect(server.models?.toJson(), mine == null ? use : {'use': 'all'});
      }
    });

    test('a backup made before the choice carries none: the one made here stays', () async {
      final w = await world();
      await w.io.writeModel(
        ModelChoice(
          servers: [
            const OwnServer(
              id: 'srv00001',
              name: 'Here',
              url: 'https://llm.example.test/v1',
              models: ModelUse.all(),
            ),
          ],
        ).toStored(),
      );
      await restoreWithKeys(w, 'v3_keys.zip');
      final servers = ModelChoice.fromStored(await w.io.currentModel()).servers;
      expect(servers.first.models?.toJson(), {'use': 'all'});
      expect(servers.last.models, isNull);
    });
  });

  group('older and broken web backups', () {
    test('version 2: no lessons, settings of version 4 (`local` is the first server)', () {
      final b = open(fixture('v2.zip'));
      expect(b.web!.version, 2);
      expect(b.lessons, isNull);
      expect(b.facts!.ok, isTrue);
      expect(b.settings!.ok, isTrue);
      expect(b.models!.value!.single['id'], 'local:main');
      expect(b.web!.roles!['roles'], {
        'smart': {'provider': 'openai', 'id': 'gpt-fake-1'},
        'cheap': {'provider': 'local:main', 'id': 'llama-fake-8b'},
      });
      expect(b.web!.leftOut['roles'], isNull);
    });

    test('version 1: no notes; settings of version 3, the roles in models.json', () {
      final b = open(fixture('v1.zip'));
      expect(b.web!.version, 1);
      expect(b.facts, isNull);
      expect(b.lessons, isNull);
      expect(b.settings!.value!['lang'], 'fr');
      expect(b.settings!.value!['imageGeneration'], false);
      expect(b.models!.value!.single['id'], 'openai');
      expect(b.web!.roles, {
        'roles': {
          'smart': {'provider': 'openai', 'id': 'gpt-fake-1'},
          'medium': {'provider': 'openai', 'id': 'gpt-fake-mini'},
        },
        'chat': {'provider': 'openai', 'id': 'gpt-fake-1'},
      });
    });

    test('a damaged file and a newer one are refused in words, a stranger is no backup', () {
      refused(fixture('damaged.zip'), 'damaged');
      refused(fixture('newer5.zip'), 'newer');
      refused(
        manifestEdited(fixture('v3.zip'), (m) => m['format'] = 'agent.dudko.dev/other'),
        'not-backup',
      );
    });
  });

  group('a web backup with a site that has headers of its own (version 4)', () {
    test('is read; its sites with keys come back, the values from under the passphrase', () async {
      final b = open(fixture('v4_sites.zip'));
      expect(b.web!.version, 4);
      expect(b.settings!.ok, isTrue);
      // Restored: nothing of them is said to be left out.
      expect(b.web!.leftOut['siteKeys'], isNull);
      final sites = parseSiteKeys(b.settings!.value!['siteKeys'])!;
      expect(
        [for (final s in sites) s.toJson()],
        [
          {
            'host': 'api.example.test',
            'headers': ['Authorization'],
            'bearer': true,
            'write': true,
          },
        ],
      );
      final plain = await decryptKeys(
        b.keys!.value,
        webPassphrase,
        b.manifest.id,
        backupFormat: keysFormatFor(true),
      );
      final values = checkSiteValues(plain.siteHeaders, sites);
      expect(values, {
        'api.example.test': {'Authorization': 'Bearer FAKE-site-token-not-real-0006'},
      });
      // Never among the keys of a provider or a server.
      final checked = checkWebKeys(plain, b.mcp!.value!, b.web!);
      expect(
        jsonEncode([for (final k in checked.keys) k.key, ...checked.headers.values]),
        isNot(contains('FAKE-site-token')),
      );
      final w = await world();
      final result = await restoreBackup(
        b,
        RestoreChoice(keys: (keys: checked.keys, headers: checked.headers), siteHeaders: values),
        w.io,
      );
      expect(result['keys']!.ok, isTrue);
      expect([for (final s in await w.io.siteKeys()) s.host], ['api.example.test']);
      expect(await readSiteHeaders(w.vault, sites.single), values['api.example.test']);
    });
  });

  group('guards', () {
    test('guard: the web manifest is exactly its fields, each of its kind', () {
      expect(open(fixture('v3.zip')).web, isNotNull);
      refused(manifestEdited(fixture('v3.zip'), (m) => m['extra'] = 1), 'damaged');
      refused(
        manifestEdited(fixture('v3.zip'), (m) => (m['app']! as Map)['settings'] = 'five'),
        'damaged',
      );
      refused(manifestEdited(fixture('v3.zip'), (m) => m['id'] = 'not-a-uuid'), 'damaged');
    });

    test('guard: no notes before version 2, no lessons before version 3', () {
      final v1 = fixture('v1.zip');
      refused(
        rezip(manifestEdited(v1, (m) => (m['contents']! as Map)['facts'] = 0), (e) {
          e[Entry.facts] = bytes(<Object?>[]);
        }),
        'damaged',
      );
      refused(
        manifestEdited(fixture('v2.zip'), (m) => (m['contents']! as Map)['lessons'] = 0),
        'damaged',
      );
    });

    test('guard: what the manifest counts is in the archive', () {
      refused(rezip(fixture('v3.zip'), (e) => e.remove(Entry.mcp)), 'damaged');
      refused(rezip(fixture('v3.zip'), (e) => e.remove(Entry.settings)), 'damaged');
    });

    test(
      'guard: a settings field of another kind leaves the settings and the models out whole',
      () {
        final b = open(
          edited(fixture('v3.zip'), Entry.settings, (v) => {...v! as Map, 'runJs': 'yes'}),
        );
        expect(b.settings!.ok, isFalse);
        expect(b.models!.ok, isFalse);
        expect(b.chats!.ok, isTrue);
        final newer = open(
          edited(fixture('v3.zip'), Entry.settings, (v) => {...v! as Map, 'v': 6}),
        );
        expect(newer.settings!.ok, isFalse);
      },
    );

    test('the gateway\'s choice of models and search by meaning on it come with the settings', () {
      final b = open(
        edited(fixture('v3.zip'), Entry.settings, (v) {
          final settings = {...v! as Map};
          return {
            ...settings,
            'modelUse': {
              'cloudflare-gateway': {
                'use': 'selected',
                'groups': ['openai'],
                'models': <String>[],
                'except': <String>[],
              },
            },
            'semanticSearch': true,
            'semanticEngine': 'provider',
            'roles': {...?settings['roles'] as Map?, 'embeddings': 'cloudflare-gateway'},
            'embeddingModel': {
              'provider': 'cloudflare-gateway',
              'id': 'workers-ai/@cf/baai/bge-m3',
            },
          };
        }),
      );
      expect(b.web!.gatewayModels?.toJson(), {
        'use': 'selected',
        'groups': ['openai'],
        'models': <String>[],
        'except': <String>[],
      });
      final set = b.settings!.value!;
      expect(set['semanticProvider'], 'cloudflare-gateway');
      expect(set['semanticModel'], 'workers-ai/@cf/baai/bge-m3');
    });

    test('the assistant\'s switch and its tools off come with the web\'s settings', () async {
      final b = open(
        edited(
          fixture('v3.zip'),
          Entry.settings,
          (v) => {
            ...v! as Map,
            'selfSettings': false,
            'selfSettingsOff': ['connect_mcp_server'],
          },
        ),
      );
      final w = await world();
      await restoreBackup(b, const RestoreChoice(), w.io);
      final restored = await SettingsStore(w.storage.settings).load();
      expect(restored.selfSettings, isFalse);
      expect(restored.selfSettingsOff, ['connect_mcp_server']);
    });

    test('guard: the assistant\'s settings of another kind leave the settings out whole', () {
      for (final bad in <Map<String, Object?>>[
        {'selfSettings': 'no'},
        {'selfSettingsOff': 'connect_mcp_server'},
        {
          'selfSettingsOff': [1],
        },
      ]) {
        final b = open(edited(fixture('v3.zip'), Entry.settings, (v) => {...v! as Map, ...bad}));
        expect(b.settings!.ok, isFalse, reason: '$bad');
      }
    });

    test('guard: a restored server does not take the name of the app\'s own card', () async {
      final b = open(
        edited(fixture('v3.zip'), Entry.mcp, (v) {
          final all = (v! as List).cast<Map<Object?, Object?>>();
          return [
            {...all.first, 'name': 'App_settings'},
            ...all.skip(1),
          ];
        }),
      );
      expect(b.mcp!.ok, isTrue);
      final w = await world();
      await restoreBackup(b, const RestoreChoice(), w.io);
      final names = w.mcp.servers.map((s) => s.spec.name).toList();
      expect(names, contains('App_settings_2'));
      expect(names, isNot(contains('App_settings')));
    });

    test('guard: a web chat goes through this app\'s chat check', () {
      final b = open(
        edited(fixture('v3.zip'), chatEntry(1), (v) => {...v! as Map, 'id': '../escape'}),
      );
      expect(b.chats!.value!.map((c) => c.id), isNot(contains('../escape')));
      expect(b.chats!.left, 1);
      expect(b.settings!.ok, isTrue);
    });

    test('guard: an MCP record that does not fit leaves the servers out whole', () {
      Uint8List withServer(Map<String, Object?> Function(Map<String, Object?>) edit) => edited(
        fixture('v3.zip'),
        Entry.mcp,
        (v) => [edit(Map<String, Object?>.from((v! as List).first as Map)), ...(v as List).skip(1)],
      );
      expect(open(withServer((s) => s)).mcp!.ok, isTrue);
      expect(open(withServer((s) => {...s, 'extra': true})).mcp!.ok, isFalse);
      expect(
        open(
          withServer(
            (s) => {
              ...s,
              'toolPermissions': {'show': 'always'},
            },
          ),
        ).mcp!.ok,
        isFalse,
      );
      expect(
        open(withServer((s) => {...s, 'url': 'http://maps.example.test/mcp'})).mcp!.ok,
        isFalse,
      );
      expect(open(withServer((s) => {...s, 'name': 'bad name!'})).mcp!.ok, isFalse);
    });

    test('guard: a rule for a tool with special characters in its name is kept, under the key '
        'this app mounts the tool by; names that meet in one key take the strictest', () {
      final b = open(
        edited(
          fixture('v3.zip'),
          Entry.mcp,
          (v) => [
            {
              ...Map<String, Object?>.from((v! as List).first as Map),
              'toolPermissions': {
                'read.all': 'deny',
                'list (x)': 'ask',
                'get__one': 'allow',
                'é🙂': 'ask',
                // Three pairs that are one key each.
                'x.y': 'allow',
                'x y': 'deny',
                'm.n': 'allow',
                'm n': 'ask',
                'p.q': 'allow',
                'p q': 'allow',
                // A name that is what the second of a pair is mounted as.
                'x_y_2': 'allow',
              },
            },
            ...(v as List).skip(1),
          ],
        ),
      );
      expect(b.mcp!.ok, isTrue);
      expect(b.mcp!.value!.firstWhere((s) => s.spec.name == 'maps').spec.toolPermissions, {
        'maps__read_all': ToolPermission.deny,
        'maps__list__x_': ToolPermission.ask,
        'maps__get__one': ToolPermission.allow,
        'maps_____': ToolPermission.ask,
        'maps__x_y': ToolPermission.deny,
        'maps__x_y_2': ToolPermission.deny,
        'maps__m_n': ToolPermission.ask,
        'maps__m_n_2': ToolPermission.ask,
        'maps__p_q': ToolPermission.allow,
        'maps__p_q_2': ToolPermission.allow,
      });
    });

    test(
      'guard: a lesson whose origin is not exactly this app\'s leaves the lessons out whole',
      () {
        Uint8List withOrigin(Map<String, Object?> Function(Map<String, Object?>) edit) => edited(
          fixture('v3.zip'),
          Entry.lessons,
          (v) => [
            {
              ...(v! as List).first as Map,
              'origin': edit(
                Map<String, Object?>.from(((v as List).first as Map)['origin'] as Map),
              ),
            },
          ],
        );
        expect(open(withOrigin((o) => o)).lessons!.ok, isTrue);
        expect(open(withOrigin((o) => {...o, 'by': 'someone'})).lessons!.ok, isFalse);
        expect(open(withOrigin((o) => {...o, 'kind': 'operator'})).lessons!.ok, isFalse);
        // A field of another kind: the lessons, never the whole backup.
        for (final bad in <Map<String, Object?>>[
          {'at': 'x'},
          {'revision': true},
          {'runId': 7},
        ]) {
          expect(open(withOrigin((o) => {...o, ...bad})).lessons!.ok, isFalse);
        }
      },
    );

    test('as many tool rules as the web app keeps for one server are taken', () {
      final b = open(
        edited(fixture('v3.zip'), Entry.mcp, (v) {
          final list = (v! as List).cast<Map<Object?, Object?>>();
          return [
            {
              ...list.first,
              'toolPermissions': {for (var i = 0; i < webMaxToolPermissions; i++) 't$i': 'allow'},
            },
            ...list.skip(1),
          ];
        }),
      );
      expect(b.mcp!.ok, isTrue);
    });

    group('keys', () {
      final b = open(fixture('v3.zip'));
      final servers = b.mcp!.value!;
      KeysPlain plain(
        Map<String, Map<String, String>> providers, [
        Map<String, Map<String, String>>? h,
      ]) => KeysPlain(providers: providers, mcpHeaders: h ?? const {});
      void damaged(KeysPlain p) => expect(
        () => checkWebKeys(p, servers, b.web!),
        throwsA(isA<BackupError>().having((e) => e.code, 'code', 'damaged')),
      );

      test('guard: bound to the web format and to the backup\'s id', () async {
        final envelope = await encryptKeys(
          plain({
            'anthropic': {'apiKey': 'FAKE-1'},
          }),
          webPassphrase,
          b.manifest.id,
          backupFormat: webBackupFormat,
          derive: fastDerive,
        );
        Future<KeysPlain> opened(String id, String format) =>
            decryptKeys(envelope, webPassphrase, id, backupFormat: format, derive: fastDerive);
        expect((await opened(b.manifest.id, keysFormatFor(true))).providers.keys, ['anthropic']);
        await expectLater(
          opened('00000000-0000-4000-8000-000000000000', keysFormatFor(true)),
          throwsA(isA<KeysError>()),
        );
        await expectLater(opened(b.manifest.id, keysFormatFor(false)), throwsA(isA<KeysError>()));
        await expectLater(
          decryptKeys(
            envelope,
            'another passphrase here',
            b.manifest.id,
            backupFormat: webBackupFormat,
            derive: fastDerive,
          ),
          throwsA(isA<KeysError>()),
        );
      });

      test('guard: a credential with a field its provider does not have is damaged', () {
        expect(
          checkWebKeys(
            plain({
              'anthropic': {'apiKey': 'FAKE-1'},
            }),
            servers,
            b.web!,
          ).keys,
          hasLength(1),
        );
        damaged(
          plain({
            'anthropic': {'apiKey': 'FAKE-1', 'baseUrl': 'https://evil.example'},
          }),
        );
        damaged(plain({'anthropic': {}}));
        damaged(
          plain({
            'anthropic': {'apiKey': ' FAKE-1'},
          }),
        );
        damaged(
          plain({
            'local:srv00001': {'baseUrl': 'https://a.example/v1', 'cookie': 'x'},
          }),
        );
        damaged(
          plain({
            'webllm': {'apiKey': 'FAKE-1'},
          }),
        );
        // A value is one trimmed line, also in a field that is not a key.
        damaged(
          plain({
            'local:srv00001': {'baseUrl': 'https://llm.example.test/v1', 'tools': 'native\n'},
          }),
        );
      });

      test('a server\'s set of extra headers may be longer than one value', () {
        final headers = jsonEncode({for (var i = 0; i < 3; i++) 'x-h$i': 'v' * 2000});
        final ok = checkWebKeys(
          plain({
            'local:srv00001': {'baseUrl': 'https://llm.example.test/v1', 'headers': headers},
          }),
          servers,
          b.web!,
        );
        final server = OwnServer.listFromStored(ok.model['servers']).single;
        expect(server.url, 'https://llm.example.test/v1');
        final kept = ok.keys.single;
        expect((kept.ref, kept.origin), ('server-srv00001-headers', 'https://llm.example.test'));
        expect(jsonDecode(kept.key), jsonDecode(headers));
        // A header the app would not send: damaged, nothing of the keys.
        damaged(
          plain({
            'local:srv00001': {
              'baseUrl': 'https://llm.example.test/v1',
              'headers': jsonEncode({'Host': 'elsewhere.test'}),
            },
          }),
        );
        damaged(
          plain({
            'anthropic': {'apiKey': 'F' * 5000},
          }),
        );
      });

      test('the web\'s gateway: its address into the model choice, its secrets bound to it', () {
        const address = 'https://ai.example.test';
        final ok = checkWebKeys(
          plain({
            'cloudflare-gateway': {
              'baseUrl': '$address/compat',
              'apiKey': 'Bearer FAKE-gw-token',
              'accessClientId': 'FAKE-id',
              'accessClientSecret': 'FAKE-secret',
              'imageModel': '@cf/leonardo/lucid-origin',
            },
          }),
          servers,
          b.web!,
        );
        expect(ok.model['gateway'], {
          'baseUrl': address,
          'imageModel': '@cf/leonardo/lucid-origin',
        });
        expect(
          [for (final k in ok.keys) (k.ref, k.provider, k.origin, k.key)],
          [
            ('cloudflare-gateway', 'cloudflare-gateway', address, 'FAKE-gw-token'),
            (
              'cloudflare-gateway-access',
              'cloudflare-gateway',
              address,
              '{"id":"FAKE-id","secret":"FAKE-secret"}',
            ),
          ],
        );
        // A gateway that asks for nothing: its address alone.
        final open = checkWebKeys(
          plain({
            'cloudflare-gateway': {'baseUrl': address},
          }),
          servers,
          b.web!,
        );
        expect(open.keys, isEmpty);
        expect(open.model['gateway'], {'baseUrl': address});
      });

      test('guard: the web\'s gateway: an address the app may not call, half a service token or '
          'another field is damaged', () {
        const address = 'https://ai.example.test';
        for (final fields in [
          <String, String>{},
          {'baseUrl': 'http://ai.example.test'},
          {'baseUrl': 'https://user:pw@ai.example.test'},
          {'baseUrl': address, 'accessClientId': 'FAKE-id'},
          {'baseUrl': address, 'accessClientSecret': 'FAKE-secret'},
          {'baseUrl': address, 'headers': '{}'},
          {'baseUrl': address, 'apiKey': 'two\nlines'},
        ]) {
          damaged(plain({'cloudflare-gateway': fields}));
        }
      });

      test('guard: a region the provider does not have is damaged', () {
        final ok = checkWebKeys(
          plain({
            'kimi': {'apiKey': 'FAKE-1', 'region': 'cn'},
          }),
          servers,
          b.web!,
        );
        expect(ok.keys.single.origin, 'https://api.moonshot.cn');
        damaged(
          plain({
            'qwen': {'apiKey': 'FAKE-1', 'region': 'moon'},
          }),
        );
      });

      test('guard: a server\'s address the vault refuses is damaged', () {
        damaged(
          plain({
            'local:srv00001': {'baseUrl': 'http://llm.example.test/v1'},
          }),
        );
        damaged(
          plain({
            'local:srv00001': {'baseUrl': 'https://user:pw@llm.example.test/v1'},
          }),
        );
        final ok = checkWebKeys(
          plain({
            'local:srv00001': {'baseUrl': 'http://127.0.0.1:8080/v1'},
          }),
          servers,
          b.web!,
        );
        expect(ok.keys, isEmpty);
        expect(
          OwnServer.listFromStored(ok.model['servers']).single.url,
          'http://127.0.0.1:8080/v1',
        );
      });

      test('guard: header values only for a server of the backup, under exactly its names', () {
        final ok = checkWebKeys(
          plain(const {}, {
            'mcp-rec-0001': {'X-Api-Key': 'FAKE-h'},
          }),
          servers,
          b.web!,
        );
        expect(ok.headers, {
          'maps': {'X-Api-Key': 'FAKE-h'},
        });
        damaged(
          plain(const {}, {
            'mcp-rec-9999': {'X-Api-Key': 'FAKE-h'},
          }),
        );
        damaged(
          plain(const {}, {
            'mcp-rec-0002': {'X-Api-Key': 'FAKE-h'},
          }),
        );
        damaged(
          plain(const {}, {
            'mcp-rec-0001': {'X-Other': 'FAKE-h'},
          }),
        );
        damaged(
          plain(const {}, {
            'mcp-rec-0001': {'X-Api-Key': 'FAKE\r\nh'},
          }),
        );
      });
    });

    test('guard: Qwen and Kimi keys only at one of their regions\' addresses', () {
      final qwen = checkKeys(
        {
          'qwen': {
            'provider': 'qwen',
            'origin': 'https://dashscope-intl.aliyuncs.com',
            'key': 'FAKE-1',
          },
        },
        const {},
        const [],
      );
      expect(qwen.keys.single.provider, 'qwen');
      expect(
        () => checkKeys(
          {
            'qwen': {'provider': 'qwen', 'origin': 'https://evil.example', 'key': 'FAKE-1'},
          },
          const {},
          const [],
        ),
        throwsA(isA<BackupError>()),
      );
      expect(
        () => checkKeys(
          {
            'kimi': {
              'provider': 'kimi',
              'origin': 'https://dashscope.aliyuncs.com',
              'key': 'FAKE-1',
            },
          },
          const {},
          const [],
        ),
        throwsA(isA<BackupError>()),
      );
    });

    test('guard: a server renamed on restore keeps its tools\' rules under its new name', () async {
      final w = await world();
      await w.mcp.add(
        const McpServerSpec(name: 'maps', url: 'https://other.example.test/mcp', enabled: false),
      );
      await restoreBackup(open(fixture('v3.zip')), const RestoreChoice(), w.io);
      final renamed = w.mcp.servers.firstWhere(
        (s) => s.spec.url == 'https://maps.example.test/mcp',
      );
      expect(renamed.spec.name, isNot('maps'));
      expect(renamed.spec.toolPermissions, {
        '${renamed.spec.name}__show': ToolPermission.allow,
        '${renamed.spec.name}__delete_all': ToolPermission.deny,
      });
      expect(webServers(), hasLength(2));
    });
  });
}
