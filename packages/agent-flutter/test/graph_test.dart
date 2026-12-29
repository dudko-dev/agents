// The graph of agents (the Orchestrator mode) in the chat: the answer's activity (its visits and
// agents, a row per visit that opens the sheet at it), the "Graph of agents" button, the agents
// chip's graph entry, and the sheet - the nodes with their status, the versions, the summary, a
// node's visits (what it was handed, what it did, its answer, its route and why, the error in
// full, a node that never ran) - at 320 and 390 px with the tap-target, label and contrast
// guidelines. The events are agent-protocol's reducer traces: what the browser core emitted.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/web_targets.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';

List<Json> traceEvents(String name) {
  final file = File('../agent-protocol/conformance/reducer-traces/$name.json');
  final trace = (jsonDecode(file.readAsStringSync()) as Map).cast<String, Object?>();
  return [for (final e in trace['events'] as List) (e as Map).cast<String, Object?>()];
}

Future<void> pumpChat(WidgetTester tester, Widget chat, {Size size = const Size(390, 844)}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: SafeArea(child: chat)),
    ),
  );
  await tester.pump();
}

/// Pans the graph, as a finger would, until [node] is in view.
Future<void> bringIn(WidgetTester tester, Finder node) async {
  final canvas = tester.getRect(find.byKey(const ValueKey('graph-canvas')));
  for (var i = 0; i < 24; i++) {
    final at = tester.getRect(node);
    final dx = at.right > canvas.right ? -100.0 : (at.left < canvas.left ? 100.0 : 0.0);
    final dy = at.bottom > canvas.bottom ? -100.0 : (at.top < canvas.top ? 100.0 : 0.0);
    if (dx == 0 && dy == 0) return;
    await tester.dragFrom(canvas.center, Offset(dx, dy));
    await tester.pump();
  }
}

/// A phone's graph is read: at 0.7 of a card's size or more, the entry wholly in view, no card
/// over another.
void expectReadable(WidgetTester tester, String entry, List<String> ids) {
  final canvas = tester.getRect(find.byKey(const ValueKey('graph-canvas')));
  Rect card(String id) => tester.getRect(find.byKey(ValueKey('graph-node-$id')));
  final at = card(entry);
  expect(at.width / graphCardWidth, greaterThanOrEqualTo(GraphCanvas.narrowMinZoom));
  expect(canvas.expandToInclude(at), canvas, reason: 'the entry is wholly in view: $at $canvas');
  for (final (i, a) in ids.indexed) {
    for (final b in ids.skip(i + 1)) {
      expect(card(a).overlaps(card(b)), isFalse, reason: '$a over $b');
    }
  }
}

Future<void> guidelines(WidgetTester tester) async {
  await expectLater(tester, meetsGuideline(webTapTargetGuideline));
  await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
  // The activity's muted summary in an answer's bubble included (it measured 4.39:1 in the light
  // theme before the muted token was darkened).
  await expectLater(tester, meetsGuideline(textContrastGuideline));
}

void main() {
  final review = traceEvents('orchestrator-review-loop');
  final failed = traceEvents('orchestrator-node-failed');

  test('the reducer folds a graph: versions, the run settled, per-visit steps, not-run nodes', () {
    var s = createInitialAgentState();
    for (final e in failed) {
      s = agentStateReducer(s, EventAction(e, at: 1));
    }
    final graph = AgentUiState(s).messages.last.graph!;
    expect(graph.versions.single.by, 'planner');
    expect(graph.maxEdits, 8);
    expect(graph.run.status, 'failed');
    expect(graph.run.failedNode, 'fetch');
    final visit = graph.run.visits.single;
    expect(visit.status, 'failed');
    expect(visit.error, contains('could not do its job'));
    expect(visit.steps.single.blocked, isTrue);
    expect(graph.run.nodeStatus('build'), 'idle');
  });

  testWidgets('a phone: the version shown is in view in the strip, many as there are', (
    tester,
  ) async {
    var state = createInitialAgentState();
    for (final e in review) {
      state = agentStateReducer(state, EventAction(e, at: 1));
    }
    final json = Map<String, Object?>.of(AgentUiState(state).messages.last.graph!.json);
    final first = (json['versions']! as List).first as Map;
    json['versions'] = [
      for (var i = 1; i <= 8; i++) {...first, 'version': i, 'by': i == 1 ? 'planner' : 'editor'},
    ];
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: GraphSheet(graph: GraphView(json), onClose: () {}),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final chip = tester.getRect(find.byKey(const ValueKey('graph-version-8')));
    expect(chip.left, greaterThanOrEqualTo(0));
    expect(chip.right, lessThanOrEqualTo(390));
  });

  test('a graph still running when its run stops is settled as stopped', () {
    var s = createInitialAgentState();
    final upTo = review.indexWhere((e) => e['type'] == 'subagent.start');
    for (final e in review.take(upTo + 1)) {
      s = agentStateReducer(s, EventAction(e, at: 1));
    }
    expect(AgentUiState(s).graph!.run.status, 'running');
    s = agentStateReducer(s, const EventAction({'type': 'stopped'}, at: 2));
    final run = AgentUiState(s).messages.last.graph!.run;
    expect(run.status, 'stopped');
    expect(run.visits.single.status, 'stopped');
  });

  test('an edit applied, refused and pending: versions with a diff, edits not applied', () {
    var s = createInitialAgentState();
    for (final e in review.take(review.indexWhere((e) => e['type'] == 'plan.created'))) {
      s = agentStateReducer(s, EventAction(e, at: 1));
    }
    final first = AgentUiState(s).graph!.versions.single;
    final def = Json.of(first.definition);
    final next = {
      ...def,
      'nodes': [
        ...objs(def, 'nodes'),
        {'id': 'extra', 'name': 'Extra'},
      ],
    };
    Json edit(String status, int version) => {
      'type': 'orchestrator.edit',
      'version': version,
      'mode': 'edit',
      'ops': const [],
      'reason': 'why',
      'trigger': 'failure',
      'status': status,
      if (status == 'applied') 'graph': first.graph,
      if (status == 'applied') 'definition': next,
      if (status != 'applied') 'issues': ['no'],
    };
    s = agentStateReducer(s, EventAction(edit('pending-approval', 1), at: 2));
    expect(AgentUiState(s).graph!.edits.single.status, 'pending-approval');
    s = agentStateReducer(s, EventAction(edit('applied', 2), at: 3));
    var g = AgentUiState(s).graph!;
    expect(g.versions.map((v) => v.version), [1, 2]);
    expect(g.versions.last.diff, ['+ node extra']);
    expect(g.edits, isEmpty);
    // A replay announces an applied version again: kept once.
    s = agentStateReducer(s, EventAction(edit('applied', 2), at: 4));
    s = agentStateReducer(s, EventAction(edit('refused', 2), at: 5));
    g = AgentUiState(s).graph!;
    expect(g.versions.length, 2);
    expect(g.edits.single.status, 'refused');
  });

  test("a visit's tool calls pair with their results; a resume's graph keeps its versions", () {
    var s = createInitialAgentState();
    final head = review.take(review.indexWhere((e) => e['type'] == 'subagent.start') + 1);
    for (final e in head) {
      s = agentStateReducer(s, EventAction(e, at: 1));
    }
    Json helper(Json inner) => {
      'type': 'subagent.event',
      'id': 'h',
      'name': 'draft',
      'event': inner,
      'nodeId': 'draft',
      'visit': 1,
    };
    for (final e in [
      helper({
        'type': 'step.tool-call',
        'name': 'lookup',
        'input': {'q': 1},
      }),
      helper({
        'type': 'step.tool-call',
        'name': 'lookup',
        'input': {'q': 2},
      }),
      helper({'type': 'step.tool-result', 'name': 'lookup', 'output': 'one', 'ok': true}),
    ]) {
      s = agentStateReducer(s, EventAction(e, at: 2));
    }
    final tools = AgentUiState(s).graph!.run.visits.single.tools;
    expect(
      [for (final c in tools) '${c.input}:${c.output}:${c.ok}'],
      ['{"q":1}:one:true', '{"q":2}:null:null'],
    );
    // A resume announces the graph again: the versions so far stay.
    final before = AgentUiState(s).graph!.json;
    s = agentStateReducer(
      s,
      EventAction(review.firstWhere((e) => e['type'] == 'orchestrator.graph'), at: 3),
    );
    expect(identical(AgentUiState(s).graph!.json, before), isTrue);
  });

  test("a card's box: the stylesheet's rows, a reviewer's ports down its right edge", () {
    final plain = graphCardLayout({'id': 'a'});
    expect(plain.size.width, graphCardWidth);
    expect(plain.ports.keys, [outputPort]);
    expect(plain.ports[outputPort]!.x, graphCardWidth);
    expect(plain.ports[outputPort]!.y, plain.size.height / 2);
    expect(graphCardLayout({'id': 'a'}, note: true).size.height, plain.size.height + 21);
    final review = graphCardLayout({
      'id': 'r',
      'routes': [
        {'label': 'approve'},
        {'label': 'revise'},
      ],
    });
    expect(review.ports.keys, ['route:approve', 'route:revise', outputPort]);
    final ys = [for (final p in review.ports.values) p.y];
    expect(ys[1] - ys[0], 26);
    expect(ys[2] - ys[1], 26);
    expect(ys.last, lessThan(review.size.height));
    expect(review.size.height, greaterThan(plain.size.height + 26 * 3));
  });

  test("the owner's run as a scene: the sheet's layout, the loop back in a lane, the tones", () {
    final fixture =
        (jsonDecode(File('test/generated/graph_owner_run.json').readAsStringSync()) as Map)
            .cast<String, Object?>();
    final graph = GraphView(Json.of(fixture['graph']! as Map<String, Object?>));
    final definition = graphSheetLayout(
      graph.latest!.definition,
      width: 1100,
      height: 640,
      maxZoom: 1.5,
    );
    final scene = graphScene(definition, runEdges: graph.run.edges, labels: AgentLabels.english);
    expect(scene.nodes.keys.first, 'collect');
    final byTo = {for (final e in scene.edges) '${e.from}>${e.to}': e};
    final revise = byTo['review>score']!;
    expect(revise.label, 'revise');
    expect(revise.route.kind, 'orthogonal');
    expect(byTo['collect>pick']!.route.kind, 'curve');
    expect(byTo['review>assemble']!.label, 'approve');
    // Every edge leaves a port on its source's right edge and ends level, heading right: an
    // arrowhead along its end tangent points into the target's left side.
    for (final e in scene.edges) {
      final to = scene.nodes[e.to]!;
      final points = e.route.kind == 'curve'
          ? [e.route.curve!.p2, e.route.curve!.p3]
          : e.route.points.sublist(e.route.points.length - 2);
      expect(points.last.x, to.x, reason: e.id);
      expect(points.last.y, points.first.y, reason: e.id);
      expect(points.last.x, greaterThan(points.first.x), reason: e.id);
    }
    // The run: every edge that fired is "done"; one never decided stays the default.
    expect({for (final e in scene.edges) e.tone}, {'done'});
    final idle = graphScene(definition, labels: AgentLabels.english);
    expect({for (final e in idle.edges) e.tone}, {'default'});
    expect(graphEdgeTone({'live': true, 'count': 1}), 'active');
    expect(graphEdgeTone({'live': false, 'count': 0, 'fired': false}), 'muted');
  });

  for (final width in [320.0, 390.0]) {
    testWidgets('$width px: the activity, the sheet, a node\'s visits - no overflow, a11y', (
      tester,
    ) async {
      final c = FakeController()..events(review);
      final handle = tester.ensureSemantics();
      await pumpChat(tester, AgentChat(controller: c), size: Size(width, 760));
      expect(tester.takeException(), isNull);
      // The answer: the builder's words; the activity says visits and agents.
      expect(find.textContaining('BUILT: a page about otters'), findsWidgets);
      expect(find.textContaining('5 visits · 3 agents'), findsOneWidget);
      expect(find.byKey(const ValueKey('graph-open-msg-1')), findsOneWidget);
      await guidelines(tester);
      // The activity opens: a row per visit, in the order they ran.
      await tester.tap(find.textContaining('5 visits · 3 agents'));
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.byKey(const ValueKey('graph-row-review#2')), findsOneWidget);
      expect(find.textContaining('Route: approve'), findsWidgets);
      await guidelines(tester);
      // A visit row opens the sheet at that visit.
      await tester.ensureVisible(find.byKey(const ValueKey('graph-row-review#2')));
      await tester.tap(find.byKey(const ValueKey('graph-row-review#2')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(
        find.descendant(
          of: find.byType(GraphSheet),
          matching: find.textContaining('Graph of agents'),
        ),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('graph-node-draft')), findsOneWidget);
      expect(find.byKey(const ValueKey('graph-visit-review#2')), findsOneWidget);
      // Its open visit: what it received, its answer, its route and why.
      expect(find.text('What it received'), findsOneWidget);
      expect(find.text('Its answer'), findsOneWidget);
      expect(find.textContaining('Why'), findsWidgets);
      expect(find.textContaining('last visit'), findsWidgets);
      await guidelines(tester);
      // Another node: picked on the canvas.
      await tester.tap(find.byTooltip('Close').last);
      await tester.pump();
      expect(find.text('About this graph', skipOffstage: false), findsOneWidget);
      // A phone opens the graph readable, at its entry: the last node is a finger's pan away.
      final canvas = tester.getRect(find.byKey(const ValueKey('graph-canvas')));
      final node = find.byKey(const ValueKey('graph-node-build'));
      await bringIn(tester, node);
      expect(canvas.contains(tester.getCenter(node)), isTrue);
      await tester.tap(node);
      await tester.pump();
      expect(find.byKey(const ValueKey('graph-visit-build#1')), findsOneWidget);
      expect(tester.takeException(), isNull);
      await guidelines(tester);
      handle.dispose();
      c.dispose();
    });
  }

  for (final preset in [null, ...chatPresetIds]) {
    testWidgets('390 px, the sheet in ${preset ?? 'default'}, dark: readable, a11y', (
      tester,
    ) async {
      final c = FakeController()..events(review);
      final handle = tester.ensureSemantics();
      await pumpChat(
        tester,
        AgentChat(controller: c, theme: 'dark', preset: preset),
        size: const Size(390, 760),
      );
      await tester.tap(find.byKey(const ValueKey('graph-open-msg-1')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await guidelines(tester);
      await tester.tap(find.byKey(const ValueKey('graph-node-review')));
      await tester.pump();
      await guidelines(tester);
      handle.dispose();
      c.dispose();
    });
  }

  testWidgets('a phone with a notch: the sheet keeps its close button out of the status bar', (
    tester,
  ) async {
    final c = FakeController()..events(review);
    await pumpChat(tester, AgentChat(controller: c), size: const Size(390, 844));
    // An iPhone: 59 px of status bar and Dynamic Island, 34 px of home indicator.
    tester.view.padding = const FakeViewPadding(top: 59 * 2, bottom: 34 * 2);
    tester.view.viewPadding = const FakeViewPadding(top: 59 * 2, bottom: 34 * 2);
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('graph-open-msg-1')));
    await tester.pumpAndSettle();
    final close = find.byTooltip('Close').last;
    expect(tester.getRect(close).top, greaterThanOrEqualTo(59));
    await tester.tap(close);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('graph-node-review')), findsNothing);
    c.dispose();
  });

  testWidgets("an app that frames the chat: the sheet takes the chat's box, not the screen", (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844) * 2;
    tester.view.devicePixelRatio = 2;
    tester.view.padding = const FakeViewPadding(top: 59 * 2, bottom: 34 * 2);
    tester.view.viewPadding = const FakeViewPadding(top: 59 * 2, bottom: 34 * 2);
    addTearDown(tester.view.reset);
    final c = FakeController()..events(review);
    const chat = ValueKey('framed-chat');
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SafeArea(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 40),
              child: AgentChat(key: chat, controller: c),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('graph-open-msg-1')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    final area = tester.getRect(find.byKey(chat));
    final close = tester.getRect(find.byTooltip('Close').last);
    expect(area.contains(close.topLeft) && area.contains(close.bottomRight), isTrue);
    expect(close.top, lessThan(area.top + 64));
    c.dispose();
  });

  testWidgets('a failed graph: the error in full, the node that never ran says so', (tester) async {
    final c = FakeController()..events(failed);
    final handle = tester.ensureSemantics();
    await pumpChat(tester, AgentChat(controller: c), size: const Size(390, 760));
    await tester.tap(find.byKey(const ValueKey('graph-open-msg-1')));
    await tester.pumpAndSettle();
    final build = find.byKey(const ValueKey('graph-node-build'));
    // The canvas paints its "Not run" tag; a screen reader hears it on the node.
    expect(find.bySemanticsLabel(RegExp('Not run')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('graph-node-fetch')));
    await tester.pump();
    expect(find.text('Why it failed'), findsOneWidget);
    expect(find.textContaining('the node could not do its job'), findsWidgets);
    await tester.tap(find.byTooltip('Close').last);
    await tester.pump();
    await tester.tap(build);
    await tester.pump();
    expect(find.text('Not run'), findsWidgets);
    await guidelines(tester);
    handle.dispose();
    c.dispose();
  });

  testWidgets('a wide sheet: the canvas beside the summary; the versions to pick', (tester) async {
    final c = FakeController()..events(review);
    await pumpChat(tester, AgentChat(controller: c), size: const Size(1280, 800));
    await tester.tap(find.byKey(const ValueKey('graph-open-msg-1')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text('About this graph'), findsOneWidget);
    expect(find.text('Visits so far'), findsOneWidget);
    expect(find.text('5 / 48'), findsOneWidget);
    // One version: nothing to choose, so no strip of one card; the run's state is in the head.
    expect(find.byKey(const ValueKey('graph-timeline')), findsNothing);
    expect(find.byKey(const ValueKey('graph-version-1')), findsNothing);
    final state = find.byKey(const ValueKey('graph-run-state'));
    expect(find.descendant(of: state, matching: find.text('Done')), findsOneWidget);
    expect(
      find.descendant(of: find.byType(GraphSheet), matching: find.text('Graph of agents')),
      findsOneWidget,
    );
    c.dispose();
  });

  testWidgets("the agents chip's graph entry opens the run's graph", (tester) async {
    final c = FakeController(status: 'running');
    final upTo = review.indexWhere((e) => e['type'] == 'pipeline.node.finished');
    c.events(review.take(upTo + 1).toList());
    await pumpChat(tester, AgentChat(controller: c), size: const Size(390, 760));
    await tester.tap(find.byTooltip('Agents of this run'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byKey(const ValueKey('agents-graph')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('agents-graph')));
    // The run goes on around the sheet (it covers the chat's box only), so nothing settles: wait
    // out the route's transition instead.
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 600));
    expect(
      find.descendant(
        of: find.byType(GraphSheet),
        matching: find.textContaining('Graph of agents'),
      ),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
    // The sheet follows the run: the next visit arrives while it is open.
    c.events(review.skip(upTo + 1).take(5).toList());
    await tester.pump();
    expect(find.byKey(const ValueKey('graph-node-review')), findsOneWidget);
    c.dispose();
  });

  // The owner's run (tool/gen_canvas_fixtures.mjs): six nodes, a review loop taken twice.
  final ownerFixture =
      (jsonDecode(File('test/generated/graph_owner_run.json').readAsStringSync()) as Map)
          .cast<String, Object?>();
  final owner = [
    for (final e in ownerFixture['events']! as List) (e as Map).cast<String, Object?>(),
  ];

  test("the owner's run folds here into the web reducer's graph", () {
    var s = createInitialAgentState();
    for (final (i, e) in owner.indexed) {
      s = agentStateReducer(s, EventAction(e, at: 1700000000000 + (i + 1) * 1000));
    }
    expect(jsonDiff(ownerFixture['graph'], AgentUiState(s).graph!.json), isNull);
  });

  for (final width in [320.0, 390.0]) {
    testWidgets("$width px: the owner's graph - every node a button that opens its visits", (
      tester,
    ) async {
      final c = FakeController()..events(owner);
      final handle = tester.ensureSemantics();
      await pumpChat(tester, AgentChat(controller: c), size: Size(width, 760));
      await tester.tap(find.byKey(const ValueKey('graph-open-msg-1')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      const ids = ['collect', 'pick', 'criteria', 'score', 'review', 'assemble'];
      expectReadable(tester, 'collect', ids);
      await guidelines(tester);
      for (final id in ids) {
        final node = find.byKey(ValueKey('graph-node-$id'));
        expect(tester.getSemantics(node), isSemantics(isButton: true, hasTapAction: true));
        // Bring it into view the way a finger would, then open it.
        await bringIn(tester, node);
        await tester.tap(node);
        await tester.pump();
        expect(find.byKey(ValueKey('graph-visit-$id#1')), findsOneWidget, reason: id);
        await tester.tap(find.byTooltip('Close').last);
        await tester.pump();
      }
      // A node's label says what it is and where it leads.
      expect(
        find.bySemanticsLabel(RegExp(r'^Review, Done, 3 visits, Connects to: Score \(revise\)')),
        findsOneWidget,
      );
      final score = find.byKey(const ValueKey('graph-node-score'));
      await bringIn(tester, score);
      await tester.tap(score);
      await tester.pump();
      // Its three visits, the last one open.
      expect(find.byKey(const ValueKey('graph-visit-score#1')), findsOneWidget);
      expect(find.byKey(const ValueKey('graph-visit-score#3')), findsOneWidget);
      await guidelines(tester);
      handle.dispose();
      c.dispose();
    });
  }

  testWidgets('390 px: a small graph is read at once, its entry at hand', (tester) async {
    final c = FakeController()..events(review);
    await pumpChat(tester, AgentChat(controller: c), size: const Size(390, 844));
    await tester.tap(find.byKey(const ValueKey('graph-open-msg-1')));
    await tester.pumpAndSettle();
    expectReadable(tester, 'draft', ['draft', 'review', 'build']);
    // Three nodes are all in view, one under another.
    final canvas = tester.getRect(find.byKey(const ValueKey('graph-canvas')));
    for (final id in ['draft', 'review', 'build']) {
      final at = tester.getRect(find.byKey(ValueKey('graph-node-$id')));
      expect(canvas.expandToInclude(at), canvas, reason: id);
    }
    c.dispose();
  });

  testWidgets('the labels in another language', (tester) async {
    final c = FakeController()..events(review);
    await pumpChat(
      tester,
      AgentChat(controller: c, locale: 'de'),
      size: const Size(390, 760),
    );
    expect(find.textContaining('Graph of agents'), findsNothing);
    expect(tester.takeException(), isNull);
    c.dispose();
  });
}
