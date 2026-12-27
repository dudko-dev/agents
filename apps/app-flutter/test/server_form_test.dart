// The form of the person's own server, used as a person fills it: header rows added, typed, shown,
// hidden and removed.

import 'package:dudko_agent_app/app/key_form.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import 'demo_app_test.dart' show harness, pumpApp, tap, type;

void main() {
  for (final size in const [Size(390, 844), Size(1200, 900)]) {
    testWidgets('header rows are typed, shown, hidden and removed: $size', (tester) async {
      final semantics = tester.ensureSemantics();
      final h = await harness(tester, googleKey: false);
      await pumpApp(tester, h, size: size);
      await tap(tester, find.byKey(const ValueKey('provider-add-server')));
      await type(tester, 'server-url', 'https://gateway.test/compat');
      await type(tester, 'server-key', 'FAKE-key');
      Future<void> reveal(String field) => tap(
        tester,
        find.descendant(of: find.byKey(ValueKey(field)), matching: find.byType(RevealButton)),
      );
      await tap(tester, find.byKey(const ValueKey('server-header-add')));
      await tap(tester, find.byKey(const ValueKey('server-header-add')));
      for (final at in [0, 1]) {
        await type(tester, 'server-header-name-$at', 'X-Name-$at');
        await type(tester, 'server-header-value-$at', 'FAKE-value-$at');
        await reveal('server-header-value-$at');
      }
      for (final field in ['server-key', 'server-header-value-0', 'server-header-value-1']) {
        await reveal(field);
        await reveal(field);
      }
      await tap(tester, find.byKey(const ValueKey('server-header-add')));
      await tap(tester, find.byKey(const ValueKey('server-header-remove-0')));
      expect(find.byKey(const ValueKey('server-header-name-1')), findsOneWidget);
      expect(find.byKey(const ValueKey('server-header-name-2')), findsNothing);
      expect(tester.takeException(), isNull);
      semantics.dispose();
    });
  }
}
