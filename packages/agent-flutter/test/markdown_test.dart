// The Markdown parser: the Dart tree equals the TypeScript parser's (agent-web-ui `./markdown`) for
// every document of the corpus (tool/markdown_corpus.json - hostile links, raw HTML, images,
// tables, lists, code, emphasis, streaming ends), recorded by tool/gen_ui_data.mjs; and the guards
// asserted on their own (each mutation-checked).

import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'generated/markdown_cases.g.dart';

Iterable<Map<Object?, Object?>> _runs(Object? node) sync* {
  if (node is List) {
    for (final x in node) {
      yield* _runs(x);
    }
  } else if (node is Map) {
    if (node.containsKey('t') &&
        const ['text', 'br', 'code', 'strong', 'em', 'del', 'link', 'file'].contains(node['t'])) {
      yield node;
    }
    for (final v in node.values) {
      yield* _runs(v);
    }
  }
}

void main() {
  test('the corpus is there', () => expect(markdownCases.length, greaterThan(100)));

  for (final (i, raw) in markdownCases.indexed) {
    final c = jsonDecode(raw) as Map<String, Object?>;
    final input = c['input'] as String;
    test('case $i: ${jsonEncode(input).substring(0, jsonEncode(input).length.clamp(0, 50))}', () {
      if (c['streaming'] == true) {
        expect(markdownSettled(input), c['settled']);
        final got = parseMarkdownStreamingText(input);
        expect(jsonDiff(got, c['blocks']), isNull);
      } else {
        expect(jsonDiff(parseMarkdown(input), c['blocks']), isNull, reason: 'blocks');
        expect(jsonDiff(parseMarkdownInline(input), c['inline']), isNull, reason: 'inline');
      }
    });
  }

  test('guard: links only to http(s) and mailto, never decoded', () {
    for (final url in [
      'javascript:alert(1)',
      ' JavaScript:alert(1)',
      '&#106;avascript:alert(1)',
      '%6Aavascript:alert(1)',
      'data:text/html,x',
      'vbscript:x',
      'file:///etc/passwd',
      '//evil.example/x',
      'https:evil.example',
      'https://a.example/a b',
      '/relative',
    ]) {
      expect(safeHref(url), isNull, reason: url);
    }
    expect(safeHref('  https://a.example  '), 'https://a.example');
    expect(safeHref('MailTo:a@b.c'), 'MailTo:a@b.c');
    for (final r in _runs(parseMarkdown('[x](javascript:alert(1)) <a href="javascript:x">y</a>'))) {
      expect(r['t'], isNot('link'));
    }
  });

  test('guard: a file link only to a workspace path, decoded BEFORE the check', () {
    expect(workspaceLinkPath('/a/b.md'), '/a/b.md');
    expect(workspaceLinkPath('/a/%2e%2e/b'), isNull);
    expect(workspaceLinkPath('/%2F%2Fhost/x'), isNull);
    expect(workspaceLinkPath('/a%5Cb'), isNull);
    expect(workspaceLinkPath('//host/x'), isNull);
    expect(workspacePathOf('//host/x'), isNull);
    expect(workspacePathOf('/a/./b'), isNull);
    expect(workspaceLinkPath('</my file (1).md>'), '/my file (1).md');
  });

  test('guard: raw HTML is text; no picture ever', () {
    final runs = _runs(
      parseMarkdown('<script>alert(1)</script> ![a](https://a.example/p.png)'),
    ).toList();
    expect(runs.first, {'t': 'text', 'v': '<script>alert(1)</script> !'});
    expect(runs.where((r) => r['t'] == 'link').single['href'], 'https://a.example/p.png');
  });

  test('time: linear on hostile texts', () {
    final sw = Stopwatch()..start();
    parseMarkdown('**' * 20000);
    parseMarkdown('[' * 20000);
    parseMarkdown('`' * 20000);
    parseMarkdown('_a' * 20000);
    parseMarkdown([for (var i = 0; i < 400; i++) '${'  ' * i}- x'].join('\n'));
    expect(sw.elapsed, lessThan(const Duration(seconds: 5)));
  });
}
