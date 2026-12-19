// The rules of saving a chat, held to the contract's own fixtures (written from the browser app's
// function, and a few where the contract differs on purpose).
import 'package:dudko_agent_store_sqlite/src/merge.dart';
import 'package:dudko_agent_store_sqlite/src/ops_chats.dart' show jsonEquals;
import 'package:test/test.dart';

import 'support/contract.dart';

ChatRecord _record(Map<String, Object?> j) => ChatRecord(
  id: j['id']! as String,
  title: j['title']! as String,
  createdAt: (j['createdAt']! as num).toInt(),
  contentAt: (j['contentAt']! as num).toInt(),
  usage: j['usage'],
  source: j['source'] as String?,
  messages: (j['messages']! as List<Object?>).toList(),
);

Map<String, Object?> _json(ChatRecord r) => {
  'id': r.id,
  'title': r.title,
  'createdAt': r.createdAt,
  'contentAt': r.contentAt,
  'usage': r.usage,
  'source': r.source,
  'messages': r.messages,
};

void main() {
  final merge = readContractJson('fixtures/merge/cases.json')! as Map<String, Object?>;

  group('mergeChat', () {
    final cases = (merge['merge']! as List<Object?>).cast<Map<String, Object?>>();
    test('the fixture is read whole', () => expect(cases.length, greaterThan(25)));

    for (final c in cases) {
      test('${c['name']}', () {
        final input = c['input']! as Map<String, Object?>;
        final stored = input['stored'] as Map<String, Object?>?;
        final base = input['base'] as Map<String, Object?>?;
        final out = mergeChat(
          view: _record(input['view']! as Map<String, Object?>),
          stored: stored == null
              ? null
              : StoredChat((stored['changeSeq']! as num).toInt(), _record(stored)),
          base: base == null
              ? null
              : MergeBase(
                  (base['contentAt']! as num).toInt(),
                  (base['changeSeq']! as num).toInt(),
                  [for (final k in base['known']! as List<Object?>) (k! as num).toInt()],
                ),
          texts: input['texts'] as Map<String, Object?>?,
        );
        final want = c['output']! as Map<String, Object?>;
        expect(out.merged, want['merged']);
        final got = _json(out.record);
        final rec = want['record']! as Map<String, Object?>;
        expect(jsonEquals(got, rec), isTrue, reason: 'got $got\nwant $rec');
      });
    }
  });

  group('chatTitle', () {
    final cases = (merge['titles']! as List<Object?>).cast<Map<String, Object?>>();
    test('the fixture is read whole', () => expect(cases.length, greaterThan(20)));

    for (final c in cases) {
      test('${c['name']}', () {
        final got = chatTitle(
          (c['messages']! as List<Object?>).toList(),
          c['texts'] as Map<String, Object?>?,
        );
        expect(got, c['title']);
      });
    }
  });

  group('placeOrds', () {
    final ord = readContractJson('fixtures/merge/ord.json')! as Map<String, Object?>;
    final cases = (ord['cases']! as List<Object?>).cast<Map<String, Object?>>();
    test('the fixture is read whole', () => expect(cases.length, greaterThan(15)));

    for (final c in cases) {
      test('${c['name']}', () {
        final have = [for (final h in c['have']! as List<Object?>) (h as num?)?.toDouble()];
        final out = placeOrds(have);
        expect(out.renumbered, c['renumbered']);
        expect(out.ords, [for (final o in c['ords']! as List<Object?>) (o! as num).toDouble()]);
      });
    }
  });
}
