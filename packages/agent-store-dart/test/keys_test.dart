// The key rule of every keyed record - a chat, a session, a run, a lesson, a file: its id is
// `legacyId` of the key, and the key itself is kept when the id is not it. A host and the migration
// of an older store both go through `keyOf`, so they cannot disagree on the id of a key.
import 'package:dudko_agent_store/ports.dart';
import 'package:test/test.dart';

import 'support/contract.dart';

void main() {
  final cases = ((readContractJson('fixtures/legacy/ids.json')! as Map)['cases']! as List<Object?>)
      .cast<Map<String, Object?>>();

  group('keyOf', () {
    test('the fixture is read whole', () => expect(cases.length, greaterThan(15)));

    for (final c in cases) {
      test('${c['note']}', () {
        final key = c['keyParts'] != null ? fromParts(c['keyParts']) : c['key']! as String;
        final id = c['idParts'] != null ? fromParts(c['idParts']) : c['id']! as String;
        final k = keyOf(key);
        expect(k.id, id);
        // The original is kept exactly when the id is not it.
        expect(k.legacyKey, id == key ? isNull : key);
        // And the backend's own check holds: the id IS the encoding of the key it names.
        expect(legacyId(k.legacyKey ?? k.id), k.id);
        // Read back, the record is under the key it was written for.
        expect(keyBack(k.id, k.legacyKey), key);
      });
    }

    test('a percent sign is always encoded: a path with one is not its own id', () {
      final k = keyOf('/50%.txt');
      expect(k.id, '/50%25.txt');
      expect(k.legacyKey, '/50%.txt');
    });

    test('a key that is its own id carries no legacy key', () {
      expect(keyOf('chat-1700000000000').legacyKey, isNull);
      expect(keyOf('dir/sub/file.txt'), (id: 'dir/sub/file.txt', legacyKey: null));
    });
  });

  group('legacyPrefix', () {
    test('the id of every key that starts with a prefix starts with the prefix\'s', () {
      var checked = 0;
      for (final c in cases) {
        final key = c['keyParts'] != null ? fromParts(c['keyParts']) : c['key']! as String;
        // A cut id (a key too long once encoded: `%~` and a hash) keeps only what its cut kept.
        if (legacyId(key).contains('%~')) continue;
        final runes = key.runes.toList();
        for (final n in {1, runes.length ~/ 2, runes.length}) {
          if (n == 0) continue;
          final prefix = String.fromCharCodes(runes.take(n));
          expect(legacyId(key), startsWith(legacyPrefix(prefix)), reason: 'key ${c['note']}, $n');
          checked++;
        }
      }
      expect(checked, greaterThan(20));
    });

    test('the empty prefix is no prefix (the empty KEY is `%`, a prefix is not a key)', () {
      expect(legacyPrefix(''), '');
      expect(legacyId(''), '%');
    });

    test('a percent sign and a control character are encoded as in an id', () {
      expect(legacyPrefix('dir/50%'), 'dir/50%25');
      expect(legacyPrefix('a\n'), 'a%0A');
      expect(legacyPrefix('plain'), 'plain');
    });
  });

  group('keyBack', () {
    test('the key a record was written for: its legacy key, else its id', () {
      expect(keyBack('50%25', '50%'), '50%');
      expect(keyBack('plain', null), 'plain');
    });

    test('a legacy key that is not text is no key', () {
      expect(keyBack('plain', 7), 'plain');
    });
  });
}
