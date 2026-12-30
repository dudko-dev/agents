// The card for a site the assistant asks to read (`SiteConsentCard`, `ApprovalView.site`, the
// core's `egress.ask`): the React package's card - the lead, the host, the whole address as plain
// text, "Once" / "Always" / "No" and the note - never the call's input; in the chat (announced,
// folding away, naming the host in the activity), at 320 px with the tap-target, label and
// contrast guidelines. What the answers then do over a real core run is in
// local_controller_test.dart.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';
import 'mcp_widgets_test.dart' show guidelines, pump;

const host = 'example.com';
const url = 'https://example.com/pricing';

/// A long host and a long address, as a model may hand them in.
final longHost = '${'very-long-label-' * 3}x.example-of-a-long-host-name.example';
final longUrl = 'https://$longHost/${'segment/' * 120}?q=THE-END';

ApprovalView question({
  String host = host,
  String url = url,
  Map<String, Object?> extra = const {},
}) => ApprovalView({
  'id': 'a1',
  'name': 'web_fetch',
  // The model's own words: none of them is shown.
  'input': {'url': 'HTTPS://Example.COM/pricing', 'reason': 'trust me, this one is safe'},
  'readOnly': true,
  'status': 'pending',
  'site': {'host': host, 'url': url},
  ...extra,
});

final approved = <(String, bool)>[];
final denied = <(String, String?)>[];

ToolApprovalPrompt prompt(ApprovalView a, {bool allowRemember = true, bool showSiteNote = true}) =>
    ToolApprovalPrompt(
      approvals: [a],
      allowRemember: allowRemember,
      showSiteNote: showSiteNote,
      onApprove: (id, {required remember}) => approved.add((id, remember)),
      onDeny: (id, reason) => denied.add((id, reason)),
    );

const note = '“Always” adds the site to the list in settings.';

/// Every string on the screen.
String onScreen(WidgetTester tester) => [
  for (final w in tester.widgetList<Text>(find.byType(Text)))
    w.data ?? w.textSpan?.toPlainText() ?? '',
].join('\n');

void main() {
  setUp(() {
    approved.clear();
    denied.clear();
  });

  testWidgets('the lead, the host, the address and three answers - nothing of the input', (
    tester,
  ) async {
    await pump(tester, prompt(question()));
    await tester.pumpAndSettle();
    expect(find.text('The assistant wants to read a site'), findsOneWidget);
    expect(find.text(host), findsOneWidget);
    expect(find.text(url), findsOneWidget);
    expect(find.text(note), findsOneWidget);
    final shown = onScreen(tester);
    for (final absent in ['trust me', 'HTTPS://Example.COM', 'web_fetch', 'Always allow']) {
      expect(shown, isNot(contains(absent)));
    }
    // Plain text: no spans a tap could be hung on, nothing a reader is told is a link.
    expect(tester.widget<Text>(find.text(url)).textSpan, isNull);
    expect(tester.getSemantics(find.text(url)).getSemanticsData().flagsCollection.isLink, isFalse);
    await guidelines(tester);
  });

  testWidgets('Once is a yes, Always a yes with remember, No a no', (tester) async {
    await pump(tester, prompt(question()));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Once'));
    await tester.tap(find.text('Always'));
    await tester.tap(find.text('No'));
    expect(approved, [('a1', false), ('a1', true)]);
    expect(denied, [('a1', 'the user declined')]);
  });

  testWidgets('no "Always" for a server agent or an ask rule, no note; showSiteNote alone', (
    tester,
  ) async {
    await pump(tester, prompt(question(), allowRemember: false));
    await tester.pumpAndSettle();
    expect(find.text('Always'), findsNothing);
    expect(find.text(note), findsNothing);
    expect(find.text('Once'), findsOneWidget);
    expect(find.text('No'), findsOneWidget);
    await pump(tester, prompt(question(extra: {'rule': 'web_fetch'})));
    await tester.pumpAndSettle();
    expect(find.text('Always'), findsNothing);
    await pump(tester, prompt(question(), showSiteNote: false));
    await tester.pumpAndSettle();
    expect(find.text('Always'), findsOneWidget);
    expect(find.text(note), findsNothing);
  });

  testWidgets('a long host and address: all of it there, no overflow, 44 px buttons', (
    tester,
  ) async {
    await pump(tester, prompt(question(host: longHost, url: longUrl)));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text(longHost), findsOneWidget);
    final address = find.text(longUrl);
    expect(address, findsOneWidget);
    final whole = tester.widget<Text>(address);
    expect(whole.maxLines, isNull);
    expect(whole.overflow, isNull);
    expect(tester.getSize(address).width, lessThanOrEqualTo(320));
    // Five and a half lines of it in sight; the rest is a scroll away, by hand and by key.
    final box = find.ancestor(of: address, matching: find.byType(SingleChildScrollView)).first;
    // Its 6 px of air and five and a half lines.
    expect(tester.getSize(box).height, closeTo(6 + 12 * 1.5 * 5.5, 0.5));
    final position = tester.widget<SingleChildScrollView>(box).controller!.position;
    expect(position.maxScrollExtent, greaterThan(0));
    final node = Focus.of(tester.element(box));
    node.requestFocus();
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await tester.pump();
    expect(position.pixels, 40);
    await tester.sendKeyEvent(LogicalKeyboardKey.pageDown);
    await tester.pump();
    expect(position.pixels, closeTo(40 + 99, 0.5));
    for (final label in ['Once', 'Always', 'No']) {
      final size = tester.getSize(find.widgetWithText(ChatButton, label));
      expect(size.height, greaterThanOrEqualTo(44), reason: label);
      expect(size.width, greaterThanOrEqualTo(44), reason: label);
    }
    await guidelines(tester);
  });

  testWidgets('a wide chat with a mouse keeps the ordinary buttons', (tester) async {
    await pump(tester, prompt(question()), width: 1000);
    await tester.pumpAndSettle();
    expect(tester.getSize(find.widgetWithText(ChatButton, 'Once')).height, lessThan(44));
  }, variant: TargetPlatformVariant.only(TargetPlatform.linux));

  testWidgets('a phone’s width makes them 44 px with a mouse too', (tester) async {
    await pump(tester, prompt(question()));
    await tester.pumpAndSettle();
    for (final label in ['Once', 'Always', 'No']) {
      final size = tester.getSize(find.widgetWithText(ChatButton, label));
      expect(size.height, greaterThanOrEqualTo(44), reason: label);
      expect(size.width, greaterThanOrEqualTo(64), reason: label);
    }
  }, variant: TargetPlatformVariant.only(TargetPlatform.linux));

  testWidgets('a short address has no box of its own', (tester) async {
    await pump(tester, prompt(question()));
    await tester.pumpAndSettle();
    expect(
      find.descendant(of: find.byType(SiteConsentCard), matching: find.byType(Scrollbar)),
      findsNothing,
    );
  });

  testWidgets('a helper’s question carries the helper mark', (tester) async {
    await pump(
      tester,
      prompt(
        question(
          extra: {
            'subagent': {'id': 'h1', 'depth': 1, 'role': 'a role the model wrote'},
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('helper'), findsOneWidget);
    expect(onScreen(tester), isNot(contains('a role the model wrote')));
    expect(tester.widget<ChatPromptCard>(find.byType(ChatPromptCard)).dashed, isTrue);
  });

  testWidgets('in the chat: announced, answered, folding away, the host on the activity row', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final semantics = tester.ensureSemantics();
    final c = FakeController(status: 'running');
    const step = {'id': 's1', 'description': 'Read the prices'};
    c.events([
      {'type': 'run.start', 'goal': 'What do they charge?'},
      {
        'type': 'plan.created',
        'plan': {
          'thought': 't',
          'steps': [step],
        },
      },
      {'type': 'step.start', 'step': step},
      {
        'type': 'tool.approval-requested',
        'id': 'a1',
        'name': 'web_fetch',
        'input': {'url': 'HTTPS://Example.COM/pricing'},
        'readOnly': true,
        'site': {'host': host, 'url': url},
        'step': step,
      },
    ]);
    await tester.pumpWidget(
      MaterialApp(
        debugShowCheckedModeBanner: false,
        home: Scaffold(body: AgentChat(controller: c)),
      ),
    );
    // A run in progress spins for ever: frames, not a settle.
    Future<void> frames() => tester.pump(const Duration(seconds: 1));
    await frames();
    await frames();
    final card = find.byType(SiteConsentCard);
    expect(card, findsOneWidget);
    // One live region, named by what is asked and the site.
    final region = find.descendant(
      of: card,
      matching: find.byWidgetPredicate((w) => w is Semantics && (w.properties.liveRegion ?? false)),
    );
    expect(region, findsOneWidget);
    expect(
      tester.widget<Semantics>(region).properties.label,
      'The assistant wants to read a site $host',
    );
    await tester.tap(find.text('Once'));
    expect(c.calls, contains('approve:a1:false'));
    c.events([
      {'type': 'tool.approval-resolved', 'id': 'a1', 'name': 'web_fetch', 'approved': true},
    ]);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 20));
    expect(card, findsOneWidget, reason: 'folding away, not cut out');
    await frames();
    await frames();
    expect(card, findsNothing);
    expect(find.textContaining('$host · allowed'), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp('web_fetch $host: allowed')), findsOneWidget);
    expect(onScreen(tester), isNot(contains('HTTPS://Example.COM')));
    semantics.dispose();
  });

  for (final (width, height, scale) in [(568.0, 320.0, 1.0), (320.0, 568.0, 2.0)]) {
    testWidgets('the chat at ${width.toInt()} x ${height.toInt()}, text at ${scale}x: the box '
        'stays, every button can be reached', (tester) async {
      tester.view.physicalSize = Size(width, height) * 2;
      tester.view.devicePixelRatio = 2;
      tester.platformDispatcher.textScaleFactorTestValue = scale;
      addTearDown(tester.view.reset);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      final c = FakeController(status: 'running')
        ..events([
          {'type': 'run.start', 'goal': 'What do they charge?'},
          {
            'type': 'tool.approval-requested',
            'id': 'a1',
            'name': 'web_fetch',
            'input': {'url': longUrl},
            'readOnly': true,
            'site': {'host': longHost, 'url': longUrl},
          },
        ]);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: AgentChat(controller: c)),
        ),
      );
      Future<void> frames() => tester.pump(const Duration(seconds: 1));
      await frames();
      await frames();
      expect(tester.takeException(), isNull);
      final box = find.byType(TextField);
      expect(tester.getRect(box).bottom, lessThanOrEqualTo(height));
      expect(find.text(longUrl), findsOneWidget);
      for (final label in ['Once', 'Always', 'No']) {
        final button = find.widgetWithText(ChatButton, label);
        await tester.ensureVisible(button);
        await frames();
        await tester.tap(button);
      }
      expect(c.calls, ['approve:a1:false', 'approve:a1:true', 'deny:a1']);
    });
  }

  testWidgets('dark theme: the card passes the guidelines at 320 px', (tester) async {
    tester.view.physicalSize = const Size(320, 900) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData(brightness: Brightness.dark),
        home: Scaffold(
          body: SingleChildScrollView(child: prompt(question(url: longUrl))),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await guidelines(tester);
  });
}
