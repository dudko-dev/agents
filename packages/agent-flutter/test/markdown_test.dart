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

  nestedLists();
  hostileShapes();
}

/// Nested lists of every shape: any indent, any marker, wrapped lines, blank and stray lines. The
/// same documents as agent-web-ui's `tests/markdown.test.ts` (same seed, same draws).
List<String> _nestedDocuments(int count) {
  var seed = 20261225;
  int random(int n) {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  }

  String pick(List<String> of) => of[random(of.length)];
  return List.generate(count, (_) {
    var word = 0;
    String words() => List.generate(1 + random(2), (_) => 'w${++word}').join(' ');
    return List.generate(1 + random(14), (_) {
      final kind = random(20);
      final indent = ' ' * random(12);
      if (kind == 0) return '';
      if (kind == 1) return words();
      if (kind == 2) return indent + pick(['## ', '##', '- - -', '***', '---', '> ', '|--|']);
      if (kind < 7) return ' $indent${words()}';
      final marker = pick(['-', '*', '+', '1.', '7)']);
      return '$indent$marker ${words()}';
    }).join('\n');
  });
}

void nestedLists() {
  group('nested lists', () {
    /// An item as its words, with the items under it.
    List<Object> tree(Map<Object?, Object?> list) => [
      for (final it in (list['items']! as List<Object?>).cast<Map<Object?, Object?>>())
        () {
          final words = markdownPlainText([
            {'t': 'p', 'c': it['c']},
          ]).trim();
          final sub = it['sub'] as Map<Object?, Object?>?;
          return sub == null ? words as Object : [words, tree(sub)];
        }(),
    ];
    List<Object> lists(String doc) => [for (final list in parseMarkdown(doc)) tree(list)];

    test('an item indented less than the first one under the same item is its sibling', () {
      expect(lists('- a\n    - b\n  - c'), [
        [
          [
            'a',
            ['b', 'c'],
          ],
        ],
      ]);
      expect(lists('- a\n      - b\n   - c\n- d'), [
        [
          [
            'a',
            ['b', 'c'],
          ],
          'd',
        ],
      ]);
    });

    test('bulleted and numbered items under one item are all kept, as one list of the first '
        'kind', () {
      expect(lists('- a\n   - x\n   1. y'), [
        [
          [
            'a',
            ['x', 'y'],
          ],
        ],
      ]);
      final list = parseMarkdown('1. a\n   1. x\n      - deep\n   - y\n   2. z\n2. b').single;
      expect(tree(list), [
        [
          'a',
          [
            [
              'x',
              ['deep'],
            ],
            'y',
            'z',
          ],
        ],
        'b',
      ]);
      final first = (list['items']! as List<Object?>).first! as Map<Object?, Object?>;
      expect((first['sub']! as Map<Object?, Object?>)['ordered'], isTrue);
    });

    test('a wrapped line stays with the item above it, and the items after it are kept', () {
      expect(lists('- a\n  - b\n    more of b\n  - c\n tail of c\n- d'), [
        [
          [
            'a',
            ['b\nmore of b', 'c\ntail of c'],
          ],
          'd',
        ],
      ]);
    });

    test('a line under an item that reads as a rule, a heading or a table is kept as words', () {
      expect(lists('- a\n  - - -\n  - b'), [
        [
          [
            'a',
            ['- -', 'b'],
          ],
        ],
      ]);
      expect(lists('- a\n  - b\n    ## \n  - c'), [
        [
          [
            'a',
            ['b\n##', 'c'],
          ],
        ],
      ]);
      expect(lists('- a\n  - b | c\n  |--|--|\n  - d'), [
        [
          [
            'a',
            ['b | c\n|--|--|', 'd'],
          ],
        ],
      ]);
    });

    final word = RegExp(r'w\d*');
    List<String> wordsIn(String text) => [for (final m in word.allMatches(text)) m[0]!];
    List<String> wordsOf(List<Map<String, Object?>> blocks) => [
      for (final r in _runs(blocks))
        if (r['t'] == 'text') ...wordsIn(r['v']! as String),
    ];

    test('random nested lists: the words of every line are in the tree, in order', () {
      for (final doc in _nestedDocuments(5000)) {
        expect(wordsOf(parseMarkdown(doc)), wordsIn(doc), reason: jsonEncode(doc));
      }
    });

    test('random nested lists while written: no prefix loses a word', () {
      for (final doc in _nestedDocuments(400)) {
        for (var at = 1; at <= doc.length; at++) {
          final text = doc.substring(0, at);
          expect(
            wordsOf(parseMarkdownStreamingText(text)),
            wordsIn(text),
            reason: jsonEncode(text),
          );
        }
      }
    });
  });
}

// A few KB of each of these froze the app: a pattern that tried a run of blanks or marks from every
// one of its starts, a table's header times its rows, a string copied whole inside a loop. 100 KB
// of each, parsed whole, while written and read back as plain text, in a bound that the linear
// parser is far under and a quadratic one far over. The small size first: what is cubic fails there
// instead of running for hours. The same guards as agent-web-ui's `tests/markdown.test.ts`.
String _fill(String unit, int length) =>
    (unit * (length / unit.length).ceil()).substring(0, length);

final _shapes = <String, String Function(int)>{
  'a heading with a run of blanks': (n) => '# a${_fill(' ', n)}b',
  'a heading with a run of "#"': (n) => '# ${_fill('#', n)}b',
  'a heading with U+2028 after blanks': (n) => '# ${_fill(' ', n)}x\u2028y',
  'a bullet with U+2028 after blanks': (n) => '- ${_fill(' ', n)}x\u2028y',
  'a numbered item with U+2028 after blanks': (n) => '1. ${_fill(' ', n)}x\u2028y',
  'blanks under a line with a "|"': (n) => 'a|b\n${_fill(' ', n)}x',
  'blanks after a "-" under a line with a "|"': (n) => 'a|b\n-${_fill(' ', n)}x',
  'blanks under an item’s line with a "|"': (n) => '- a\n  b|\n${_fill(' ', n)}x',
  'a table with a header as long as the rest': (n) =>
      '${_fill('|', n ~/ 4)}\n${_fill('|-', n ~/ 4)}|\n${_fill('|\n', n ~/ 2)}',
  'a table of the most columns over one-character rows': (n) =>
      '${_fill('|a', 128)}|\n${_fill('|-', 128)}|\n${_fill('|\n', n)}',
  'an address before a run of dots': (n) => 'https://x${_fill('.', n)}a',
  'an address before a run of "!"': (n) => 'https://${_fill('!', n)}a',
  'many addresses': (n) => _fill('http://', n),
  'link openers that never close': (n) => '${_fill('[a](', n)}x)',
  'link openers with addresses and one end': (n) => '${_fill('[a](http://', n)} )',
  'open brackets': (n) => _fill('[', n),
  'a run of "*"': (n) => _fill('*', n),
  'emphasis openers and closers': (n) => _fill('*_~~**__ a', n),
  'short lines of one paragraph': (n) => _fill('a\n', n),
  'many table rows': (n) => '|a|\n|-|\n${_fill('|x|\n', n)}',
  'mixed items under one item': (n) => '- a\n${_fill('  - b\n  1. c\n   d\n', n)}',
};

void hostileShapes() {
  group('hostile shapes', () {
    for (final shape in _shapes.entries) {
      test('${shape.key}: parsed in time', () {
        for (final (size, bound) in [(4 * 1024, 1500), (100 * 1024, 4000)]) {
          final text = shape.value(size);
          final sw = Stopwatch()..start();
          markdownPlainText(parseMarkdown(text));
          parseMarkdownStreamingText(text);
          expect(sw.elapsedMilliseconds, lessThan(bound), reason: '$size characters');
        }
      });
    }

    List<Object?> list(Object? x) => x! as List<Object?>;
    String words(Object? runs) => [
      for (final r in list(runs).cast<Map<Object?, Object?>>())
        r.containsKey('v') ? r['v']! as String : words(r['c'] ?? const <Object?>[]),
    ].join();
    List<String> kinds(List<Map<String, Object?>> blocks) => [
      for (final b in blocks) b['t']! as String,
    ];

    test('a heading’s closing "#"s and blanks are taken off, those of its words are not', () {
      String heading(String text) {
        final b = parseMarkdown(text).single;
        expect(b['t'], 'h', reason: text);
        return words(b['c']);
      }

      expect(heading('## Title ##  '), 'Title');
      expect(heading('# a # b'), 'a # b');
      expect(heading('# C# #'), 'C#');
      expect(heading('###   ###'), '');
      expect(heading('#\tTabbed\t'), 'Tabbed');
      expect(kinds(parseMarkdown('####### seven')), ['p']);
      expect(kinds(parseMarkdown('#no')), ['p']);
    });

    test('a bare address keeps what is inside it and drops the punctuation after it', () {
      String href(String text) =>
          parseMarkdownInline(text).singleWhere((r) => r['t'] == 'link')['href']! as String;
      expect(href('https://a.example/x.y!z?q=(1).'), 'https://a.example/x.y!z?q=');
      expect(href('see https://a.example/p."\'), then'), 'https://a.example/p');
    });

    test('a table needs a rule of as many cells as its header (GFM)', () {
      for (final text in ['a | b | c\n---|---\n1 | 2 | 3', 'a|b\n-|-|-\n1|2', '| a |\n|---|---|']) {
        expect(kinds(parseMarkdown(text)), isNot(contains('table')), reason: text);
      }
      // A paragraph is not cut in two before a line that starts no table.
      expect(kinds(parseMarkdown('one\na | b\n---|---|---')), ['p']);
      expect(kinds(parseMarkdown('a | b\n:--|--:\n1 | 2')), ['table']);
    });

    test('a table has at most 64 columns; a wider one is text, nothing dropped', () {
      String table(int columns) => '|${'h|' * columns}\n|${'-|' * columns}\n|${'c|' * columns}';
      final wide = parseMarkdown(table(64)).single;
      expect(list(list(wide['rows']).single), hasLength(64));
      final text = parseMarkdown(table(65));
      expect(kinds(text), ['p']);
      expect(list(text.single['c']).where((r) => (r! as Map)['t'] == 'br'), hasLength(2));
    });

    test('short rows are padded only as far as the text pays for: the rest is text', () {
      const rows = 5000;
      final doc = '|${'h|' * 64}\n|${'-|' * 64}\n${'|x\n' * rows}';
      final blocks = parseMarkdown(doc);
      expect(kinds(blocks), ['table', 'p']);
      final table = list(blocks[0]['rows']);
      expect(table.every((r) => list(r).length == 64), isTrue);
      expect(64 * table.length, lessThan(4 * doc.length));
      // Every row is still there: in the table, or a line of the paragraph after it.
      final lines = list(blocks[1]['c']).where((r) => (r! as Map)['t'] == 'br').length + 1;
      expect(table.length + lines, rows);
      // An ordinary sparse table is padded as ever.
      final sparse = parseMarkdown('|${'h|' * 8}\n|${'-|' * 8}\n${'| x |\n' * 500}').single;
      expect(list(sparse['rows']), hasLength(500));
    });

    test('emphasis nests no deeper than a renderer can walk; past it the marks are text', () {
      // Without recursion: the point is what a recursive walk would meet.
      (int depth, int length) measure(List<Map<String, Object?>> runs) {
        var deepest = 0;
        var length = 0;
        final open = [for (final r in runs) (r, 0)];
        while (open.isNotEmpty) {
          final (r, depth) = open.removeLast();
          final inside = r['c'] as List<Object?>?;
          if (inside == null) {
            length += (r['v']! as String).length;
            continue;
          }
          length += 2;
          if (depth + 1 > deepest) deepest = depth + 1;
          open.addAll([for (final c in inside) ((c! as Map).cast<String, Object?>(), depth + 1)]);
        }
        return (deepest, length);
      }

      const n = 5000;
      final text = '${'*a ' * n}x${' a*' * n}';
      expect(markdownPlainText(parseMarkdown(text)), isNotEmpty);
      final (depth, length) = measure(parseMarkdownInline(text));
      expect(depth, 32);
      // Every mark is still accounted for: the words plus two marks per node are the text.
      expect(length, text.length);
      expect(measure(parseMarkdownInline('***a*** and **b _c_**')).$1, 2);
    });

    test('a line of very many runs is appended to an item', () {
      final b = parseMarkdown('- a\n  ${'*b* ' * 150000}').single;
      final item = list(b['items']).single! as Map<Object?, Object?>;
      expect(list(item['c']).length, greaterThan(250000));
    });

    test('a nested item’s line shorter than the first one’s indent is nothing', () {
      final b = parseMarkdown('- a\n      - b\n  - ').single;
      expect(b['t'], 'list');
    });

    test('a rule line still being written under a header without a "|" is not drawn', () {
      // Longer than what is held as marks alone: on its own it would show as a rule across.
      const bare = 'Table | Rows of it\n------------------------ | ---';
      for (var n = bare.indexOf('\n') + 2; n < bare.indexOf('| ---') + 3; n++) {
        final text = 'Text.\n\n${bare.substring(0, n)}';
        expect(kinds(parseMarkdownStreamingText(text)), ['p', 'p'], reason: text);
      }
      expect(kinds(parseMarkdownStreamingText('Text.\n\n$bare\n')), ['p', 'table']);
    });
  });
}
