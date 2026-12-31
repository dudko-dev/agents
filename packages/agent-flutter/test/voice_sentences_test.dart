// The stream cut into sentences: agent-web-ui's `tests/voice-sentences.test.ts`, case by case (its
// table of texts runs from `tool/gen_voice_fixtures.mjs`, in `voice_fixtures_test.dart`, too).
import 'dart:convert';
import 'dart:math' as math;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show speakableText;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

List<String> all(String text, [int? size, int maxChars = 300]) {
  final segmenter = SentenceSegmenter(maxChars: maxChars);
  final step = size ?? math.max(1, text.length);
  return [
    for (var i = 0; i < text.length; i += step)
      ...segmenter.push(text.substring(i, math.min(text.length, i + step))),
    ...segmenter.flush(),
  ];
}

const cases = <String, (String, List<String>)>{
  'plain': (
    'One is done. Two is next! Is it three?',
    ['One is done.', 'Two is next!', 'Is it three?'],
  ),
  'Russian': ('Отчёт готов. Отправить его? Да!', ['Отчёт готов.', 'Отправить его?', 'Да!']),
  'decimals': ('It is 3.14 now. Up 2.5%.', ['It is 3.14 now.', 'Up 2.5%.']),
  'titles': (
    'Ask Dr. Smith and Mrs. Jones. They know.',
    ['Ask Dr. Smith and Mrs. Jones.', 'They know.'],
  ),
  'dotted': (
    'Use a tool, e.g. Excel. The U.S. Senate.',
    ['Use a tool, e.g. Excel.', 'The U.S. Senate.'],
  ),
  'etc before a capital': ('Files, notes, etc. Then stop.', ['Files, notes, etc.', 'Then stop.']),
  'etc before more': ('Files, etc. and notes.', ['Files, etc. and notes.']),
  'No. and no': (
    'See No. 5 here. Is it? No. Then go.',
    ['See No. 5 here.', 'Is it?', 'No.', 'Then go.'],
  ),
  'initials': (
    'By J. R. Smith. And А. С. Пушкин. Да.',
    ['By J. R. Smith.', 'And А. С. Пушкин.', 'Да.'],
  ),
  'Russian short forms': (
    'Это г. Москва, ул. Мира, д. 5, т.е. центр. Да.',
    ['Это г. Москва, ул. Мира, д. 5, т.е. центр.', 'Да.'],
  ),
  'a year': ('Это было в 2024 г. Потом стало лучше.', ['Это было в 2024 г.', 'Потом стало лучше.']),
  'и т. д.': (
    'Файлы и т. д. Потом всё. Чаты и т.д. Конец.',
    ['Файлы и т. д.', 'Потом всё.', 'Чаты и т.д.', 'Конец.'],
  ),
  'a number with its figure': (
    'На рис. 2 видно. Рост 5 см. Дальше.',
    ['На рис. 2 видно.', 'Рост 5 см.', 'Дальше.'],
  ),
  'ellipsis within': ('Ну... не знаю. Wait… What?', ['Ну... не знаю.', 'Wait…', 'What?']),
  'quotes': (
    '"Stop." He left. «Да!» — сказал он. Всё.',
    ['"Stop."', 'He left.', '«Да!» — сказал он.', 'Всё.'],
  ),
  'a run of stops': ('Really?! Yes.', ['Really?!', 'Yes.']),
  'Chinese': ('你好。报告好了！要发送吗？好', ['你好。', '报告好了！', '要发送吗？', '好']),
  'Japanese quotes': ('「はい。」と言った。次。', ['「はい。」', 'と言った。', '次。']),
  'lines': (
    '# Title\n1. First item\n2. Second. Item\n\nEnd',
    ['# Title', '1. First item', '2. Second.', 'Item', 'End'],
  ),
  'bold': ('**Done.** Next.', ['**Done.**', 'Next.']),
};

/// The growth, not the milliseconds: four times the text takes about four times as long, sixteen
/// when every chunk looks at all of it again. The best of a few rounds counts; under 200 ms passes
/// outright.
void linear(String unit, {String before = ''}) {
  int time(int length) {
    final text = before + unit * (length ~/ unit.length);
    final watch = Stopwatch()..start();
    expect(all(text, 3).join().trimRight() == text.trimRight(), isTrue);
    return watch.elapsedMicroseconds;
  }

  var ratio = double.infinity;
  for (var round = 0; round < 4 && ratio >= 10; round++) {
    final quarter = time(100000);
    final whole = time(400000);
    ratio = whole < 200000 ? 0 : math.min(ratio, whole / quarter);
  }
  expect(ratio, lessThan(10), reason: jsonEncode(unit));
}

void main() {
  for (final MapEntry(key: name, value: (text, expected)) in cases.entries) {
    test('sentences: $name', () {
      expect(all(text).map((s) => s.trim()), expected);
      // However the stream is cut, the same pieces; joined, they are the text.
      for (final size in [1, 2, 3, 7]) {
        expect(all(text, size), all(text), reason: 'size $size');
      }
      expect(all(text).join(), text);
    });
  }

  test('the first sentence comes before the second is finished', () {
    final segmenter = SentenceSegmenter();
    expect(segmenter.push('The report is ready.'), isEmpty);
    expect(segmenter.push(' S'), ['The report is ready.']);
    expect(segmenter.push('hall I'), isEmpty);
    expect(segmenter.flush(), [' Shall I']);
    // And it starts anew.
    expect(segmenter.push('Yes. No'), ['Yes.']);
  });

  test('a code block is one piece, whatever is in it, and nothing of it is read out', () {
    const text = 'Run this:\n```js\na. B\n\nconst x = 1. Then\n```\nThat is all.';
    for (final size in [1, 5, text.length]) {
      final pieces = all(text, size);
      expect(pieces, ['Run this:\n', '```js\na. B\n\nconst x = 1. Then\n```\n', 'That is all.']);
      expect(speakableText(pieces[1]), '');
    }
    expect(all('```\nnever closed. Yes'), ['```\nnever closed. Yes']);
  });

  test('a text without stops is cut after a clause or a word, never lost', () {
    const text = 'one two three four, five six seven eight nine ten eleven twelve';
    final pieces = all(text, 1, 30);
    expect(pieces.first, 'one two three four,');
    expect(pieces.every((p) => p.trim().length <= 30), isTrue);
    expect(pieces.join(), text);
    expect(all('x' * 95, 4, 30).map((p) => p.length), [30, 30, 30, 5]);
    expect(all('😀' * 40, 1, 21).any((p) => p.startsWith(RegExp(r'[\uDC00-\uDFFF]'))), isFalse);
  });

  test('blanks alone are no sentence', () {
    expect(all(' \n\n  \n'), isEmpty);
    expect(all('\n\nHi.'), ['\n\nHi.']);
  });

  test('time: a code block that never ends is not looked at again with every chunk', () {
    for (final unit in ['const x = "a. B"; ', 'const x = "a. B";\n']) {
      linear(unit, before: '```js\n');
    }
  });

  test('time: it grows with the length of the text, however it is built', () {
    ['. ', '\n', 'a.b.', '"', '` ', 'Да. ', '...', '```\n', ' ', ' \n', '\t'].forEach(linear);
  });

  test('blanks before, between and after pieces are kept, however the text arrives', () {
    const text = '\n\n  \nOne.   \n\n\n Two!\n\n\n```\n\n a\n\n```\n\n\n  Three';
    for (final size in [1, 2, 3, 7]) {
      expect(all(text, size), all(text), reason: 'by $size');
    }
    expect(all(text).join(), text);
  });
}
