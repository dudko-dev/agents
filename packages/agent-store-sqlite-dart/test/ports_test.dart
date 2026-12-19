import 'package:dudko_agent_store_sqlite/ports.dart';
import 'package:test/test.dart';

import 'support/contract.dart';

void main() {
  group('legacyId', () {
    final cases =
        ((readContractJson('fixtures/legacy/ids.json')! as Map)['cases']! as List<Object?>)
            .cast<Map<String, Object?>>();

    test('the fixture is read whole', () => expect(cases.length, greaterThan(15)));

    for (final c in cases) {
      test(c['note']! as String, () {
        final key = c['keyParts'] != null ? fromParts(c['keyParts']) : c['key']! as String;
        final id = c['idParts'] != null ? fromParts(c['idParts']) : c['id']! as String;
        expect(legacyId(key), id);
      });
    }

    test('two different keys never share an id', () {
      expect(legacyId('a%0Ab'), isNot(legacyId('a\nb')));
      expect(legacyId('%'), isNot(legacyId('')));
    });
  });

  group('compareCodePoints', () {
    test('a character above U+FFFF sorts above U+E000..U+FFFF, as its UTF-8 bytes do', () {
      const astral = '\u{1F600}';
      const high = '\uFFFD';
      expect(astral.compareTo(high), lessThan(0), reason: 'UTF-16 order is the wrong one');
      expect(compareCodePoints(astral, high), greaterThan(0));
      expect(compareCodePoints(high, astral), lessThan(0));
    });

    test('equal strings, prefixes and plain order', () {
      expect(compareCodePoints('a', 'a'), 0);
      expect(compareCodePoints('a', 'ab'), lessThan(0));
      expect(compareCodePoints('b', 'a'), greaterThan(0));
    });
  });

  group('refId', () {
    test('the parts are percent-encoded and joined by a slash', () {
      expect(refId(['a b', 'c/d']), 'a%20b/c%2Fd');
      expect(refId(['ns', 'dir/file.txt']), 'ns/dir%2Ffile.txt');
    });

    test('a character is encoded by its UTF-8 bytes, upper-case hex', () {
      expect(refId(['\u00e9', '\u{1F600}']), '%C3%A9/%F0%9F%98%80');
      expect(refId(['A-z_0.~']), 'A-z_0.~');
    });

    test('two holders that differ only by where the slash is never share a ref', () {
      expect(refId(['a/b', 'c']), isNot(refId(['a', 'b/c'])));
    });
  });
}
