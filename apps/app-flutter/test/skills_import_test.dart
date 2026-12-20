// A skill brought as a file (`lib/skills/import.dart`) and the person's skills on this device
// (`lib/skills/store.dart`) - the app's `tests/skills.test.ts`, ported. What a skill may be, what
// an archive may bring, and what the store keeps are guards: each `guard:` test was seen to fail
// with its guard taken out.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show SkillFile, parseSkillMarkdown;
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/skills/import.dart';
import 'package:dudko_agent_app/skills/store.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/raw_zip.dart';

String _skill(String name, [String description = 'Use it for tests.']) =>
    '---\nname: $name\ndescription: $description\n---\n\n# $name\n\nDo the thing.\n';
Uint8List _bytes(String s) => Uint8List.fromList(utf8.encode(s));

Matcher _refused(SkillProblem code, [Pattern? subject]) => throwsA(
  isA<SkillImportError>()
      .having((e) => e.code, 'code', code)
      .having((e) => e.subject ?? '', 'subject', subject == null ? anything : contains(subject)),
);

SkillDraft _draft({
  String name = 'my-skill',
  String description = 'When to use it.',
  String content = 'Body.',
  List<SkillFile> files = const [],
}) => SkillDraft(name: name, description: description, content: content, files: files);

void main() {
  group('a Markdown file', () {
    test('a SKILL.md: name and description from its frontmatter', () {
      final d = skillFromMarkdown('whatever.md', _skill('release-notes', '"Write: release notes"'));
      expect(d.name, 'release-notes');
      expect(d.description, 'Write: release notes');
      expect(d.guessed, isFalse);
      expect(d.content, startsWith('# release-notes'));
    });
    test('plain Markdown: the name from the file, the description from its first heading', () {
      final d = skillFromMarkdown(
        'My Notes (v2).md',
        '# How we write changelogs\n\nAlways in English.\n',
      );
      expect([d.name, d.description, d.guessed], ['my-notes-v2', 'How we write changelogs', true]);
      expect(d.content, contains('Always in English'));
      expect(
        skillFromMarkdown('x.md', 'First line here.\n\nMore.').description,
        'First line here.',
      );
    });
    test('names from file names', () {
      expect(skillNameOf(r'C:\Users\me\Über Skill.MD'), 'uber-skill');
      expect(skillNameOf('../../etc/passwd'), 'passwd');
      expect(skillNameOf('---.md'), 'skill');
      expect(skillNameOf('${'a' * 100}.md'), hasLength(64));
      expect(describeMarkdown('## Title ##\ntext'), 'Title');
    });
    test('guard: frontmatter that is not a skill is refused in words', () {
      expect(
        () => skillFromMarkdown('a.md', '---\ndescription: x\n---\nbody'),
        _refused(SkillProblem.name),
      );
      expect(
        () => skillFromMarkdown('a.md', '---\nname: Bad Name\ndescription: x\n---\nb'),
        _refused(SkillProblem.name),
      );
      expect(
        () => skillFromMarkdown('a.md', '---\nname: ok\n---\nbody'),
        _refused(SkillProblem.description),
      );
      expect(
        () => skillFromMarkdown('a.md', '---\nname: ok\ndescription: x\nbody'),
        _refused(SkillProblem.frontmatter),
      );
      expect(() => skillFromMarkdown('a.md', '  \n'), _refused(SkillProblem.frontmatter));
    });
    test(
      'guard: the file kinds - .md, .zip, .skill; anything else, binary or oversized refused',
      () {
        expect(readSkillFile('a.MD', _bytes(_skill('a'))).single.name, 'a');
        expect(() => readSkillFile('a.txt', _bytes('x')), _refused(SkillProblem.type));
        expect(() => readSkillFile('a.exe', _bytes('x')), _refused(SkillProblem.type));
        expect(
          () => readSkillFile('a.md', Uint8List.fromList([0x23, 0, 0x41])),
          _refused(SkillProblem.notText),
        );
        expect(
          () => readSkillFile('a.md', Uint8List.fromList([0xff, 0xfe])),
          _refused(SkillProblem.notText),
        );
        expect(
          () => readSkillFile('a.md', _bytes('x' * (SkillLimits.maxMarkdownBytes + 1))),
          _refused(SkillProblem.size),
        );
        expect(
          () => readSkillFile('a.zip', _bytes('not a zip at all, just text')),
          _refused(SkillProblem.archive),
        );
        expect(skillFileCap('a.skill'), 20 * 1024 * 1024);
        expect(skillFileCap('a.md'), SkillLimits.maxMarkdownBytes);
      },
    );
  });

  group('checkSkill', () {
    test('guard: the name - lowercase letters, digits, single hyphens inside, 1-64', () {
      for (final name in ['a', 'pdf-processing', 'a1-b2', 'x' * 64]) {
        expect(checkSkill(_draft(name: name)), isNull, reason: name);
      }
      for (final name in [
        '',
        'A',
        'a_b',
        '-a',
        'a-',
        'a--b',
        'a b',
        'a/b',
        '../a',
        'ä',
        'x' * 65,
      ]) {
        expect(checkSkill(_draft(name: name)), SkillProblem.name, reason: name);
      }
    });
    test('guard: the description - there, and at most 1024 characters', () {
      expect(checkSkill(_draft(description: '   ')), SkillProblem.description);
      expect(checkSkill(_draft(description: 'd' * 1024)), isNull);
      expect(checkSkill(_draft(description: 'd' * 1025)), SkillProblem.description);
    });
    test('guard: the sizes - the body, one file, the number of files, everything together', () {
      String big(int n) => 'x' * n;
      expect(checkSkill(_draft(content: big(SkillLimits.maxContentChars + 1))), SkillProblem.size);
      expect(
        checkSkill(
          _draft(
            files: [SkillFile(path: 'a.md', content: big(SkillLimits.maxFileChars + 1))],
          ),
        ),
        SkillProblem.size,
      );
      final many = [
        for (var i = 0; i < SkillLimits.maxFiles + 1; i++) SkillFile(path: 'f$i.md', content: 'x'),
      ];
      expect(checkSkill(_draft(files: many)), SkillProblem.size);
      expect(checkSkill(_draft(files: many.sublist(1))), isNull);
      final heavy = [
        for (var i = 0; i < 6; i++)
          SkillFile(path: 'f$i.md', content: big(SkillLimits.maxFileChars)),
      ];
      expect(checkSkill(_draft(files: heavy)), SkillProblem.size);
    });
  });

  group('an archive', () {
    test("Anthropic's .skill layout: the skill's folder at the root, its files as text", () {
      final drafts = skillsFromArchive(
        rawZip([
          const RawEntry('pdf-forms/', mode: 0x41ed),
          RawEntry('pdf-forms/SKILL.md', content: _skill('pdf-forms')),
          const RawEntry(
            'pdf-forms/scripts/fill.py',
            content: 'print("data, not a program here")\n',
          ),
          const RawEntry('pdf-forms/references/FORMS.md', content: '# forms'),
          RawEntry('pdf-forms/assets/logo.png', content: Uint8List.fromList([0x89, 0x50, 0, 1, 2])),
        ]),
      );
      final d = drafts.single;
      expect(d.name, 'pdf-forms');
      expect(d.files.map((f) => f.path), ['scripts/fill.py', 'references/FORMS.md']);
      expect(d.files[0].content, 'print("data, not a program here")\n');
      expect(d.skipped, ['assets/logo.png']);
    });
    test(
      'SKILL.md at the root; several skills; a skill inside a skill belongs to the outer one',
      () {
        final root = skillsFromArchive(
          rawZip([
            RawEntry('SKILL.md', content: _skill('one')),
            const RawEntry('notes.txt', content: 'n'),
            RawEntry('inner/SKILL.md', content: _skill('inner')),
          ]),
        );
        expect(root.map((d) => d.name), ['one']);
        expect(root[0].files.map((f) => f.path), ['notes.txt', 'inner/SKILL.md']);
        final several = skillsFromArchive(
          rawZip([
            RawEntry('skills/a/SKILL.md', content: _skill('a')),
            const RawEntry('skills/a/ref.md', content: 'r'),
            RawEntry('skills/ab/SKILL.md', content: _skill('ab')),
            const RawEntry('README.md', content: 'not part of a skill'),
            const RawEntry('__MACOSX/skills/a/._SKILL.md', content: 'junk'),
            const RawEntry('skills/a/.DS_Store', content: 'junk'),
          ]),
        );
        expect(several.map((d) => [d.name, d.files.map((f) => f.path).toList()]), [
          [
            'a',
            ['ref.md'],
          ],
          ['ab', <String>[]],
        ]);
      },
    );
    test('guard: a nested archive is neither opened nor kept', () {
      final inner = rawZip([RawEntry('evil/SKILL.md', content: _skill('evil'))]);
      final drafts = skillsFromArchive(
        rawZip([
          RawEntry('s/SKILL.md', content: _skill('s')),
          RawEntry('s/more.zip', content: inner),
          const RawEntry('s/more.skill', content: 'plain text, but named as an archive'),
        ]),
      );
      expect(drafts.map((d) => d.name), ['s']);
      expect(drafts[0].files, isEmpty);
      expect(drafts[0].skipped, ['more.zip', 'more.skill']);
      // An archive of nothing but an archive has no skill in it.
      expect(
        () => skillsFromArchive(rawZip([RawEntry('inner.zip', content: inner)])),
        _refused(SkillProblem.noSkill),
      );
    });
    test(
      "guard: the reader's refusals are said as the skill's problems, with the entry's name",
      () {
        final md = RawEntry('s/SKILL.md', content: _skill('s'));
        expect(
          () => skillsFromArchive(rawZip([md, const RawEntry('../x.md', content: 'x')])),
          _refused(SkillProblem.entryName, '../x.md'),
        );
        expect(
          () =>
              skillsFromArchive(rawZip([md, const RawEntry('s/l', content: '/etc', mode: 0xa1ff)])),
          _refused(SkillProblem.link, 's/l'),
        );
        expect(
          () => skillsFromArchive(rawZip([md, const RawEntry('s/a', content: 'x', flags: 0x801)])),
          _refused(SkillProblem.encrypted),
        );
        expect(
          () => skillsFromArchive(
            rawZip([md, RawEntry('s/a', content: 'x', method: 14, packed: Uint8List(2))]),
          ),
          _refused(SkillProblem.method),
        );
        expect(
          () => skillsFromArchive(
            rawZip([md, const RawEntry('s/a', content: 'x'), const RawEntry('s/A', content: 'y')]),
          ),
          _refused(SkillProblem.twice),
        );
        expect(
          () => skillsFromArchive(rawZip([md, RawEntry('s/z', content: Uint8List(1024 * 1024))])),
          _refused(SkillProblem.big),
        );
        expect(
          () => skillsFromArchive(rawZip(const [RawEntry('a.md', content: 'x')])),
          _refused(SkillProblem.noSkill),
        );
        expect(
          () => skillsFromArchive(
            rawZip([
              RawEntry('s/SKILL.md', content: Uint8List.fromList([0xff, 0, 1])),
            ]),
          ),
          _refused(SkillProblem.notText),
        );
        expect(
          () => skillsFromArchive(
            rawZip(const [
              RawEntry('s/SKILL.md', content: '---\nname: Bad\ndescription: d\n---\n'),
            ]),
          ),
          _refused(SkillProblem.name),
        );
      },
    );
    test('guard: two skills of one archive with one name - refused, not one over the other', () {
      expect(
        () => skillsFromArchive(
          rawZip([
            RawEntry('a/SKILL.md', content: _skill('same')),
            RawEntry('b/SKILL.md', content: _skill('same')),
          ]),
        ),
        _refused(SkillProblem.twice, 'same'),
      );
    });
    test('guard: more skills than one archive may bring', () {
      final entries = [
        for (var i = 0; i < SkillLimits.maxPerArchive + 1; i++)
          RawEntry('s$i/SKILL.md', content: _skill('s$i')),
      ];
      expect(() => skillsFromArchive(rawZip(entries)), _refused(SkillProblem.big));
      expect(skillsFromArchive(rawZip(entries.sublist(1))), hasLength(SkillLimits.maxPerArchive));
    });
  });

  group('the store', () {
    Future<UserSkillsStore> make() async => UserSkillsStore(
      SembastRecords.named(
        await databaseFactoryMemory.openDatabase('skills-${DateTime.now().microsecondsSinceEpoch}'),
        'user_skills',
      ),
      ['run-js', 'sql', 'files'],
    );

    test('what is kept is read back by the core, the description quoted safely', () async {
      final store = await make();
      final tricky = _draft(
        name: 'tricky',
        description: 'Use: when "quotes"\nand lines --- # appear',
        content: 'Body\n---\nmore',
        files: const [SkillFile(path: 'references/a.md', content: 'A')],
      );
      expect(await store.save(tricky), isNull);
      final kept = store.skills.single;
      expect(kept.description, 'Use: when "quotes" and lines --- # appear');
      expect(kept.content, 'Body\n---\nmore');
      expect(kept.files!.map((f) => [f.path, f.content]), [
        ['references/a.md', 'A'],
      ]);
      expect(parseSkillMarkdown(skillMarkdownOf(tricky)).name, 'tricky');
    });
    test("guard: a built-in is never written over; the person's own only when asked to", () async {
      final store = await make();
      expect((await store.save(_draft(name: 'sql')))?.kind, SaveProblem.builtin);
      expect((await store.save(_draft(name: 'sql'), replace: true))?.kind, SaveProblem.builtin);
      expect(
        await store.save(
          _draft(
            content: 'first',
            files: const [SkillFile(path: 'old.md', content: 'o')],
          ),
        ),
        isNull,
      );
      expect((await store.save(_draft(content: 'second')))?.kind, SaveProblem.exists);
      // The form's check says the same before anything is written.
      expect(store.problemOf(_draft(content: 'second'))?.kind, SaveProblem.exists);
      expect(store.problemOf(_draft(content: 'second'), replace: true), isNull);
      expect(store.skills.single.content, 'first');
      expect(await store.save(_draft(content: 'second'), replace: true), isNull);
      final kept = store.skills.single;
      expect(kept.content, 'second');
      expect(kept.files ?? const [], isEmpty, reason: 'the replaced skill left no file behind');
    });
    test('guard: a draft with a problem is not written', () async {
      final store = await make();
      expect((await store.save(_draft(name: 'Bad Name')))?.draft, SkillProblem.name);
      expect((await store.save(_draft(description: '')))?.draft, SkillProblem.description);
      expect(
        (await store.save(
          _draft(
            files: const [SkillFile(path: 'a..b.md', content: 'x')],
          ),
        ))?.draft,
        SkillProblem.name,
      );
      expect(store.skills, isEmpty);
    });
    test('guard: the cap on how many, and removing one', () async {
      final store = await make();
      for (var i = 0; i < SkillLimits.maxSkills; i++) {
        expect(await store.save(_draft(name: 's$i')), isNull);
      }
      expect((await store.save(_draft(name: 'one-more')))?.kind, SaveProblem.limit);
      expect(store.problemOf(_draft(name: 'one-more'))?.kind, SaveProblem.limit);
      expect(await store.save(_draft(name: 's0', content: 'again'), replace: true), isNull);
      await store.remove('s0');
      expect(store.skills, hasLength(SkillLimits.maxSkills - 1));
      expect(await store.save(_draft(name: 'one-more')), isNull);
    });
    test(
      'guard: something in the store that is not a skill the demo wrote is not offered',
      () async {
        final db = await databaseFactoryMemory.openDatabase('skills-raw');
        final records = StoreRef<String, Object?>('user_skills');
        Map<String, Object?> rec(String name, {Object? files}) => {
          'name': name,
          'description': 'd',
          'content': 'c',
          'files': ?files,
        };
        await records.record('sql').put(db, rec('sql'));
        await records.record('other').put(db, rec('not-other'));
        await records.record('Bad').put(db, rec('Bad'));
        await records.record('loose').put(db, 'x');
        await records
            .record('up')
            .put(
              db,
              rec(
                'up',
                files: [
                  {'path': '../x', 'content': 'x'},
                ],
              ),
            );
        await records.record('big').put(db, {...rec('big'), 'content': 'x' * 100001});
        await records.record('ok').put(db, rec('ok'));
        final store = UserSkillsStore(SembastRecords.named(db, 'user_skills'), ['sql']);
        await store.load();
        expect(store.skills.map((s) => s.name), ['ok']);
      },
    );
  });

  test('what the agent gets: built-in and own skills, without the ones switched off', () {
    final s = DemoSettings({
      'enabledSkills': ['precise-answers', 'mine'],
    });
    final own = [parseSkillMarkdown(_skill('mine')), parseSkillMarkdown(_skill('other'))];
    expect(s.activeSkillsWith(own).map((x) => x.name), ['precise-answers', 'mine']);
    expect(DemoSettings({'enabledSkills': <String>[]}).activeSkillsWith(own), isEmpty);
  });
}
