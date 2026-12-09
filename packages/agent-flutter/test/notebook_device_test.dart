// The agent's notebook on the device: lessons kept in sembast (`SembastSkillStore`) and the local
// controller's notebook - what the store brought back, a lesson the run wrote (asked, as a write),
// the answer's "learned:", Forget - over the Dart core and the scripted model. No widget here:
// a widget test's binding answers every HTTP request with 400.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/scripted_model.dart';

Future<void> _until(bool Function() ok, String what) async {
  final end = DateTime.now().add(const Duration(seconds: 20));
  while (!ok()) {
    if (DateTime.now().isAfter(end)) fail('timed out waiting for $what');
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
}

void main() {
  group('on the device', () {
    late ScriptedModel model;
    setUpAll(() async => model = await ScriptedModel.start());
    tearDownAll(() => model.close());

    test('lessons kept on the device; the controller\'s notebook; Forget', () async {
      final db = await newDatabaseFactoryMemory().openDatabase('notebook.db');
      final store = SembastSkillStore(db);
      final credentials = ProviderCredentialStore(MemoryVaultForTests());
      await credentials.saveKey(
        ref: 'local',
        providerType: 'openai-compatible',
        baseURL: model.baseURL,
        apiKey: 'sk-test',
      );
      AgentConfig config() => AgentConfig(
        model: ProviderModelSpec(
          providerType: 'openai-compatible',
          model: 'conformance',
          baseURL: model.baseURL,
          credentialRef: 'local',
        ),
        credentials: credentials,
        planning: false,
        synthesize: false,
        learning: LearningConfig(store: store),
        skills: [Skill(name: 'house-style', description: 'The host\'s.', content: 'Host way.')],
        toolApproval: const ToolApprovalConfig(mode: ToolApprovalMode.askWrites),
      );
      model.use({
        'rules': [
          {
            'when': {'stage': 'executor', 'toolResults': 0},
            'reply': {
              'toolCalls': [
                {
                  'name': 'save_skill',
                  'args': {
                    'name': 'retry-on-429',
                    'description': 'When the API answers 429.',
                    'instructions': 'Wait for Retry-After, then call it again once.',
                    'sources': ['https://docs.example/limits?key=1'],
                  },
                },
              ],
            },
          },
        ],
        'fallback': {'text': 'Saved.'},
      });
      final c = LocalAgentController(config());
      addTearDown(c.dispose);
      await _until(() => c.value.isReady, 'the agent');
      expect(c.value.learned, isEmpty);
      final running = c.run('Fetch it');
      // save_skill is a write: asked in 'ask-writes'.
      await _until(() => c.value.pendingApprovals.isNotEmpty, 'the consent card');
      expect(c.value.pendingApprovals.single.name, 'save_skill');
      c.approve(c.value.pendingApprovals.single.id);
      await running;
      final lesson = c.value.learned.single;
      expect(
        [lesson.name, lesson.description, lesson.revision, lesson.sources],
        [
          'retry-on-429',
          'When the API answers 429.',
          1,
          ['https://docs.example/limits'],
        ],
      );
      expect(c.value.messages.last.learned, ['retry-on-429']);
      // Never a lesson's instructions in the state; never a host's skill in the notebook.
      expect(lesson.json.containsKey('content'), isFalse);
      expect(c.value.learned.map((l) => l.name), ['retry-on-429']);
      expect((await store.list()).single.content, contains('Retry-After'));

      // Another controller on the same store: the notebook comes back.
      final again = LocalAgentController(config());
      addTearDown(again.dispose);
      await _until(() => again.value.isReady, 'the second agent');
      // What the store brought back: the agent's own lesson only, without its instructions.
      expect(again.value.learned.map((l) => l.name), ['retry-on-429']);
      expect(again.value.learned.single.json.containsKey('content'), isFalse);
      expect(again.value.learned.single.sources, ['https://docs.example/limits']);
      expect(await again.forgetSkill('retry-on-429'), isTrue);
      expect(again.value.learned, isEmpty);
      expect(await store.list(), isEmpty);
      expect(await again.forgetSkill('retry-on-429'), isFalse);
      await db.close();
    });

    test('the store: a record that is not a skill is skipped; a bad name never written', () async {
      final db = await newDatabaseFactoryMemory().openDatabase('skills.db');
      final store = SembastSkillStore(db);
      await store.save(Skill(name: 'ok', description: 'd', content: 'c'));
      await stringMapStoreFactory.store('skills').record('Bad Name').put(db, {
        'name': 'Bad Name',
        'description': 'x',
      });
      expect((await store.list()).map((s) => s.name), ['ok']);
      expect(
        () => store.save(Skill(name: '../x', description: 'd', content: 'c')),
        throwsArgumentError,
      );
      await db.close();
    });
  });
}
