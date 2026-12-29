// The search's pure half (lib/src/search/): folding and where a match is in the original text,
// the line shown around it, and the built-in searches of the chats and the files - what they read,
// what they never read, stopping, and a store that cannot be read.

import 'dart:async';
import 'dart:io';
import 'dart:ui' show TextRange;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

/// The matched parts of [text] for [query].
List<String> marked(String text, String query) => [
  for (final r in matchRanges(text, searchWords(query))) text.substring(r.start, r.end),
];

/// A snippet with its matches in brackets.
String bracketed(SearchSnippet s) {
  var out = s.text;
  for (final r in s.ranges.reversed) {
    out = '${out.substring(0, r.start)}[${r.textInside(out)}]${out.substring(r.end)}';
  }
  return out;
}

ChatRecord chat(String id, String title, List<Json> messages, {int at = 1000}) =>
    ChatRecord(id: id, title: title, createdAt: at, updatedAt: at, messages: messages);

Json user(String id, String text) => {'id': id, 'role': 'user', 'content': text};
Json answer(String id, String text, {Map<String, Object?> more = const {}}) => {
  'id': id,
  'role': 'assistant',
  'content': text,
  ...more,
};

void main() {
  test('case, accents, width and the letters that do not decompose fold together', () {
    expect(marked('Отчёт по СКЛАДУ', 'отчет склад'), ['Отчёт', 'СКЛАД']);
    expect(marked('ПРИВЕТ, Привет, привет', 'пРиВеТ'), ['ПРИВЕТ', 'Привет', 'привет']);
    expect(marked('Crème Brûlée à la carte', 'creme brulee'), ['Crème', 'Brûlée']);
    expect(marked('ＦＵＬＬ　ｗｉｄｔｈ １２３', 'full width 123'), ['ＦＵＬＬ', 'ｗｉｄｔｈ', '１２３']);
    expect(marked('report 𝔘𝔫𝔦 𝟒𝟐 🄰', 'uni 42 a'), ['𝔘𝔫𝔦', '𝟒𝟐', '🄰']);
    expect(marked('Ørsted, Łódź, İstanbul, Ђorđe', 'orsted lodz istanbul orde'), [
      'Ørsted',
      'Łódź',
      'İstanbul',
      'orđe',
    ]);
    // A stress mark is left out when typing; a Japanese voiced mark makes another sound.
    expect(marked('замо\u0301к', 'замок'), ['замо\u0301к']);
    expect(marked('がっこう', 'か'), isEmpty);
    expect(marked('ὈΔΟΣ οδός', 'οδοσ'), ['ὈΔΟΣ', 'οδός']);
    // The query folds too.
    expect(marked('creme', 'CRÈME'), ['creme']);
  });

  test('a highlight is on the original characters when folding changes the length', () {
    // ß is two letters folded: either of them, and the whole word, mark ß itself.
    expect(marked('Die Straße', 'strasse'), ['Straße']);
    expect(marked('Die Straße', 'ss'), ['ß']);
    expect(marked('Die Straße', 'se'), ['ße']);
    // A ligature is one character: a part of it marks it whole.
    expect(marked('the ﬁle', 'file'), ['ﬁle']);
    expect(marked('the ﬁle', 'i'), ['ﬁ']);
    // A decomposed accent stays with its letter; what follows keeps its place.
    expect(marked('Cafe\u0301 ouvert', 'cafe'), ['Cafe\u0301']);
    expect(marked('Cafe\u0301 ouvert', 'ouvert'), ['ouvert']);
    // Soft hyphens and zero-width characters do not split a word.
    expect(marked('ware\u00adhouse\u200b stock', 'warehouse stock'), ['ware\u00adhouse', 'stock']);
    // Characters outside the BMP before a match.
    expect(marked('🙂🙂 done 𝄞 ok', 'done ok'), ['done', 'ok']);
    expect(marked('I ♥ 🙂!', '🙂'), ['🙂']);
  });

  test('й, ї and ў are letters of their own, written composed or not; ё is е', () {
    expect(marked('мой', 'мои'), isEmpty);
    expect(marked('мои', 'мой'), isEmpty);
    expect(marked('мои\u0306 дом', 'мой'), ['мои\u0306']);
    expect(marked('мой дом', 'мои\u0306'), ['мой']);
    expect(marked('Україна', 'украіна'), isEmpty);
    expect(marked('Украі\u0308на', 'україна'), ['Украі\u0308на']);
    expect(marked('ёлка', 'елка'), ['ёлка']);
    expect(marked('е\u0308лка', 'елка'), ['е\u0308лка']);
  });

  test('several words: all must be there; overlapping finds are one', () {
    expect(searchWords('  Order\tORDER  42 '), ['order', '42']);
    expect(searchWords('  \u00ad '), isEmpty);
    expect(findAll('order 42 shipped', searchWords('42 order')), [
      const TextRange(start: 0, end: 5),
      const TextRange(start: 6, end: 8),
    ]);
    expect(findAll('order shipped', searchWords('order 42')), isNull);
    expect(findAll('anything', const []), isNull);
    expect(marked('banana', 'ana nan'), ['anan']);
  });

  test('a snippet: around the first match, cut at words, one line, matches still in place', () {
    final text =
        'First paragraph of the answer with plenty of words before it.\n\n'
        'The warehouse stock for order 42 is\tlow, so the delivery moves to Friday. ${'x ' * 60}';
    final s = snippetOf(text, matchRanges(text, searchWords('order 42 friday')));
    expect(s.text, startsWith('…'));
    expect(s.text, endsWith('…'));
    expect(s.text, isNot(contains('\n')));
    expect(s.text, isNot(contains('  ')));
    expect(bracketed(s), contains('[order] [42]'));
    expect(bracketed(s), contains('[Friday]'));
    // Cut between words.
    expect(s.text, startsWith('…warehouse stock'));
    // A short text is whole, without '…'.
    expect(
      bracketed(snippetOf('Order 42 is here', matchRanges('Order 42 is here', ['42']))),
      'Order [42] is here',
    );
    // A cut never halves a character; reordering marks are not shown.
    final wide = '${'👩‍👩‍👧' * 30}needle\u202e${'é' * 200}';
    final w = snippetOf(wide, matchRanges(wide, ['needle']));
    expect(w.text, contains('needle'));
    expect(w.text, isNot(contains('\u202e')));
    expect(w.ranges.single.textInside(w.text), 'needle');
    for (final unit in [w.text.codeUnitAt(1), w.text.codeUnitAt(w.text.length - 2)]) {
      expect(unit >= 0xdc00 && unit < 0xe000, isFalse, reason: 'not a lone second half');
    }
    expect(w.text, startsWith('…👩‍👩‍👧'));
  });

  test('what a person reads of a chat: their words and the drawn answers, nothing hidden', () {
    final texts = visibleMessageTexts([
      user('1', 'Where is **my** order?'),
      answer(
        '2',
        '# Status\n\nIt is *on the way* - [track](https://example.com/secret-path).',
        more: {
          'reasoning': 'hidden thought zebra',
          'steps': [
            {
              'tool': 'lookup',
              'input': {'apiKey': 'sk-zebra'},
            },
          ],
          'notes': [
            {'id': 'n1', 'text': 'and the invoice please', 'at': 1},
          ],
        },
      ),
      answer('3', 'Request failed: zebra', more: {'error': true}),
      {'id': '4', 'role': 'system', 'content': 'zebra'},
    ]);
    expect([for (final t in texts) t.messageId], ['1', '2', '2']);
    final all = texts.map((t) => t.text).join('\n');
    expect(all, contains('on the way'));
    expect(all, contains('and the invoice please'));
    expect(all, isNot(contains('*on the way*')), reason: 'Markdown as words');
    expect(all, isNot(contains('zebra')));
    expect(all, isNot(contains('secret-path')), reason: 'a link shows its words');
  });

  group('the chats', () {
    final chats = [
      chat('a', 'Warehouse stock', [
        user('1', 'count the boxes'),
        answer('2', 'There are 40.'),
      ], at: 3),
      chat('b', 'Order 42', [
        user('1', 'Where is it?'),
        answer('2', 'In the warehouse, stock is low.'),
        answer('3', 'The warehouse says Friday. Stock arrives then.'),
      ], at: 2),
      chat('c', 'Holidays', [user('1', 'plan a trip'), answer('2', 'Where to?')], at: 1),
    ];

    test('titles first, then messages; a title hit is not listed twice', () async {
      final search = SavedChatSearch(chats: () => chats);
      final events = await search('warehouse stock').toList();
      final last = events.last;
      expect(last.done, isTrue);
      expect([for (final h in last.inTitle) h.chatId], ['a']);
      expect(
        [for (final r in last.inTitle.single.titleMatches) r.textInside('Warehouse stock')],
        ['Warehouse', 'stock'],
      );
      expect([for (final h in last.inMessages) h.chatId], ['b']);
      final hit = last.inMessages.single;
      expect(hit.messageId, '2');
      expect(hit.matches, 4);
      expect(bracketed(hit.snippet!), 'In the [warehouse], [stock] is low.');
      expect(last.count, 2);
    });

    test('the words may be in different messages, and in the title', () async {
      final search = SavedChatSearch(chats: () => chats);
      var last = (await search('where friday').toList()).last;
      expect([for (final h in last.inMessages) h.chatId], ['b']);
      expect(last.inMessages.single.messageId, '1', reason: 'the first with the most of them');
      last = (await search('order friday').toList()).last;
      expect([for (final h in last.inMessages) h.chatId], ['b'], reason: 'order is in its title');
      expect(last.inMessages.single.messageId, '3');
      // Only the title's words, no message: a title hit needs them all.
      expect((await search('order holidays').toList()).last.count, 0);
    });

    test(
      'a listing of headers is read a chat at a time, and only those not found by title',
      () async {
        final read = <String>[];
        final search = SavedChatSearch(
          chats: () => [
            for (final c in chats)
              ChatRecord.header(
                id: c.id,
                title: c.title,
                createdAt: c.createdAt,
                updatedAt: c.updatedAt,
              ),
          ],
          read: (id) async {
            read.add(id);
            return chats.firstWhere((c) => c.id == id);
          },
        );
        var last = (await search('warehouse').toList()).last;
        expect([for (final h in last.inTitle) h.chatId], ['a']);
        expect(read, ['b', 'c']);
        expect(last.inTitle.single.messageCount, isNull);
        // Typing on: what was read is not read again.
        last = (await search('warehouse friday').toList()).last;
        expect([for (final h in last.inMessages) h.chatId], ['b']);
        expect(read, ['b', 'c', 'a']);
      },
    );

    test('a chat that cannot be read is said, the others are still searched', () async {
      final search = SavedChatSearch(
        chats: () => [
          const ChatRecord.header(id: 'broken', title: 'x', createdAt: 0, updatedAt: 9),
          chats[1],
        ],
        read: (id) async => throw StateError('corrupt'),
      );
      final results = <ChatSearchResults>[];
      final errors = <Object>[];
      final over = Completer<void>();
      search('friday').listen(results.add, onError: errors.add, onDone: over.complete);
      await over.future;
      expect(results.last.done, isTrue);
      expect([for (final h in results.last.inMessages) h.chatId], ['b']);
      expect(errors.single, isA<StateError>());
    });

    test('a list that could not be read is an error', () async {
      final search = SavedChatSearch(chats: () => const [], listError: () => 'no database');
      await expectLater(
        search('x'),
        emitsInOrder([isA<ChatSearchResults>(), emitsError('no database')]),
      );
    });

    test('a cancelled search reads no further', () async {
      final read = <String>[];
      final many = [
        for (var i = 0; i < 200; i++)
          ChatRecord.header(id: '$i', title: 'chat $i', createdAt: 0, updatedAt: i),
      ];
      final search = SavedChatSearch(
        chats: () => many,
        read: (id) async {
          await Future<void>.delayed(const Duration(milliseconds: 2));
          read.add(id);
          return chat(id, 'chat $id', [user('1', 'needle')]);
        },
      );
      final results = <ChatSearchResults>[];
      final sub = search('needle').listen(results.add);
      await Future<void>.delayed(const Duration(milliseconds: 260));
      expect(results, isNotEmpty, reason: 'results appear as they come');
      expect(results.last.done, isFalse);
      await sub.cancel();
      final at = read.length;
      expect(at, lessThan(200));
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(read.length, lessThanOrEqualTo(at + 1), reason: 'at most the read under way');
    });

    test('nothing is searched for nothing', () async {
      final search = SavedChatSearch(chats: () => chats, read: (_) => throw StateError('no'));
      final last = (await search('   ').toList()).last;
      expect((last.count, last.done), (0, true));
    });
  });

  group('the files', () {
    Future<VirtualFileSystem> workspace() async {
      final vfs = VirtualFileSystem();
      await vfs.write('/reports/stock.md', '# Stock\n\nThe **warehouse** has 40 boxes.');
      await vfs.write('/reports/plan.txt', 'Warehouse moves in May.');
      await vfs.write('/warehouse/list.csv', 'item,count\nbox,40');
      await vfs.write('/img/warehouse.png', 'aGVsbG8=', encoding: 'base64');
      await vfs.write('/img/logo.svg', '<svg><text>boxes</text></svg>');
      await vfs.write('/bin/data.bin', 'warehouse boxes', mimeType: 'application/octet-stream');
      await vfs.write('/big.txt', '${'a' * 600}boxes');
      await vfs.write('/null.txt', 'boxes\u0000boxes');
      return vfs;
    }

    Future<WorkspaceFileSearch> searchOver(VirtualFileSystem vfs, List<String> read) async {
      final list = await vfs.list();
      return WorkspaceFileSearch(
        files: () => list,
        read: (p) {
          read.add(p);
          return vfs.read(p);
        },
        maxBytes: 500,
      );
    }

    test('by name, then in the text of text-like files only, up to a size', () async {
      final read = <String>[];
      final search = await searchOver(await workspace(), read);
      var last = (await search('warehouse').toList()).last;
      expect([for (final h in last.byName) h.path], ['/img/warehouse.png', '/warehouse/list.csv']);
      expect([for (final h in last.inText) h.path], ['/reports/plan.txt', '/reports/stock.md']);
      // Pictures, unknown binaries and large files are never read (an SVG is text).
      expect(read, contains('/img/logo.svg'));
      expect(read, isNot(contains('/img/warehouse.png')));
      expect(read, isNot(contains('/bin/data.bin')));
      expect(read, isNot(contains('/big.txt')));
      read.clear();
      last = (await search('boxes').toList()).last;
      expect([for (final h in last.inText) h.path], ['/img/logo.svg', '/reports/stock.md']);
      expect(last.inText.last.folder, 'reports');
      expect(last.inText.last.name, 'stock.md');
      expect(bracketed(last.inText.last.snippet!), contains('40 [boxes].'));
    });

    test('a word in the path and a word in the text is a find in the text', () async {
      final search = await searchOver(await workspace(), []);
      final last = (await search('reports boxes').toList()).last;
      expect(last.byName, isEmpty);
      expect([for (final h in last.inText) h.path], ['/reports/stock.md']);
      expect(last.inText.single.matches, 1);
    });
  });

  test('the fold table is up to date (tool/gen_search_fold.mjs --check)', () {
    final r = Process.runSync('node', ['tool/gen_search_fold.mjs', '--check']);
    expect(r.exitCode, 0, reason: '${r.stdout}${r.stderr}');
  });
}
