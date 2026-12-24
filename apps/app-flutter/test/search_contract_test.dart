// The contract's search fixtures (packages/agent-protocol/storage/fixtures/search, written from the
// app's own `knowledge` code): text to words, a file or a chat to pieces, and documents and a query
// to the order of the results. The order is checked on an index that was KEPT and read back from
// the store (a second launch, which reads no source), so what the store keeps is what ranks.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;
import 'package:dudko_agent_app/search/chunk.dart';
import 'package:dudko_agent_app/search/embed.dart';
import 'package:dudko_agent_app/search/index.dart';
import 'package:dudko_agent_app/search/index_store.dart';
import 'package:dudko_agent_app/search/limits.dart';
import 'package:dudko_agent_app/search/tokenize.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/sqlite_backend.dart';

typedef Json = Map<String, Object?>;

Json _fixture(String name) =>
    jsonDecode(
          File('../../packages/agent-protocol/storage/fixtures/search/$name').readAsStringSync(),
        )
        as Json;

List<Json> _list(Object? v) => (v! as List).cast<Json>();

List<ChatMessageText> _messages(Object? v) => [
  for (final m in _list(v))
    (index: m['index']! as int, role: m['role']! as String, text: m['text']! as String),
];

/// The documents of a case as the index reads them.
class _Docs {
  _Docs(List<Json> docs) {
    for (final d in docs) {
      final updatedAt = d['updatedAt']! as int;
      if (d['kind'] == 'file') {
        files[d['path']! as String] = (text: d['text']! as String, updatedAt: updatedAt);
        continue;
      }
      // A message's place is its index: what a gap holds is not searched.
      final messages = <Map<String, Object?>>[];
      for (final m in _messages(d['messages'])) {
        while (messages.length < m.index) {
          messages.add({'role': 'system', 'content': ''});
        }
        messages.add({'role': m.role, 'content': m.text});
      }
      final id = d['chatId']! as String;
      chats[id] = (id: id, title: d['title']! as String, updatedAt: updatedAt, messages: messages);
    }
  }
  final files = <String, ({String text, int updatedAt})>{};
  final chats = <String, SearchChatRecord>{};
  var reads = 0;

  SearchSources get sources => SearchSources(
    listFiles: () async => [
      for (final e in files.entries)
        (
          path: e.key,
          size: utf8.encode(e.value.text).length,
          updatedAt: e.value.updatedAt,
          sig: '1',
        ),
    ],
    readFile: (path) async {
      reads++;
      final f = files[path]!;
      return (
        size: utf8.encode(f.text).length,
        updatedAt: f.updatedAt,
        content: f.text,
        encoding: 'utf8',
      );
    },
    listChats: () async => [
      for (final c in chats.values) (id: c.id, title: c.title, updatedAt: c.updatedAt, sig: '1'),
    ],
    chat: (id) async {
      reads++;
      return chats[id];
    },
  );
}

/// The vectors of a case: a text's by its piece, a query's as the request gives it.
class _Vectors implements LocalEmbedder {
  _Vectors(this.key, this.byText);
  @override
  final String key;
  @override
  int get maxPerCall => 32;
  final Map<String, List<num>> byText;
  List<num> query = const [];

  @override
  Future<({List<List<num>> vectors, int? tokens})> embed(
    List<String> texts,
    String purpose,
    AbortSignal signal,
  ) async =>
      (vectors: [for (final t in texts) purpose == 'query' ? query : byText[t]!], tokens: null);
}

/// Each piece's text by its id (`<document key>#<its number>`).
Map<String, String> _pieces(List<Json> docs) {
  final out = <String, String>{};
  for (final d in docs) {
    final chunks = d['kind'] == 'file'
        ? chunkFile(d['text']! as String, d['format']! as String)
        : chunkChat(_messages(d['messages']));
    for (var n = 0; n < chunks.length; n++) {
      out['${d['key']}#$n'] = chunks[n].text;
    }
  }
  return out;
}

Future<void> _done(LocalSearchIndex index) async {
  for (var i = 0; i < 400; i++) {
    if (index.progress.value.state == 'done') return;
    await Future<void>.delayed(const Duration(milliseconds: 1));
  }
  fail('never done: ${index.progress.value.state}');
}

void main() {
  final words = _fixture('words.json');
  final chunks = _fixture('chunks.json');
  final search = _fixture('search.json');

  test('the rules are the app\'s', () {
    final rules = search['rules']! as Json;
    expect(rules['tokenizer'], indexTokenizer);
    expect((rules['query']! as Json)['maxChars'], SearchLimits.maxQueryChars);
    expect((rules['query']! as Json)['maxTerms'], SearchLimits.maxQueryTerms);
    expect((rules['hits']! as Json)['max'], SearchLimits.maxHits);
    expect((rules['hits']! as Json)['perSource'], SearchLimits.hitsPerSource);
  });

  test('text to words', () {
    for (final c in _list(words['words'])) {
      final text = c['text']! as String;
      expect(foldText(text), c['folded'], reason: text);
      expect(tokenize(text), c['tokens'], reason: text);
    }
    for (final c in _list(words['queries'])) {
      expect(
        queryTerms(LocalSearchIndex.cutQuery(c['query']! as String), SearchLimits.maxQueryTerms),
        c['terms'],
        reason: c['query']! as String,
      );
    }
    for (final c in _list(words['prefix'])) {
      expect(expandsAsPrefix(c['term']! as String), c['expands'], reason: c['term']! as String);
    }
  });

  test('a text or a chat to pieces', () {
    for (final c in _list(chunks['cases'])) {
      final got = c.containsKey('messages')
          ? chunkChat(_messages(c['messages']))
          : chunkFile(c['text']! as String, c['format']! as String);
      expect(
        [
          for (final g in got)
            {
              'from': g.from,
              'to': g.to,
              'heading': g.heading,
              'text': g.text,
              'message': ?g.message,
              'role': ?g.role,
            },
        ],
        c['chunks'],
        reason: c['name']! as String,
      );
    }
  });

  for (final c in _list(search['cases'])) {
    test('order of the results, from a kept index: ${c['name']}', () async {
      final backend = SqliteBackend.open();
      addTearDown(backend.dispose);
      final docs = _Docs(_list(c['docs']));
      await LocalSearchIndex(docs.sources, store: PortIndexStore(backend)).refresh();

      // The next launch: the index as the store kept it, no source read again.
      docs.reads = 0;
      final words = LocalSearchIndex(docs.sources, store: PortIndexStore(backend));
      await words.refresh();
      expect(docs.reads, 0);
      expect(words.status.files + words.status.chats, _list(c['docs']).length);

      // And one with the case's vectors.
      LocalSearchIndex? meaning;
      _Vectors? embedder;
      if (c['model'] case final String model) {
        final texts = _pieces(_list(c['docs']));
        embedder = _Vectors(model, {
          for (final MapEntry(key: id, value: v) in (c['vectors']! as Json).entries)
            texts[id]!: (v! as List).cast<num>(),
        });
        meaning = LocalSearchIndex(docs.sources, store: PortIndexStore(backend));
        await meaning.setSemantic(embedder);
        await _done(meaning);
      }

      for (final s in _list(c['searches'])) {
        final request = s['request']! as Json;
        final semantic = request['semantic'] as Json?;
        // Another model's vector is not looked at: the search is by words.
        final byMeaning = semantic != null && semantic['model'] == c['model'];
        if (byMeaning) embedder!.query = (semantic['vector']! as List).cast<num>();
        final index = byMeaning ? meaning! : words;
        // An empty query has nothing to embed; one with no words ranks the same, by meaning alone.
        final given = request['query']! as String;
        final query = given.isEmpty && byMeaning ? '?' : given;
        final limit = request['limit']! as int;
        final exclude = {...?(request['exclude'] as List?)?.cast<String>()};
        final expected = _list(s['hits']);
        final reason = '${s['name']} ${jsonEncode(request)}';
        final List<(Json, double)> got;
        if (request['kind'] == 'file') {
          final hits = await index.searchFiles(
            query,
            limit: limit,
            paths: (request['paths'] as List?)?.cast<String>(),
            exclude: exclude,
          );
          got = [
            for (final h in hits)
              ({'path': h.path, 'from': h.from, 'to': h.to, 'match': h.match}, h.score),
          ];
        } else {
          final hits = await index.searchChats(query, limit: limit, exclude: exclude);
          got = [
            for (final h in hits)
              ({'chat': h.chatId, 'message': h.message, 'role': h.role, 'match': h.match}, h.score),
          ];
        }
        expect(
          [for (final g in got) g.$1],
          [
            for (final e in expected)
              if (request['kind'] == 'file')
                {
                  'path': (e['chunk']! as String).substring(5).split('#').first,
                  'from': e['from'],
                  'to': e['to'],
                  'match': e['match'],
                }
              else
                {
                  'chat': (e['chunk']! as String).substring(5).split('#').first,
                  'message': e['message'],
                  'role': e['role'],
                  'match': e['match'],
                },
          ],
          reason: reason,
        );
        // The app's hits carry two places of a score, the fixtures' words too.
        for (var i = 0; i < got.length; i++) {
          expect(got[i].$2, closeTo(expected[i]['score']! as num, 0.011), reason: reason);
        }
      }
    });
  }
}
