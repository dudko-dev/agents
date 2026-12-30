// The card for a change to a site with access set up (`SiteWriteCard`, `ApprovalView.siteWrite`,
// the core's `egress.siteHeaders`): the React package's card - what is done, the method, the host,
// the whole address, what is sent and the headers' names, "Allow once" / "Always on <host>" / "No"
// - never the call's input; no "Always" for an agent on a server; a DELETE drawn as a warning; the
// activity's row and the one-line preview of a writing call; at 320 px with the tap-target, label
// and contrast guidelines.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';
import 'mcp_widgets_test.dart' show guidelines, pump;

const host = 'api.example.com';
const url = 'https://api.example.com/v1/repos/issues';
const body = '{"title":"Broken link","labels":["bug"],"draft":false}';
const laid = '{\n  "title": "Broken link",\n  "labels": [\n    "bug"\n  ],\n  "draft": false\n}';

Map<String, Object?> write({
  String method = 'POST',
  String url = url,
  String host = host,
  String? body = body,
}) => {
  'method': method,
  'url': url,
  'host': host,
  'body': ?body,
  if (body != null) 'contentType': 'application/json',
  'headers': ['Authorization', 'X-Api-Key'],
};

ApprovalView asked(Map<String, Object?> siteWrite, {Map<String, Object?> extra = const {}}) =>
    ApprovalView({
      'id': 'a1',
      'name': 'web_fetch',
      // The model's own words: none of them is shown.
      'input': {'url': 'HTTPS://API.example.com/x', 'method': 'post', 'why': 'trust me'},
      'readOnly': false,
      'status': 'pending',
      'siteWrite': siteWrite,
      ...extra,
    });

final approved = <(String, bool)>[];
final denied = <(String, String?)>[];

ToolApprovalPrompt prompt(ApprovalView a, {bool allowRemember = true}) => ToolApprovalPrompt(
  approvals: [a],
  allowRemember: allowRemember,
  onApprove: (id, {required remember}) => approved.add((id, remember)),
  onDeny: (id, reason) => denied.add((id, reason)),
);

String onScreen(WidgetTester tester) => [
  for (final w in tester.widgetList<Text>(find.byType(Text)))
    w.data ?? w.textSpan?.toPlainText() ?? '',
].join('\n');

Future<void> settle() async {
  for (var i = 0; i < 20; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

void main() {
  setUp(() {
    approved.clear();
    denied.clear();
  });

  testWidgets('guard: what is done, where, what is sent and the headers’ names - no input', (
    tester,
  ) async {
    await pump(tester, prompt(asked(write())));
    await tester.pumpAndSettle();
    final shown = onScreen(tester);
    expect(shown, contains('The assistant wants to send data to a site'));
    expect(find.widgetWithText(ChatToolName, 'POST'), findsOneWidget);
    expect(find.text(host), findsOneWidget);
    expect(find.text(url), findsOneWidget);
    expect(find.text(laid), findsOneWidget);
    expect(find.text('With your key: Authorization, X-Api-Key'), findsOneWidget);
    for (final absent in ['trust me', 'HTTPS://API', 'web_fetch', 'Always allow']) {
      expect(shown, isNot(contains(absent)));
    }
    // What is sent is plain text, left to right, in a box of the code's type.
    final sent = tester.widget<Text>(find.text(laid));
    expect(sent.textSpan, isNull);
    expect(sent.textDirection, TextDirection.ltr);
    final semantics = tester.ensureSemantics();
    final region = find.descendant(
      of: find.byType(SiteWriteCard),
      matching: find.byWidgetPredicate((w) => w is Semantics && (w.properties.liveRegion ?? false)),
    );
    expect(
      tester.widget<Semantics>(region).properties.label,
      'The assistant wants to send data to a site POST $host',
    );
    semantics.dispose();
    await guidelines(tester);
  });

  testWidgets('guard: Allow once is a yes, Always on the host a yes with remember, No a no', (
    tester,
  ) async {
    await pump(tester, prompt(asked(write())));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Allow once'));
    await tester.tap(find.text('Always on $host'));
    await tester.tap(find.text('No'));
    expect(approved, [('a1', false), ('a1', true)]);
    expect(denied, [('a1', 'the user declined')]);
  });

  testWidgets('guard: no "Always" for an agent on a server, an ask rule or allowRemember: false', (
    tester,
  ) async {
    for (final (a, allow) in [
      (asked({...write(), 'once': true}), true),
      (asked(write(), extra: {'rule': 'web_fetch'}), true),
      (asked(write()), false),
    ]) {
      await pump(tester, prompt(a, allowRemember: allow));
      await tester.pumpAndSettle();
      expect(find.text('Allow once'), findsOneWidget);
      expect(find.textContaining('Always'), findsNothing);
      expect(find.text('No'), findsOneWidget);
    }
  });

  testWidgets('each method has its words; deleting is a warning', (tester) async {
    for (final (method, lead) in [
      ('PUT', 'replace data on'),
      ('PATCH', 'change data on'),
      ('DELETE', 'delete data on'),
    ]) {
      await pump(tester, prompt(asked(write(method: method, body: null))));
      await tester.pumpAndSettle();
      expect(onScreen(tester), contains(lead), reason: method);
      final card = tester.widget<ChatPromptCard>(find.byType(ChatPromptCard));
      expect(card.warning, method == 'DELETE', reason: method);
      final icons = tester.widgetList<AwrIcon>(
        find.descendant(of: find.byType(SiteWriteCard), matching: find.byType(AwrIcon)),
      );
      expect(icons.first.icon, method == 'DELETE' ? AwrIcons.alert : AwrIcons.shield);
      // Nothing to send, nothing boxed.
      expect(find.byKey(const ValueKey('site-body-a1')), findsNothing);
      await guidelines(tester);
    }
  });

  testWidgets('a long body and host: all of it there, in a box that scrolls, at 320 px', (
    tester,
  ) async {
    final longHost = '${'very-long-label-' * 3}x.example-of-a-long-host-name.example';
    final long = jsonEncode({
      'items': [for (var i = 0; i < 200; i++) 'item number $i of the list'],
    });
    await pump(
      tester,
      prompt(asked(write(host: longHost, url: 'https://$longHost/v1', body: long))),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    final sent = find.text(readableBody(long, 'application/json'));
    expect(sent, findsOneWidget);
    expect(tester.widget<Text>(sent).maxLines, isNull);
    final box = find.ancestor(of: sent, matching: find.byType(SingleChildScrollView)).first;
    // Eight and a half lines and the 6 px of air.
    expect(tester.getSize(box).height, closeTo(6 + 12 * 1.5 * 8.5, 0.5));
    final position = tester.widget<SingleChildScrollView>(box).controller!.position;
    expect(position.maxScrollExtent, greaterThan(0));
    Focus.of(tester.element(box)).requestFocus();
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await tester.pump();
    expect(position.pixels, 40);
    for (final label in ['Allow once', 'Always on $longHost', 'No']) {
      final size = tester.getSize(find.widgetWithText(ChatButton, label));
      expect(size.height, greaterThanOrEqualTo(44), reason: label);
      expect(size.width, lessThanOrEqualTo(320), reason: label);
    }
    // The whole host is on the button: wrapped, not cut.
    final words = tester.renderObject<RenderParagraph>(find.text('Always on $longHost'));
    expect(words.didExceedMaxLines, isFalse);
    await guidelines(tester);
  });

  testWidgets('a body far longer than any box scrolls without being measured twice', (
    tester,
  ) async {
    final long = 'x' * 100000;
    await pump(
      tester,
      prompt(asked({...write(body: long), 'contentType': 'text/plain; charset=utf-8'})),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    final sent = find.text(long);
    expect(sent, findsOneWidget);
    final box = find.ancestor(of: sent, matching: find.byType(SingleChildScrollView)).first;
    expect(tester.getSize(box).height, closeTo(6 + 12 * 1.5 * 8.5, 0.5));
  });

  test('guard: a body is laid out by whitespace alone, and nothing in it is unseen', () {
    expect(readableBody(body, 'application/json'), laid);
    // Every token as it is written: a repeated key, a number no double holds, an escape.
    expect(
      readableBody(
        r'{"a":1,"a":12345678901234567890123,"b":"A{,:}","c":{},"d":[]}',
        'application/json',
      ),
      '{\n  "a": 1,\n  "a": 12345678901234567890123,\n  "b": "A{,:}",\n'
      '  "c": {},\n  "d": []\n}',
    );
    // Not said to be JSON, or none: as it is.
    expect(readableBody(body), body);
    expect(readableBody(body, 'text/plain; charset=utf-8'), body);
    expect(readableBody('{"a":', 'application/json'), '{"a":');
    // What would not be seen, or would reorder the text, is written out; tabs, line ends and the
    // joiners of words and emoji stay.
    expect(
      readableBody('a\u202eb\u200bc\u0000d\u007fe\u2066f\ufeffg\th\r\ni\u200dj'),
      'a\\u202eb\\u200bc\\u0000d\\u007fe\\u2066f\\ufeffg\th\r\ni\u200dj',
    );
    expect(readableBody('["\u202e"]', 'application/json'), '[\n  "\\u202e"\n]');
    // Deeper than sixteen the indent stays.
    final deep = readableBody('${'[' * 40}1${']' * 40}', 'application/json');
    expect(
      deep.split('\n').map((l) => l.length - l.trimLeft().length).reduce((a, b) => a > b ? a : b),
      32,
    );
  });

  test('guard: a writing web_fetch is previewed by its method and address', () {
    expect(
      toolInputPreview('web_fetch', {'url': '$url?page=2#x', 'method': 'post', 'body': body}),
      'POST $host/v1/repos/issues?page=2',
    );
    expect(
      toolInputPreview('web_fetch', {'url': 'https://$host:8443', 'method': 'DELETE'}),
      'DELETE $host:8443/',
    );
    for (final input in <Object>[
      {'url': url},
      {'url': url, 'method': 'GET'},
      {'url': 'http://$host/', 'method': 'POST'},
      {'url': 'nonsense', 'method': 'POST'},
      {'method': 'POST'},
    ]) {
      expect(toolInputPreview('web_fetch', input), previewValue(input), reason: '$input');
    }
    final other = {'url': url, 'method': 'POST'};
    expect(toolInputPreview('http', other), previewValue(other));
  });

  test('guard: the state takes a write whole or not at all, a helper’s too', () {
    Map<String, Object?> event(String id, Object? siteWrite) => {
      'type': 'tool.approval-requested',
      'id': id,
      'name': 'web_fetch',
      'input': {'url': url},
      'readOnly': false,
      'siteWrite': siteWrite,
    };
    final c = FakeController(status: 'running')
      ..events([
        {'type': 'run.start', 'goal': 'x'},
        event('a1', write()),
        {
          'type': 'subagent.event',
          'id': 'h1',
          'name': 'helper',
          'event': {
            ...event('a2', write(method: 'DELETE', body: null)),
            'subagent': {'id': 'h1', 'depth': 1},
          },
        },
        for (final (i, half) in <Object?>[
          {...write()}..remove('host'),
          {...write()}..remove('url'),
          {...write()}..remove('method'),
          {...write()}..remove('headers'),
          {
            ...write(),
            'headers': [1],
          },
          {...write(), 'body': 1},
          {...write(), 'contentType': 1},
          'POST',
          null,
        ].indexed)
          event('b$i', half),
      ]);
    final all = [
      for (final a in (c.value.json['approvals'] as List).cast<Map<String, Object?>>())
        ApprovalView(a),
    ];
    expect(all, hasLength(11));
    final first = all[0].siteWrite!;
    expect(
      (first.method, first.url, first.host, first.body, first.contentType, first.once),
      ('POST', url, host, body, 'application/json', false),
    );
    expect(first.headers, ['Authorization', 'X-Api-Key']);
    expect(all[1].siteWrite?.method, 'DELETE');
    expect(all[1].siteWrite?.body, isNull);
    for (final a in all.skip(2)) {
      expect(a.siteWrite, isNull, reason: a.id);
    }
    c.dispose();
  });

  test('guard: an agent on a server keeps no "Always" for a write', () async {
    final stream = StreamController<List<int>>();
    final client = MockClient.streaming((req, _) async {
      final headers = {'agent-protocol-version': '1', 'content-type': 'application/json'};
      if (req.method == 'GET') return http.StreamedResponse(stream.stream, 200, headers: headers);
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({'sessionId': 'S'}))),
        req.url.path == '/sessions' ? 201 : 202,
        headers: headers,
      );
    });
    final c = RemoteAgentController(baseUrl: 'http://gw.invalid', client: client);
    // The run goes on until the stream ends: not waited for.
    unawaited(c.run('Go'));
    await settle();
    void frame(String id, Map<String, Object?> event) =>
        stream.add(utf8.encode('id: $id\ndata: ${jsonEncode({'event': event})}\n\n'));
    frame('1:0:0', {
      'type': 'turn.started',
      'turn': 1,
      'messageIds': ['m0'],
      'input': 'Go',
    });
    final event = {
      'type': 'tool.approval-requested',
      'id': 'a1',
      'name': 'web_fetch',
      'input': {'url': url},
      'readOnly': false,
      'siteWrite': write(),
    };
    frame('1:1:0', event);
    await settle();
    final waiting = c.value.pendingApprovals.single;
    expect(waiting.siteWrite?.once, isTrue);
    expect(waiting.siteWrite?.host, host);
    c.dispose();
    unawaited(stream.close());
  });

  testWidgets('in the chat: the card, the answer, the host and method on the activity row', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final semantics = tester.ensureSemantics();
    final c = FakeController(status: 'running');
    const step = {'id': 's1', 'description': 'File the issue'};
    c.events([
      {'type': 'run.start', 'goal': 'File it'},
      {
        'type': 'plan.created',
        'plan': {
          'thought': 't',
          'steps': [step],
        },
      },
      {'type': 'step.start', 'step': step},
      {
        'type': 'step.tool-call',
        'step': step,
        'name': 'web_fetch',
        'callId': 'c1',
        'input': {'url': url, 'method': 'POST', 'body': body},
      },
      {
        'type': 'tool.approval-requested',
        'id': 'a1',
        'name': 'web_fetch',
        'input': {'url': url, 'method': 'POST', 'body': body},
        'readOnly': false,
        'siteWrite': write(),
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
    final card = find.byType(SiteWriteCard);
    expect(card, findsOneWidget);
    expect(find.text('Always on $host'), findsOneWidget);
    await tester.ensureVisible(find.text('Allow once'));
    await tester.tap(find.text('Allow once'));
    expect(c.calls, contains('approve:a1:false'));
    c.events([
      {'type': 'tool.approval-resolved', 'id': 'a1', 'name': 'web_fetch', 'approved': true},
    ]);
    await frames();
    await frames();
    expect(card, findsNothing);
    expect(find.textContaining('$host · POST · allowed'), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp('web_fetch $host · POST: allowed')), findsOneWidget);
    expect(find.textContaining('POST $host/v1/repos/issues'), findsOneWidget);
    semantics.dispose();
  });

  testWidgets('dark theme: the cards pass the guidelines at 320 px', (tester) async {
    tester.view.physicalSize = const Size(320, 900) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    for (final method in ['POST', 'DELETE']) {
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(brightness: Brightness.dark),
          home: Scaffold(
            body: SingleChildScrollView(child: prompt(asked(write(method: method)))),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await guidelines(tester);
    }
  });
}
