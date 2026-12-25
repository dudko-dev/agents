// A server's question as a card (`ElicitationPrompt`) and the servers screen (`McpServersPanel`):
// what a person sees and does - the server's words as plain text under a caption that says whose
// they are, a form checked before it is sent (the core takes what it sends), a link opened only
// on a tap and only when it is safe, a new question starting from an empty form, the questions
// nobody answered said so - at 320 px with the tap-target, label and contrast guidelines.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/web_targets.dart';
import 'package:material_ui/material_ui.dart';

Future<void> pump(WidgetTester tester, Widget child, {double width = 320}) async {
  tester.view.physicalSize = Size(width, 900) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: SafeArea(child: SingleChildScrollView(child: child)),
      ),
    ),
  );
  await tester.pump();
}

Future<void> guidelines(WidgetTester tester) async {
  await expectLater(tester, meetsGuideline(webTapTargetGuideline));
  await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
  await expectLater(tester, meetsGuideline(textContrastGuideline));
}

final _schema = normalizeMcpElicitationSchema({
  'type': 'object',
  'properties': {
    'name': {'type': 'string', 'title': 'Name', 'description': 'Your **name**', 'maxLength': 20},
    'seats': {'type': 'integer', 'title': 'Seats', 'minimum': 1, 'maximum': 8},
    'subscribe': {'type': 'boolean', 'title': 'Subscribe'},
    'size': {
      'type': 'string',
      'title': 'Size',
      'oneOf': [
        {'const': 's', 'title': 'Small'},
        {'const': 'l', 'title': 'Large'},
      ],
    },
  },
  'required': ['name'],
}).value!;

PendingElicitation form(
  String id, {
  int? expiresAt,
  String message = 'Fill in [this](https://evil.example) <b>now</b>',
}) => PendingElicitation(
  McpElicitationRequest(
    id: id,
    server: 'crm',
    tool: 'crm__signup',
    mode: 'form',
    message: message,
    requestedSchema: _schema,
  ),
  expiresAt,
);

PendingElicitation link(String id, String url) => PendingElicitation(
  McpElicitationRequest(
    id: id,
    server: 'pay',
    tool: 'pay__checkout',
    mode: 'url',
    message: 'Confirm the payment',
    url: url,
  ),
  null,
);

void main() {
  test('the form\'s answer is what the core accepts', () {
    final draft = elicitationInitialDraft(_schema)
      ..['name'] = 'Ann'
      ..['seats'] = '3'
      ..['subscribe'] = true
      ..['size'] = 'l';
    final outcome = elicitationFormAnswer(_schema, draft);
    expect(outcome.ok, isTrue);
    expect(outcome.content, {'name': 'Ann', 'seats': 3, 'subscribe': true, 'size': 'l'});
    expect(validateMcpElicitationContent(_schema, outcome.content).ok, isTrue);
    final wrong = elicitationFormAnswer(_schema, {...draft, 'name': '', 'seats': '2.5'});
    expect(wrong.issues, {
      'name': const ElicitationIssue('required'),
      'seats': const ElicitationIssue('notInteger'),
    });
    expect(elicitationLink('http://evil.example/x').openable, isFalse);
    expect(elicitationLink('https://u:p@pay.example/').openable, isFalse);
    expect(elicitationLink('https://pay.example/c?id=1').host, 'pay.example');
  });

  testWidgets('a form: the server\'s words as text, checked before it is sent, sent once', (
    tester,
  ) async {
    final answers = <(String, McpElicitationResult)>[];
    await pump(
      tester,
      ElicitationPrompt(
        elicitations: [form('q1', expiresAt: DateTime.now().millisecondsSinceEpoch + 90000)],
        onAnswer: (id, r) => answers.add((id, r)),
      ),
    );
    expect(find.text('The MCP server “crm” asks for your input'), findsOneWidget);
    expect(find.text('crm__signup'), findsOneWidget);
    expect(find.text('From the server “crm”'), findsOneWidget);
    // Markup and links of the server's text are not made into anything.
    expect(find.text('Fill in [this](https://evil.example) <b>now</b>'), findsOneWidget);
    expect(find.text('Your **name**'), findsOneWidget);
    expect(find.textContaining('Cancelled automatically in'), findsOneWidget);
    await guidelines(tester);
    // Submitted empty: what to correct, nothing sent.
    await tester.tap(find.text('Submit'));
    await tester.pump();
    expect(find.text('Name is required.'), findsOneWidget);
    expect(answers, isEmpty);
    await tester.enterText(find.widgetWithText(TextField, 'Name * (required)'), 'Ann');
    await tester.enterText(find.widgetWithText(TextField, 'Seats'), '9');
    await tester.pump();
    expect(find.text('Seats must be 8 or less.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Seats'), '2');
    await tester.tap(find.text('Subscribe'));
    await tester.pump();
    await tester.ensureVisible(find.text('Submit'));
    await tester.tap(find.text('Submit'));
    await tester.tap(find.text('Submit'));
    await tester.pump();
    expect(answers, hasLength(1));
    expect(answers.single.$1, 'q1');
    expect(answers.single.$2.action, 'accept');
    expect(answers.single.$2.content, {'name': 'Ann', 'seats': 2, 'subscribe': true});
  });

  testWidgets('decline and cancel; the next question starts from an empty form', (tester) async {
    final answers = <String>[];
    var pending = [form('q1'), form('q2', message: 'Again')];
    late StateSetter set;
    await pump(
      tester,
      StatefulBuilder(
        builder: (context, s) {
          set = s;
          return ElicitationPrompt(
            elicitations: pending,
            onAnswer: (id, r) {
              answers.add('$id:${r.action}');
              set(() => pending = pending.where((p) => p.id != id).toList());
            },
          );
        },
      ),
    );
    expect(find.text('1 of 2'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Name * (required)'), 'Typed secret');
    await tester.tap(find.text('Decline'));
    await tester.pump();
    expect(find.text('Again'), findsOneWidget);
    // What was typed for the first question is gone.
    expect(find.text('Typed secret'), findsNothing);
    await tester.tap(find.text('Cancel'));
    await tester.pump();
    expect(answers, ['q1:decline', 'q2:cancel']);
    expect(find.byType(TextField), findsNothing);
  });

  testWidgets('a link: shown in full, opened only on a tap, never when it is not safe', (
    tester,
  ) async {
    final opened = <Uri>[];
    final answers = <String>[];
    await pump(
      tester,
      ElicitationPrompt(
        elicitations: [link('u1', 'https://pay.example/checkout?id=7')],
        onAnswer: (id, r) => answers.add(r.action),
        onOpenLink: (u) async => opened.add(u),
      ),
    );
    expect(find.text('pay.example'), findsOneWidget);
    expect(find.text('https://pay.example/checkout?id=7'), findsOneWidget);
    expect(opened, isEmpty);
    expect(find.text('I have finished there'), findsNothing);
    await guidelines(tester);
    await tester.tap(find.text('Open in the browser'));
    await tester.pump();
    expect(opened.single.toString(), 'https://pay.example/checkout?id=7');
    await tester.tap(find.text('I have finished there'));
    await tester.pump();
    expect(answers, ['accept']);

    await pump(
      tester,
      ElicitationPrompt(
        elicitations: [link('u2', 'http://pay.example/checkout')],
        onAnswer: (id, r) => answers.add(r.action),
        onOpenLink: (u) async => opened.add(u),
      ),
    );
    expect(find.text('Open in the browser'), findsNothing);
    expect(find.textContaining('not a secure (https) address'), findsOneWidget);
    expect(opened, hasLength(1));
  });

  testWidgets('a question nobody answered is said, and can be dismissed', (tester) async {
    await pump(
      tester,
      ElicitationPrompt(
        elicitations: const [],
        onAnswer: (_, _) {},
        outcomes: const [
          ElicitationView({
            'id': 'e1',
            'server': 'crm',
            'tool': 'crm__signup',
            'status': 'cancelled',
            'automatic': true,
            'reason': 'timeout',
          }),
          ElicitationView({'id': 'e2', 'server': 'crm', 'tool': 't', 'status': 'accepted'}),
        ],
      ),
    );
    expect(find.textContaining('nobody answered in time'), findsOneWidget);
    await guidelines(tester);
    await tester.tap(find.byTooltip('Dismiss'));
    await tester.pump();
    expect(find.textContaining('nobody answered in time'), findsNothing);
  });

  testWidgets('the servers screen at 320 px: empty, the add form, a header field hidden', (
    tester,
  ) async {
    final servers = McpServers(vault: MemoryVaultForTests(), redirectUrl: 'dudkoagent://oauth');
    addTearDown(servers.dispose);
    tester.view.physicalSize = const Size(320, 900) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: McpServersPanel(servers: servers)),
      ),
    );
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(find.text('MCP servers'), findsOneWidget);
    expect(find.textContaining('No MCP server yet'), findsOneWidget);
    expect(find.text('Header value'), findsNothing);
    // The form opens on "Add a server" (closed at first, as the app's).
    expect(find.byKey(const ValueKey('mcp-name')), findsNothing);
    await guidelines(tester);
    await tester.tap(find.byKey(const ValueKey('mcp-add-open')));
    await tester.pump();
    await guidelines(tester);
    // An address that is not one: said, nothing saved.
    await tester.enterText(find.byKey(const ValueKey('mcp-name')), 'docs');
    await tester.enterText(find.byKey(const ValueKey('mcp-url')), 'ftp://x');
    await tester.tap(find.text('Save'));
    await tester.pump();
    expect(find.textContaining('not an http(s) address'), findsOneWidget);
    expect(servers.servers, isEmpty);
    // The transport and the protocol wait behind a disclosure, as the app's advanced part.
    expect(find.text('Protocol'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('mcp-advanced')));
    await tester.pumpAndSettle();
    // HTTP+SSE speaks the 2025 revisions only: the protocol choice goes away with it.
    expect(find.text('Protocol'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('mcp-transport')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('HTTP+SSE (2024-11-05, deprecated)').last);
    await tester.pumpAndSettle();
    expect(find.text('Protocol'), findsNothing);
    await guidelines(tester);
    // Enterprise sign-in is the app's configuration: not offered without it.
    // Authorization is a choice of radios; enterprise sign-in only with the app's provider.
    expect(find.text('Sign in (OAuth)'), findsOneWidget);
    expect(find.text('Your organization (enterprise sign-in)'), findsNothing);
    expect(find.text('Header value'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('mcp-auth-headers')));
    await tester.pump();
    expect(find.text('Header value'), findsOneWidget);
    await guidelines(tester);
    await tester.tap(find.byKey(const ValueKey('mcp-auth-none')));
    await tester.pump();
    expect(find.text('Header value'), findsNothing);
  });

  testWidgets('a server saved: the form goes, though its card appears above it', (tester) async {
    final servers = McpServers(vault: MemoryVaultForTests(), redirectUrl: 'dudkoagent://oauth');
    addTearDown(servers.dispose);
    tester.view.physicalSize = const Size(390, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: McpServersPanel(servers: servers, offerApps: true)),
      ),
    );
    for (final name in ['one', 'two']) {
      await tester.tap(find.byKey(const ValueKey('mcp-add-open')));
      await tester.pump();
      await tester.enterText(find.byKey(const ValueKey('mcp-name')), name);
      // A closed port: saved, and its card says it is not connected.
      await tester.enterText(find.byKey(const ValueKey('mcp-url')), 'http://127.0.0.1:9/$name');
      await tester.runAsync(() async {
        await tester.tap(find.text('Save'));
        await Future<void>.delayed(const Duration(milliseconds: 300));
      });
      await tester.pump();
      expect(find.byKey(ValueKey('mcp-server-$name')), findsOneWidget);
      expect(find.byKey(const ValueKey('mcp-name')), findsNothing);
      expect(find.byKey(const ValueKey('mcp-add-open')), findsOneWidget);
    }
    // Its apps are switched on its card, not only in the form that added it.
    expect(servers.server('one')!.spec.apps, isFalse);
    await tester.runAsync(() async {
      await tester.tap(
        find
            .descendant(
              of: find.byKey(const ValueKey('mcp-apps-one')),
              matching: find.byType(GestureDetector),
            )
            .first,
      );
      await Future<void>.delayed(const Duration(milliseconds: 300));
    });
    await tester.pump();
    expect(servers.server('one')!.spec.apps, isTrue);
    expect(servers.server('two')!.spec.apps, isFalse);
    await guidelines(tester);
  });
}
