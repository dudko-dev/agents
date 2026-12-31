// The backup as the app makes it (`apps/app/src/backup/`): one ZIP, every part checked on the
// way in, restored part by part with the app's merge rules - and the keys only under a
// passphrase. The demo's real stores (sembast in memory, the vault for tests) on both sides.
//
// GUARDS (each `guard:` test has a mutation check, listed in the pull request):
// - no passphrase, no keys: neither a provider key nor an MCP header value is anywhere in the
//   file;
// - with one, they are in it encrypted only, bound to that backup (its id in the AAD);
// - a wrong passphrase writes nothing; the key derivation's rounds are bounded both ways;
// - MCP sign-ins (OAuth tokens) are never in a backup;
// - an entry the format does not name, a newer version, a manifest that does not match, a path
//   that leaves the workspace: refused before anything is written.

// Every test runs on both places the app keeps its data: the storage ports over SQLite (a device)
// and sembast (the web, and a launch whose old database was not moved) - one backup format, either
// way. A test that sets a world up with `world()` / `filled()` gets the one of `backupMode`.

import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/backup/format.dart';
import 'package:dudko_agent_app/backup/io.dart';
import 'package:dudko_agent_app/backup/keys.dart';
import 'package:dudko_agent_app/backup/read.dart';
import 'package:dudko_agent_app/backup/restore.dart';
import 'package:dudko_agent_app/backup/write.dart';
import 'package:dudko_agent_app/memory/facts.dart';
import 'package:dudko_agent_app/memory/store.dart';
import 'package:dudko_agent_app/servers/own_server.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/settings/site_keys.dart';
import 'package:dudko_agent_app/skills/import.dart';
import 'package:dudko_agent_app/skills/store.dart';
import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/sqlite_backend.dart';

// Shaped like secrets, made here: no real credential is in this file.
final fakeKey = 'AIza${'Kq81' * 9}';
final fakeHeader = 'hdr-${'Zx3v' * 6}';
final fakeToken = 'oauth-${'Tt5u' * 6}';
final fakeSite = 'site-${'Mn2p' * 6}';
const _site = SiteKeyRecord(host: 'api.example.com', headers: ['X-Site-Key'], write: true);
const passphrase = 'correct horse battery staple';

/// A fast derivation for the tests (one round); one test runs the real 600,000.
Uint8List fastDerive(String p, Uint8List salt, int iterations) => pbkdf2Sha256(p, salt, 1);

enum BackupMode { ports, sembast }

/// Where the worlds of the running group keep their data.
BackupMode backupMode = BackupMode.sembast;

class World {
  World._(this.storage, this.vault, this.mcp, this.facts, this.skills, this.files, this.io);
  final AppStorage storage;
  final MemoryVaultForTests vault;
  final McpServers mcp;
  final FactsStore facts;
  final UserSkillsStore skills;
  final VirtualFileSystem files;
  final DemoBackupIo io;
  late final keys = ProviderCredentialStore(vault);
  ChatHistory get chats => storage.chats;
  SkillStore get lessons => storage.notebook;
}

var _n = 0;

Future<World> world() async {
  final AppStorage storage;
  switch (backupMode) {
    case BackupMode.sembast:
      final db = await databaseFactoryMemory.openDatabase('backup-${_n++}');
      addTearDown(db.close);
      storage = SembastStorage(db);
    case BackupMode.ports:
      final backend = SqliteBackend.open();
      addTearDown(backend.dispose);
      storage = PortStorage(backend, erase: () async {});
  }
  final vault = MemoryVaultForTests();
  final mcp = McpServers(
    vault: vault,
    redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
  );
  await mcp.load();
  final facts = FactsStore(storage.facts);
  final skills = UserSkillsStore(storage.skills, [for (final s in builtinSkills) s.name]);
  final files = VirtualFileSystem(store: storage.files, namespace: 'demo');
  final io = DemoBackupIo(
    storage: storage,
    vault: vault,
    mcpServers: mcp,
    factStore: facts,
    skillStore: skills,
    workspace: files,
  );
  return World._(storage, vault, mcp, facts, skills, files, io);
}

/// A message as the chat keeps it: with an id (the storage ports require one).
Json _msg(String role, String content) => {'id': 'msg-${_n++}', 'role': role, 'content': content};

/// A world with one of everything.
Future<World> filled() async {
  final w = await world();
  await w.chats.save('chat-1', [_msg('user', 'Plan my trip'), _msg('assistant', 'Sure.')]);
  await w.io.writeSettings({
    'lang': 'de',
    'siteKeys': [_site.toJson()],
  });
  await w.io.saveSiteValues(_site.host, {'X-Site-Key': fakeSite});
  await w.skills.save(
    const SkillDraft(name: 'tone', description: 'Write in a calm tone.', content: 'Be calm.'),
  );
  await w.mcp.add(
    const McpServerSpec(
      name: 'tools',
      url: 'https://mcp.example.com/mcp',
      auth: McpAuthKind.headers,
      enabled: false,
    ),
    headers: {'X-Api-Key': fakeHeader},
  );
  await w.mcp.add(
    const McpServerSpec(
      name: 'signin',
      url: 'https://oauth.example.com/mcp',
      auth: McpAuthKind.oauth,
      enabled: false,
    ),
  );
  // A sign-in's token, where the OAuth storage keeps it.
  await w.vault.setSecret('${mcpOAuthNamespace('https://oauth.example.com/mcp')}tokens', fakeToken);
  await w.facts.add('The person lives in Lisbon.', FactBy.assistant);
  await w.lessons.save(
    Skill(
      name: 'csv-totals',
      description: 'When a CSV needs totals.',
      content: 'Load it with sql_load_file, then SUM per column.',
      origin: SkillOrigin(at: 1, revision: 1),
    ),
  );
  await w.files.write('/notes/plan.md', '# Plan\nLisbon in May.', mimeType: 'text/markdown');
  await w.keys.saveKey(ref: 'google', providerType: 'google', apiKey: fakeKey);
  return w;
}

/// Every entry of [zip], uncompressed, as text.
String everything(Uint8List zip) => [
  for (final f in ZipDecoder().decodeBytes(zip))
    if (f.isFile) utf8.decode(f.content, allowMalformed: true),
].join('\n');

Map<String, Uint8List> entries(Uint8List zip) => {
  for (final f in ZipDecoder().decodeBytes(zip))
    if (f.isFile) f.name: Uint8List.fromList(f.content),
};

Uint8List rezip(Map<String, Uint8List> e) =>
    writeZip([for (final x in e.entries) (x.key, x.value)]);

const builtin = ['plan'];

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  for (final mode in BackupMode.values) {
    group('on ${mode.name}', () {
      setUp(() => backupMode = mode);

      test('a backup and its restore: every part, as it was', () async {
        final from = await filled();
        final made = await makeBackup(
          from.io,
          includeFiles: true,
          passphrase: passphrase,
          derive: fastDerive,
        );
        expect(made.name, matches(RegExp(r'^agent-backup-\d{4}-\d{2}-\d{2}\.zip$')));
        final opened = openBackup(made.bytes, builtinSkills: builtin);
        expect(opened.manifest['chats'], 1);
        expect(opened.manifest['keys'], 1);
        expect(opened.files!.value!.single.path, '/notes/plan.md');

        final to = await world();
        final plain = await decryptKeys(
          opened.keys!.value,
          passphrase,
          opened.manifest.id,
          backupFormat: backupFormat,
          derive: fastDerive,
        );
        final keys = checkKeys(plain.providers, plain.mcpHeaders, opened.mcp!.value!);
        final sites = parseSiteKeys(opened.settings!.value!['siteKeys'])!;
        final result = await restoreBackup(
          opened,
          RestoreChoice(keys: keys, siteHeaders: checkSiteValues(plain.siteHeaders, sites)),
          to.io,
        );
        for (final part in [
          'chats',
          'files',
          'skills',
          'mcp',
          'facts',
          'lessons',
          'settings',
          'keys',
        ]) {
          expect(result[part]?.ok, isTrue, reason: part);
        }
        expect((await to.chats.get('chat-1'))!.messages.length, 2);
        expect(((await to.io.settings())! as Map)['set'], containsPair('lang', 'de'));
        expect((await to.io.ownSkills()).single.name, 'tone');
        expect(to.mcp.server('tools')!.spec.url, 'https://mcp.example.com/mcp');
        expect(
          await to.vault.getSecret(mcpHeadersKey('https://mcp.example.com/mcp')),
          contains(fakeHeader),
        );
        expect(result['mcp']!['signIn'], 1);
        await to.facts.reload();
        expect(to.facts.newest.single.text, 'The person lives in Lisbon.');
        expect(await to.io.lessonNames(), ['csv-totals']);
        expect((await to.files.read('/notes/plan.md'))!.content, contains('Lisbon in May.'));
        expect(await to.keys.keyFor('google', providerType: 'google'), fakeKey);
        expect((await to.io.siteKeys()).single.toJson(), _site.toJson());
        expect(await readSiteHeaders(to.vault, _site), {'X-Site-Key': fakeSite});
      });

      test('guard: without a passphrase no key or header value is in the file', () async {
        final w = await filled();
        final made = await makeBackup(w.io, includeFiles: true);
        final all = everything(made.bytes);
        expect(all, isNot(contains(fakeKey)));
        expect(all, isNot(contains(fakeHeader)));
        expect(all, isNot(contains(fakeSite)));
        expect(entries(made.bytes).keys, isNot(contains(Entry.keys)));
        // The header's NAME is kept, so the person knows what to type again.
        expect(all, contains('X-Api-Key'));
        expect(all, contains('X-Site-Key'));
        final opened = openBackup(made.bytes, builtinSkills: builtin);
        expect(opened.manifest['keys'], 0);
        final to = await world();
        final result = await restoreBackup(opened, const RestoreChoice(), to.io);
        expect(result['keys'], isNull);
        expect(result['mcp']!['noHeaders'], 1);
        expect(await to.keys.bindings(), isEmpty);
      });

      test('guard: with a passphrase the keys are in it encrypted only', () async {
        final w = await filled();
        final made = await makeBackup(
          w.io,
          includeFiles: true,
          passphrase: passphrase,
          derive: fastDerive,
        );
        final all = everything(made.bytes);
        expect(all, isNot(contains(fakeKey)));
        expect(all, isNot(contains(fakeHeader)));
        expect(all, isNot(contains(fakeSite)));
        expect(all, isNot(contains(base64Encode(utf8.encode(fakeKey)))));
        final env = jsonDecode(utf8.decode(entries(made.bytes)[Entry.keys]!)) as Map;
        final data = utf8.decode(base64Decode(env['data']! as String), allowMalformed: true);
        expect(data, isNot(contains(fakeKey)));
        expect(data, isNot(contains(fakeHeader)));
        expect(data, isNot(contains(fakeSite)));
      });

      test('guard: a site\'s values go only to the same site here, and never over one', () async {
        final made = await makeBackup(
          (await filled()).io,
          includeFiles: false,
          passphrase: passphrase,
          derive: fastDerive,
        );
        final opened = openBackup(made.bytes, builtinSkills: builtin);
        final plain = await decryptKeys(
          opened.keys!.value,
          passphrase,
          opened.manifest.id,
          backupFormat: backupFormat,
          derive: fastDerive,
        );
        // Values that do not fit the backup's own list are refused whole.
        expect(() => checkSiteValues(plain.siteHeaders, const []), throwsA(isA<BackupError>()));
        expect(
          () => checkSiteValues(plain.siteHeaders, const [
            SiteKeyRecord(host: 'api.example.com', headers: ['X-Other']),
          ]),
          throwsA(isA<BackupError>()),
        );
        final values = checkSiteValues(plain.siteHeaders, const [_site]);
        Future<World> restored({bool settings = true, List<Object?>? here, String? kept}) async {
          final to = await world();
          if (here != null) await to.io.writeSettings({'siteKeys': here});
          if (kept != null) await to.io.saveSiteValues(_site.host, {'X-Site-Key': kept});
          await restoreBackup(
            opened,
            RestoreChoice(
              settings: settings,
              keys: (keys: const [], headers: const {}),
              siteHeaders: values,
            ),
            to.io,
          );
          return to;
        }

        // The settings not chosen and no such site here: no values.
        var to = await restored(settings: false);
        expect(to.vault.raw.keys, isNot(contains('site-headers:api.example.com')));
        // The same host here with other headers: its record stays, and takes none.
        final other = const SiteKeyRecord(host: 'api.example.com', headers: ['X-Other']).toJson();
        to = await restored(here: [other]);
        expect((await to.io.siteKeys()).single.toJson(), other);
        expect(to.vault.raw.keys, isNot(contains('site-headers:api.example.com')));
        // A key here stays.
        to = await restored(here: [_site.toJson()], kept: 'here-first');
        expect(await readSiteHeaders(to.vault, _site), {'X-Site-Key': 'here-first'});
        // Settings from a backup without the site do not drop one here.
        final none = const SiteKeyRecord(host: 'mine.example.org', headers: ['X-Mine']).toJson();
        to = await restored(here: [none]);
        expect(
          [for (final s in await to.io.siteKeys()) s.host],
          ['mine.example.org', 'api.example.com'],
        );
      });

      test('guard: a passphrase under $passphraseMin characters makes no backup', () async {
        final w = await filled();
        await expectLater(
          makeBackup(
            w.io,
            includeFiles: false,
            passphrase: 'a' * (passphraseMin - 1),
            derive: fastDerive,
          ),
          throwsA(isA<KeysError>()),
        );
      });

      test('guard: MCP sign-ins are never in a backup', () async {
        final w = await filled();
        final made = await makeBackup(
          w.io,
          includeFiles: true,
          passphrase: passphrase,
          derive: fastDerive,
        );
        final opened = openBackup(made.bytes, builtinSkills: builtin);
        final plain = await decryptKeys(
          opened.keys!.value,
          passphrase,
          opened.manifest.id,
          backupFormat: backupFormat,
          derive: fastDerive,
        );
        expect(jsonEncode(plain.toJson()), isNot(contains(fakeToken)));
        expect(everything(made.bytes), isNot(contains(fakeToken)));
      });

      test('guard: a wrong passphrase opens nothing, and nothing is written', () async {
        final w = await filled();
        final made = await makeBackup(
          w.io,
          includeFiles: false,
          passphrase: passphrase,
          derive: fastDerive,
        );
        final opened = openBackup(made.bytes, builtinSkills: builtin);
        await expectLater(
          decryptKeys(
            opened.keys!.value,
            'not the passphrase at all',
            opened.manifest.id,
            backupFormat: backupFormat,
            derive: fastDerive,
          ),
          throwsA(isA<KeysError>().having((e) => e.code, 'code', 'passphrase')),
        );
      });

      test('guard: the keys are bound to their backup (its id is in the AAD)', () async {
        final w = await filled();
        final made = await makeBackup(
          w.io,
          includeFiles: false,
          passphrase: passphrase,
          derive: fastDerive,
        );
        final opened = openBackup(made.bytes, builtinSkills: builtin);
        await expectLater(
          decryptKeys(
            opened.keys!.value,
            passphrase,
            '00000000-0000-4000-8000-000000000000',
            backupFormat: backupFormat,
            derive: fastDerive,
          ),
          throwsA(isA<KeysError>().having((e) => e.code, 'code', 'passphrase')),
        );
      });

      test('guard: the rounds of the key derivation are bounded both ways', () async {
        final w = await filled();
        final made = await makeBackup(
          w.io,
          includeFiles: false,
          passphrase: passphrase,
          derive: fastDerive,
        );
        final env =
            jsonDecode(utf8.decode(entries(made.bytes)[Entry.keys]!)) as Map<String, Object?>;
        final kdf = env['kdf']! as Map<String, Object?>;
        expect(kdf['iterations'], KeyKdf.iterations);
        for (final bad in [KeyKdf.maxIterations + 1, 999, 0, -1, 1.5, '600000']) {
          expect(
            () => parseKeysEnvelope({
              ...env,
              'kdf': {...kdf, 'iterations': bad},
            }, backupFormat: backupFormat),
            throwsA(isA<KeysError>()),
            reason: '$bad',
          );
        }
        expect(
          parseKeysEnvelope({
            ...env,
            'kdf': {...kdf, 'iterations': KeyKdf.maxIterations},
          }, backupFormat: backupFormat).iterations,
          KeyKdf.maxIterations,
        );
      });

      test('the real derivation: PBKDF2-SHA256 as RFC 7914 gives it', () {
        // RFC 7914 §11: P = "passwd", S = "salt", c = 1 (the first 32 bytes of its 64).
        expect(pbkdf2Sha256('passwd', Uint8List.fromList(utf8.encode('salt')), 1), [
          0x55, 0xac, 0x04, 0x6e, 0x56, 0xe3, 0x08, 0x9f, 0xec, 0x16, 0x91, 0xc2, 0x25, 0x44, //
          0xb6, 0x05, 0xf9, 0x41, 0x85, 0x21, 0x6d, 0xde, 0x04, 0x65, 0xe6, 0x8b, 0x9d, 0x57, //
          0xc2, 0x0d, 0xac, 0xbc, //
        ]);
      });

      test('a backup with the real 600,000 rounds opens with the same passphrase', () async {
        final w = await filled();
        final made = await makeBackup(w.io, includeFiles: false, passphrase: passphrase);
        final opened = openBackup(made.bytes, builtinSkills: builtin);
        final plain = await decryptKeys(
          opened.keys!.value,
          passphrase,
          opened.manifest.id,
          backupFormat: backupFormat,
        );
        expect(plain.providers['google']!['key'], fakeKey);
      }, timeout: const Timeout(Duration(minutes: 2)));

      group('guard: what is not a backup is refused before anything is written', () {
        late Map<String, Uint8List> good;
        setUpAll(() async {
          final w = await filled();
          good = entries((await makeBackup(w.io, includeFiles: true)).bytes);
        });

        void refused(Map<String, Uint8List> e, String code) => expect(
          () => openBackup(rezip(e), builtinSkills: builtin),
          throwsA(isA<BackupError>().having((x) => x.code, 'code', code)),
        );

        Map<String, Object?> manifest() =>
            jsonDecode(utf8.decode(good[Entry.manifest]!)) as Map<String, Object?>;
        Uint8List json(Object? v) => Uint8List.fromList(utf8.encode(jsonEncode(v)));

        test('an entry the format does not name', () {
          refused({
            ...good,
            'run.sh': Uint8List.fromList([1]),
          }, 'not-backup');
        });
        test('no manifest', () {
          refused({...good}..remove(Entry.manifest), 'not-backup');
        });
        test('a ZIP the reader refuses: "damaged" only when it names a manifest', () {
          // The app's own download has symbolic links; so has no backup.
          Uint8List linked(Map<String, Uint8List> e) {
            final zip = Uint8List.fromList(rezip(e));
            final view = ByteData.sublistView(zip);
            final at = view.getUint32(zip.length - 6, Endian.little);
            view
              ..setUint16(at + 4, 3 << 8 | 20, Endian.little)
              ..setUint32(at + 38, 0xa1ff << 16, Endian.little);
            return zip;
          }

          Matcher says(String code) => throwsA(
            isA<BackupError>()
                .having((x) => x.code, 'code', code)
                .having((x) => x.message, 'message', contains('is a symbolic link')),
          );
          final app = {'AI Agent.app/Contents/Resources': Uint8List(4)};
          expect(() => openBackup(linked(app), builtinSkills: builtin), says('not-backup'));
          expect(() => openBackup(linked(good), builtinSkills: builtin), says('damaged'));
        });
        test('another format', () {
          refused({
            ...good,
            Entry.manifest: json({...manifest(), 'format': 'something/else'}),
          }, 'not-backup');
        });
        test('a newer version', () {
          refused({
            ...good,
            Entry.manifest: json({...manifest(), 'version': backupVersion + 1}),
          }, 'newer');
        });
        test('a manifest that counts what is not there', () {
          final m = manifest();
          refused({
            ...good,
            Entry.manifest: json({
              ...m,
              'contents': {...m['contents']! as Map, 'chats': 2},
            }),
          }, 'damaged');
        });
        test('a file path that leaves the workspace: the files part is left out', () {
          final index = jsonDecode(utf8.decode(good[Entry.files]!)) as List;
          final bad = [
            for (final f in index) {...f as Map, 'path': '/../etc/passwd'},
          ];
          final opened = openBackup(
            rezip({...good, Entry.files: json(bad)}),
            builtinSkills: builtin,
          );
          expect(opened.files!.ok, isFalse);
          expect(opened.chats!.ok, isTrue);
        });
        test('a file whose bytes are not what the index says: left out', () {
          final opened = openBackup(
            rezip({...good, fileEntry(1): Uint8List.fromList(utf8.encode('changed'))}),
            builtinSkills: builtin,
          );
          expect(opened.files!.ok, isFalse);
        });
        test('a chat with an id the rule refuses is not taken, and counted', () {
          final name = good.keys.firstWhere((k) => k.startsWith('chats/'));
          final chat = jsonDecode(utf8.decode(good[name]!)) as Map<String, Object?>;
          final opened = openBackup(
            rezip({
              ...good,
              name: json({...chat, 'id': '../x'}),
            }),
            builtinSkills: builtin,
          );
          expect(opened.chats!.value, isEmpty);
          expect(opened.chats!.left, 1);
        });
        test('a skill named as a built-in is not taken, and counted', () {
          final skills = jsonDecode(utf8.decode(good[Entry.skills]!)) as List;
          final opened = openBackup(
            rezip({
              ...good,
              Entry.skills: json([
                for (final s in skills) {...s as Map, 'name': builtin.first},
              ]),
            }),
            builtinSkills: builtin,
          );
          expect(opened.skills!.value, isEmpty);
          expect(opened.skills!.left, 1);
        });
        test('a backup made before: titles come back clean, one bad record stays out alone', () {
          final chat = jsonDecode(utf8.decode(good[chatEntry(1)]!)) as Map<String, Object?>;
          final m = manifest();
          final contents = m['contents']! as Map;
          final index = jsonDecode(utf8.decode(good[Entry.files]!)) as List;
          final opened = openBackup(
            rezip({
              ...good,
              chatEntry(1): json({...chat, 'title': '\u001b[31mERROR'}),
              chatEntry(2): json({...chat, 'id': 'chat-2', 'createdAt': -1}),
              chatEntry(3): Uint8List.fromList(utf8.encode('{not json')),
              Entry.files: json([
                ...index,
                {...index.single as Map, 'n': 2, 'path': '/a\u0001b.md'},
              ]),
              fileEntry(2): good[fileEntry(1)]!,
              Entry.manifest: json({
                ...m,
                'contents': {...contents, 'chats': 3, 'files': 2},
              }),
            }),
            builtinSkills: builtin,
          );
          expect(opened.chats!.value!.single.title, '[31mERROR');
          expect(opened.chats!.left, 2);
          expect(opened.files!.value!.single.path, '/notes/plan.md');
          expect(opened.files!.left, 1);
        });
        test('a lesson with a secret in it: the lessons part is left out', () {
          final lessons = jsonDecode(utf8.decode(good[Entry.lessons]!)) as List;
          final opened = openBackup(
            rezip({
              ...good,
              Entry.lessons: json([
                for (final l in lessons) {...l as Map, 'content': 'Use the key $fakeKey for it.'},
              ]),
            }),
            builtinSkills: builtin,
          );
          expect(opened.lessons!.ok, isFalse);
        });
        test('an archive over the size a backup can be', () {
          expect(
            () => checkBackupSize(backupUnzipLimits.maxArchiveBytes + 1),
            throwsA(isA<BackupError>().having((x) => x.code, 'code', 'too-large')),
          );
        });
      });

      test('what a restore would not take is not written but named; the rest comes back', () async {
        final from = await filled();
        ChatRecord chat(String id, String title, String text) => ChatRecord(
          id: id,
          title: title,
          createdAt: 1,
          updatedAt: 2,
          messages: [_msg('user', text)],
        );
        await from.io.putChat(chat('chat-esc', '\u001b[31mERROR\u0002', 'x'));
        await from.io.putChat(chat('chat-big', 'Too big', 'a' * BackupLimits.maxEntryBytes));
        // A header no request can carry: the server's form takes it as typed.
        await from.mcp.add(
          const McpServerSpec(
            name: 'spaced',
            url: 'https://other.example.com/mcp',
            auth: McpAuthKind.headers,
            enabled: false,
          ),
          headers: {'Not a header': 'x'},
        );
        final long = '/${'n' * 81}.md';
        await from.files.write(long, 'long');
        await from.files.write('/bad\u0001name.txt', 'x');
        await from.files.write('/page.html', '<p>', mimeType: 'text/html; charset=utf-8');
        // The agent server's key: this app saves it, so this app takes it back.
        await from.keys.saveKey(
          ref: serverCredentialRef,
          providerType: serverCredentialType,
          apiKey: fakeKey,
          baseURL: 'https://agent.example.com',
        );
        // A region's key at an address that is none of its regions'.
        await from.keys.saveKey(
          ref: 'qwen',
          providerType: 'qwen',
          apiKey: fakeKey,
          baseURL: 'https://not-a-region.example.com/v1',
        );

        final made = await makeBackup(
          from.io,
          includeFiles: true,
          passphrase: passphrase,
          derive: fastDerive,
        );
        expect(
          made.leftOut.map((l) => '${l.kind}:${l.name}'),
          unorderedEquals(['chat:Too big', 'server:spaced', 'file:/bad\u0001name.txt', 'key:qwen']),
        );
        final opened = openBackup(made.bytes, builtinSkills: builtin);
        expect(opened.chats!.left, 0);
        expect(
          opened.chats!.value!.map((c) => c.title),
          unorderedEquals(['Plan my trip', '[31mERROR']),
        );
        expect(opened.mcp!.value!.map((s) => s.spec.name), unorderedEquals(['tools', 'signin']));
        final files = {for (final f in opened.files!.value!) f.path: f.mimeType};
        expect(opened.files!.left, 0);
        expect(files.keys, unorderedEquals([long, '/notes/plan.md', '/page.html']));
        expect(files['/page.html'], 'text/html');
        final plain = await decryptKeys(
          opened.keys!.value,
          passphrase,
          opened.manifest.id,
          backupFormat: backupFormat,
          derive: fastDerive,
        );
        final keys = checkKeys(plain.providers, plain.mcpHeaders, opened.mcp!.value!);
        expect(keys.keys.map((k) => k.ref), unorderedEquals(['google', serverCredentialRef]));
        expect(keys.headers.keys, ['tools']);
      });

      test('a free name beside a file, as the app makes it', () {
        expect(besideName('/notes/plan.md', 2), '/notes/plan-2.md');
        expect(besideName('/README', 3), '/README-3');
        expect(besideName('/.env', 2), '/.env-2');
        expect(besideName('/a.verylongextension1', 2), '/a.verylongextension1-2');
        final long = besideName('/${'x' * 90}.txt', 12);
        expect(long.length - 1, maxFileNameChars);
        expect(long, endsWith('x-12.txt'));
      });

      test('a server on another computer over plain http: its key comes back in an app', () async {
        const lan = 'http://192.168.1.5:11434/v1';
        const key = 'key-made-up-for-the-study';
        ProviderCredentialStore native(World w) =>
            ProviderCredentialStore(w.vault, plainHttpServers: true);
        final from = await world();
        await from.io.writeModel(
          const ModelChoice(
            servers: [OwnServer(id: 'lan', name: 'Study', url: lan)],
          ).toStored(),
        );
        await native(
          from,
        ).saveKey(ref: 'server-lan', providerType: 'openai-compatible', baseURL: lan, apiKey: key);
        final made = await makeBackup(
          from.io,
          includeFiles: false,
          passphrase: passphrase,
          derive: fastDerive,
        );
        expect(made.leftOut, isEmpty);
        expect(everything(made.bytes), isNot(contains(key)));
        final opened = openBackup(made.bytes, builtinSkills: builtin);
        final plain = await decryptKeys(
          opened.keys!.value,
          passphrase,
          opened.manifest.id,
          backupFormat: backupFormat,
          derive: fastDerive,
        );
        final keys = checkKeys(plain.providers, plain.mcpHeaders, const []);
        final to = await world();
        final r = await restoreBackup(opened, RestoreChoice(keys: keys), to.io);
        expect(r['keys']!['added'], 1);
        final server = ModelChoice.fromStored(await to.io.currentModel()).servers.single;
        expect(server.url, lan);
        expect(
          await native(to).keyFor('server-lan', providerType: 'openai-compatible', baseURL: lan),
          key,
        );
      });

      group('the merge rules (the app\'s)', () {
        test(
          'a chat in both stays in its newer version; files go beside, the same bytes are skipped',
          () async {
            final from = await filled();
            final made = await makeBackup(from.io, includeFiles: true);
            final to = await world();
            // Here: a newer chat-1, a different /notes/plan.md.
            await to.chats.save('chat-1', [
              _msg('user', 'Mine, newer'),
            ], now: () => DateTime.now().millisecondsSinceEpoch + 60000);
            await to.files.write('/notes/plan.md', 'my own plan', mimeType: 'text/markdown');
            // Taken whatever its case.
            await to.files.write('/notes/PLAN-2.md', 'another', mimeType: 'text/markdown');
            final opened = openBackup(made.bytes, builtinSkills: builtin);
            final r = await restoreBackup(opened, const RestoreChoice(), to.io);
            expect(r['chats']!['kept'], 1);
            expect((await to.chats.get('chat-1'))!.messages.single['content'], 'Mine, newer');
            expect(r['files']!['renamed'], 1);
            expect((await to.files.read('/notes/plan.md'))!.content, 'my own plan');
            expect((await to.files.read('/notes/plan-3.md'))!.content, contains('Lisbon'));
            // Restored again: everything is here already.
            final again = await restoreBackup(opened, const RestoreChoice(), to.io);
            expect(again['files']!['same'], 1);
            expect(again['files']!['added'], 0);
          },
        );

        test('a skill of the same name is replaced only when chosen', () async {
          final from = await filled();
          final opened = openBackup(
            (await makeBackup(from.io, includeFiles: false)).bytes,
            builtinSkills: builtin,
          );
          final to = await world();
          await to.skills.save(
            const SkillDraft(name: 'tone', description: 'Mine.', content: 'Mine.'),
          );
          final kept = await restoreBackup(opened, const RestoreChoice(), to.io);
          expect(kept['skills']!['kept'], 1);
          expect((await to.io.ownSkills()).single.content, 'Mine.');
          final replaced = await restoreBackup(
            opened,
            const RestoreChoice(replaceSkills: true),
            to.io,
          );
          expect(replaced['skills']!['replaced'], 1);
          expect((await to.io.ownSkills()).single.content, 'Be calm.');
        });

        test(
          'an MCP server whose address is here is kept; a key this device has is kept',
          () async {
            final from = await filled();
            final made = await makeBackup(
              from.io,
              includeFiles: false,
              passphrase: passphrase,
              derive: fastDerive,
            );
            final opened = openBackup(made.bytes, builtinSkills: builtin);
            final to = await world();
            await to.mcp.add(
              const McpServerSpec(name: 'mine', url: 'https://mcp.example.com/mcp', enabled: false),
            );
            final otherKey = 'AIza${'Mine' * 9}';
            await to.keys.saveKey(ref: 'google', providerType: 'google', apiKey: otherKey);
            final plain = await decryptKeys(
              opened.keys!.value,
              passphrase,
              opened.manifest.id,
              backupFormat: backupFormat,
              derive: fastDerive,
            );
            final keys = checkKeys(plain.providers, plain.mcpHeaders, opened.mcp!.value!);
            final r = await restoreBackup(opened, RestoreChoice(keys: keys), to.io);
            expect(r['mcp']!['kept'], 1);
            expect(to.mcp.server('tools'), isNull);
            expect(r['keys']!['kept'], 1);
            expect(await to.keys.keyFor('google', providerType: 'google'), otherKey);
          },
        );

        test('the parts not chosen are not touched', () async {
          final from = await filled();
          final opened = openBackup(
            (await makeBackup(from.io, includeFiles: true)).bytes,
            builtinSkills: builtin,
          );
          final to = await world();
          final r = await restoreBackup(
            opened,
            const RestoreChoice(chats: false, files: false, settings: false),
            to.io,
          );
          expect(r['chats'], isNull);
          expect(r['files'], isNull);
          expect(await to.chats.list(), isEmpty);
          expect(await to.files.list(), isEmpty);
          expect(await to.storage.settings.get('settings'), isNull);
        });

        test(
          'the settings are in every backup, the defaults on a fresh device (as the app)',
          () async {
            final fresh = await world();
            final opened = openBackup(
              (await makeBackup(fresh.io, includeFiles: false)).bytes,
              builtinSkills: builtin,
            );
            expect(opened.settings, isNotNull);
          },
        );
      });
    });
  }

  group('the passphrase, Unicode-normalised as the web app does', () {
    // "Café" with the accent composed (NFC) and as e + a combining accent (NFD).
    const nfc = 'Caf\u00e9 passphrase 2026';
    const nfd = 'Cafe\u0301 passphrase 2026';
    const id = '11111111-2222-4333-8444-555555555555';
    const plain = KeysPlain(
      providers: {
        'app:google': {'key': 'FAKE-not-real-0001'},
      },
    );

    test('guard: keys made with one form open with the other', () async {
      final envelope = await encryptKeys(
        plain,
        nfd,
        id,
        backupFormat: backupFormat,
        derive: fastDerive,
      );
      final opened = await decryptKeys(
        envelope,
        nfc,
        id,
        backupFormat: backupFormat,
        derive: fastDerive,
      );
      expect(opened.providers['app:google']?['key'], 'FAKE-not-real-0001');
      final back = await encryptKeys(
        plain,
        nfc,
        id,
        backupFormat: backupFormat,
        derive: fastDerive,
      );
      final reopened = await decryptKeys(
        back,
        nfd,
        id,
        backupFormat: backupFormat,
        derive: fastDerive,
      );
      expect(reopened.providers['app:google']?['key'], 'FAKE-not-real-0001');
    });

    test('the key is made from the NFC form (what the web app derives from)', () async {
      final seen = <String>[];
      Uint8List spy(String p, Uint8List salt, int n) {
        seen.add(p);
        return fastDerive(p, salt, n);
      }

      await encryptKeys(plain, nfd, id, backupFormat: backupFormat, derive: spy);
      expect(seen, [nfc]);
    });

    test('a backup made before the change (the passphrase as typed) still opens', () async {
      // The old writer derived from the passphrase as typed: an NFD passphrase made an NFD key.
      Uint8List asTyped(String p, Uint8List salt, int n) => fastDerive(nfd, salt, n);
      final old = await encryptKeys(plain, nfd, id, backupFormat: backupFormat, derive: asTyped);
      final opened = await decryptKeys(
        old,
        nfd,
        id,
        backupFormat: backupFormat,
        derive: fastDerive,
      );
      expect(opened.providers['app:google']?['key'], 'FAKE-not-real-0001');
    });

    test('a wrong passphrase still opens nothing', () async {
      final envelope = await encryptKeys(
        plain,
        nfc,
        id,
        backupFormat: backupFormat,
        derive: fastDerive,
      );
      await expectLater(
        decryptKeys(
          envelope,
          'another passphrase 1',
          id,
          backupFormat: backupFormat,
          derive: fastDerive,
        ),
        throwsA(isA<KeysError>().having((e) => e.code, 'code', 'passphrase')),
      );
    });
  });
}
