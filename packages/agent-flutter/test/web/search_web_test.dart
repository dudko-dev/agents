// The search's matching compiled to JavaScript: folding (its tables, Unicode properties in a
// regular expression) and where a match is in the original text, as on a device.

@TestOn('browser')
library;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

List<String> marked(String text, String query) => [
  for (final r in matchRanges(text, searchWords(query))) text.substring(r.start, r.end),
];

void main() {
  test('case, accents, width, joined letters and astral characters in a browser', () {
    // й is a letter of its own: "иод" does not find "Йод".
    expect(marked('Отчёт по СКЛАДУ, Йод и ёлка', 'отчет склад иод елка'), [
      'Отчёт',
      'СКЛАД',
      'ёлка',
    ]);
    expect(marked('Die Straße ＦＵＬＬ ﬁle', 'strasse full file'), ['Straße', 'ＦＵＬＬ', 'ﬁle']);
    expect(marked('wa\u200Brehouse Crème', 'warehouse creme'), ['wa\u200Brehouse', 'Crème']);
    expect(marked('😀 report 𝔘𝔫𝔦', 'report uni'), ['report', '𝔘𝔫𝔦']);
    final found = findAll('и и\u0306 й', searchWords('й'));
    expect([for (final r in found!) 'и и\u0306 й'.substring(r.start, r.end)], ['и\u0306', 'й']);
  });
}
