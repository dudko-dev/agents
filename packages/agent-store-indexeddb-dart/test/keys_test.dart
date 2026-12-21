// The remap of strings in keys keeps the order the contract wants: code points.
import 'dart:math';

import 'package:dudko_agent_store_indexeddb/ports.dart';
import 'package:dudko_agent_store_indexeddb/src/order.dart';
import 'package:test/test.dart';

void main() {
  test('the remap is a bijection that keeps code-point order', () {
    final r = Random(42);
    // Characters from every region where UTF-16 and code-point order part: below D800, E000..FFFF,
    // and the astral planes.
    const pools = [
      [0x20, 0x7e],
      [0xd000, 0xd7ff],
      [0xe000, 0xe0ff],
      [0xff00, 0xffff],
      [0x10000, 0x100ff],
      [0x1f600, 0x1f64f],
      [0x10ff00, 0x10ffff],
    ];
    String random() {
      final n = r.nextInt(4);
      return String.fromCharCodes([
        for (var i = 0; i < n; i++)
          () {
            final p = pools[r.nextInt(pools.length)];
            return p[0] + r.nextInt(p[1] - p[0] + 1);
          }(),
      ]);
    }

    final seen = <String, String>{};
    for (var i = 0; i < 20000; i++) {
      final a = random();
      final b = random();
      expect(
        keepsOrder(a, b),
        isTrue,
        reason: 'ck(${a.runes.toList()}) vs ck(${b.runes.toList()}) must order as the code points',
      );
      // One string, one key; and no two strings share one.
      final k = ck(a);
      expect(seen.putIfAbsent(k, () => a), a);
    }
  });

  test('an ordinary id is its own key', () {
    expect(ck('chat-1'), 'chat-1');
    expect(identical(ck('chat-1'), 'chat-1'), isTrue);
  });

  test('the first astral character is above the last of the basic plane in the key', () {
    expect(compareCodePoints('\u{FFFF}', '\u{10000}'), lessThan(0));
    expect(ck('\u{FFFF}').compareTo(ck('\u{10000}')), lessThan(0));
    // The plain UTF-16 order is the other way: the reason for the remap.
    expect('\u{FFFF}'.compareTo('\u{10000}'), greaterThan(0));
  });

  test('the end of a prefix is above everything that starts with it', () {
    expect(prefixUpperBound('ab'), 'ac');
    expect(prefixUpperBound('a\u{FFFF}'), 'a\u{10000}');
    expect(prefixUpperBound('a\u{D7FF}'), 'a\u{E000}');
    expect(prefixUpperBound('a\u{10FFFF}'), 'b');
    expect(prefixUpperBound('\u{10FFFF}'), isNull);
    expect(prefixUpperBound(''), isNull);
  });
}
