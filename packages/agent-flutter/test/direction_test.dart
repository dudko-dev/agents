// A message reads in the direction of its own first strong character, whatever the chat's is;
// its code reads left to right.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/widgets/direction.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  test('the first letter decides', () {
    expect(directionOf('مرحبا, world'), TextDirection.rtl);
    expect(directionOf('12) שלום.'), TextDirection.rtl);
    expect(directionOf('Hello مرحبا'), TextDirection.ltr);
    expect(directionOf('Привет'), TextDirection.ltr);
    expect(directionOf('\u200F2026'), TextDirection.rtl);
    expect(directionOf('```\nls\n```\nمرحبا'), TextDirection.rtl);
    expect(directionOf('42 %'), isNull);
    expect(directionOf(''), isNull);
  });

  testWidgets('an answer is laid out in its own direction', (tester) async {
    Future<void> show(String text) =>
        tester.pumpWidget(MaterialApp(home: Scaffold(body: AgentMarkdown(text))));
    TextDirection at(String words) =>
        Directionality.of(tester.element(find.textContaining(words, findRichText: true).first));

    await show('مرحبا\n\n```\nprint(1)\n```');
    expect(at('مرحبا'), TextDirection.rtl);
    expect(at('print'), TextDirection.ltr);
    await show('Hello');
    expect(at('Hello'), TextDirection.ltr);
  });
}
