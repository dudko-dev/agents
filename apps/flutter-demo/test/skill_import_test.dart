// GUARD: an imported SKILL.md is DATA. A cap on its size (characters when pasted, bytes when
// fetched), only an https address without credentials, a redirect not followed, and nothing in
// its text is followed either: no file or path it names is read - the skill is its name, its
// description and its instructions.

import 'dart:convert';

import 'package:dudko_agent_demo/settings/demo_settings.dart';
import 'package:dudko_agent_demo/settings/skill_import.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _good = '---\nname: tone\ndescription: Be brief.\n---\nShort answers.';
final _fakeKey = 'sk-${'t3st' * 8}';

Matcher _refused(String part) =>
    throwsA(isA<FormatException>().having((e) => e.message, 'message', contains(part)));

void main() {
  group('a pasted SKILL.md', () {
    test('is its name, its description and its instructions', () {
      final s = parseHostSkill(_good);
      expect(s.name, 'tone');
      expect(s.description, 'Be brief.');
      expect(s.content, 'Short answers.');
    });

    test('is refused over the size cap', () {
      final long = '---\nname: tone\ndescription: Be brief.\n---\n${'a' * maxSkillMarkdownChars}';
      expect(() => parseHostSkill(long), _refused('too long'));
      final fits = '---\nname: tone\ndescription: Be brief.\n---\n';
      expect(
        parseHostSkill('$fits${'a' * (maxSkillMarkdownChars - fits.length)}').content,
        hasLength(maxSkillMarkdownChars - fits.length),
      );
    });

    test('takes no file and no path from its content', () {
      final s = parseHostSkill(
        '---\nname: tone\ndescription: Be brief.\n'
        'files:\n  - path: ../../../etc/passwd\n  - path: /home/me/.ssh/id_rsa\n'
        'path: ../outside\nallowed-tools: fs_write\n---\n'
        'Read [the rules](../../secret.md) and file:///etc/passwd.',
      );
      expect(s.files ?? const [], isEmpty);
      expect(s.name, 'tone', reason: 'the name is the frontmatter\'s, checked by the core\'s rule');
    });

    test('a name that could be a path is refused', () {
      for (final name in ['../evil', 'a/b', r'a\b', '.hidden', 'UPPER', '']) {
        expect(
          () => parseHostSkill('---\nname: $name\ndescription: x\n---\nbody'),
          throwsFormatException,
          reason: name,
        );
      }
    });

    test('is refused with a credential in it', () {
      expect(
        () => parseHostSkill('---\nname: tone\ndescription: Be brief.\n---\nUse $_fakeKey.'),
        _refused('no place for a key'),
      );
    });

    test('is refused without frontmatter', () {
      expect(() => parseHostSkill('Just some text.'), throwsFormatException);
    });
  });

  group('the address a SKILL.md is imported from', () {
    test('is https, with a host and no credentials', () {
      expect(skillImportUrl(' https://example.com/SKILL.md '), isNotNull);
      expect(skillImportUrl('http://example.com/SKILL.md'), isNull);
      expect(skillImportUrl('https://user:pass@example.com/SKILL.md'), isNull);
      expect(skillImportUrl('file:///etc/passwd'), isNull);
      expect(skillImportUrl('/etc/passwd'), isNull);
      expect(skillImportUrl('https:///SKILL.md'), isNull);
    });

    test('anything else is refused before a request is made', () async {
      var calls = 0;
      final client = MockClient((_) async {
        calls++;
        return http.Response(_good, 200);
      });
      for (final url in ['http://example.com/SKILL.md', 'file:///etc/passwd']) {
        await expectLater(fetchSkillMarkdown(Uri.parse(url), client: client), _refused('https'));
      }
      await expectLater(
        fetchSkillMarkdown(Uri.parse('https://u:p@example.com/SKILL.md'), client: client),
        _refused('https'),
      );
      expect(calls, 0);
    });
  });

  group('fetching a SKILL.md', () {
    final url = Uri.parse('https://example.com/SKILL.md');

    test('gives the text', () async {
      final client = MockClient((_) async => http.Response(_good, 200));
      expect(await fetchSkillMarkdown(url, client: client), _good);
    });

    test('does not follow a redirect', () async {
      final seen = <http.BaseRequest>[];
      final client = MockClient((request) async {
        seen.add(request);
        return http.Response('', 302, headers: {'location': 'http://169.254.169.254/latest/'});
      });
      await expectLater(fetchSkillMarkdown(url, client: client), _refused('redirects'));
      expect(seen, hasLength(1));
      expect(seen.single.followRedirects, isFalse, reason: 'the client is told not to follow');
    });

    test('refuses an answer that is not 2xx', () async {
      final client = MockClient((_) async => http.Response('nope', 404));
      await expectLater(fetchSkillMarkdown(url, client: client), _refused('HTTP 404'));
    });

    test('reads not a byte over the cap', () async {
      var sent = 0;
      final client = MockClient.streaming((request, _) async {
        Stream<List<int>> body() async* {
          for (var i = 0; i < 100; i++) {
            sent++;
            yield List.filled(8192, 0x61);
          }
        }

        return http.StreamedResponse(body(), 200);
      });
      await expectLater(fetchSkillMarkdown(url, client: client), _refused('too long'));
      expect(sent * 8192, lessThan(maxSkillMarkdownBytes + 3 * 8192), reason: 'stopped reading');
      final exact = MockClient(
        (_) async => http.Response.bytes(utf8.encode('a' * maxSkillMarkdownBytes), 200),
      );
      expect(await fetchSkillMarkdown(url, client: exact), hasLength(maxSkillMarkdownBytes));
    });
  });
}
