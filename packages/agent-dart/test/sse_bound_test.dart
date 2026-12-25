// The bound on what a provider's stream can make this process hold.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/src/providers/http_util.dart';
import 'package:test/test.dart';

/// [text] [count] times, saying how many were asked for.
Stream<List<int>> repeated(String text, int count, void Function() pulled) async* {
  final chunk = utf8.encode(text);
  for (var i = 0; i < count; i += 1) {
    pulled();
    yield chunk;
  }
}

final refused = throwsA(
  isA<ApiCallError>()
      .having((e) => e.message, 'message', contains('larger than 10000 bytes'))
      .having((e) => e.isRetryable, 'isRetryable', isFalse),
);

void main() {
  test('guard: a line that never ends is refused, not buffered', () async {
    var chunks = 0;
    final source = repeated('a' * 1000, 1000, () => chunks += 1);
    await expectLater(readSse(source, maxEventBytes: 10000).toList(), refused);
    expect(chunks, lessThan(20));
  });

  test('guard: an event that never ends is refused, not buffered', () async {
    var chunks = 0;
    final source = repeated('data: ${'a' * 993}\n', 1000, () => chunks += 1);
    await expectLater(readSse(source, maxEventBytes: 10000).toList(), refused);
    expect(chunks, lessThan(20));
  });

  test('the bound is per event: a long stream of them passes whole', () async {
    final source = repeated('event: e\r\ndata: ${'a' * 993}\r\n\r\n', 100, () {});
    final events = await readSse(source, maxEventBytes: 10000).toList();
    expect(events, hasLength(100));
    expect(events.last.data, 'a' * 993);
  });

  test('an event with a whole picture in it passes under the default bound', () async {
    final picture = 'A' * (24 << 20);
    final events = await readSse(Stream.value(utf8.encode('data: $picture\n\n'))).toList();
    expect(events.single.data.length, picture.length);
  });
}
