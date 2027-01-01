// The fixtures of the WEB app's restore of this app's backups (`apps/app/tests/fixtures/
// flutter-backup/`): real backups made by this app's writer (`makeBackup`, `writeZip`) from a fake
// world, the id, salt and IV from a seeded generator so the bytes are the same every time. The
// keys and the passphrase are obviously fake.
//
// This test is their `--check`: it makes them again and fails when a committed file differs (this
// app's writer changed: make them again with `FLUTTER_BACKUP_FIXTURES=write flutter test
// test/flutter_backup_fixtures_test.dart`, then run the web app's tests). Each one is also read
// back by this app's own reader first: a fixture this app would refuse is never written.

import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:archive/archive.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/backup/format.dart';
import 'package:dudko_agent_app/backup/keys.dart';
import 'package:dudko_agent_app/backup/read.dart';
import 'package:dudko_agent_app/backup/write.dart';
import 'package:dudko_agent_app/memory/facts.dart';
import 'package:dudko_agent_app/servers/gateway.dart';
import 'package:dudko_agent_app/servers/in_use.dart';
import 'package:dudko_agent_app/servers/own_server.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/every_setting.dart';

const fixturesDir = '../app/tests/fixtures/flutter-backup';
const passphrase = 'fake passphrase for tests only';
final now = DateTime.utc(2026, 12, 1, 10);
final at = now.millisecondsSinceEpoch;

/// A fake world, as this app's stores would hand it to the writer.
class FakeSource implements BackupSource {
  @override
  Future<List<ChatRecord>> chats() async => [
    ChatRecord(
      id: 'chat-flutter-0001',
      title: 'Trip to Lisbon',
      createdAt: at - 7200000,
      updatedAt: at - 3600000,
      messages: [
        {
          'id': 'm1',
          'role': 'user',
          'content': 'Plan three days in Lisbon.',
          'pending': false,
          'attachments': [
            {
              'name': 'dot.png',
              'mediaType': 'image/png',
              'dataUrl': 'data:image/png;base64,iVBORw0KGgo=',
              'size': 8,
            },
          ],
        },
        {
          'id': 'm2',
          'role': 'assistant',
          'content': 'Day 1: Alfama. Day 2: Belém. Day 3: Sintra.',
          'pending': false,
          'usage': {'inputTokens': 120, 'outputTokens': 40, 'totalTokens': 160},
          'durationMs': 2100,
        },
      ],
      totalUsage: {'inputTokens': 120, 'outputTokens': 40, 'totalTokens': 160},
    ),
    ChatRecord(
      id: 'chat-flutter-0002',
      title: 'On a server',
      createdAt: at - 600000,
      updatedAt: at - 300000,
      messages: [
        {'id': 'm1', 'role': 'user', 'content': 'Hello', 'pending': false},
        {'id': 'm2', 'role': 'assistant', 'content': 'Hello! How can I help?', 'pending': false},
      ],
      // The agent server's session this chat was (this app only).
      source: 'https://agent.example.test',
    ),
  ];

  @override
  Future<Object?> settings() async => {
    'v': settingsVersion,
    'set': {
      'approvalMode': 'ask-all',
      'thinking': 'high',
      'lang': 'de',
      'helpers': false,
      'learning': true,
      'webSearch': true,
      'searchProvider': 'anthropic',
      'searchModel': 'claude-search-fake-1',
      'sttProvider': 'openai',
      'sttModel': 'whisper-fake-1',
      'ttsProvider': 'openai',
      'ttsModel': 'tts-fake-1',
      'ttsVoice': 'alloy',
      'imageProvider': 'openai',
      'imageModel': 'gpt-image-fake-1',
      'pictures': 'generate',
      'dictationEngine': 'platform',
      'readAloudEngine': 'device',
      'runSql': false,
      'semanticSearch': true,
      'semanticProvider': 'google',
      'semanticModel': 'embedding-fake-1',
      'maxIterations': 9,
      'maxToolCalls': 40,
      'skin': 'default',
      'preset': 'paper',
      'theme': 'light',
      'enabledSkills': [for (final s in builtinSkills) s.name, 'trip-planner'],
      'egressAllow': 'en.wikipedia.org',
      'mcpApps': false,
    },
  };

  @override
  Future<Map<String, Object?>?> models() async => const ModelChoice(
    id: 'own-server',
    ownServerUrl: 'https://llm.example.test/v1',
    regions: {'qwen': 'cn'},
    customModelIds: {'openrouter': 'fake/model-1'},
  ).toStored();

  @override
  Future<Map<String, Object?>?> roleChoices() async => null;

  @override
  Future<Map<String, Object?>> tunings() async => const {};

  @override
  Future<List<Map<String, Object?>>> skills() async => [
    {
      'name': 'trip-planner',
      'description': 'Plan trips day by day.',
      'content': 'Plan each day with a morning, an afternoon and an evening.',
      'files': [
        {'path': 'packing.md', 'content': 'Passport, charger, umbrella.'},
      ],
    },
    {
      'name': 'notes-helper',
      'description': 'Keep notes short.',
      'content': 'Write notes as short lists.',
      'files': <Object?>[],
    },
    // The name of one of the web app's built-in skills: left out there.
    {
      'name': 'computing-with-sql',
      'description': 'My own SQL habits.',
      'content': 'Always name the columns.',
      'files': <Object?>[],
    },
  ];

  @override
  Future<List<BackupServer>> mcp() async => [
    const BackupServer(
      McpServerSpec(
        name: 'maps',
        url: 'https://maps.example.test/mcp',
        protocol: 'auto',
        auth: McpAuthKind.headers,
        toolPermissions: {
          'maps__show': ToolPermission.allow,
          'maps__delete_all': ToolPermission.deny,
        },
        skills: true,
        apps: true,
      ),
      ['X-Api-Key'],
    ),
    const BackupServer(
      McpServerSpec(
        name: 'docs',
        url: 'https://docs.example.test/mcp',
        auth: McpAuthKind.oauth,
        enabled: false,
      ),
      [],
    ),
    // Over the older HTTP+SSE transport: the web app has none.
    const BackupServer(
      McpServerSpec(name: 'old-sse', url: 'https://old.example.test/sse', transport: 'sse'),
      [],
    ),
  ];

  @override
  Future<List<Fact>> facts() async => [
    Fact(id: 'fabc12345', text: 'Prefers trains to planes.', at: at - 86400000),
    Fact(
      id: 'fdef67890',
      text: 'Works in Lisbon.',
      at: at - 3600000,
      edited: at - 1800000,
      by: FactBy.person,
    ),
  ];

  @override
  Future<List<Skill>> lessons() async => [
    Skill(
      name: 'csv-dates',
      description: 'Read dates in CSV files as day first.',
      content: 'When a CSV file has dates like 03/04/2026, read them as day/month/year.',
      origin: SkillOrigin(at: at - 7200000, revision: 2, runId: 'run-fake-1'),
    ),
  ];

  static final _files = <String, ({Uint8List bytes, bool text, String mime})>{
    '/notes/lisbon.md': (
      bytes: Uint8List.fromList(utf8.encode('# Lisbon\n\nTram 28.\n')),
      text: true,
      mime: 'text/markdown',
    ),
    '/media/dot.png': (bytes: base64Decode('iVBORw0KGgo='), text: false, mime: 'image/png'),
  };

  @override
  Future<List<SourceFile>> files() async => [
    for (final e in _files.entries) SourceFile(e.key, e.value.bytes.length, e.value.mime, at),
  ];

  @override
  Future<({Uint8List bytes, bool text})?> readFile(String path) async {
    final f = _files[path];
    return f == null ? null : (bytes: f.bytes, text: f.text);
  }

  @override
  Future<KeysPlain> keys() async => const KeysPlain(
    providers: {
      'google': {
        'provider': 'google',
        'origin': 'https://generativelanguage.googleapis.com',
        'key': 'FAKE-google-key-not-real-0001',
      },
      'openrouter': {
        'provider': 'openai-compatible',
        'origin': 'https://openrouter.ai',
        'key': 'FAKE-openrouter-key-not-real-0001',
      },
      'qwen': {
        'provider': 'qwen',
        'origin': 'https://dashscope.aliyuncs.com',
        'key': 'FAKE-qwen-key-not-real-0001',
      },
      'openai-compatible': {
        'provider': 'openai-compatible',
        'origin': 'https://llm.example.test',
        'key': 'FAKE-server-key-not-real-0001',
      },
      // The agent server's key: the web app has no agent server.
      'agent-server': {
        'provider': 'agent-server',
        'origin': 'https://agent.example.test',
        'key': 'FAKE-agent-key-not-real-0001',
      },
    },
    mcpHeaders: {
      'maps': {'X-Api-Key': 'FAKE-maps-header-not-real-0001'},
    },
  );
}

/// The same world with the person's own servers: their records, keys and extra headers. One at an
/// address the web app may not call (it has no secret: this app's writer takes none for one).
class ServersSource extends FakeSource {
  @override
  Future<Map<String, Object?>?> models() async => const ModelChoice(
    id: 'local:gw1',
    servers: [
      OwnServer(id: 'main', name: 'Home', url: 'http://localhost:11434/v1', model: 'qwen3:8b'),
      OwnServer(
        id: 'gw1',
        name: 'Gateway',
        url: 'https://gateway.example.test/compat',
        nativeTools: true,
        vision: true,
        window: 32000,
        imageModel: 'image-fake-1',
        imageEdits: true,
        speechModel: 'speech-fake-1',
        models: ModelUse.selected(
          groups: ['openai'],
          models: ['together/model-7'],
          except: ['openai/o1'],
        ),
      ),
      OwnServer(id: 'lan', name: 'Study', url: 'http://192.168.1.5:11434/v1'),
    ],
  ).toStored();

  @override
  Future<KeysPlain> keys() async => const KeysPlain(
    providers: {
      'server-gw1': {
        'provider': 'openai-compatible',
        'origin': 'https://gateway.example.test',
        'key': 'FAKE-gateway-key-not-real-0001',
      },
      'server-gw1-headers': {
        'provider': 'openai-compatible',
        'origin': 'https://gateway.example.test',
        'key': '{"X-Access-Id":"FAKE-id-not-real","X-Access-Secret":"FAKE-secret-not-real"}',
      },
      // An app on a device keeps one; the web app leaves it out with its server.
      'server-lan': {
        'provider': 'openai-compatible',
        'origin': 'http://192.168.1.5:11434',
        'key': 'FAKE-study-key-not-real-0001',
      },
    },
    mcpHeaders: {
      'maps': {'X-Api-Key': 'FAKE-maps-header-not-real-0001'},
    },
  );
}

/// The same world with the person's Cloudflare AI Gateway: its record, its token and its Access
/// service token.
class GatewaySource extends FakeSource {
  @override
  Future<Map<String, Object?>?> models() async => const ModelChoice(
    id: 'cloudflare-gateway',
    gateway: GatewayConnection(
      url: 'https://ai.example.test',
      imageModel: '@cf/black-forest-labs/flux-1-schnell',
      models: ModelUse.selected(groups: ['openai'], models: [], except: ['openai/o1']),
    ),
  ).toStored();

  @override
  Future<KeysPlain> keys() async => const KeysPlain(
    providers: {
      'cloudflare-gateway': {
        'provider': 'cloudflare-gateway',
        'origin': 'https://ai.example.test',
        'key': 'FAKE-gateway-token-not-real-0001',
      },
      'cloudflare-gateway-access': {
        'provider': 'cloudflare-gateway',
        'origin': 'https://ai.example.test',
        'key': '{"id":"FAKE-id-not-real.access","secret":"FAKE-secret-not-real-0001"}',
      },
    },
    mcpHeaders: {
      'maps': {'X-Api-Key': 'FAKE-maps-header-not-real-0001'},
    },
  );
}

/// The same world with two sites with keys: their records in the settings, their values under the
/// passphrase.
class SitesSource extends FakeSource {
  @override
  Future<Object?> settings() async {
    final base = (await super.settings())! as Map<String, Object?>;
    return {
      ...base,
      'set': {
        ...base['set']! as Map<String, Object?>,
        'egressAllow': 'en.wikipedia.org, api.example.test',
        'siteKeys': [
          {
            'host': 'api.example.test',
            'headers': ['Authorization'],
            'bearer': true,
            'write': true,
          },
          {
            'host': 'hooks.example.test',
            'headers': ['X-Api-Key'],
          },
        ],
      },
    };
  }

  @override
  Future<KeysPlain> keys() async {
    final base = await super.keys();
    return KeysPlain(
      providers: base.providers,
      mcpHeaders: base.mcpHeaders,
      siteHeaders: const {
        'api.example.test': {'Authorization': 'Bearer FAKE-site-token-not-real-0001'},
        'hooks.example.test': {'X-Api-Key': 'FAKE-hooks-key-not-real-0001'},
      },
    );
  }
}

/// The same world with every setting changed, with the role choices and the fine settings of
/// models: what the web app's guard reads, one answer per setting.
class EverySettingSource extends ServersSource {
  @override
  Future<Object?> settings() async => {'v': settingsVersion, 'set': everySettingChecked()};

  @override
  Future<Map<String, Object?>?> roleChoices() async => everyRoleChoice;

  @override
  Future<Map<String, Object?>> tunings() async => everyTuning;
}

/// The archive again with [edit] applied to its entries (the same writer).
Uint8List rezip(Uint8List bytes, void Function(Map<String, Uint8List> entries) edit) {
  final archive = ZipDecoder().decodeBytes(bytes);
  final entries = <String, Uint8List>{
    for (final f in archive.files)
      if (f.isFile) f.name: Uint8List.fromList(f.content as List<int>),
  };
  edit(entries);
  return writeZip([for (final e in entries.entries) (e.key, e.value)], at: now);
}

Uint8List manifestEdited(Uint8List bytes, void Function(Map<String, Object?> m) edit) =>
    rezip(bytes, (e) {
      final m = jsonDecode(utf8.decode(e[Entry.manifest]!)) as Map<String, Object?>;
      edit(m);
      e[Entry.manifest] = Uint8List.fromList(utf8.encode(jsonEncode(m)));
    });

Future<Map<String, Uint8List>> fixtures() async {
  Future<Uint8List> make(int seed, {String? passphrase, BackupSource? source}) async =>
      (await makeBackup(
        source ?? FakeSource(),
        includeFiles: true,
        passphrase: passphrase,
        now: now,
        random: Random(seed),
      )).bytes;
  final v1 = await make(1);
  return {
    'v1.zip': v1,
    'v1_keys.zip': await make(2, passphrase: passphrase),
    'v1_servers.zip': await make(3, passphrase: passphrase, source: ServersSource()),
    'v1_gateway.zip': await make(4, passphrase: passphrase, source: GatewaySource()),
    'v1_all.zip': await make(5, source: EverySettingSource()),
    'v1_sites.zip': await make(6, passphrase: passphrase, source: SitesSource()),
    // The manifest says three chats; the archive has two.
    'damaged.zip': manifestEdited(v1, (m) => (m['contents']! as Map)['chats'] = 3),
    'newer.zip': manifestEdited(v1, (m) => m['version'] = 2),
  };
}

void main() {
  test('the web app\'s fixtures are this app\'s backups, as its writer makes them now', () async {
    final made = await fixtures();
    final builtin = [for (final s in builtinSkills) s.name];
    // Read back by this app first: every part passes its own checks.
    const whole = [
      'v1.zip',
      'v1_keys.zip',
      'v1_servers.zip',
      'v1_gateway.zip',
      'v1_all.zip',
      'v1_sites.zip',
    ];
    for (final name in whole) {
      final b = openBackup(made[name]!, builtinSkills: builtin);
      for (final part in [b.chats, b.settings, b.models, b.skills, b.mcp, b.facts, b.lessons]) {
        expect(part!.ok, isTrue, reason: name);
      }
      expect(b.files!.ok, isTrue);
    }
    final withKeys = openBackup(made['v1_keys.zip']!, builtinSkills: builtin);
    final plain = await decryptKeys(
      withKeys.keys!.value!,
      passphrase,
      withKeys.manifest.id,
      backupFormat: backupFormat,
    );
    expect(plain.providers.keys, contains('qwen'));
    expect(
      () => openBackup(made['damaged.zip']!, builtinSkills: builtin),
      throwsA(isA<BackupError>().having((e) => e.code, 'code', 'damaged')),
    );
    expect(
      () => openBackup(made['newer.zip']!, builtinSkills: builtin),
      throwsA(isA<BackupError>().having((e) => e.code, 'code', 'newer')),
    );

    final write = Platform.environment['FLUTTER_BACKUP_FIXTURES'] == 'write';
    if (write) Directory(fixturesDir).createSync(recursive: true);
    for (final e in made.entries) {
      final file = File('$fixturesDir/${e.key}');
      if (write) {
        file.writeAsBytesSync(e.value);
      } else {
        expect(
          file.existsSync() && _same(file.readAsBytesSync(), e.value),
          isTrue,
          reason:
              '${e.key} is stale: run FLUTTER_BACKUP_FIXTURES=write flutter test '
              'test/flutter_backup_fixtures_test.dart',
        );
      }
    }
  });
}

bool _same(List<int> a, List<int> b) {
  if (a.length != b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (a[i] != b[i]) return false;
  }
  return true;
}
