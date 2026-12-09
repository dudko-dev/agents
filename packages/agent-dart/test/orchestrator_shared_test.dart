// The Orchestrator mode's pure rules (`orchestrator_shared.dart`): a graph is model-written text,
// and everything here only narrows what the agent has. The port of the Node sibling's
// tests/orchestrator.test.ts and tests/orchestrator-edits.test.ts (the shared file's tests); each
// guard has a test and was mutation-checked.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

const res = OrchestratorResources(
  workers: [OrchestratorWorker(name: 'light', description: 'cheap', kind: 'tier')],
  tools: [
    OrchestratorTool(name: 'lookup', description: 'Look up', readOnly: true),
    OrchestratorTool(name: 'save', description: 'Save', readOnly: false),
    OrchestratorTool(name: 'gh__issue', description: 'Issue', readOnly: true, server: 'gh'),
    OrchestratorTool(name: 'gh__pr', description: 'PR', readOnly: false, server: 'gh'),
  ],
  mcpServers: [(name: 'gh', description: 'GitHub')],
  skills: [(name: 'style', description: 'House style')],
);

Map<String, Object?> node(String id, [Map<String, Object?> extra = const {}]) => {
  'id': id,
  'role': id,
  'instructions': 'do $id',
  ...extra,
};

NormalizedGraph norm(Object? raw, {int maxNodes = 16, int maxNodeVisits = 3}) =>
    normalizeGraph(raw, res, maxNodes: maxNodes, maxNodeVisits: maxNodeVisits);

List<Map<String, Object?>> nodesOf(GraphPlan g) => (g['nodes']! as List).cast();

GraphPlan g(List<Map<String, Object?>> nodes, List<Map<String, Object?>> edges, [String? entry]) =>
    {'thought': 't', 'entry': entry ?? nodes.first['id'], 'nodes': nodes, 'edges': edges};

List<String> codes(GraphPlan graph, [bool human = false]) => [
  for (final i in checkOrchestratorGraph(graph, human: human)) i.code,
];

const secretKey = 'sk-A1b2C3d4E5f6G7h8I9j0';

void main() {
  group('normalize', () {
    test('ids become slugs, a repeated id is renamed, an edge names each by its own id', () {
      final r = norm({
        'thought': 't',
        'entry': 'Fetch Data',
        'nodes': [node('Fetch Data'), node('fetch data'), node('')],
        'edges': [
          {'from': 'Fetch Data', 'to': 'fetch data'},
        ],
      });
      expect([for (final n in nodesOf(r.graph)) n['id']], ['fetch-data', 'fetch-data-2', 'node']);
      expect(r.graph['entry'], 'fetch-data');
      expect(r.graph['edges'], [
        {'from': 'fetch-data', 'to': 'fetch-data-2'},
      ]);
      expect(r.warnings.any((w) => w.contains('used twice')), isTrue);
      expect(slugNodeId('  ÜBER  ---  x  '), 'ber-x');
      expect(slugNodeId('a' * 80).length, 40);
    });

    test('names the agent does not have are dropped, with a warning', () {
      final r = norm({
        'thought': 't',
        'entry': 'a',
        'nodes': [
          node('a', {
            'worker': 'gpt-9',
            'tools': ['lookup', 'rm_rf'],
            'mcpServers': ['gh', 'evil'],
            'skills': ['style', 'nope'],
          }),
        ],
        'edges': <Object?>[],
      });
      final a = nodesOf(r.graph).first;
      expect(a['worker'], isNull);
      expect(a['tools'], ['lookup']);
      expect(a['mcpServers'], ['gh']);
      expect(a['skills'], ['style']);
      for (final name in ['gpt-9', 'rm_rf', 'evil', 'nope']) {
        expect(r.warnings.any((w) => w.contains(name)), isTrue, reason: name);
      }
      // Keys a graph has no field for never pass.
      final r2 = norm({
        'thought': 't',
        'entry': 'a',
        'nodes': [
          {...node('a'), 'model': 'x', 'apiKey': 'k', 'approval': 'none'},
        ],
        'edges': <Object?>[],
      });
      expect(nodesOf(r2.graph).first.keys.toList()..sort(), ['id', 'instructions', 'role']);
    });

    test('at most maxNodes nodes - edges to the rest are dropped; visits clamped', () {
      final r = norm({
        'thought': 't',
        'entry': 'n0',
        'nodes': [for (var i = 0; i < 5; i += 1) node('n$i')],
        'edges': [
          {'from': 'n0', 'to': 'n1'},
          {'from': 'n1', 'to': 'n4'},
        ],
        'maxNodeVisits': 50,
      }, maxNodes: 3);
      expect(nodesOf(r.graph).length, 3);
      expect(r.graph['edges'], [
        {'from': 'n0', 'to': 'n1'},
      ]);
      expect(r.graph['maxNodeVisits'], 3);
      expect(r.warnings.any((w) => w.contains('only the first 3')), isTrue);
    });

    test('a review node gets approve / revise; odd edges are made plain', () {
      final r = norm({
        'thought': 't',
        'entry': 'w',
        'nodes': [
          node('w'),
          node('r', {'kind': 'review'}),
        ],
        'edges': [
          {'from': 'w', 'to': 'r', 'when': 'route'},
          {'from': 'w', 'to': 'r', 'when': 'contains'},
          {'from': 'w', 'to': 'r', 'when': 'weird'},
        ],
      });
      expect(
        [for (final x in nodesOf(r.graph)[1]['routes']! as List) (x as Map)['label']],
        ['approve', 'revise'],
      );
      expect(r.graph['edges'], [
        {'from': 'w', 'to': 'r'},
      ]);
    });
  });

  group('check', () {
    test('a node no edge reaches from the entry', () {
      expect(codes(g([node('a'), node('b')], [])), ['unreachable']);
      expect(
        codes(
          g(
            [node('a'), node('b')],
            [
              {'from': 'a', 'to': 'b'},
            ],
          ),
        ),
        isEmpty,
      );
    });

    test('a graph with no last node', () {
      final graph = g(
        [
          node('a'),
          node('b', {
            'routes': [
              {'label': 'x'},
            ],
          }),
        ],
        [
          {'from': 'a', 'to': 'b'},
          {'from': 'b', 'to': 'a', 'when': 'route', 'label': 'x'},
        ],
      );
      expect(codes(graph), contains('no-terminal'));
    });

    test('a loop with no way out, and one that goes round on "always" only', () {
      final noExit = g(
        [
          node('s'),
          node('a'),
          node('b', {
            'routes': [
              {'label': 'x'},
            ],
          }),
          node('end'),
        ],
        [
          {'from': 's', 'to': 'a'},
          {'from': 's', 'to': 'end'},
          {'from': 'a', 'to': 'b'},
          {'from': 'b', 'to': 'a', 'when': 'route', 'label': 'x'},
        ],
      );
      expect(codes(noExit), ['loop-no-exit']);
      final always = g(
        [node('a'), node('b'), node('end')],
        [
          {'from': 'a', 'to': 'b'},
          {'from': 'b', 'to': 'a'},
          {'from': 'b', 'to': 'end'},
        ],
      );
      expect(codes(always), ['loop-unconditional']);
      final fine = g(
        [
          node('a'),
          node('b', {
            'routes': [
              {'label': 'revise'},
              {'label': 'ok'},
            ],
          }),
          node('end'),
        ],
        [
          {'from': 'a', 'to': 'b'},
          {'from': 'b', 'to': 'a', 'when': 'route', 'label': 'revise'},
          {'from': 'b', 'to': 'end', 'when': 'route', 'label': 'ok'},
        ],
      );
      expect(codes(fine), isEmpty);
      final self = g(
        [
          node('a', {
            'routes': [
              {'label': 'again'},
            ],
          }),
          node('end'),
        ],
        [
          {'from': 'a', 'to': 'a'},
          {'from': 'a', 'to': 'end'},
        ],
      );
      expect(codes(self), ['loop-unconditional']);
    });

    test('a review node needs two routes; a route edge names a route of its source', () {
      expect(
        codes(
          g([
            node('r', {
              'kind': 'review',
              'routes': [
                {'label': 'ok'},
              ],
            }),
          ], []),
        ),
        ['review-routes'],
      );
      expect(
        codes(
          g(
            [
              node('a', {
                'routes': [
                  {'label': 'yes'},
                ],
              }),
              node('b'),
            ],
            [
              {'from': 'a', 'to': 'b', 'when': 'route', 'label': 'no'},
            ],
          ),
        ),
        ['route-label'],
      );
    });

    test('a human node only where the agent can ask a person', () {
      final graph = g([
        node('h', {'kind': 'human'}),
      ], []);
      expect(codes(graph), ['human']);
      expect(codes(graph, true), isEmpty);
    });

    test('a secret in a role, instructions or the thought is refused', () {
      expect(
        codes(
          g([
            node('a', {'instructions': 'use $secretKey'}),
          ], []),
        ),
        ['secret'],
      );
      expect(
        codes(
          g([
            node('a', {'role': 'password=hunter22hunter'}),
          ], []),
        ),
        ['secret'],
      );
      expect(
        codes({
          ...g([node('a')], []),
          'thought': 'token: $secretKey',
        }),
        ['secret'],
      );
      expect(graphSecretKind('-----BEGIN RSA PRIVATE KEY-----'), 'private-key');
      expect(graphSecretKind('Write chapter_12_section_3 of the report'), isNull);
      expect(graphSecretKind('aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3h'), 'random-token');
    });
  });

  test('to the engine: names, kinds, edge conditions, limits that stop the run', () {
    final graph = g(
      [
        node('w'),
        node('r', {
          'kind': 'review',
          'routes': [
            {'label': 'ok'},
            {'label': 'no'},
          ],
        }),
        node('e'),
      ],
      [
        {'from': 'w', 'to': 'r'},
        {'from': 'r', 'to': 'w', 'when': 'route', 'label': 'no'},
        {'from': 'r', 'to': 'e', 'when': 'otherwise'},
        {'from': 'r', 'to': 'e', 'when': 'contains', 'text': 'DONE'},
      ],
    );
    final def = graphToPipeline({...graph, 'maxNodeVisits': 9}, maxNodeVisits: 3, maxRuns: 48);
    expect(def['limits'], {'maxNodeVisits': 3, 'maxRuns': 48, 'onLimit': 'stop'});
    expect((def['nodes']! as List)[1]['settings'], {
      'orchestrator': {'kind': 'review'},
    });
    expect(
      [for (final e in def['edges']! as List) (e as Map)['when']],
      [
        {'kind': 'always'},
        {'kind': 'route', 'label': 'no'},
        {'kind': 'otherwise'},
        {'kind': 'contains', 'text': 'DONE'},
      ],
    );
    expect(validatePipeline(def).ok, isTrue);
    expect(
      (graphToPipeline({...graph, 'maxNodeVisits': 2}, maxNodeVisits: 3, maxRuns: 48)['limits']!
          as Map)['maxNodeVisits'],
      2,
    );
    expect([for (final s in graphAsPlan(graph).steps) s.id], ['w', 'r', 'e']);
  });

  test("a node's tools: its own and every tool of its MCP servers; none named = null", () {
    expect(
      nodeToolNames({
        'tools': ['lookup'],
        'mcpServers': ['gh'],
      }, res),
      ['lookup', 'gh__issue', 'gh__pr'],
    );
    expect(nodeToolNames({}, res), isNull);
  });

  test('settings: defaults, bounds, and the mode', () {
    final d = resolveOrchestrator(null);
    expect(d.toJson(), orchestratorDefaults.toJson());
    expect(d.maxNodes, 16);
    expect(d.maxTotalNodes, 32);
    expect(d.maxEdits, 8);
    expect(d.maxNodeVisits, 3);
    Matcher throwsWith(String text) =>
        throwsA(predicate((e) => e is ArgumentError && '${e.message}'.contains(text)));
    expect(
      () => resolveOrchestrator(const OrchestratorConfig(maxNodeVisits: 11)),
      throwsWith('<= 10'),
    );
    expect(() => resolveOrchestrator(const OrchestratorConfig(maxNodes: 0)), throwsWith('>= 1'));
    expect(
      () => resolveOrchestrator(const OrchestratorConfig(maxNodes: 20, maxTotalNodes: 10)),
      throwsWith('at least'),
    );
    expect(
      () => resolveOrchestrator(const OrchestratorConfig(nodeBudgetShare: 0)),
      throwsWith('above 0'),
    );
    expect(
      () => resolveOrchestrator(const OrchestratorConfig(defaultTools: 'every')),
      throwsWith('defaultTools'),
    );
    expect(
      () => resolveOrchestrator(const OrchestratorConfig(nodePlanning: 'yes')),
      throwsWith('nodePlanning'),
    );
    expect(resolveOrchestrator(const OrchestratorConfig(maxNodes: 40)).maxTotalNodes, 40);
    expect(resolveAgentMode(null), 'plan');
    expect(() => resolveAgentMode('graph'), throwsWith('mode must be'));
    expect(resolveOrchestrator(null).reviseOn, ['failure', 'review', 'message']);
    expect(resolveOrchestrator(const OrchestratorConfig(reviseOn: [])).reviseOn, isEmpty);
    expect(
      () => resolveOrchestrator(const OrchestratorConfig(reviseOn: ['always'])),
      throwsWith('reviseOn'),
    );
  });

  test('the catalogue is bounded by characters and says how many it left out', () {
    final many = OrchestratorResources(
      workers: res.workers,
      tools: [
        for (var i = 0; i < 300; i += 1)
          OrchestratorTool(name: 'tool_$i', description: 'x' * 150, readOnly: true),
      ],
      mcpServers: res.mcpServers,
      skills: res.skills,
    );
    final text = renderOrchestratorCatalog(many, 4000);
    expect(text.length, lessThan(4600));
    expect(text, matches(RegExp(r'…and \d+ more')));
    expect(renderOrchestratorCatalog(res), contains('- gh__pr (MCP gh): PR'));
    expect(renderOrchestratorCatalog(res), contains('- lookup [read-only]'));
  });

  group('the last pass, a partial answer, a graph that did not finish', () {
    final review = <String, Object?>{
      'id': 'critic',
      'routes': [
        {'label': 'approve'},
        {'label': 'revise'},
      ],
      'settings': {
        'orchestrator': {'kind': 'review'},
      },
    };
    final loopEdges = <Map<String, Object?>>[
      {
        'from': 'score',
        'to': 'critic',
        'when': {'kind': 'always'},
      },
      {
        'from': 'critic',
        'to': 'score',
        'when': {'kind': 'route', 'label': 'revise'},
      },
      {
        'from': 'critic',
        'to': 'assemble',
        'when': {'kind': 'route', 'label': 'approve'},
      },
    ];
    ({int visit, int? maxVisits, List<Map<String, Object?>>? closedRoutes}) at(
      int visit, [
      List<String> closed = const [],
    ]) => (
      visit: visit,
      maxVisits: 3,
      closedRoutes: [
        for (final l in closed) {'label': l},
      ],
    );

    test('lastPassRoute: a reviewer on its last visit, or with the way back closed, goes on', () {
      expect(lastPassRoute(review, 'revise', at(2), loopEdges), isNull);
      expect(lastPassRoute(review, null, at(2), loopEdges), isNull);
      expect(lastPassRoute(review, 'approve', at(3), loopEdges), isNull);
      expect(lastPassRoute(review, 'revise', at(3), loopEdges)?.route, 'approve');
      expect(lastPassRoute(review, null, at(3), loopEdges)?.reason, contains('no route'));
      final closed = lastPassRoute(review, 'revise', at(2, ['revise']), loopEdges);
      expect(closed?.route, 'approve');
      expect(closed?.reason, contains('way back is closed'));
      expect(lastPassRoute({...review, 'settings': {}}, 'revise', at(3), loopEdges), isNull);
      expect(lastPassRoute(review, 'revise', at(3), loopEdges.sublist(0, 2)), isNull);
      final twoWaysOn = <Map<String, Object?>>[
        {
          'from': 'critic',
          'to': 'a',
          'when': {'kind': 'route', 'label': 'approve'},
        },
        {
          'from': 'critic',
          'to': 'b',
          'when': {'kind': 'route', 'label': 'revise'},
        },
      ];
      expect(lastPassRoute(review, 'revise', at(3), twoWaysOn), isNull);
    });

    test(
      'judgeNodeVisit: a [BLOCKER] of one sentence fails; a cut or substantive answer is partial',
      () {
        final ok = judgeNodeVisit((blocked: false, summary: 'x'), 'the answer');
        expect(ok.text, 'the answer');
        expect(ok.error, isNull);
        final failed = judgeNodeVisit((
          blocked: true,
          summary: 'the data is gone',
        ), 'the data is gone');
        expect(failed.error, contains('could not do its job: the data is gone'));
        final long = '**Итог**\n${'| a | b |\n' * 5}';
        final partial = judgeNodeVisit((blocked: true, summary: long), long);
        expect(partial.partial, 'blocked');
        expect(partial.text, startsWith('**Итог**'));
        expect(partial.text, endsWith(nodePartialNote));
        final big = 'x' * partialAnswerMinChars;
        expect(judgeNodeVisit((blocked: true, summary: big), big).partial, 'blocked');
        const cutSummary =
            "a short line\n[cut off: this step's output reached the output limit before it finished.]";
        final cut = judgeNodeVisit((blocked: true, summary: cutSummary), 'a short line');
        expect(cut.partial, 'cut');
        expect(cut.text, endsWith(nodeCutNote));
        final empty = judgeNodeVisit((
          blocked: true,
          summary: "[cut off: this step's output reached the output limit]",
        ), '');
        expect(empty.error, isNotNull);
      },
    );

    test('renderGraphFailure: the node, its visit, the reason, and what never ran', () {
      final text = renderGraphFailure(
        {
          'nodes': [
            {'id': 'score', 'name': 'Scores'},
            {'id': 'assemble', 'name': 'Builds the table'},
            {'id': 'collect'},
          ],
        },
        ['collect', 'score'],
        message: 'Pipeline node "score" failed (visit 3): the node could not do its job: no data',
        nodeId: 'score',
        visit: 3,
        cause: 'the node could not do its job: no data',
      );
      expect(text, contains('THE GRAPH DID NOT FINISH'));
      expect(
        text,
        contains(
          'Node "Scores" (score) failed on its visit 3: the node could not do its job: no data',
        ),
      );
      expect(
        text,
        contains('Never run, so nothing they make was made: "Builds the table" (assemble).'),
      );
      expect(text.split('\n')[2].contains('collect'), isFalse);
    });

    test('the planner is told: one node per item for parallel work; a reviewer, its last pass', () {
      final system = orchestratorSystemPrompt('CATALOG', maxNodes: 16, maxNodeVisits: 3);
      expect(system, contains('ONE NODE PER ITEM'));
      expect(system, contains('Never one node that does the items one after another'));
      expect(system, contains("a reviewer's last visit approves with what is still open"));
      final role = renderNodeRole({
        'id': 'critic',
        'settings': {
          'orchestrator': {'kind': 'review'},
        },
      });
      expect(role, contains('LAST visit'));
      expect(role, contains('Open (not fixed in this run)'));
      expect(renderNodeRole({'id': 'score'}).contains('LAST visit'), isFalse);
    });
  });

  group('edits', () {
    const eres = OrchestratorResources(
      workers: [
        OrchestratorWorker(name: 'light', description: 'cheap', kind: 'tier'),
        OrchestratorWorker(name: 'far', description: 'a remote agent', kind: 'remote'),
      ],
      tools: [
        OrchestratorTool(name: 'lookup', description: 'Look up', readOnly: true),
        OrchestratorTool(name: 'save', description: 'Save', readOnly: false),
        OrchestratorTool(
          name: 'web_search',
          description: 'Search',
          readOnly: true,
          untrusted: true,
        ),
      ],
    );
    final base = <String, Object?>{
      'thought': 't',
      'entry': 'a',
      'nodes': [
        {
          'id': 'a',
          'role': 'A',
          'instructions': 'do a',
          'tools': ['lookup'],
        },
        {'id': 'b', 'role': 'B', 'instructions': 'do b'},
      ],
      'edges': [
        {'from': 'a', 'to': 'b'},
      ],
    };
    AppliedGraphEdit apply(List<Object?> ops, [Map<String, int> visited = const {}]) =>
        applyGraphEdit(
          base,
          ops,
          visited: visited,
          resources: eres,
          maxTotalNodes: 6,
          maxNodeVisits: 3,
        );
    List<String> issues(AppliedGraphEdit r) => [for (final i in r.issues) i.code];

    test('a node that has run is frozen - never updated, never removed', () {
      expect(
        issues(
          apply(
            [
              {
                'op': 'update_node',
                'id': 'a',
                'node': {'instructions': 'x'},
              },
            ],
            {'a': 1},
          ),
        ),
        ['frozen'],
      );
      expect(
        issues(
          apply(
            [
              {'op': 'remove_node', 'id': 'a'},
            ],
            {'a': 1},
          ),
        ),
        ['frozen'],
      );
      final updated = apply(
        [
          {
            'op': 'update_node',
            'id': 'b',
            'node': {'instructions': 'do b better'},
          },
        ],
        {'a': 1},
      );
      expect(issues(updated), isEmpty);
      expect(nodesOf(updated.graph)[1]['instructions'], 'do b better');
      final removed = apply(
        [
          {
            'op': 'add_node',
            'node': {'id': 'c', 'role': 'C', 'instructions': 'c'},
          },
          {
            'op': 'add_edge',
            'from': ['a'],
            'to': 'c',
          },
          {'op': 'remove_node', 'id': 'b'},
        ],
        {'a': 1},
      );
      expect(issues(removed), isEmpty);
      expect([for (final n in nodesOf(removed.graph)) n['id']], ['a', 'c']);
      expect(removed.added, 1);
    });

    test('add_review makes a review loop and, for a node that ran, enqueues the reviewer', () {
      final r = apply(
        [
          {'op': 'add_review', 'id': 'a'},
        ],
        {'a': 1},
      );
      expect(issues(r), isEmpty);
      final review = nodesOf(r.graph).firstWhere((n) => n['id'] == 'a-review');
      expect(review['kind'], 'review');
      expect(
        [for (final x in review['routes']! as List) (x as Map)['label']],
        ['approve', 'revise'],
      );
      expect(r.graph['edges'], [
        {'from': 'a-review', 'to': 'b', 'when': 'route', 'label': 'approve'},
        {'from': 'a', 'to': 'a-review'},
        {'from': 'a-review', 'to': 'a', 'when': 'route', 'label': 'revise'},
      ]);
      expect(r.enqueue, [
        {
          'nodeId': 'a-review',
          'from': ['a'],
        },
      ]);
    });

    test('enqueue only from nodes that ran; visits at most the ceiling; at most maxTotalNodes', () {
      final ran = {'a': 1};
      expect(
        issues(
          apply([
            {
              'op': 'enqueue',
              'id': 'b',
              'from': ['b'],
            },
          ], ran),
        ),
        ['not-run'],
      );
      expect(
        apply([
          {
            'op': 'enqueue',
            'id': 'b',
            'from': ['a'],
          },
        ], ran).enqueue,
        [
          {
            'nodeId': 'b',
            'from': ['a'],
          },
        ],
      );
      expect(
        issues(
          apply([
            {'op': 'set_visits', 'visits': 4},
          ], ran),
        ),
        ['visits'],
      );
      expect(
        issues(
          apply([
            for (var i = 0; i < 5; i += 1)
              {
                'op': 'add_node',
                'node': {'id': 'n$i', 'role': 'n', 'instructions': 'n'},
              },
          ], ran),
        ),
        contains('max-total-nodes'),
      );
      expect(
        issues(
          apply([
            {
              'op': 'add_node',
              'node': {'id': 'b', 'role': 'x', 'instructions': 'x'},
            },
          ], ran),
        ),
        ['exists'],
      );
    });

    test(
      'the graph after an edit passes every check of a planned graph; unknown names dropped',
      () {
        expect(
          issues(
            apply([
              {
                'op': 'add_edge',
                'from': ['b'],
                'to': 'a',
              },
            ]),
          ),
          contains('no-terminal'),
        );
        final r = apply([
          {
            'op': 'add_node',
            'node': {
              'id': 'c',
              'role': 'C',
              'instructions': 'c',
              'tools': ['rm_rf', 'save'],
            },
          },
          {
            'op': 'add_edge',
            'from': ['b'],
            'to': 'c',
          },
        ]);
        expect(issues(r), isEmpty);
        expect(nodesOf(r.graph)[2]['tools'], ['save']);
        expect(r.warnings.any((w) => w.contains('rm_rf')), isTrue);
        expect(
          issues(
            apply([
              {
                'op': 'add_node',
                'node': {'id': 'c', 'role': 'C', 'instructions': secretKey},
              },
              {
                'op': 'add_edge',
                'from': ['b'],
                'to': 'c',
              },
            ]),
          ),
          ['secret'],
        );
      },
    );

    test('widens: a write or untrusted tool, a remote worker, more visits, a writer run again', () {
      GraphPlan add(Map<String, Object?> n) => apply([
        {'op': 'add_node', 'node': n},
        {
          'op': 'add_edge',
          'from': ['b'],
          'to': 'c',
        },
      ]).graph;
      List<String> widens(
        GraphPlan before,
        GraphPlan after, {
        List<Map<String, Object?>> enqueue = const [],
        int maxNodeVisits = 3,
        String defaultTools = 'read-only',
      }) => graphEditWidens(
        before,
        after,
        enqueue,
        eres,
        maxNodeVisits: maxNodeVisits,
        defaultTools: defaultTools,
      );
      Map<String, Object?> c(Map<String, Object?> extra) => {
        'id': 'c',
        'role': 'c',
        'instructions': 'c',
        ...extra,
      };
      expect(
        widens(
          base,
          add(
            c({
              'tools': ['lookup'],
            }),
          ),
        ),
        isEmpty,
      );
      expect(
        widens(
          base,
          add(
            c({
              'tools': ['save'],
            }),
          ),
        ),
        ['node "c" gets save'],
      );
      expect(
        widens(
          base,
          add(
            c({
              'tools': ['web_search'],
            }),
          ),
        ),
        ['node "c" gets web_search'],
      );
      expect(widens(base, add(c({'worker': 'far'}))), ['node "c" runs on far']);
      expect(widens(base, add(c({})), defaultTools: 'all'), ['node "c" gets save, web_search']);
      expect(widens(base, {...base, 'maxNodeVisits': 3}, maxNodeVisits: 2), [
        'visits per node up to 3',
      ]);
      final writer = {
        ...base,
        'nodes': [
          nodesOf(base)[0],
          {
            ...nodesOf(base)[1],
            'tools': ['save'],
          },
        ],
      };
      expect(
        widens(
          writer,
          writer,
          enqueue: [
            {'nodeId': 'b'},
          ],
        ),
        ['node "b" runs again (it can write)'],
      );
    });

    test('diff: added, changed, removed nodes and edges, as lines', () {
      final after = {
        ...base,
        'nodes': [
          nodesOf(base)[0],
          {'id': 'c', 'role': 'C', 'instructions': 'c'},
        ],
        'edges': [
          {'from': 'a', 'to': 'c', 'when': 'route', 'label': 'go'},
        ],
      };
      expect(renderGraphDiff(graphDiff(base, after)), [
        '+ node c',
        '- node b',
        '+ edge a→c (route: go)',
        '- edge a→b',
      ]);
    });
  });
}
