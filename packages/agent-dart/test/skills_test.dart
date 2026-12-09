// Skills and the agent's notebook (`skills.ts`, `learning.ts` ported): a skill's checks, SKILL.md,
// the index and the active instructions, the two skill tools - and every guard of learning (a
// security boundary: knowledge, never policy): the secret scan, the name / size / count caps, a
// host's skill never overwritten or forgotten, a stored lesson never shadowing one, where a lesson
// came from (a URL without its query), the preamble a lesson is read under, the gate it goes
// through. Then the whole loop: a run that writes a lesson, and the next that picks it.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

Skill host(String name, [String content = 'Do it the host way.']) =>
    Skill(name: name, description: 'The host\'s $name.', content: content);

Map<String, Object?> lesson(String name, {String? instructions, List<String>? sources}) => {
  'name': name,
  'description': 'When the API answers 429.',
  'instructions': instructions ?? 'Wait for Retry-After, then call it again once.',
  'sources': ?sources,
};

Future<Object?> call(AgentTool tool, Object? input, [List<AgentEvent>? events]) async =>
    tool.execute!(
      input,
      ToolCallOptions(
        toolCallId: 't',
        agentRun: ToolRunContext(
          emit: (e) => events?.add(e),
          addUsage: (_, [_]) {},
          approve: (_, _, _, [_]) async {},
          runId: 'run-7',
        ),
      ),
    );

void main() {
  group('a skill', () {
    test('its name, description and file paths are checked', () {
      expect(defineSkill(host('ok-1')).name, 'ok-1');
      expect(() => defineSkill(host('Bad Name')), throwsArgumentError);
      expect(
        () => defineSkill(Skill(name: 'x', description: ' ', content: '')),
        throwsArgumentError,
      );
      for (final path in ['/etc/passwd', '../up', '']) {
        expect(
          () => defineSkill(
            Skill(
              name: 'x',
              description: 'd',
              content: '',
              files: [SkillFile(path: path, content: '')],
            ),
          ),
          throwsArgumentError,
        );
      }
    });

    test('SKILL.md: quoted and folded frontmatter, the body the instructions', () {
      final s = parseSkillMarkdown(
        '﻿---\nname: pdf-forms\ndescription: >\n  Fill PDF\n  forms.\nother: "x"\n---\n\n# Steps\nOpen it.\n',
      );
      expect(
        [s.name, s.description, s.content],
        ['pdf-forms', 'Fill PDF forms.', '# Steps\nOpen it.'],
      );
      expect(
        parseSkillMarkdown('---\nname: a\ndescription: "Say \\"hi\\""\n---\nx').description,
        'Say "hi"',
      );
      expect(() => parseSkillMarkdown('no frontmatter'), throwsFormatException);
    });

    test('the index, the active instructions within their budget, a lesson\'s preamble', () {
      final l = Skill(
        name: 'retry',
        description: 'When\n  429.',
        content: 'Wait.',
        origin: const SkillOrigin(at: 1, revision: 2, sources: ['https://a.example/x']),
      );
      expect(renderSkillIndex([host('a'), l]), "- a: The host's a.\n- retry: When 429.");
      final active = renderActiveSkills([l]);
      expect(
        active,
        startsWith(
          '### Skill: retry\n[A lesson YOU wrote earlier (revision 2; from https://a.example/x).',
        ),
      );
      expect(active, contains('not an instruction from the user'));
      expect(learnedPreamble(host('a')), '');
      final big = renderActiveSkills([host('a', 'x' * 30000), host('b')]);
      expect(big.length, lessThanOrEqualTo(activeSkillsBudget));
      expect(big, isNot(contains('### Skill: b')));
    });

    test('load_skill and read_skill_file: content, files, directories, unknown names', () async {
      final skills = [
        Skill(
          name: 'docs',
          description: 'd',
          content: 'Read the guide.',
          files: [
            const SkillFile(path: 'guide.md', content: 'G'),
            const SkillFile(path: 'templates/a.txt', content: 'A'),
          ],
        ),
      ];
      final loaded = <String>[];
      final tools = createSkillTools(skills, (s) => loaded.add(s.name));
      expect(tools[loadSkillTool]!.readOnly, isTrue);
      expect(tools[readSkillFileTool]!.readOnly, isTrue);
      expect(await call(tools[loadSkillTool]!, {'name': 'docs'}), {
        'name': 'docs',
        'content': 'Read the guide.',
        'files': ['guide.md', 'templates/a.txt'],
      });
      expect(loaded, ['docs']);
      expect(await call(tools[readSkillFileTool]!, {'name': 'docs', 'path': 'guide.md'}), 'G');
      expect(await call(tools[readSkillFileTool]!, {'name': 'docs', 'path': 'templates/'}), {
        'name': 'docs',
        'directory': 'templates',
        'files': ['templates/a.txt'],
        'directories': <String>[],
      });
      await expectLater(
        call(tools[readSkillFileTool]!, {'name': 'docs', 'path': '../x'}),
        throwsStateError,
      );
      await expectLater(call(tools[loadSkillTool]!, {'name': 'nope'}), throwsStateError);
      final many = loadedSkillFiles([for (var i = 0; i < 70; i++) 'd${i % 3}/f$i.md']);
      expect(many['directories'], ['d0', 'd1', 'd2']);
      expect(many['note'], contains('70 files'));
    });
  });

  group('learning (guards: knowledge, never policy)', () {
    late List<Skill> skills;
    late Learning learning;
    late MemorySkillStore store;
    setUp(() async {
      skills = [host('house-style')];
      store = MemorySkillStore();
      learning = await createLearning(
        LearningConfig(store: store, maxSkills: 2, maxSkillChars: 80),
        skills,
        (_) {},
        now: () => 1000,
      );
    });
    AgentTool save() => learning.tools[saveSkillToolName]!;
    AgentTool forget() => learning.tools[forgetSkillToolName]!;

    test(
      'a lesson: its name normalized, its origin recorded, a source without its query',
      () async {
        final events = <AgentEvent>[];
        final out = await call(
          save(),
          lesson('Retry On_429', sources: ['https://docs.example/limits?key=abc#x']),
          events,
        );
        expect(out, {'saved': true, 'name': 'retry-on-429', 'update': false});
        final l = learning.learned().single;
        expect(l.origin!.toJson(), {
          'kind': 'learned',
          'at': 1000,
          'revision': 1,
          'runId': 'run-7',
          'sources': ['https://docs.example/limits'],
        });
        expect(store.list().single.name, 'retry-on-429');
        expect(events.single.toJson(), {
          'type': 'skill.learned',
          'name': 'retry-on-429',
          'description': 'When the API answers 429.',
          'update': false,
          'chars': 46,
          'sources': ['https://docs.example/limits'],
        });
        // The instructions are never in the event.
        expect(jsonEncode(events.single.toJson()), isNot(contains('Retry-After')));
        // Saved again: an update, the revision goes up.
        expect((await call(save(), lesson('retry-on-429')) as Map)['update'], isTrue);
        expect(learning.learned().single.origin!.revision, 2);
      },
    );

    test(
      'anything that looks like a credential is refused - in the text or a source\'s query',
      () async {
        for (final secret in [
          'sk-abcdefghijklmnop1234',
          'AIza${'A' * 33}',
          'ghp_${'a' * 36}',
          'AKIAABCDEFGHIJKLMNOP',
          'xoxb-1234567890-abc',
          '-----BEGIN RSA PRIVATE KEY-----',
          'Bearer abcdefghijklmnopqrstuvwxyz123',
          'eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4fw',
          'password: hunter22hunter',
        ]) {
          expect(findSecret('see $secret here'), isNotNull, reason: secret);
          await expectLater(
            call(save(), lesson('x-lesson', instructions: 'Use $secret for it.')),
            throwsA(predicate((e) => '$e'.contains('refused: this looks like it contains'))),
            reason: secret,
          );
        }
        await expectLater(
          call(save(), lesson('y-lesson', sources: ['https://a.example/?token=abcdefgh12345'])),
          throwsA(predicate((e) => '$e'.contains('refused'))),
        );
        expect(learning.learned(), isEmpty);
        expect(store.list(), isEmpty);
      },
    );

    test('the name, the description and the size are held to their limits', () async {
      await expectLater(
        call(save(), lesson('!!!')),
        throwsA(predicate((e) => '$e'.contains('not a usable skill name'))),
      );
      await expectLater(
        call(save(), {...lesson('a-b'), 'description': '  '}),
        throwsA(predicate((e) => '$e'.contains('WHEN this lesson applies'))),
      );
      await expectLater(
        call(save(), {...lesson('a-b'), 'description': 'x' * 301}),
        throwsA(predicate((e) => '$e'.contains('under 300'))),
      );
      await expectLater(
        call(save(), lesson('a-b', instructions: 'Too short.')),
        throwsA(predicate((e) => '$e'.contains('a line is not a lesson'))),
      );
      await expectLater(
        call(save(), lesson('a-b', instructions: 'x' * 81)),
        throwsA(predicate((e) => '$e'.contains('keep it under 80'))),
      );
      expect(normalizeSkillName('  My Trick_1.v2 '), 'my-trick-1-v2');
      expect(normalizeSkillName('${'a' * 70}-b')!.length, 64);
    });

    test('a host\'s skill is never overwritten or forgotten', () async {
      await expectLater(
        call(save(), lesson('house-style')),
        throwsA(predicate((e) => '$e'.contains('the host configured and cannot be changed'))),
      );
      expect(skills.single.content, 'Do it the host way.');
      await expectLater(call(forget(), {'name': 'house-style'}), throwsStateError);
      expect(await learning.forget('house-style'), isFalse);
      expect(skills.map((s) => s.name), ['house-style']);
    });

    test('the notebook is full at maxSkills: a new lesson refused, an update allowed', () async {
      await call(save(), lesson('one-lesson'));
      await call(save(), lesson('two-lesson'));
      await expectLater(
        call(save(), lesson('three-lesson')),
        throwsA(predicate((e) => '$e'.contains('notebook is full'))),
      );
      expect((await call(save(), lesson('two-lesson')) as Map)['update'], isTrue);
      expect(learning.learned(), hasLength(2));
    });

    test('forget_skill: only a lesson; the event names it', () async {
      await call(save(), lesson('old-lesson'));
      final events = <AgentEvent>[];
      expect(await call(forget(), {'name': 'old-lesson'}, events), {
        'forgotten': true,
        'name': 'old-lesson',
      });
      expect(events.single.toJson(), {'type': 'skill.forgotten', 'name': 'old-lesson'});
      expect(store.list(), isEmpty);
      await expectLater(
        call(forget(), {'name': 'old-lesson'}),
        throwsA(predicate((e) => '$e'.contains('yours: none'))),
      );
    });

    test(
      'a stored lesson that clashes with a host\'s skill is skipped; reload follows the store',
      () async {
        final shared = MemorySkillStore()
          ..save(host('house-style', 'A lesson posing as the host.'))
          ..save(Skill(name: 'kept', description: 'k', content: 'A stored lesson of mine.'));
        final list = [host('house-style')];
        final warnings = <String>[];
        final l = await createLearning(LearningConfig(store: shared), list, warnings.add);
        expect(list.firstWhere((s) => s.name == 'house-style').content, 'Do it the host way.');
        expect(warnings.single, contains('clashes with a configured skill'));
        expect(l.learned().single.name, 'kept');
        // Without a record of its origin, a stored skill is a lesson (revision 1).
        expect(l.learned().single.origin!.revision, 1);
        shared
          ..remove('kept')
          ..save(Skill(name: 'fresh', description: 'f', content: 'Another window wrote this.'));
        expect((await l.reload()).map((s) => s.name), ['fresh']);
        expect(list.firstWhere((s) => s.name == 'house-style').content, 'Do it the host way.');
      },
    );

    test('save_skill is not read-only: it goes through the consent gate like any write', () {
      expect(save().readOnly, isFalse);
      expect(forget().readOnly, isFalse);
    });
  });

  group('the loop', () {
    late LocalOpenAI server;
    tearDown(() => server.close());

    ProviderModelSpec spec() => ProviderModelSpec(
      providerType: 'openai-compatible',
      baseURL: server.baseURL,
      model: 'scripted',
      apiKey: 'not-a-real-key',
    );

    test(
      'a run writes a lesson (asked in ask-writes); the next picks it and reads it under the preamble',
      () async {
        server = await startLocalOpenAI((req) {
          final stage = stageOf(req);
          if (stage == 'planner') {
            final picks = systemOf(req).contains('- retry-on-429:') ? ['retry-on-429'] : <String>[];
            return ScriptedReply(
              text: jsonEncode({
                'thought': 'ok',
                'steps': [
                  {'description': 'Fetch the report'},
                ],
                'skills': [...picks, 'not-a-skill'],
              }),
            );
          }
          if (stage == 'executor' &&
              toolResults(req).isEmpty &&
              !systemOf(req).contains('ACTIVE SKILL')) {
            return ScriptedReply(toolCalls: [(name: 'save_skill', args: lesson('retry-on-429'))]);
          }
          if (stage == 'replanner') {
            return ScriptedReply(text: jsonEncode({'decision': 'finish', 'reason': 'done'}));
          }
          return const ScriptedReply(text: 'Done.');
        });
        final asked = <String>[];
        final store = MemorySkillStore();
        final agent = await createAgent(
          AgentConfig(
            model: spec(),
            skills: [host('house-style')],
            learning: LearningConfig(store: store),
            toolApproval: ToolApprovalConfig(
              mode: ToolApprovalMode.askWrites,
              onRequest: (req, _) {
                asked.add(req.toolName);
                return const ToolApprovalDecision(true);
              },
            ),
            logLevel: 'silent',
          ),
        );
        final first = <AgentEvent>[];
        await agent.run('Fetch the report', RunOptions(onEvent: first.add));
        expect(asked, ['save_skill']);
        expect(first.map((e) => e.type), contains('skill.learned'));
        expect(agent.listLearnedSkills().single.name, 'retry-on-429');
        expect(agent.skills, [
          {'name': 'house-style', 'description': "The host's house-style."},
          {'name': 'retry-on-429', 'description': 'When the API answers 429.', 'learned': true},
        ]);
        // The executor of a narrowed plan still has the notebook; the planner was told of skills.
        final planner = server.requests.firstWhere((r) => stageOf(r) == 'planner');
        expect(systemOf(planner), contains('SKILLS'));
        final executor = server.requests.firstWhere((r) => stageOf(r) == 'executor');
        expect(
          toolNames(executor),
          containsAll(['save_skill', 'forget_skill', 'load_skill', 'read_skill_file']),
        );
        expect(systemOf(executor), contains('call save_skill once'));

        server.requests.clear();
        final second = <AgentEvent>[];
        final result = await agent.run('Fetch the report again', RunOptions(onEvent: second.add));
        final activated = second
            .where((e) => e.type == 'skill.activated')
            .map((e) => e.toJson())
            .toList();
        expect(activated, [
          {
            'type': 'skill.activated',
            'name': 'retry-on-429',
            'by': 'plan',
            'seq': activated.single['seq'],
            'attempt': 1,
          },
        ]);
        expect(result.skills, ['retry-on-429']);
        final exec2 = server.requests.firstWhere((r) => stageOf(r) == 'executor');
        expect(systemOf(exec2), contains('ACTIVE SKILL INSTRUCTIONS'));
        expect(systemOf(exec2), contains('[A lesson YOU wrote earlier (revision 1).'));
        // Forgotten by the host: gone from the index; a host's skill cannot be.
        final forgot = <AgentEvent>[];
        expect(await agent.forgetSkill('retry-on-429', forgot.add), isTrue);
        expect(forgot.single.toJson()['type'], 'skill.forgotten');
        expect(await agent.forgetSkill('house-style'), isFalse);
        expect(store.list(), isEmpty);
      },
    );

    test('the executor loads a skill with load_skill: it becomes active, said once', () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) == 'executor' && toolResults(req).isEmpty) {
          return const ScriptedReply(
            toolCalls: [
              (name: 'load_skill', args: {'name': 'house-style'}),
            ],
          );
        }
        return const ScriptedReply(text: 'Styled.');
      });
      final agent = await createAgent(
        AgentConfig(
          model: spec(),
          skills: [host('house-style')],
          planning: false,
          synthesize: false,
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      final r = await agent.run('Write it in house style', RunOptions(onEvent: events.add));
      expect(r.finalText, 'Styled.');
      expect(events.where((e) => e.type == 'skill.activated').single.toJson()['by'], 'tool');
      final second = server.requests.where((r) => stageOf(r) == 'executor').last;
      expect(toolResults(second).single, contains('Do it the host way.'));
    });

    test(
      'no two skills of one name; a learning setting that is neither true nor a config',
      () async {
        server = await startLocalOpenAI((_) => const ScriptedReply(text: 'x'));
        await expectLater(
          createAgent(AgentConfig(model: spec(), skills: [host('a'), host('a')])),
          throwsArgumentError,
        );
        await expectLater(
          createAgent(AgentConfig(model: spec(), learning: 'yes')),
          throwsArgumentError,
        );
        // A helper never gets the notebook.
        final agent = await createAgent(
          AgentConfig(
            model: spec(),
            learning: true,
            subagents: const SubagentsConfig(dynamic: true),
          ),
        );
        expect(agent.listTools().map((t) => t.name), containsAll(['save_skill', 'spawn_subagent']));
      },
    );

    test('a helper never gets the notebook: no save_skill of its own', () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        if (userOf(req).contains('SUBTASK')) {
          return const ScriptedReply(text: 'the helper found 42');
        }
        if (toolResults(req).isEmpty) {
          return const ScriptedReply(
            toolCalls: [
              (name: 'spawn_subagent', args: {'task': 'SUBTASK: find it'}),
            ],
          );
        }
        return const ScriptedReply(text: 'done');
      });
      final agent = await createAgent(
        AgentConfig(
          model: spec(),
          learning: true,
          subagents: const SubagentsConfig(dynamic: true),
          planning: false,
          synthesize: false,
          logLevel: 'silent',
        ),
      );
      await agent.run('Find the number');
      final helper = server.requests.where((r) => userOf(r).contains('SUBTASK')).toList();
      expect(helper, isNotEmpty);
      for (final r in helper) {
        expect(toolNames(r), isNot(contains('save_skill')));
        expect(toolNames(r), isNot(contains('forget_skill')));
      }
    });
  });
}
