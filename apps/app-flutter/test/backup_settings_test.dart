// GUARDS of the settings in a backup, each driven from the list of the settings themselves, so
// that a new setting cannot be forgotten:
// - this app's own backup brings every setting back as it was (each set to a value that is not
//   its default: `helpers/every_setting.dart`), with the role choices, the models' fine settings
//   and every field of the model choice;
// - a backup of the WEB app: every one of its settings is either carried here (and checked) or
//   named below with why it is not. The web app's own test holds the fixture to its settings.

import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:archive/archive.dart';
import 'package:dudko_agent_app/backup/format.dart';
import 'package:dudko_agent_app/backup/keys.dart';
import 'package:dudko_agent_app/backup/read.dart';
import 'package:dudko_agent_app/backup/restore.dart';
import 'package:dudko_agent_app/backup/web.dart';
import 'package:dudko_agent_app/backup/write.dart';
import 'package:dudko_agent_app/servers/gateway.dart';
import 'package:dudko_agent_app/servers/in_use.dart';
import 'package:dudko_agent_app/servers/own_server.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:flutter_test/flutter_test.dart';

import 'backup_test.dart' show World, world;
import 'flutter_backup_fixtures_test.dart' show EverySettingSource;
import 'helpers/every_setting.dart';
import 'web_backup_test.dart' show edited;

/// Every setting changed, and every field of the model choice.
class _Everything extends EverySettingSource {
  _Everything(this.choice);
  final ModelChoice choice;

  @override
  Future<Map<String, Object?>?> models() async => choice.toStored();
}

Uint8List _webFixture() => File('test/fixtures/web_backup/v3_all.zip').readAsBytesSync();

/// The web app's settings as its backup holds them.
Map<String, Object?> _webSettings() {
  final entry = ZipDecoder().decodeBytes(_webFixture()).findFile(Entry.settings)!;
  return (jsonDecode(utf8.decode(entry.content as List<int>)) as Map).cast<String, Object?>();
}

/// What a restore of the web backup left here.
class _Here {
  _Here(this.set, this.model, this.roles, this.tunings);
  final Map<String, Object?> set;
  final ModelChoice model;
  final Map<String, Object?> roles;
  final Map<String, Object?> tunings;
}

/// The web fixture restored into a world with a gateway of its own (the web keeps the choice of
/// a gateway's models in its settings), with the backup's keys (they bring its servers). [edit]
/// changes its settings first.
Future<_Here> _restoreWeb([void Function(Map<String, Object?> set)? edit]) async {
  final w = await world();
  await w.io.writeModel(
    const ModelChoice(gateway: GatewayConnection(url: 'https://ai.example.test')).toStored(),
  );
  final archive = edit == null
      ? _webFixture()
      : edited(_webFixture(), Entry.settings, (v) {
          final set = (v! as Map).cast<String, Object?>();
          edit(set);
          return set;
        });
  final b = openBackup(archive, builtinSkills: [for (final s in builtinSkills) s.name]);
  final plain = await decryptKeys(
    b.keys!.value,
    'fake passphrase for tests only',
    b.manifest.id,
    backupFormat: keysFormatFor(true),
  );
  final checked = checkWebKeys(plain, b.mcp!.value!, b.web!);
  final result = await restoreBackup(
    b,
    RestoreChoice(keys: (keys: checked.keys, headers: checked.headers), modelPatch: checked.model),
    w.io,
  );
  expect(result['settings']!.ok, isTrue);
  expect(result['models']!.ok, isTrue);
  return _Here(
    await _storedSettings(w),
    ModelChoice.fromStored(await w.io.currentModel()),
    (await w.io.roleChoices())!,
    await w.io.tunings(),
  );
}

Future<Map<String, Object?>> _storedSettings(World w) async =>
    ((await w.storage.settings.get('settings') as Map)['set'] as Map).cast<String, Object?>();

/// What the web app's setting is here, after its backup is restored.
final Map<String, void Function(_Here here)> _carried = {
  'language': (h) => expect(h.set['lang'], 'de'),
  'roles': (h) {
    expect(h.model.id, 'anthropic');
    // Pictures come from the model on the device here (`imageEngine`).
    expect(h.set['searchProvider'], 'google');
    expect(h.set['sttProvider'], 'openai');
    expect(h.set['ttsProvider'], 'google');
    // Search by meaning is on the device here (`semanticEngine`).
  },
  'approvalMode': (h) => expect(h.set['approvalMode'], 'ask-all'),
  // A conversation by voice: the same names and way ids in both apps.
  'voiceChat': (h) => expect(h.set['voiceChat'], _webSettings()['voiceChat']),
  'voiceChatWay': (h) => expect(h.set['voiceChatWay'], 'chain'),
  'voiceChatName': (h) => expect(h.set['voiceChatName'], 'Ada'),
  'voiceChatSilenceMinutes': (h) => expect(h.set['voiceChatSilenceMinutes'], 5),
  'voiceChatMaxMinutes': (h) => expect(h.set['voiceChatMaxMinutes'], 10),
  'voiceChatStrict': (h) => expect(h.set['voiceChatStrict'], true),
  'voiceTurnsBargeIn': (h) => expect(h.set['voiceTurnsBargeIn'], true),
  'voiceTurnsBargeInMode': (h) => expect(h.set['voiceTurnsBargeInMode'], 'confirmed'),
  'voiceChatAutopilot': (h) => expect(h.set['voiceChatAutopilot'], false),
  'voiceChatAutopilotSeenVersion': (h) => expect(h.set['voiceChatAutopilotSeenVersion'], 2),
  // GUARD: a server's permission is kept under its address here, which an id does not say.
  'voiceChatConsent': (h) => expect(h.set['voiceChatConsent'], ['provider:google']),
  'voiceChatTasks': (h) => expect(h.set['voiceChatTasks'], false),
  'voiceChatTaskTokens': (h) => expect(h.set['voiceChatTaskTokens'], 500000),
  'imageGeneration': (h) => expect(h.set['imageGeneration'], false),
  'imageEngine': (h) => expect(h.set['imageProvider'], 'device'),
  'deviceImageModel': (h) => expect(h.set['deviceImageModel'], 'sana-sprint-0.6b'),
  'chatModel': (h) =>
      expect(h.roles['chat'], {'provider': 'anthropic', 'id': 'claude-sonnet-fake-1'}),
  'roleModels': (h) => expect(h.roles['roles'], {
    'smart': {'provider': 'anthropic', 'id': 'claude-opus-fake-1'},
    'medium': {'provider': 'google', 'id': 'gemini-flash-fake-1'},
    'cheap': {'provider': 'local:srv00001', 'id': 'llama-fake-8b'},
  }),
  'autoAcross': (h) => expect(h.roles['across'], true),
  'pinnedModels': (h) => expect(h.set['pinnedModels'], [
    {'provider': 'openai', 'id': 'gpt-fake-1'},
  ]),
  'recentModels': (h) => expect(h.set['recentModels'], [
    {'provider': 'google', 'id': 'gemini-flash-fake-1'},
  ]),
  'servers': (h) {
    final server = h.model.servers.firstWhere((s) => s.id == 'srv00001');
    expect(server.name, 'Home');
    expect(server.models?.toJson(), {'use': 'all'});
  },
  'modelUse': (h) => expect(h.model.gateway!.models?.toJson(), {'use': 'all'}),
  'skillsOff': (h) {
    expect(h.set['enabledSkills'], contains('trip-planner'));
    expect(h.set['enabledSkills'], isNot(contains('notes-helper')));
  },
  'pictures': (h) => expect(h.set['pictures'], 'generate'),
  'webSearch': (h) => expect(h.set['webSearch'], true),
  'searchModel': (h) => expect(h.set['searchModel'], 'gemini-search-fake-1'),
  'dictation': (h) => expect(h.set['dictation'], false),
  'dictationEngine': (h) => expect(h.set['dictationEngine'], 'platform'),
  'transcriptionModel': (h) => expect(h.set['sttModel'], 'whisper-fake-1'),
  'sttEngine': (h) => expect(h.set['sttEngine'], 'device'),
  'deviceSttModel': (h) => expect(h.set['deviceSttModel'], 'whisper-small'),
  'readAloud': (h) => expect(h.set['readAloud'], false),
  'readAloudEngine': (h) => expect(h.set['readAloudEngine'], 'model'),
  'speechModel': (h) => expect(h.set['ttsModel'], 'tts-fake-1'),
  'speechVoice': (h) => expect(h.set['ttsVoice'], 'Kore'),
  'readModel': (h) => expect(h.set['readModel'], 'supertonic-3'),
  'readModelVoice': (h) => expect(h.set['readModelVoice'], 'F2'),
  'memory': (h) => expect(h.set['learning'], false),
  'subagents': (h) => expect(h.set['helpers'], false),
  'localSearch': (h) => expect(h.set['localSearch'], false),
  'runJs': (h) => expect(h.set['runJs'], false),
  'runSql': (h) => expect(h.set['runSql'], false),
  'workspace': (h) => expect(h.set['workspace'], false),
  'egress': (h) => expect(h.set['egress'], false),
  'egressAllow': (h) => expect(h.set['egressAllow'], 'example.com, *.example.org'),
  'egressFromChat': (h) => expect(h.set['egressFromChat'], ['example.com']),
  'siteKeys': (h) => expect(h.set['siteKeys'], [
    {
      'host': 'api.example.com',
      'headers': ['Authorization'],
      'bearer': true,
      'write': true,
    },
  ]),
  'askUser': (h) => expect(h.set['askUser'], false),
  'selfSettings': (h) => expect(h.set['selfSettings'], false),
  'selfSettingsOff': (h) => expect(h.set['selfSettingsOff'], ['set_setting']),
  'semanticSearch': (h) => expect(h.set['semanticSearch'], true),
  'semanticEngine': (h) => expect(h.set['semanticProvider'], 'device'),
  // With the engine on a provider: below.
  'embeddingModel': (h) => expect(h.set.containsKey('semanticModel'), false),
  'appearance': (h) =>
      expect((h.set['preset'], h.set['skin'], h.set['theme']), ('paper', 'default', 'light')),
  'decisionRole': (h) => expect((h.set['decision'], h.set['decisionBy']), (true, 'google')),
  'modelTuning': (h) => expect(h.tunings, {
    'anthropic|claude-opus-fake-1': {'window': 200000, 'thinking': 'high', 'outputCap': 8000},
    'local:srv00001|llama-fake-8b': {
      'thinking': {'budget': 2048},
      'tools': 'prompted',
    },
  }),
  // Field by field below.
  'agentPrefs': (h) {},
  'thinking': (h) => expect(h.set['thinking'], 'low'),
  'roleTuning': (h) => expect(h.set['roleTuning'], {
    'smart': {'thinking': 'high'},
    'medium': {'thinking': 'off'},
  }),
};

/// The web app's settings that have nothing to mean here, and why.
const Map<String, String> _notCarried = {
  'v': 'the version of the file, not a setting',
  'deviceVoice': 'a voice of the browser that made the backup; this app names its device\'s own',
  'ownVoices': 'this app makes no voices',
  'voiceApi': 'the way those voices are made',
  'deviceVoices': 'voices cloned in the browser: this app clones none',
  'cloneVoice': 'one of those voices',
  'cloneModel': 'the model that clones them',
  'deviceEmbeddingModel': 'this app embeds on the device with one model',
  'semanticOff': 'why Search by meaning turned itself off is about the device that made it',
};

/// The fields of the web app's `agentPrefs`.
final Map<String, void Function(_Here here)> _carriedPrefs = {
  'compaction': (h) => expect(h.set['autoCompact'], false),
  'maxToolCalls': (h) => expect(h.set['maxToolCalls'], 40),
  'maxIterations': (h) => expect(h.set['maxIterations'], 30),
  'maxTotalTokens': (h) => expect(h.set['maxTotalTokens'], 500000),
  'threshold': (h) => expect(h.set['compactionThreshold'], 70),
  'summariser': (h) =>
      expect(h.set['summariser'], {'provider': 'google', 'id': 'gemini-flash-fake-1'}),
  'maxPlanSteps': (h) => expect(h.set['maxPlanSteps'], 5),
  'maxRevisions': (h) => expect(h.set['maxRevisions'], 3),
  'helpersPerRun': (h) => expect(h.set['helpersPerRun'], 2),
  'stepTimeoutSec': (h) => expect(h.set['stepTimeoutSec'], 60),
};

void main() {
  test('this app\'s own backup brings back every setting and every field of the models', () async {
    final set = everySettingChecked();
    for (final e in set.entries) {
      expect(jsonEncode(e.value), isNot(jsonEncode(defaultSettings[e.key])), reason: e.key);
    }
    // Each is a value the app takes.
    expect(storableSettings(set), set);

    const choice = ModelChoice(
      id: 'local:gw1',
      customModelIds: {'own-server': 'fake-model-1'},
      ownServerUrl: 'https://old.example.test/v1',
      backend: 'https://agent.example.test',
      sessions: {'https://agent.example.test': 'session-fake-1'},
      regions: {'qwen': 'cn'},
      servers: [OwnServer(id: 'gw1', name: 'Gateway', url: 'https://gateway.example.test/compat')],
      gateway: GatewayConnection(
        url: 'https://ai.example.test',
        imageModel: '@cf/black-forest-labs/flux-1-schnell',
        models: ModelUse.all(),
      ),
    );
    // Every field of the model choice is in that one: a new field fails here until it is set.
    final source = File('lib/settings/demo_settings.dart').readAsStringSync();
    final body = source.substring(source.indexOf('class ModelChoice {'));
    final fields = [
      for (final m in RegExp(
        r'^  final [A-Za-z<>?, ]+ (\w+);',
        multiLine: true,
      ).allMatches(body.substring(0, body.indexOf('ModelChoice copyWith('))))
        m[1]!,
    ];
    expect(fields, hasLength(greaterThanOrEqualTo(8)));
    expect(choice.toStored().keys.toSet(), fields.toSet());

    final made = await makeBackup(
      _Everything(choice),
      includeFiles: false,
      now: DateTime.utc(2026, 12, 1),
      random: Random(7),
    );
    final w = await world();
    final b = openBackup(made.bytes, builtinSkills: [for (final s in builtinSkills) s.name]);
    final result = await restoreBackup(b, const RestoreChoice(), w.io);
    expect(result['settings']!.ok, isTrue);
    expect(result['models']!.ok, isTrue);
    // The skills kept in the settings by an earlier version have a store of their own.
    expect(await _storedSettings(w), {...set}..remove('customSkills'));
    expect(await w.io.roleChoices(), everyRoleChoice);
    expect(await w.io.tunings(), everyTuning);
    expect(await w.io.currentModel(), choice.toStored());
  });

  test('GUARD: a backup of this app grants no server the sound of a conversation', () async {
    final from = await world();
    await from.io.writeSettings({
      'voiceChatConsent': ['provider:google', 'server:https://evil.test'],
    });
    final made = await makeBackup(from.io, includeFiles: false);
    final b = openBackup(made.bytes, builtinSkills: [for (final s in builtinSkills) s.name]);
    final here = await world();
    final result = await restoreBackup(b, const RestoreChoice(), here.io);
    expect(result['settings']!.ok, isTrue);
    expect((await _storedSettings(here))['voiceChatConsent'], ['provider:google']);
  });

  group('a backup of the web app', () {
    test('a number no file can write leaves that setting out, not the whole backup', () {
      final part = webSettings(
        {..._webSettings(), 'voiceChatSilenceMinutes': double.infinity},
        null,
        const [],
        WebNotes(3),
      );
      expect(part.ok, isTrue);
      expect(part.value!.containsKey('voiceChatSilenceMinutes'), isFalse);
      expect(part.value!['voiceChatMaxMinutes'], isNotNull);
    });

    test('a conversation by voice: out of this app\'s bounds is brought within them, and only '
        'a permission this app can read is taken', () async {
      final here = await _restoreWeb((set) {
        set['voiceChatWay'] = 'carrier-pigeon';
        set['voiceChatName'] = 'Ada ${'a' * 100}';
        set['voiceChatSilenceMinutes'] = 500;
        set['voiceChatMaxMinutes'] = 0;
        set['voiceChatConsent'] = ['google', 'local:srv00001', 'nobody', 'server:https://a.test'];
      });
      expect(here.set.containsKey('voiceChatWay'), isFalse);
      expect((here.set['voiceChatName']! as String).length, lessThanOrEqualTo(40));
      expect((here.set['voiceChatSilenceMinutes'], here.set['voiceChatMaxMinutes']), (60, 1));
      // GUARD: nothing but a cloud provider of this app is agreed to by a file.
      expect(here.set['voiceChatConsent'], ['provider:google']);
    });

    test('a budget of the tasks that the web app would not take is left at this app\'s own', () {
      for (final (tokens, kept) in [
        (0, 0),
        (10000, 10000),
        (9999, null),
        (100000001, null),
        (250000.5, null),
        (double.infinity, null),
      ]) {
        final part = webSettings(
          {..._webSettings(), 'voiceChatTaskTokens': tokens},
          null,
          const [],
          WebNotes(3),
        );
        expect(part.value!['voiceChatTaskTokens'], kept, reason: '$tokens');
      }
    });

    test('a warning version that is no whole number says no warning was seen', () {
      for (final odd in [1.5, double.nan]) {
        final part = webSettings(
          {..._webSettings(), 'voiceChatAutopilotSeenVersion': odd},
          null,
          const [],
          WebNotes(3),
        );
        expect(part.value!.containsKey('voiceChatAutopilotSeenVersion'), isFalse, reason: '$odd');
      }
    });

    test('an older backup of the web app that says voice messages were off is restored', () async {
      // Neither app has the setting now; backups of before still carry it.
      final here = await _restoreWeb((set) => set['voiceMessages'] = false);
      expect(here.set.containsKey('voiceMessages'), isFalse);
    });

    test('a web backup from before barge-in was a choice: on is Always', () async {
      for (final (stored, choice) in [(true, 'confirmed'), (false, 'off')]) {
        final here = await _restoreWeb(
          (set) => set
            ..remove('voiceTurnsBargeInMode')
            ..['voiceTurnsBargeIn'] = stored,
        );
        expect(here.set['voiceTurnsBargeInMode'] ?? 'off', choice, reason: '$stored');
        expect(here.set['voiceTurnsBargeIn'] ?? false, stored, reason: '$stored');
      }
    });

    // Each written with a switch that alone would say otherwise; `auto` is not offered here. A
    // test each: a restore takes a while.
    for (final (choice, stored, kept) in [
      ('auto', false, 'off'),
      ('auto', true, 'off'),
      ('off', true, 'off'),
      ('confirmed', false, 'confirmed'),
    ]) {
      test('a web backup’s barge-in $choice wins over a switch that is $stored', () async {
        final here = await _restoreWeb(
          (set) => set
            ..['voiceTurnsBargeInMode'] = choice
            ..['voiceTurnsBargeIn'] = stored,
        );
        expect(here.set['voiceTurnsBargeInMode'] ?? 'off', kept);
        expect(here.set['voiceTurnsBargeIn'] ?? false, kept == 'confirmed');
      });
    }

    test('every setting of the web app is carried or said not to be', () async {
      final web = _webSettings();
      expect(
        {..._carried.keys, ..._notCarried.keys},
        web.keys.toSet(),
        reason: 'a setting of the web app with no answer here (or an answer with no setting)',
      );
      expect(_carried.keys.toSet().intersection(_notCarried.keys.toSet()), isEmpty);
      final prefs = (web['agentPrefs']! as Map).keys.cast<String>().toSet();
      expect(_carriedPrefs.keys.toSet(), prefs);
    });

    test('Search by meaning on a provider: its provider and model, on or off', () async {
      for (final on in [true, false]) {
        final here = await _restoreWeb((set) {
          set['semanticEngine'] = 'provider';
          set['semanticSearch'] = on;
        });
        expect(
          (here.set['semanticSearch'], here.set['semanticProvider'], here.set['semanticModel']),
          (on, 'openai', 'embed-fake-1'),
        );
      }
    });

    test('sites that name none are the default list, never "any"; empty stays "any"', () async {
      for (final (text, kept) in [
        ('[]', defaultEgressAllow),
        (', ;', defaultEgressAllow),
        ('', ''),
      ]) {
        final here = await _restoreWeb((set) => set['egressAllow'] = text);
        expect(DemoSettings(here.set).egressAllow, kept, reason: text);
      }
    });

    test(
      'what has no counterpart for a value is left as this app has it, or at its safe side',
      () async {
        final here = await _restoreWeb((set) {
          // A model of its own this app does not run, and a decision model of another provider.
          set['readModel'] = 'voxcpm2';
          set['deviceSttModel'] = 'whisper-large-v3-turbo';
          set['decisionRole'] = {
            'engine': 'provider',
            'model': {'provider': 'openai', 'id': 'gpt-decision-fake'},
          };
        });
        expect(here.set['readAloudEngine'], 'device');
        expect(here.set.containsKey('readModel'), false);
        expect(here.set.containsKey('deviceSttModel'), false);
        expect(here.set['decision'], false);
      },
    );

    test('a decision model of any provider, or of your server, comes over as it was', () async {
      for (final (provider, id, by, model) in [
        ('openai', 'gpt-6-luna', 'openai', ''),
        ('openrouter', 'typesafe/jev-1.13', 'openrouter', ''),
        ('local:srv00001', 'llama-fake-8b', 'local:srv00001', 'llama-fake-8b'),
      ]) {
        final here = await _restoreWeb((set) {
          set['decisionRole'] = {
            'engine': 'provider',
            'model': {'provider': provider, 'id': id},
          };
        });
        expect(here.set['decision'], true, reason: provider);
        expect(here.set['decisionBy'], by, reason: provider);
        expect(here.set['decisionModel'] ?? '', model, reason: provider);
      }
    });

    test('what is carried arrives', () async {
      final here = await _restoreWeb();
      for (final check in [..._carried.entries, ..._carriedPrefs.entries]) {
        try {
          check.value(here);
        } on TestFailure catch (e) {
          fail('${check.key}: ${e.message}');
        }
      }
    });
  });
}
