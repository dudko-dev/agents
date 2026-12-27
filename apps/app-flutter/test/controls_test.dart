// The app's own controls as a screen reader meets them. Each excludes what is drawn under it, so
// its own node carries the tap: without it an activation (a screen reader's, a click on the web's
// `flt-semantics`) does nothing.

import 'package:dudko_agent_app/app/controls.dart';
import 'package:dudko_agent_app/app/look.dart';
import 'package:dudko_agent_app/settings/look.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show AgentChatTheme;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

/// [control] under a line of text in one row of a screen: a node of its own is the control's
/// size, one merged into what is around it is not (a click on its centre would miss).
Future<void> pumpControl(WidgetTester tester, Widget control) => tester.pumpWidget(
  MaterialApp(
    home: DemoLookScope(
      look: appLookOf(Appearance.standard, AgentChatTheme.resolve()),
      child: Scaffold(
        body: Center(
          child: SizedBox(
            width: 320,
            child: Semantics(
              container: true,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [const Text('Beside'), control],
              ),
            ),
          ),
        ),
      ),
    ),
  ),
);

/// Activates the control named [label] as a screen reader does.
void press(WidgetTester tester, String label, Finder control) {
  final node = tester.getSemantics(control);
  expect(node, isSemantics(label: label, hasTapAction: true));
  expect(node.rect.size, tester.getSize(control), reason: 'a node of its own');
  tester.semantics.tap(find.semantics.byLabel(label));
}

void main() {
  testWidgets('a button is pressed by a screen reader', (tester) async {
    final semantics = tester.ensureSemantics();
    var pressed = 0;
    await pumpControl(tester, AppButton(label: 'Connect', onPressed: () => pressed++));
    press(tester, 'Connect', find.byType(AppButton));
    expect(pressed, 1);

    await pumpControl(tester, const AppButton(label: 'Connect', onPressed: null));
    expect(
      tester.getSemantics(find.byType(AppButton)),
      isSemantics(
        label: 'Connect',
        isButton: true,
        hasEnabledState: true,
        isEnabled: false,
        hasTapAction: false,
      ),
    );
    semantics.dispose();
  });

  testWidgets('a pill tab is picked by a screen reader', (tester) async {
    final semantics = tester.ensureSemantics();
    final picked = <String>[];
    await pumpControl(
      tester,
      PillTabs(
        tabs: const [(id: 'providers', label: 'Providers'), (id: 'voice', label: 'Voice')],
        selected: 'providers',
        onSelect: picked.add,
      ),
    );
    press(tester, 'Voice', find.byKey(const ValueKey('tab-voice')));
    press(tester, 'Providers', find.byKey(const ValueKey('tab-providers')));
    expect(picked, ['voice', 'providers']);
    semantics.dispose();
  });

  testWidgets('an icon button is pressed by a screen reader', (tester) async {
    final semantics = tester.ensureSemantics();
    var pressed = 0;
    await pumpControl(
      tester,
      AppIconButton(icon: AppIcons.back, label: 'Back', onPressed: () => pressed++),
    );
    press(tester, 'Back', find.byType(AppIconButton));
    expect(pressed, 1);
    semantics.dispose();
  });

  testWidgets('a look\'s card is chosen by a screen reader', (tester) async {
    final semantics = tester.ensureSemantics();
    var chosen = 0;
    const colour = Color(0xff000000);
    await pumpControl(
      tester,
      LookCard(
        name: 'Paper',
        selected: false,
        onSelect: () => chosen++,
        chip: (bg: colour, bar: colour, text: colour, accent: colour, bubble: colour),
      ),
    );
    press(tester, 'Paper', find.byType(LookCard));
    expect(chosen, 1);
    semantics.dispose();
  });
}
