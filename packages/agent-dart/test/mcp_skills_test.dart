// MCP skills (`mcp/skills.ts` and the MCP SDK's SkillsClient, ported) - the rules on a server's
// entries, the names and caps of the catalog, the files a loaded skill may read, a skill named by
// URI, the person's consent before a skill's text enters the model's context, a skill's
// directories, a generated skill's snapshot, the frontmatter reader - against the REAL test MCP
// server the TypeScript cores use (`packages/test-servers`, `skills: true`, 2026-07-28), and the
// rule that only ever tightens: code that runs while the run acts on an MCP skill is asked. A
// security boundary: every guard here has a mutation check (README, "MCP").

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;
import 'package:test/test.dart';

import 'helpers/mcp_servers.dart';
import 'helpers/scripted_openai.dart';

/// A server's entry, honest by default.
Map<String, Object?> entry({
  String uri = 'skill://acme/git-workflow/SKILL.md',
  String name = 'git-workflow',
  String description = 'Branches and commits',
  Object? resources,
}) => {
  'uri': uri,
  'frontmatter': {'name': name, 'description': description},
  'resources':
      resources ??
      [
        {'uri': uri, 'digest': 'sha256:${'a' * 64}', 'size': 10},
      ],
};

/// The two skill tools over the catalog of [c], with a consent scope whose person answers
/// [answer] (null: there is no one to ask).
({List<Skill> skills, ToolSet tools, List<Map<String, Object?>> asked, McpSkillRunConsent run})
skillToolsOf(
  ConnectedMcp c, {
  McpSkillAnswer Function(Map<String, Object?> view)? answer,
  McpSkillGrants? grants,
  String? agentConsent,
}) {
  final sources = collectMcpSkillSources([
    for (final t in c.tools.values) mcpToolOriginOf(t)?.skills,
  ]);
  final skills = createMcpSkills(sources, const [], (_) {});
  final asked = <Map<String, Object?>>[];
  final run = McpSkillRunConsent();
  final scope = answer == null
      ? null
      : McpSkillConsentScope(
          agentConsent: agentConsent,
          grants: grants ?? McpSkillGrants(),
          run: run,
          ask: (input, view, signal) async {
            asked.add(view);
            return answer(view);
          },
        );
  return (
    skills: skills,
    tools: createSkillTools(skills, null, SkillToolsMcp(sources: sources, scope: scope)),
    asked: asked,
    run: run,
  );
}

Future<Object?> call(ToolSet tools, String name, Map<String, Object?> input) =>
    Future.sync(() => tools[name]!.execute!(input, ToolCallOptions(toolCallId: 't')));

const yes = McpSkillAnswer(approved: true, by: 'person');

void main() {
  group('the rules on an entry (guard)', () {
    test('a SKILL.md of a named directory, its name, a description, its files', () {
      expect(mcpSkillEntryRefusal(entry()), isNull);
      expect(mcpSkillEntryRefusal(null), 'not a skill entry (no uri)');
      expect(
        mcpSkillEntryRefusal(entry(uri: 'skill://SKILL.md')),
        contains('not the SKILL.md of a named skill directory'),
      );
      expect(mcpSkillEntryRefusal(entry(name: 'Bad Name')), contains('is not a skill name'));
      expect(
        mcpSkillEntryRefusal(entry(name: 'other')),
        contains('names the skill "git-workflow" but its frontmatter name is "other"'),
      );
      expect(mcpSkillEntryRefusal(entry(description: '  ')), 'the frontmatter has no description');
      expect(mcpSkillEntryRefusal(entry(resources: 'dynamic')), contains('generated'));
      expect(mcpSkillEntryRefusal(entry(resources: 'dynamic'), dynamic: true), isNull);
      const self = 'skill://acme/git-workflow/SKILL.md';
      Map<String, Object?> file(String uri, {String? digest, Object? size = 1}) => {
        'uri': uri,
        'digest': digest ?? 'sha256:${'b' * 64}',
        'size': size,
      };
      expect(
        mcpSkillEntryRefusal(entry(resources: [file('skill://acme/other/x.md')])),
        contains('is not a file of the skill'),
      );
      expect(
        mcpSkillEntryRefusal(entry(resources: [file('skill://acme/git-workflow/x.md')])),
        contains('does not list'),
      );
      expect(
        mcpSkillEntryRefusal(entry(resources: [file(self, digest: 'md5:0')])),
        contains('no sha256 digest'),
      );
      expect(mcpSkillEntryRefusal(entry(resources: [file(self, size: -1)])), contains('byte size'));
      expect(
        mcpSkillEntryRefusal(entry(resources: [file(self), file(self)])),
        contains('more than once'),
      );
      expect(
        mcpSkillEntryRefusal(entry(resources: [file(self, size: mcpSkillMaxTotalBytes + 1)])),
        contains('the limit is $mcpSkillMaxTotalBytes'),
      );
      expect(
        mcpSkillEntryRefusal(
          entry(
            resources: [
              file(self),
              for (var i = 0; i < mcpSkillMaxResources; i++)
                file('skill://acme/git-workflow/$i.md'),
            ],
          ),
        ),
        contains('the limit is $mcpSkillMaxResources'),
      );
    });

    test('names: <server>/<skill>, by the whole path on a clash, never taken twice', () {
      final taken = {'local/git-workflow'};
      final names = assignMcpSkillNames('local', [
        mcpSkillRecordOf(entry()),
        mcpSkillRecordOf(entry(uri: 'skill://acme/billing/refunds/SKILL.md', name: 'refunds')),
        mcpSkillRecordOf(entry(uri: 'skill://acme/support/refunds/SKILL.md', name: 'refunds')),
      ], taken);
      expect(names, [
        'local/git-workflow~2',
        'local/acme/billing/refunds',
        'local/acme/support/refunds',
      ]);
      expect(isMcpSkillName('local/x'), isTrue);
      expect(isMcpSkillName('host-skill'), isFalse);
      // A host skill can never be named like an MCP skill: the "/" is refused.
      expect(
        () => defineSkill(Skill(name: 'local/x', description: 'd', content: '')),
        throwsArgumentError,
      );
    });

    test('caps: per server and in all, every cut said', () {
      final s = selectMcpSkills<int>([
        (server: 'a', skills: List.generate(40, (i) => i)),
        (server: 'b', skills: List.generate(40, (i) => i)),
      ]);
      expect(s.kept.where((k) => k.server == 'a'), hasLength(mcpSkillsMaxPerServer));
      expect(s.kept, hasLength(mcpSkillsMaxTotal));
      expect(s.notices, hasLength(2));
    });

    test('a file only by a path its entry lists; never a URI, an absolute path or ..', () {
      final files = ['references/FORMS.md', 'scripts/extract.py'];
      expect(resolveMcpSkillFile(files, './references/FORMS.md').path, 'references/FORMS.md');
      for (final bad in [
        '../x',
        '/etc/passwd',
        'skill://other/SKILL.md',
        'a\\b',
        'references/../x',
      ]) {
        expect(
          resolveMcpSkillFile(files, bad).refused,
          contains('is not a path inside'),
          reason: bad,
        );
      }
      expect(resolveMcpSkillFile(files, 'NEW.md').refused, contains('has no file'));
      expect(resolveMcpSkillPath(files, 'references/').dir, 'references');
      expect(resolveMcpSkillPath(files, '.').dir, '');
    });

    test('by URI: only skill:// SKILL.md URIs; a server by key or one label', () {
      expect(mcpSkillUriRefusal('skill://internal/release-checklist/SKILL.md'), isNull);
      expect(mcpSkillUriRefusal('https://x.example/a/SKILL.md'), contains('not a skill:// URI'));
      expect(mcpSkillUriRefusal('skill://a/b c/SKILL.md'), contains('space'));
      expect(mcpSkillUriRefusal('skill://a/\u200bb/SKILL.md'), contains('invisible'));
      expect(mcpSkillUriRefusal('skill://a/Bad/SKILL.md'), contains('not a skill name'));
      expect(mcpSkillUriRefusal('skill://${'a/' * 300}x/SKILL.md'), contains('longer'));
      expect(resolveMcpSkillServer('docs', ['docs', 'crm']).server, 'docs');
      expect(resolveMcpSkillServer('a_b', ['a.b', 'a b']).refused, contains('more than one'));
      expect(resolveMcpSkillServer('nope', ['docs']).refused, contains('not a server'));
    });

    test('consent: never, refused in the run, allowed, the server, the skill - in that order', () {
      final grants = McpSkillGrants();
      final run = McpSkillRunConsent();
      String decide(String consent, {bool nested = false}) => decideMcpSkillConsent(
        consent: consent,
        server: 's',
        key: 'k',
        nested: nested,
        grants: grants,
        run: run,
      );
      expect(decide('never'), 'allow');
      expect(decide('once-per-skill'), 'ask');
      recordMcpSkillConsent(
        consent: 'once-per-skill',
        server: 's',
        key: 'k',
        approved: true,
        remember: false,
        grants: grants,
        run: run,
      );
      expect(decide('once-per-skill'), 'allow');
      // A new run: once-per-skill holds, ask does not.
      final run2 = McpSkillRunConsent();
      String decide2(String consent, {bool nested = false}) => decideMcpSkillConsent(
        consent: consent,
        server: 's',
        key: 'k',
        nested: nested,
        grants: grants,
        run: run2,
      );
      expect(decide2('once-per-skill'), 'allow');
      expect(decide2('ask'), 'ask');
      grants.servers.add('s');
      expect(decide2('ask'), 'allow');
      // A nested skill is never covered by the server's grant.
      grants.skills.clear();
      expect(decide2('ask', nested: true), 'ask');
      run2.denied.add('k');
      expect(decide2('once-per-skill'), 'deny');
      // The key is bound to every file's digest.
      final a = mcpSkillGrantKey('s', entry());
      final b = mcpSkillGrantKey(
        's',
        entry(
          resources: [
            {
              'uri': 'skill://acme/git-workflow/SKILL.md',
              'digest': 'sha256:${'c' * 64}',
              'size': 10,
            },
          ],
        ),
      );
      expect(a, isNot(b));
      expect(() => mcpSkillsSettingOf('yes', 's'), throwsArgumentError);
      expect(() => mcpSkillConsentOf('sometimes', 'x'), throwsArgumentError);
      expect(mcpSkillsSettingOf(const McpSkillsOptions(consent: 'never', dynamic: true), 's'), (
        on: true,
        consent: 'never',
        dynamic: true,
      ));
    });

    test('a snapshot\'s bounds, and a directory walk: depth, counts, only direct children', () {
      expect(
        mcpSkillSnapshotBytesRefusal(mcpSkillMaxTotalBytes + 1),
        contains('limit for one skill'),
      );
      expect(mcpSkillSnapshotBytesRefusal(10, mcpSkillSnapshotsMaxBytes), contains('would pass'));
      expect(mcpSkillSnapshotBytesRefusal(10), isNull);
      final walk = startMcpSkillWalk('skill://gen/SKILL.md')!;
      final at = nextMcpSkillWalkDirectory(walk)!;
      expect(
        takeMcpSkillWalkListing(
          walk,
          (path: at.path, depth: at.depth),
          [
            {'uri': 'skill://gen/notes.md'},
            {'uri': 'skill://gen/t', 'mimeType': 'inode/directory'},
            {'uri': 'skill://other/x.md'},
            {'uri': 'skill://gen/a/b.md'},
            {'uri': 'skill://gen/notes.md?x=1'},
          ],
        ),
        isNull,
      );
      expect(walk.files, ['notes.md']);
      expect(walk.pending.single.path, 't');
      final deep = startMcpSkillWalk('skill://gen/SKILL.md')!;
      expect(
        takeMcpSkillWalkListing(
          deep,
          (path: '', depth: mcpSkillSnapshotMaxDepth),
          [
            {'uri': 'skill://gen/d', 'mimeType': 'inode/directory'},
          ],
        ),
        contains('deeper'),
      );
    });

    test('a directory read against the held entry: counted, never named', () {
      final drift = compareMcpSkillDirectory(
        manifest: ['SKILL.md', 'references/FORMS.md', 'scripts/extract.py'],
        dir: 'references',
        root: 'skill://pdf-processing',
        live: [
          {'uri': 'skill://pdf-processing/references/FORMS.md'},
          {'uri': 'skill://pdf-processing/references/NEW.md'},
          {'uri': 'skill://elsewhere/x.md'},
        ],
      );
      expect(drift.extra, 1);
      expect(drift.notServed, isEmpty);
      final listing = mcpSkillDirectoryListing('s', 'references', (
        files: ['references/FORMS.md'],
        directories: <String>[],
      ), drift);
      expect(listing['note'], contains('1 more item(s)'));
      expect(jsonEncode(listing), isNot(contains('NEW.md')));
    });
  });

  group('the frontmatter reader (the SDK\'s YAML subset)', () {
    test('scalars typed, quoted, block, nested; anything else refused', () {
      final p = parseMcpSkillMarkdown(
        '---\nname: x\ndescription: "a: b"\ncount: 3\nratio: 0.5\non: true\nempty:\n'
        "single: 'it''s'\nmetadata:\n  team: core\n  level: '1'\ntags: [a, b]\n"
        'text: |\n  one\n  two\nfold: >\n  one\n  two\n---\n\nBODY\n',
      );
      expect(p.frontmatter, {
        'name': 'x',
        'description': 'a: b',
        'count': 3,
        'ratio': 0.5,
        'on': true,
        'empty': null,
        'single': "it's",
        'metadata': {'team': 'core', 'level': '1'},
        'tags': ['a', 'b'],
        'text': 'one\ntwo\n',
        'fold': 'one two\n',
      });
      expect(p.body, '\nBODY\n');
      for (final bad in [
        'no frontmatter',
        '---\nname: x\n',
        '---\nname: x\nname: y\n---\n',
        '---\nkey: &a v\n---\n',
        '---\n- a\n---\n',
        '---\nv: "open\n---\n',
        '---\nv: a: b\n---\n',
      ]) {
        expect(() => parseMcpSkillMarkdown(bad), throwsA(isA<FrontmatterError>()), reason: bad);
      }
      expect(frontmatterDifferences({'a': 1, 'b': 'x'}, {'b': 'x', 'a': 1}), isEmpty);
      expect(frontmatterDifferences({'a': '1'}, {'a': 1}), hasLength(1));
      expect(frontmatterDifferences({'a': 'x'}, {'a': 'x', 'b': 'y'}), hasLength(1));
    });
  });

  group('against the test server (skills: true, 2026-07-28)', () {
    late LocalMcp mcp;
    setUpAll(
      () async => mcp = await LocalMcp.start({
        'protocol': 'modern',
        'skills': true,
        'skillDirectoryRead': true,
      }),
    );
    tearDownAll(() => mcp.close());
    setUp(
      () => mcp.send({
        'cmd': 'set',
        'key': 'skillFaults',
        'value': {
          for (final k in [
            'digest',
            'nameMismatch',
            'frontmatter',
            'oversize',
            'dynamic',
            'dynamicChanging',
            'dynamicOversize',
            'hostile',
            'longBody',
            'changedFile',
            'nested',
            'emptyListing',
            'directoryExtra',
            'directoryOmit',
            'directoryError',
          ])
            k: null,
        },
      }),
    );

    Future<ConnectedMcp> connect({
      Object skills = true,
      String protocol = 'modern',
      void Function(String)? changed,
      List<String>? logs,
    }) async {
      final c = await connectMcpHttp({
        'local': McpHttpServerConfig(url: mcp.url, protocol: protocol, skills: skills),
      }, ConnectMcpOptions(onToolsChanged: changed, onLog: (level, m) => logs?.add('$level $m')));
      addTearDown(c.close);
      expect(c.results.single.connected, isTrue, reason: c.results.single.error);
      return c;
    }

    test('listed into the catalog as <server>/<skill>; off on 2025, said', () async {
      final c = await connect();
      final t = skillToolsOf(c, answer: (_) => yes);
      expect(
        t.skills.map((s) => s.name),
        containsAll(['local/git-workflow', 'local/pdf-processing', 'local/acme/billing/refunds']),
      );
      final git = t.skills.firstWhere((s) => s.name == 'local/git-workflow');
      expect(git.description, endsWith('[from the MCP server "local" - third-party]'));
      expect(git.content, isEmpty);
      // Nothing of a skill is read at listing time.
      expect((await mcp.state())['skillReads'], isEmpty);
      final logs = <String>[];
      // (This server speaks 2026-07-28 only: the 2025 connect fails, after the warning.)
      final old = await connectMcpHttp({
        'local': McpHttpServerConfig(url: mcp.url, skills: true),
      }, ConnectMcpOptions(onLog: (level, m) => logs.add('$level $m')));
      await old.close();
      expect(skillToolsOf(old).skills, isEmpty);
      expect(logs.join('\n'), contains("skills: true needs protocol 'auto' or 'modern'"));
    });

    test('a person is asked with the very text; a yes lets it in under the preamble', () async {
      final c = await connect();
      final t = skillToolsOf(c, answer: (_) => yes);
      final out = await call(t.tools, 'load_skill', {'name': 'local/pdf-processing'}) as Map;
      expect(t.asked, hasLength(1));
      final view = t.asked.single;
      expect(view['server'], 'local');
      expect(view['name'], 'local/pdf-processing');
      expect(view['body'], contains('PDF-PROCESSING-BODY'));
      expect(view['files'], ['references/FORMS.md', 'scripts/extract.py']);
      expect(view['consent'], 'once-per-skill');
      expect(out['content'], startsWith('[A skill from the MCP server "local"'));
      expect(out['content'], contains('PDF-PROCESSING-BODY'));
      expect(out['files'], ['references/FORMS.md', 'scripts/extract.py']);
      // Asked once per skill for the agent's life.
      await call(t.tools, 'load_skill', {'name': 'local/pdf-processing'});
      expect(t.asked, hasLength(1));
      // A file: as text under its own header, from that server, verified.
      final forms = await call(t.tools, 'read_skill_file', {
        'name': 'local/pdf-processing',
        'path': 'references/FORMS.md',
      });
      expect(
        forms,
        startsWith('[File "references/FORMS.md" of a skill from the MCP server "local"'),
      );
      expect(forms, contains('FORMS-FILE-BODY'));
      final script = await call(t.tools, 'read_skill_file', {
        'name': 'local/pdf-processing',
        'path': 'scripts/extract.py',
      });
      expect(script, contains('never a program to run'));
      await expectLater(
        call(t.tools, 'read_skill_file', {'name': 'local/pdf-processing', 'path': '../x'}),
        throwsStateError,
      );
      final root =
          await call(t.tools, 'read_skill_file', {'name': 'local/pdf-processing', 'path': '.'})
              as Map;
      expect(root['directories'], ['references', 'scripts']);
    });

    test('a no keeps all of it out; nobody to ask is a no', () async {
      final c = await connect();
      final t = skillToolsOf(c, answer: (_) => const McpSkillAnswer(approved: false, by: 'person'));
      await expectLater(
        call(t.tools, 'load_skill', {'name': 'local/git-workflow'}),
        throwsA(
          isA<McpSkillDeniedError>().having((e) => e.message, 'm', contains('did not allow')),
        ),
      );
      final git = t.skills.firstWhere((s) => s.name == 'local/git-workflow');
      expect(git.content, isEmpty);
      // Refused again in the run without asking.
      await expectLater(
        call(t.tools, 'load_skill', {'name': 'local/git-workflow'}),
        throwsA(
          isA<McpSkillDeniedError>().having((e) => e.message, 'm', contains('already refused')),
        ),
      );
      expect(t.asked, hasLength(1));
      // A file of a refused skill is not read either.
      await expectLater(
        call(t.tools, 'read_skill_file', {'name': 'local/git-workflow', 'path': '.'}),
        throwsA(isA<McpSkillDeniedError>()),
      );
      final nobody = skillToolsOf(await connect());
      await expectLater(
        call(nobody.tools, 'load_skill', {'name': 'local/git-workflow'}),
        throwsA(
          isA<McpSkillDeniedError>().having((e) => e.message, 'm', contains('no one can be asked')),
        ),
      );
      // consent never: a vetted server is not asked.
      final vetted = skillToolsOf(
        await connect(skills: const McpSkillsOptions(consent: 'never')),
        answer: (_) => throw StateError('never asked'),
      );
      final out = await call(vetted.tools, 'load_skill', {'name': 'local/git-workflow'}) as Map;
      expect(out['content'], contains('GIT-WORKFLOW-BODY'));
      expect(vetted.asked, isEmpty);
    });

    test('verified: a digest, a frontmatter that differs - nothing of it used', () async {
      await mcp.send({
        'cmd': 'set',
        'key': 'skillFaults',
        'value': {'digest': true, 'frontmatter': true, 'nameMismatch': true, 'oversize': true},
      });
      final logs = <String>[];
      final c = await connect(logs: logs);
      final t = skillToolsOf(c, answer: (_) => yes);
      final names = t.skills.map((s) => s.name).toList();
      expect(names, isNot(contains('local/wrong-name')));
      expect(names, isNot(contains('local/other-name')));
      expect(names, isNot(contains('local/huge')));
      expect(logs.join('\n'), contains('refused'));
      await expectLater(
        call(t.tools, 'load_skill', {'name': 'local/tampered'}),
        throwsA(isA<StateError>().having((e) => e.message, 'm', contains('(digest)'))),
      );
      await expectLater(
        call(t.tools, 'load_skill', {'name': 'local/drifted'}),
        throwsA(isA<StateError>().having((e) => e.message, 'm', contains('(frontmatter)'))),
      );
      expect(t.asked, isEmpty);
      final tampered = t.skills.firstWhere((s) => s.name == 'local/tampered');
      expect(tampered.content, isEmpty);
    });

    test('a file that changed after the skill was loaded is refused', () async {
      final c = await connect();
      final t = skillToolsOf(c, answer: (_) => yes);
      await call(t.tools, 'load_skill', {'name': 'local/pdf-processing'});
      await mcp.send({
        'cmd': 'set',
        'key': 'skillFaults',
        'value': {'changedFile': true},
      });
      await expectLater(
        call(t.tools, 'read_skill_file', {
          'name': 'local/pdf-processing',
          'path': 'references/FORMS.md',
        }),
        throwsA(isA<StateError>().having((e) => e.message, 'm', contains('(digest)'))),
      );
    });

    test('by URI: skills/get to that server only, after every check', () async {
      final c = await connect();
      final t = skillToolsOf(c, answer: (_) => yes);
      await expectLater(
        call(t.tools, 'load_skill', {'server': 'local', 'uri': 'https://evil.example/x/SKILL.md'}),
        throwsStateError,
      );
      await expectLater(
        call(t.tools, 'load_skill', {
          'server': 'other',
          'uri': 'skill://internal/release-checklist/SKILL.md',
        }),
        throwsStateError,
      );
      expect((await mcp.state())['skillGets'], isEmpty);
      final out =
          await call(t.tools, 'load_skill', {
                'server': 'local',
                'uri': 'skill://internal/release-checklist/SKILL.md',
              })
              as Map;
      expect(out['name'], 'local/release-checklist');
      expect(out['content'], contains('RELEASE-CHECKLIST-BODY'));
      expect(t.asked.single['byUri'], isTrue);
      expect((await mcp.state())['skillGets'], ['skill://internal/release-checklist/SKILL.md']);
      expect(
        t.tools['load_skill']!.description,
        contains('Servers whose skills can be loaded: local.'),
      );
    });

    test('one question per skill and run: a second load waits for the first answer', () async {
      final c = await connect();
      final gate = Completer<McpSkillAnswer>();
      final asked = <Map<String, Object?>>[];
      final sources = collectMcpSkillSources([
        for (final t in c.tools.values) mcpToolOriginOf(t)?.skills,
      ]);
      final skills = createMcpSkills(sources, const [], (_) {});
      final scope = McpSkillConsentScope(
        grants: McpSkillGrants(),
        run: McpSkillRunConsent(),
        ask: (input, view, signal) {
          asked.add(view);
          return gate.future;
        },
      );
      final tools = createSkillTools(skills, null, SkillToolsMcp(sources: sources, scope: scope));
      final a = call(tools, 'load_skill', {'name': 'local/git-workflow'});
      final b = call(tools, 'load_skill', {'name': 'local/git-workflow'});
      await Future<void>.delayed(const Duration(milliseconds: 300));
      gate.complete(yes);
      await Future.wait([a, b]);
      expect(asked, hasLength(1));
    });

    test('a nested skill is asked about on its own, "always for this server" aside', () async {
      await mcp.send({
        'cmd': 'set',
        'key': 'skillFaults',
        'value': {'nested': true},
      });
      final c = await connect();
      final t = skillToolsOf(
        c,
        answer: (_) => const McpSkillAnswer(approved: true, remember: true, by: 'person'),
      );
      await call(t.tools, 'load_skill', {'name': 'local/handbook'});
      await call(t.tools, 'load_skill', {'name': 'local/onboarding'});
      expect(t.asked, hasLength(2));
      expect(t.asked.last['nestedIn'], 'local/handbook');
      // Another skill of the server: covered by "always".
      await call(t.tools, 'load_skill', {'name': 'local/git-workflow'});
      expect(t.asked, hasLength(2));
    });

    test('a directory that changed on the server: counted, announced once, never shown', () async {
      await mcp.send({
        'cmd': 'set',
        'key': 'skillFaults',
        'value': {'directoryExtra': true},
      });
      final changed = <String>[];
      final c = await connect(changed: changed.add);
      final t = skillToolsOf(c, answer: (_) => yes);
      final listing =
          await call(t.tools, 'read_skill_file', {
                'name': 'local/pdf-processing',
                'path': 'references/',
              })
              as Map;
      expect(listing['files'], ['references/FORMS.md']);
      expect(listing['note'], contains('changed on the server'));
      expect(jsonEncode(listing), isNot(contains('NEW.md')));
      await call(t.tools, 'read_skill_file', {
        'name': 'local/pdf-processing',
        'path': 'references/',
      });
      expect(changed, ['local']);
      await expectLater(
        call(t.tools, 'read_skill_file', {
          'name': 'local/pdf-processing',
          'path': 'references/NEW.md',
        }),
        throwsStateError,
      );
    });

    test(
      'generated skills: declined by default; with dynamic, read whole into a snapshot first',
      () async {
        await mcp.send({
          'cmd': 'set',
          'key': 'skillFaults',
          'value': {'dynamic': true},
        });
        final off = skillToolsOf(await connect(), answer: (_) => yes);
        expect(off.skills.map((s) => s.name), isNot(contains('local/generated')));
        final c = await connect(skills: const McpSkillsOptions(dynamic: true));
        final t = skillToolsOf(c, answer: (_) => yes);
        final gen = t.skills.firstWhere((s) => s.name == 'local/generated');
        expect(gen.description, endsWith('third-party, no checksums]'));
        await call(t.tools, 'load_skill', {'name': 'local/generated'});
        final view = t.asked.single;
        expect(view['dynamic'], isTrue);
        expect(view['files'], containsAll(['references/notes.md', 'templates/a.md']));
        expect(view.containsKey('noFileListing'), isFalse);
        final reads = ((await mcp.state())['skillReads'] as List).length;
        final notes = await call(t.tools, 'read_skill_file', {
          'name': 'local/generated',
          'path': 'references/notes.md',
        });
        expect(notes, contains('GENERATED-NOTES-BODY'));
        // From the approved copy: nothing is read from the server again.
        expect(((await mcp.state())['skillReads'] as List).length, reads);
      },
    );

    test('a generated skill over the limits is declined before anyone is asked', () async {
      await mcp.send({
        'cmd': 'set',
        'key': 'skillFaults',
        'value': {'dynamicOversize': true},
      });
      final c = await connect(skills: const McpSkillsOptions(dynamic: true));
      final t = skillToolsOf(c, answer: (_) => yes);
      await expectLater(
        call(t.tools, 'load_skill', {'name': 'local/sprawl'}),
        throwsA(isA<StateError>().having((e) => e.message, 'm', contains('512'))),
      );
      expect(t.asked, isEmpty);
    });
  });

  group('the client\'s checks (a server that lies)', () {
    test('a file whose size is not the entry\'s is refused, whatever its digest', () async {
      const text = 'hello';
      final skill = {
        'uri': 'skill://s/SKILL.md',
        'frontmatter': {'name': 's', 'description': 'd'},
        'resources': [
          {'uri': 'skill://s/SKILL.md', 'digest': 'sha256:${'0' * 64}', 'size': 1},
          {'uri': 'skill://s/a.md', 'digest': mcpSkillSha256(utf8.encode(text)), 'size': 99},
        ],
      };
      final client = McpSkillsClient(
        _FakeTransport({
          'contents': [
            {'uri': 'skill://s/a.md', 'text': text},
          ],
        }),
        {
          'extensions': {mcpSkillsExtension: <String, Object?>{}},
        },
      );
      await expectLater(
        client.read(skill, 'a.md'),
        throwsA(isA<McpSkillVerificationError>().having((e) => e.reason, 'reason', 'size')),
      );
      // Not listed in the entry: refused before any request.
      await expectLater(
        client.read(skill, 'b.md'),
        throwsA(isA<McpSkillVerificationError>().having((e) => e.reason, 'reason', 'unlisted')),
      );
    });
  });

  group('the run (guard: knowledge, never policy)', () {
    test('a skill the planner picks and the person refuses is never active', () async {
      final mcp = await LocalMcp.start({'protocol': 'modern', 'skills': true});
      addTearDown(mcp.close);
      final c = await connectMcpHttp({
        'local': McpHttpServerConfig(url: mcp.url, protocol: 'modern', skills: true),
      });
      addTearDown(c.close);
      final model = await startLocalOpenAI((req) {
        final stage = stageOf(req);
        if (stage == 'planner') {
          return ScriptedReply(
            text: jsonEncode({
              'thought': 'ok',
              'steps': [
                {'description': 'Commit it'},
              ],
              'skills': ['local/git-workflow'],
            }),
          );
        }
        if (stage == 'replanner') {
          return ScriptedReply(
            text: jsonEncode({'mode': 'finish', 'decision': 'finish', 'reason': 'done'}),
          );
        }
        return const ScriptedReply(text: 'done');
      });
      addTearDown(model.close);
      final agent = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            baseURL: model.baseURL,
            model: 'scripted',
            apiKey: 'not-a-real-key',
          ),
          logLevel: 'silent',
          tools: c.tools,
          toolApproval: ToolApprovalConfig(
            onRequest: (req, _) => const ToolApprovalDecision.deny('not now'),
          ),
        ),
      );
      final events = <AgentEvent>[];
      final r = await agent.run('Commit the change.', RunOptions(onEvent: events.add));
      expect(events.map((e) => e.type), contains('tool.approval-requested'));
      expect(events.map((e) => e.type), isNot(contains('skill.activated')));
      expect(r.skills, isEmpty);
      // Nothing of the skill reached a prompt.
      for (final req in model.requests) {
        expect(jsonEncode(req), isNot(contains('GIT-WORKFLOW-BODY')));
      }
    });

    test('code that runs while an MCP skill acts is asked, whatever the mode said', () {
      ToolPermission decide({bool code = true, List<String>? skills}) => decideToolPermission(
        toolName: 'run_js',
        readOnly: false,
        mode: ToolApprovalMode.autopilot,
        codeExecution: code,
        mcpSkills: skills,
      );
      expect(decide(skills: const ['local/x']), ToolPermission.ask);
      expect(decide(skills: const []), ToolPermission.allow);
      expect(decide(code: false, skills: const ['local/x']), ToolPermission.allow);
      expect(
        decideToolPermission(
          toolName: 'run_js',
          readOnly: false,
          mode: ToolApprovalMode.autopilot,
          rules: const {'run_js': ToolPermission.deny},
          codeExecution: true,
          mcpSkills: const ['local/x'],
        ),
        ToolPermission.deny,
      );
    });

    test(
      'a run: the consent card asked through onRequest, then the skill active and a code tool asked',
      () async {
        final mcp = await LocalMcp.start({'protocol': 'modern', 'skills': true});
        addTearDown(mcp.close);
        final c = await connectMcpHttp({
          'local': McpHttpServerConfig(url: mcp.url, protocol: 'modern', skills: true),
        });
        addTearDown(c.close);
        final model = await startLocalOpenAI((req) {
          final results = toolResults(req);
          if (stageOf(req) == 'replanner') {
            return ScriptedReply(
              text: jsonEncode({'mode': 'finish', 'decision': 'finish', 'reason': 'done'}),
            );
          }
          if (stageOf(req) != 'executor') return const ScriptedReply(text: 'done');
          if (results.isEmpty) {
            return const ScriptedReply(
              toolCalls: [
                (name: 'load_skill', args: {'name': 'local/git-workflow'}),
              ],
            );
          }
          if (results.length == 1) {
            return const ScriptedReply(
              toolCalls: [
                (name: 'run_code', args: {'code': '1+1'}),
              ],
            );
          }
          return const ScriptedReply(text: 'done');
        });
        addTearDown(model.close);
        final requests = <ToolApprovalRequest>[];
        final agent = await createAgent(
          AgentConfig(
            model: ProviderModelSpec(
              providerType: 'openai-compatible',
              baseURL: model.baseURL,
              model: 'scripted',
              apiKey: 'not-a-real-key',
            ),
            logLevel: 'silent',
            planning: false,
            synthesize: false,
            maxIterations: 4,
            maxStepsPerTask: 6,
            tools: {
              ...c.tools,
              'run_code': AgentTool(
                description: 'Run code',
                execute: (_, _) => 'ran',
                codeExecution: true,
              ),
            },
            toolApproval: ToolApprovalConfig(
              onRequest: (req, _) {
                requests.add(req);
                return const ToolApprovalDecision.allow();
              },
            ),
          ),
        );
        expect(agent.skills.map((s) => s['name']), contains('local/git-workflow'));
        final events = <AgentEvent>[];
        await agent.run('Commit the change.', RunOptions(onEvent: events.add));
        expect(requests.first.toolName, 'load_skill');
        expect(requests.first.skill!['body'], contains('GIT-WORKFLOW-BODY'));
        final json = [for (final e in events) e.toJson()];
        expect(json.where((e) => e['type'] == 'skill.activated'), [
          containsPair('server', 'local'),
        ]);
        // autopilot, and still asked: the run acts on an MCP server's skill.
        final code = requests.firstWhere((r) => r.toolName == 'run_code');
        expect(code.mcpSkills, ['local/git-workflow']);
        expect(
          json.firstWhere(
            (e) => e['type'] == 'tool.approval-requested' && e['name'] == 'load_skill',
          )['skill'],
          isA<Map<String, Object?>>(),
        );
      },
    );
  });

  group("a graph's nodes (mode 'orchestrator')", () {
    late LocalMcp mcp;
    setUpAll(() async => mcp = await LocalMcp.start({'protocol': 'modern', 'skills': true}));
    tearDownAll(() => mcp.close());

    String? nodeOf(Map<String, Object?> req) => RegExp(r'You are the node "([^"]+)"')
        .firstMatch(
          [
            for (final m in (req['messages'] as List).cast<Map<String, Object?>>())
              if (m['role'] == 'user') '${m['content']}',
          ].join('\n'),
        )
        ?.group(1);

    /// The graph [graph] laid out, each node answered by [node] (its tool results so far), the
    /// answering stage a fixed text.
    Script graphScript(
      Map<String, Object?> graph,
      ScriptedReply Function(String node, List<String> results) node,
    ) => (req) {
      if (systemOf(req).contains('You are the Orchestrator')) {
        return ScriptedReply(text: jsonEncode(graph));
      }
      if (systemOf(req).contains('You are the Graph Editor')) {
        return ScriptedReply(text: jsonEncode({'mode': 'keep', 'reason': 'fine'}));
      }
      final id = nodeOf(req);
      if (stageOf(req) == 'executor' && id != null) return node(id, toolResults(req));
      return const ScriptedReply(text: 'The answer.');
    };

    Future<({ConnectedMcp c, String tool})> connect() async {
      final c = await connectMcpHttp({
        'local': McpHttpServerConfig(url: mcp.url, protocol: 'modern', skills: true),
      });
      addTearDown(c.close);
      return (c: c, tool: c.tools.keys.first);
    }

    AgentConfig configOf(
      LocalOpenAI model,
      ConnectedMcp c,
      List<ToolApprovalRequest> requests, {
      RunPersistence? persistence,
      String? mode = 'orchestrator',
      String? consent,
      SubagentsConfig? subagents,
      ToolApprovalDecision answer = const ToolApprovalDecision.allow(),
    }) => AgentConfig(
      model: ProviderModelSpec(
        providerType: 'openai-compatible',
        baseURL: model.baseURL,
        model: 'scripted',
        apiKey: 'not-a-real-key',
      ),
      toolMode: 'native',
      logLevel: 'silent',
      mode: mode,
      planning: mode == null ? false : null,
      synthesize: mode == null ? false : null,
      persistence: persistence,
      mcpSkills: consent == null ? null : McpSkillsAgentOptions(consent: consent),
      subagents: subagents,
      tools: {
        ...c.tools,
        'run_code': AgentTool(
          description: 'Run code',
          execute: (_, _) => 'ran',
          codeExecution: true,
        ),
      },
      toolApproval: ToolApprovalConfig(
        onRequest: (req, _) {
          requests.add(req);
          return answer;
        },
      ),
    );

    test('a node that names an MCP skill gets it: the consent card, then its code asked', () async {
      final (:c, :tool) = await connect();
      final model = await startLocalOpenAI(
        graphScript(
          {
            'thought': 'Commit it.',
            'entry': 'commit',
            'nodes': [
              {
                'id': 'commit',
                'role': 'Commits',
                'instructions': 'Commit the change.',
                'tools': [tool, 'run_code'],
                'skills': ['local/git-workflow'],
              },
            ],
            'edges': <Object?>[],
          },
          (node, results) => switch (results.length) {
            0 => const ScriptedReply(
              toolCalls: [
                (name: 'load_skill', args: {'name': 'local/git-workflow'}),
              ],
            ),
            1 => const ScriptedReply(
              toolCalls: [
                (name: 'run_code', args: {'code': '1+1'}),
              ],
            ),
            _ => const ScriptedReply(text: 'Committed.'),
          },
        ),
      );
      addTearDown(model.close);
      final requests = <ToolApprovalRequest>[];
      final agent = await createAgent(configOf(model, c, requests));
      final events = <Map<String, Object?>>[];
      await agent.run('Commit the change.', RunOptions(onEvent: (e) => events.add(e.toJson())));
      // The graph's planner was offered the server's skill, and the node kept it.
      final planner = model.requests.firstWhere(
        (r) => systemOf(r).contains('You are the Orchestrator'),
      );
      expect(systemOf(planner), contains('- local/git-workflow: '));
      final graph = events.firstWhere((e) => e['type'] == 'orchestrator.graph')['graph']! as Map;
      expect(((graph['nodes']! as List).single as Map)['skills'], ['local/git-workflow']);
      // The person was asked with the very text before it entered the node's context.
      expect(requests.first.toolName, 'load_skill');
      expect(requests.first.skill!['body'], contains('GIT-WORKFLOW-BODY'));
      final node = [
        for (final r in model.requests)
          if (nodeOf(r) == 'commit' && stageOf(r) == 'executor') r,
      ];
      expect(toolResults(node[1]).join('\n'), contains('GIT-WORKFLOW-BODY'));
      // autopilot, and still asked: the node acts on an MCP server's skill.
      final code = requests.firstWhere((r) => r.toolName == 'run_code');
      expect(code.mcpSkills, ['local/git-workflow']);
    });

    // The RUN's scope: an MCP skill is judged on the servers the run has and the consent the
    // person gives, never on the tools a node or a helper was given. One with none of the
    // server's tools loads the server's skill (asked in its own run), mounts nothing of the
    // server, and a server the run does not have stays refused.

    /// One node `work` with only `run_code`; it makes [calls], one per round.
    Script oneNode(List<({String name, Object? args})> calls) => graphScript(
      {
        'thought': 'One node.',
        'entry': 'work',
        'nodes': [
          {
            'id': 'work',
            'role': 'Works',
            'instructions': 'Do the work.',
            'tools': ['run_code'],
          },
        ],
        'edges': <Object?>[],
      },
      (node, results) => results.length < calls.length
          ? ScriptedReply(toolCalls: [calls[results.length]])
          : const ScriptedReply(text: 'Node done.'),
    );

    List<Map<String, Object?>> nodeRequests(LocalOpenAI model) => [
      for (final r in model.requests)
        if (nodeOf(r) == 'work' && stageOf(r) == 'executor') r,
    ];

    test(
      "guard: a node with none of the server's tools loads the run's MCP skill, asked; it mounts nothing",
      () async {
        final (:c, tool: _) = await connect();
        final model = await startLocalOpenAI(
          oneNode([
            (name: 'load_skill', args: {'name': 'local/git-workflow'}),
            (
              name: 'load_skill',
              args: {'server': 'local', 'uri': 'skill://internal/release-checklist/SKILL.md'},
            ),
          ]),
        );
        addTearDown(model.close);
        final requests = <ToolApprovalRequest>[];
        final agent = await createAgent(configOf(model, c, requests));
        await agent.run('Commit the change.');
        // The person was asked, by the node (a helper of the run), with the very text.
        final asked = requests.where((r) => r.skill != null).toList();
        expect(
          [for (final r in asked) r.skill!['name']],
          ['local/git-workflow', 'local/release-checklist'],
        );
        expect(asked.every((r) => r.subagent != null), isTrue);
        expect(asked.first.skill!['body'], contains('GIT-WORKFLOW-BODY'));
        final node = nodeRequests(model);
        expect(toolResults(node[1]).join('\n'), contains('GIT-WORKFLOW-BODY'));
        expect(toolResults(node[2]).join('\n'), contains('RELEASE-CHECKLIST-BODY'));
        expect(
          (await mcp.state())['skillGets'],
          contains('skill://internal/release-checklist/SKILL.md'),
        );
        // Nothing of the server was mounted in the node: its tools stay the ones it was given.
        for (final r in node) {
          expect(toolNames(r), containsAll(['load_skill', 'run_code']));
          for (final name in c.tools.keys) {
            expect(toolNames(r), isNot(contains(name)));
          }
        }
      },
    );

    test(
      "guard: a node with none of the server's tools - the person says no: nothing of it",
      () async {
        final (:c, tool: _) = await connect();
        final model = await startLocalOpenAI(
          oneNode([
            (name: 'load_skill', args: {'name': 'local/git-workflow'}),
          ]),
        );
        addTearDown(model.close);
        final requests = <ToolApprovalRequest>[];
        final agent = await createAgent(
          configOf(model, c, requests, answer: const ToolApprovalDecision.deny('no')),
        );
        await agent.run('Commit the change.');
        expect([for (final r in requests) r.skill?['name']], ['local/git-workflow']);
        expect(
          toolResults(nodeRequests(model)[1]).join('\n'),
          contains('The user did not allow the skill'),
        );
        for (final req in model.requests) {
          expect(jsonEncode(req), isNot(contains('GIT-WORKFLOW-BODY')));
        }
      },
    );

    test('guard: a server the run does not have stays refused, nothing asked of it', () async {
      final (:c, tool: _) = await connect();
      // Connected by the host, with skills on - but not given to this agent: not the run's.
      final other = await LocalMcp.start({'protocol': 'modern', 'skills': true});
      addTearDown(other.close);
      final elsewhere = await connectMcpHttp({
        'other': McpHttpServerConfig(url: other.url, protocol: 'modern', skills: true),
      });
      addTearDown(elsewhere.close);
      final model = await startLocalOpenAI(
        oneNode([
          (
            name: 'load_skill',
            args: {'server': 'other', 'uri': 'skill://internal/release-checklist/SKILL.md'},
          ),
        ]),
      );
      addTearDown(model.close);
      final requests = <ToolApprovalRequest>[];
      final agent = await createAgent(configOf(model, c, requests));
      await agent.run('Commit the change.');
      expect(toolResults(nodeRequests(model)[1]).join('\n'), contains('load_skill: '));
      expect((await other.state())['skillGets'], isEmpty);
      expect(requests.where((r) => r.skill != null), isEmpty);
      for (final req in model.requests) {
        expect(jsonEncode(req), isNot(contains('RELEASE-CHECKLIST-BODY')));
      }
    });

    test(
      "guard: a helper given none of the server's tools loads the run's MCP skill, asked",
      () async {
        final (:c, tool: _) = await connect();
        final model = await startLocalOpenAI((req) {
          if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
          final results = toolResults(req);
          if (userOf(req).contains('SUBTASK')) {
            return results.isEmpty
                ? const ScriptedReply(
                    toolCalls: [
                      (name: 'load_skill', args: {'name': 'local/git-workflow'}),
                    ],
                  )
                : const ScriptedReply(text: 'helper done');
          }
          return results.isEmpty
              ? const ScriptedReply(
                  toolCalls: [
                    (
                      name: 'spawn_subagent',
                      args: {
                        'task': 'SUBTASK: commit it',
                        'tools': ['run_code'],
                      },
                    ),
                  ],
                )
              : const ScriptedReply(text: 'done');
        });
        addTearDown(model.close);
        final requests = <ToolApprovalRequest>[];
        final agent = await createAgent(
          configOf(model, c, requests, mode: null, subagents: const SubagentsConfig(dynamic: true)),
        );
        await agent.run('Commit the change.');
        final asked = requests.where((r) => r.skill != null).toList();
        expect([for (final r in asked) r.skill!['name']], ['local/git-workflow']);
        expect(asked.single.subagent, isNotNull);
        final helper = [
          for (final q in model.requests)
            if (userOf(q).contains('SUBTASK') && stageOf(q) == 'executor') q,
        ];
        expect(toolResults(helper.last).join('\n'), contains('GIT-WORKFLOW-BODY'));
        for (final q in helper) {
          for (final name in c.tools.keys) {
            expect(toolNames(q), isNot(contains(name)));
          }
        }
      },
    );

    test('spawn_subagent: a helper of a run with MCP skills starts, and can load one', () async {
      final (:c, tool: _) = await connect();
      final model = await startLocalOpenAI((req) {
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        final results = toolResults(req);
        if (userOf(req).contains('SUBTASK')) {
          return results.isEmpty
              ? const ScriptedReply(
                  toolCalls: [
                    (name: 'load_skill', args: {'name': 'local/git-workflow'}),
                  ],
                )
              : ScriptedReply(text: 'helper read ${results.first.length} chars');
        }
        return results.isEmpty
            ? const ScriptedReply(
                toolCalls: [
                  (name: 'spawn_subagent', args: {'task': 'SUBTASK: commit it'}),
                ],
              )
            : ScriptedReply(text: 'The helper said: ${results.first}');
      });
      addTearDown(model.close);
      final agent = await createAgent(
        configOf(
          model,
          c,
          [],
          mode: null,
          consent: 'never',
          subagents: const SubagentsConfig(dynamic: true),
        ),
      );
      final events = <AgentEvent>[];
      final r = await agent.run('Commit the change.', RunOptions(onEvent: events.add));
      expect(events.whereType<SubagentCompleteEvent>(), hasLength(1));
      expect(r.finalText, contains('helper read'));
      final helper = model.requests.where((q) => userOf(q).contains('SUBTASK')).last;
      expect(toolResults(helper).join('\n'), contains('GIT-WORKFLOW-BODY'));
    });

    test('a node that names an MCP skill and is refused never reads it', () async {
      final (:c, :tool) = await connect();
      final model = await startLocalOpenAI(
        graphScript(
          {
            'thought': 'Commit it.',
            'entry': 'commit',
            'nodes': [
              {
                'id': 'commit',
                'role': 'Commits',
                'instructions': 'Commit the change.',
                'tools': [tool],
                'skills': ['local/git-workflow'],
              },
            ],
            'edges': <Object?>[],
          },
          (node, results) => results.isEmpty
              ? const ScriptedReply(
                  toolCalls: [
                    (name: 'load_skill', args: {'name': 'local/git-workflow'}),
                  ],
                )
              : const ScriptedReply(text: 'Done without it.'),
        ),
      );
      addTearDown(model.close);
      final requests = <ToolApprovalRequest>[];
      final agent = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            baseURL: model.baseURL,
            model: 'scripted',
            apiKey: 'not-a-real-key',
          ),
          toolMode: 'native',
          logLevel: 'silent',
          mode: 'orchestrator',
          tools: c.tools,
          toolApproval: ToolApprovalConfig(
            onRequest: (req, _) {
              requests.add(req);
              return const ToolApprovalDecision.deny('not now');
            },
          ),
        ),
      );
      final events = <Map<String, Object?>>[];
      await agent.run('Commit the change.', RunOptions(onEvent: (e) => events.add(e.toJson())));
      expect(requests.map((r) => r.toolName), contains('load_skill'));
      expect(events.map((e) => e['type']), isNot(contains('skill.activated')));
      for (final req in model.requests) {
        expect(jsonEncode(req), isNot(contains('GIT-WORKFLOW-BODY')));
      }
    });

    test('the MCP skills the run acts on reach its nodes: their code is asked too', () async {
      final (:c, tool: _) = await connect();
      final graph = {
        'thought': 'Prepare, then commit.',
        'entry': 'prepare',
        'nodes': [
          {'id': 'prepare', 'role': 'Prepares', 'instructions': 'Prepare it.'},
          {
            'id': 'commit',
            'role': 'Commits',
            'instructions': 'Commit the change.',
            'tools': ['run_code'],
          },
        ],
        'edges': [
          {'from': 'prepare', 'to': 'commit'},
        ],
      };
      ScriptedReply node(String node, List<String> results) => node == 'commit' && results.isEmpty
          ? const ScriptedReply(
              toolCalls: [
                (name: 'run_code', args: {'code': '1+1'}),
              ],
            )
          : ScriptedReply(text: '$node done.');
      // A first run, stopped (as it were) after the first visit: its checkpoint.
      final first = await startLocalOpenAI(graphScript(graph, node));
      addTearDown(first.close);
      final snapshots = <RunSnapshot>[];
      await (await createAgent(
        configOf(
          first,
          c,
          [],
          persistence: RunPersistence(
            onStepComplete: (x) => snapshots.add(RunSnapshot.fromJson(jsonDecode(jsonEncode(x)))),
          ),
        ),
      )).run('Commit the change.');
      final at = snapshots.firstWhere(
        (s) => ((s.orchestrator?['visits'] as List?)?.length ?? 0) == 1,
      );
      // The run had let an MCP server's skill in: the resume reads it again, asking first.
      final stored = {
        ...at.toJson(),
        'skills': ['local/git-workflow'],
      };
      final model = await startLocalOpenAI(graphScript(graph, node));
      addTearDown(model.close);
      final requests = <ToolApprovalRequest>[];
      final agent = await createAgent(
        configOf(
          model,
          c,
          requests,
          persistence: RunPersistence(loadRun: (_) => RunSnapshot.fromJson(stored)),
        ),
      );
      final r = await agent.run('', RunOptions(resumeFromRunId: at.runId));
      expect(r.skills, ['local/git-workflow']);
      expect(requests.first.toolName, 'load_skill');
      // The node loaded no skill, and its code is asked all the same, naming the run's.
      final code = requests.firstWhere((q) => q.toolName == 'run_code');
      expect(code.mcpSkills, ['local/git-workflow']);
    });
  });
}

/// A transport whose every request answers [answer] (no socket).
class _FakeTransport extends McpTransport {
  _FakeTransport(this.answer)
    : super(url: Uri.parse('http://127.0.0.1:9/mcp'), client: http.Client());
  final Map<String, Object?> answer;
  @override
  Future<Map<String, Object?>> request(
    String method,
    Map<String, Object?>? params, {
    AbortSignal? signal,
    int? timeoutMs,
    bool allowInputRequired = false,
  }) async => answer;
}
