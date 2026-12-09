// The pipeline engine through `runNode` stubs: no agent, no model - the same cases as the
// TypeScript engine's `tests/pipeline.test.ts` (scheduling, joins, loops, conditions, caps,
// failures, aborts, the reviser, validation, the non-backtracking matcher). A definition is
// untrusted input: the caps, the `otherwise` rule, the condition input bound and the join
// deferral each have a test and a mutation check.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

typedef J = Map<String, Object?>;

List<J> nodes(List<String> ids) => [
  for (final id in ids) {'id': id},
];
J edge(String from, String to, [J? when]) => {'from': from, 'to': to, 'when': ?when};
J graph(String entry, List<J> nodeList, List<J> edges, [J? limits]) => {
  'version': 1,
  'entry': entry,
  'nodes': nodeList,
  'edges': edges,
  'limits': ?limits,
};

class Stubbed {
  Stubbed(this.definition, {this.answers = const {}, this.delays = const {}});
  final J definition;
  final Map<String, Object> answers;
  final Map<String, int> delays;
  final calls = <({String nodeId, PipelineNodeInput input})>[];
  final events = <J>[];

  List<String> order() => [for (final c in calls) c.nodeId];

  Future<PipelineResult> run({
    String input = 'the request',
    AbortSignal? signal,
    String onAbort = 'reject',
    PipelineReviser? revise,
    J? start,
  }) => runPipelineGraph(
    preparePipeline(definition),
    (node, input, ctx) async {
      final id = node['id']! as String;
      calls.add((nodeId: id, input: input));
      final delay = delays[id];
      if (delay != null) await Future<void>.delayed(Duration(milliseconds: delay));
      if (ctx.signal.aborted) throw StateError('aborted');
      final answer = answers[id] ?? '$id output';
      final out = answer is Function
          ? (answer as Object Function(PipelineNodeInput))(input)
          : answer;
      return out is String ? PipelineNodeOutput(text: out) : out as PipelineNodeOutput;
    },
    input: input,
    signal: signal,
    onEvent: events.add,
    onAbort: onAbort,
    revise: revise,
    start: start,
  );
}

List<List<String>> wavesOf(PipelineResult result) {
  final waves = <List<String>>[];
  for (final t in result.trace) {
    if (t['type'] != 'node') continue;
    final w = t['wave']! as int;
    while (waves.length <= w) {
      waves.add([]);
    }
    waves[w].add('${t['nodeId']}#${t['visit']}[${(t['from']! as List).join(',')}]');
  }
  return waves;
}

void main() {
  group('scheduling', () {
    test('a linear chain passes each output to the next node', () async {
      final p = Stubbed(graph('a', nodes(['a', 'b', 'c']), [edge('a', 'b'), edge('b', 'c')]));
      final r = await p.run();
      expect(p.order(), ['a', 'b', 'c']);
      expect(p.calls[1].input.from.single['text'], 'a output');
      expect(r.text, 'c output');
      expect(r.runs, 3);
      expect(r.stoppedBy, isNull);
    });

    test("join 'all' (the default) waits for the longer branch and runs once with both", () async {
      final p = Stubbed(
        graph('a', nodes(['a', 'b', 'c', 'd', 'j']), [
          edge('a', 'b'),
          edge('a', 'c'),
          edge('c', 'd'),
          edge('b', 'j'),
          edge('d', 'j'),
        ]),
      );
      await p.run();
      final joins = p.calls.where((c) => c.nodeId == 'j').toList();
      expect(joins.length, 1);
      expect([for (final f in joins.single.input.from) f['nodeId']], ['b', 'd']);
    });

    test("join 'any' runs the node for every arrival", () async {
      final p = Stubbed(
        graph(
          'a',
          [
            ...nodes(['a', 'b', 'c', 'd']),
            {'id': 'j', 'join': 'any'},
          ],
          [edge('a', 'b'), edge('a', 'c'), edge('c', 'd'), edge('b', 'j'), edge('d', 'j')],
        ),
      );
      await p.run();
      expect(p.calls.where((c) => c.nodeId == 'j').length, 2);
    });

    test('a cycle of mutual waiting resolves - every waiting node runs', () async {
      final p = Stubbed(
        graph(
          'a',
          nodes(['a', 'b', 'c']),
          [edge('a', 'b'), edge('a', 'c'), edge('b', 'c'), edge('c', 'b')],
          {'maxNodeVisits': 1},
        ),
      );
      final r = await p.run();
      expect(p.order()..sort(), ['a', 'b', 'c']);
      expect(r.runs, 3);
      expect(r.stoppedBy, 'maxNodeVisits');
    });

    test("in a loop around the fan-out and the fan-in, join 'all' waits on every pass", () async {
      final p = Stubbed(
        graph(
          'a',
          [
            ...nodes(['a', 'b', 'c', 'd']),
            {'id': 'join', 'name': 'Join'},
          ],
          [
            edge('a', 'b'),
            edge('a', 'c'),
            edge('c', 'd'),
            edge('b', 'join'),
            edge('d', 'join'),
            edge('join', 'a'),
          ],
          {'maxNodeVisits': 2},
        ),
      );
      final r = await p.run();
      expect(wavesOf(r), [
        ['a#1[]'],
        ['b#1[a]', 'c#1[a]'],
        ['d#1[c]'],
        ['join#1[b,d]'],
        ['a#2[join]'],
        ['b#2[a]', 'c#2[a]'],
        ['d#2[c]'],
        ['join#2[b,d]'],
      ]);
      expect([r.runs, r.stoppedBy, r.text], [10, 'maxNodeVisits', 'join output']);
    });

    test('a node after a loop still waits for it to end', () async {
      final p = Stubbed(
        graph('e', nodes(['e', 'a', 'b', 'x']), [
          edge('e', 'a'),
          edge('a', 'b'),
          edge('b', 'a'),
          edge('a', 'x'),
        ]),
      );
      final r = await p.run();
      expect(
        [
          for (final c in p.calls.where((c) => c.nodeId == 'x'))
            [for (final f in c.input.from) f['nodeId']],
        ],
        [
          ['a', 'a', 'a'],
        ],
      );
      expect(p.order(), ['e', 'a', 'b', 'a', 'b', 'a', 'b', 'x']);
      expect(r.stoppedBy, 'maxNodeVisits');
    });

    test('several terminal nodes of the last wave are joined under their names', () async {
      final p = Stubbed(
        graph(
          'a',
          [
            {'id': 'a'},
            {'id': 'b', 'name': 'Bee'},
            {'id': 'c'},
          ],
          [edge('a', 'b'), edge('a', 'c')],
        ),
      );
      final r = await p.run();
      expect(r.text, '## Bee\n\nb output\n\n## c\n\nc output');
    });
  });

  group('conditions', () {
    test('contains, matches, route, otherwise', () async {
      final p = Stubbed(
        graph(
          'a',
          [
            {
              'id': 'a',
              'routes': [
                {'label': 'yes'},
                {'label': 'no'},
              ],
            },
            ...nodes(['c', 'm', 'r', 'o', 'n']),
          ],
          [
            edge('a', 'c', {'kind': 'contains', 'text': 'HELLO'}),
            edge('a', 'm', {'kind': 'matches', 'pattern': r'^h\w+o$', 'flags': 'i'}),
            edge('a', 'r', {'kind': 'route', 'label': 'yes'}),
            edge('a', 'n', {'kind': 'route', 'label': 'no'}),
            edge('a', 'o', {'kind': 'otherwise'}),
          ],
        ),
        answers: {
          'a': const PipelineNodeOutput(text: 'Hello', route: 'yes', reason: '  because  '),
        },
      );
      final r = await p.run();
      expect(p.order().toSet(), {'a', 'c', 'm', 'r'});
      final finished = p.events.firstWhere((e) => e['type'] == 'pipeline.node.finished');
      expect(finished['route'], 'yes');
      expect(finished['reason'], 'because');
      expect(r.outputs['a']!.single['route'], 'yes');
    });

    test('"otherwise" fires only when no other edge did; an unknown label is no route', () async {
      final p = Stubbed(
        graph(
          'a',
          [
            {
              'id': 'a',
              'routes': [
                {'label': 'yes'},
              ],
            },
            ...nodes(['r', 'o']),
          ],
          [
            edge('a', 'r', {'kind': 'route', 'label': 'yes'}),
            edge('a', 'o', {'kind': 'otherwise'}),
          ],
        ),
        answers: {'a': const PipelineNodeOutput(text: 'x', route: 'Yes!', reason: 'r')},
      );
      await p.run();
      expect(p.order(), ['a', 'o']);
      final finished = p.events.firstWhere((e) => e['type'] == 'pipeline.node.finished');
      expect(finished.containsKey('route'), isFalse);
      expect(finished.containsKey('reason'), isFalse);
    });

    test('conditions look at a bounded prefix of the output', () {
      final long = '${'x' * PipelineLimits.conditionInputChars}NEEDLE';
      expect(
        testPipelineCondition({'kind': 'contains', 'text': 'needle'}, (text: long, route: null)),
        isFalse,
      );
      expect(
        testPipelineCondition({'kind': 'matches', 'pattern': 'NEEDLE'}, (text: long, route: null)),
        isFalse,
      );
      expect(
        testPipelineCondition(
          {'kind': 'contains', 'text': 'needle'},
          (text: 'a NEEDLE', route: null),
        ),
        isTrue,
      );
      expect(
        testPipelineCondition(
          {'kind': 'contains', 'text': 'needle', 'caseSensitive': true},
          (text: 'a NEEDLE', route: null),
        ),
        isFalse,
      );
    });

    test('matches agrees with RegExp on the supported syntax', () {
      final cases = <(String, String, String)>[
        ('abc', '', 'xxabcxx'),
        (r'^\d{3}-\d{2}$', '', '123-45'),
        (r'^\d{3}-\d{2}$', '', '123-456'),
        ('colou?r', '', 'color'),
        ('(cat|dog)s', '', 'dogs'),
        (r'\bword\b', '', 'a word here'),
        (r'\bword\b', '', 'swordfish'),
        ('[^a-z]+', '', 'abc'),
        ('[a-c]{2,3}', '', 'xxbcay'),
        ('APPROVED', 'i', 'Verdict: approved'),
        ('^end', 'm', 'start\nend'),
        ('^end', '', 'start\nend'),
        ('a.b', '', 'a\nb'),
        ('a.b', 's', 'a\nb'),
        (r'(?:ab)+$', '', 'xababab'),
        (r'\u{1F600}', 'u', 'smile 😀'),
        (r'x\x41y', '', 'xAy'),
        ('a{2}', '', 'a'),
      ];
      for (final (pattern, flags, text) in cases) {
        final want = RegExp(
          pattern,
          caseSensitive: !flags.contains('i'),
          multiLine: flags.contains('m'),
          dotAll: flags.contains('s'),
          unicode: flags.contains('u'),
        ).hasMatch(text);
        expect(
          testPipelineCondition(
            {'kind': 'matches', 'pattern': pattern, 'flags': flags},
            (text: text, route: null),
          ),
          want,
          reason: '/$pattern/$flags on "$text"',
        );
      }
    });

    test('a catastrophic pattern runs in bounded time', () {
      final watch = Stopwatch()..start();
      final hit = testPipelineCondition(
        {'kind': 'matches', 'pattern': r'(a+)+$'},
        (text: '${'a' * 5000}!', route: null),
      );
      expect(hit, isFalse);
      expect(watch.elapsedMilliseconds, lessThan(5000));
    });
  });

  group('caps', () {
    J loop([J? limits]) => graph(
      'w',
      [
        {
          'id': 'r',
          'routes': [
            {'label': 'again'},
            {'label': 'done'},
          ],
        },
        ...nodes(['w', 'end']),
      ],
      [
        edge('w', 'r'),
        edge('r', 'w', {'kind': 'route', 'label': 'again'}),
        edge('r', 'end', {'kind': 'route', 'label': 'done'}),
      ],
      limits,
    );

    test('a loop that never ends is stopped by maxNodeVisits (default 3), reported', () async {
      final p = Stubbed(
        loop(),
        answers: {'r': const PipelineNodeOutput(text: 'no', route: 'again')},
      );
      final r = await p.run();
      expect(p.order(), ['w', 'r', 'w', 'r', 'w', 'r']);
      expect(r.stoppedBy, 'maxNodeVisits');
      final skipped = p.events.where((e) => e['type'] == 'pipeline.node.skipped').single;
      expect(skipped, {
        'type': 'pipeline.node.skipped',
        'nodeId': 'w',
        'from': ['r'],
        'reason': 'maxNodeVisits',
      });
      // The last visit knows it is the last, and that "again" is closed.
      final last = p.calls.last.input;
      expect(last.visit, 3);
      expect(last.maxVisits, 3);
      expect(last.closedRoutes, [
        {
          'label': 'again',
          'to': ['w'],
        },
      ]);
      expect(
        renderPipelineNodeInput(last),
        contains('(This is visit 3 of this step, of at most 3: its LAST visit in this run.)'),
      );
    });

    test('maxRuns stops the whole pipeline at exactly that many runs', () async {
      final p = Stubbed(
        loop({'maxRuns': 4, 'maxNodeVisits': 10}),
        answers: {'r': const PipelineNodeOutput(text: 'no', route: 'again')},
      );
      final r = await p.run();
      expect(r.runs, 4);
      expect(p.calls.length, 4);
      expect(r.stoppedBy, 'maxRuns');
    });

    test("onLimit 'stop' ends the run at the first refused activation", () async {
      final p = Stubbed(
        graph(
          'a',
          nodes(['a', 'b', 'c']),
          [edge('a', 'b'), edge('a', 'c')],
          {'maxRuns': 1, 'onLimit': 'stop'},
        ),
      );
      final r = await p.run();
      expect(p.order(), ['a']);
      expect(r.stoppedBy, 'maxRuns');
      expect(p.events.where((e) => e['type'] == 'pipeline.node.skipped').length, 2);
    });
  });

  test("onLimit 'stop' vs 'continue': a refused loop ends the run, or the rest goes on", () async {
    J def(String onLimit) => graph(
      'a',
      nodes(['a', 'x', 'y', 'z', 'w']),
      [edge('a', 'x'), edge('a', 'y'), edge('x', 'x'), edge('y', 'z'), edge('z', 'w')],
      {'maxNodeVisits': 2, 'onLimit': onLimit},
    );
    final stop = Stubbed(def('stop'));
    await stop.run();
    expect(stop.order(), isNot(contains('w')));
    final go = Stubbed(def('continue'));
    await go.run();
    expect(go.order(), contains('w'));
  });

  test('two edges to the same node carry the output once', () async {
    final p = Stubbed(
      graph('a', nodes(['a', 'b']), [
        edge('a', 'b'),
        edge('a', 'b', {'kind': 'always'}),
      ]),
    );
    await p.run();
    expect([for (final f in p.calls.last.input.from) f['nodeId']], ['a']);
  });

  test('a repeat count above 1000 is refused, even of nothing', () {
    final v = validatePipeline(
      graph('a', nodes(['a', 'b']), [
        edge('a', 'b', {'kind': 'matches', 'pattern': '(?:){2000}'}),
      ]),
    );
    expect(v.errors.single.message, contains('a repeat count above 1000'));
  });

  group('failures and aborts', () {
    test('a node that throws fails the run with a PipelineNodeError', () async {
      final p = Stubbed(
        graph('a', nodes(['a', 'b']), [edge('a', 'b')]),
        answers: {'a': (PipelineNodeInput _) => throw StateError('boom')},
      );
      await expectLater(
        p.run(),
        throwsA(
          isA<PipelineNodeError>()
              .having((e) => e.nodeId, 'nodeId', 'a')
              .having((e) => e.message, 'message', contains('boom')),
        ),
      );
      expect(p.events.any((e) => e['type'] == 'pipeline.node.failed'), isTrue);
      expect(p.order(), ['a']);
    });

    test('an abort settles at once: rejects by default, resolves with onAbort resolve', () async {
      for (final mode in ['reject', 'resolve']) {
        final p = Stubbed(graph('a', nodes(['a', 'b']), [edge('a', 'b')]), delays: {'a': 2000});
        final c = AbortController();
        Timer(const Duration(milliseconds: 50), c.abort);
        final watch = Stopwatch()..start();
        if (mode == 'reject') {
          await expectLater(p.run(signal: c.signal), throwsA(isA<AbortError>()));
        } else {
          final r = await p.run(signal: c.signal, onAbort: 'resolve');
          expect(r.stoppedBy, 'aborted');
        }
        expect(watch.elapsedMilliseconds, lessThan(1500));
        expect(p.events.last, {'type': 'pipeline.finished', 'stoppedBy': 'aborted', 'runs': 1});
      }
    });

    test('a visit that says it failed: without a reviser it fails the run', () async {
      final p = Stubbed(
        graph('a', nodes(['a', 'b']), [edge('a', 'b')]),
        answers: {'a': const PipelineNodeOutput(text: '', failed: 'no file')},
      );
      await expectLater(p.run(), throwsA(isA<PipelineNodeError>()));
    });
  });

  group('the reviser', () {
    test('a failed visit asks it; finish ends the run; no revision fails it', () async {
      final views = <PipelineRevisionView>[];
      final p = Stubbed(
        graph('a', nodes(['a', 'b']), [edge('a', 'b')]),
        answers: {'a': const PipelineNodeOutput(text: '', failed: 'no file')},
      );
      await expectLater(
        p.run(
          revise: (view) {
            views.add(view);
            return null;
          },
        ),
        throwsA(isA<PipelineNodeError>()),
      );
      expect(views.single.failed.single['error'], 'no file');
      final q = Stubbed(
        graph('a', nodes(['a', 'b']), [edge('a', 'b')]),
        answers: {'a': const PipelineNodeOutput(text: '', failed: 'no file')},
      );
      final r = await q.run(revise: (_) => const PipelineRevision(finish: true));
      expect(q.order(), ['a']);
      expect(r.runs, 1);
    });

    test('a new definition and an enqueue from a finished visit', () async {
      final p = Stubbed(graph('a', nodes(['a']), []));
      var asked = 0;
      final r = await p.run(
        revise: (view) {
          asked += 1;
          if (view.version > 1) return null;
          return PipelineRevision(
            definition: graph('a', nodes(['a', 'fix']), [edge('a', 'fix')]),
            enqueue: [
              {
                'nodeId': 'fix',
                'from': ['a'],
              },
            ],
            reason: 'add a fixer',
          );
        },
      );
      expect(p.order(), ['a', 'fix']);
      expect(r.text, 'fix output');
      expect(p.events.firstWhere((e) => e['type'] == 'pipeline.revised')['version'], 2);
      expect(asked, greaterThanOrEqualTo(2));
    });
  });

  test('a run may start at a node, handed the outputs it got before', () async {
    final p = Stubbed(graph('a', nodes(['a', 'b', 'c']), [edge('a', 'b'), edge('b', 'c')]));
    final r = await p.run(
      start: {
        'nodeId': 'b',
        'from': [
          {'nodeId': 'a', 'text': 'earlier'},
        ],
      },
    );
    expect(p.order(), ['b', 'c']);
    expect(p.calls.first.input.from.single['text'], 'earlier');
    expect(r.text, 'c output');
  });

  group('validation', () {
    test('a well-formed definition has no errors and no warnings', () {
      final v = validatePipeline(graph('a', nodes(['a', 'b']), [edge('a', 'b')]));
      expect(v.ok, isTrue);
      expect(v.warnings, isEmpty);
    });

    test('errors, each with its code', () {
      List<String> codes(Object? def) => [for (final e in validatePipeline(def).errors) e.code];
      expect(codes('x'), ['definition']);
      expect(
        codes({
          'version': 2,
          'entry': 'a',
          'nodes': nodes(['a']),
          'edges': [],
        }),
        ['version'],
      );
      expect(codes(graph('a', [], [])), containsAll(['nodes', 'entry']));
      expect(codes(graph('z', nodes(['a']), [])), ['entry']);
      expect(codes(graph('a', nodes(['a', 'a']), [])), ['node.duplicate']);
      expect(
        codes(
          graph('a', [
            {'id': 'a', 'join': 'some'},
          ], []),
        ),
        ['node.join'],
      );
      expect(codes(graph('a', nodes(['a']), [edge('a', 'zz')])), ['edge.to']);
      expect(
        codes(
          graph('a', nodes(['a', 'b']), [
            edge('a', 'b', {'kind': 'route', 'label': 'nope'}),
          ]),
        ),
        ['edge.route'],
      );
      expect(
        codes(
          graph('a', nodes(['a', 'b']), [
            edge('a', 'b', {'kind': 'otherwise'}),
            edge('a', 'b', {'kind': 'otherwise'}),
          ]),
        ),
        ['edge.otherwise'],
      );
      expect(
        codes(
          graph('a', nodes(['a', 'b']), [
            edge('a', 'b', {'kind': 'matches', 'pattern': r'(\w)\1'}),
          ]),
        ),
        ['edge.pattern'],
      );
      expect(
        codes(
          graph('a', nodes(['a', 'b']), [
            edge('a', 'b', {'kind': 'matches', 'pattern': 'x', 'flags': 'g'}),
          ]),
        ),
        ['edge.pattern'],
      );
      expect(
        codes(
          graph('a', nodes(['a', 'b']), [
            edge('a', 'b', {'kind': 'matches', 'pattern': '(?=x)'}),
          ]),
        ),
        ['edge.pattern'],
      );
      expect(
        codes(
          graph('a', nodes(['a', 'b']), [
            edge('a', 'b', {'kind': 'matches', 'pattern': 'a{2000}'}),
          ]),
        ),
        ['edge.pattern'],
      );
      expect(
        codes(
          graph('a', nodes(['a', 'b']), [
            edge('a', 'b', {'kind': 'matches', 'pattern': '(a{100}){100}'}),
          ]),
        ),
        ['edge.pattern'],
      );
      expect(codes(graph('a', nodes(['a']), [], {'maxNodeVisits': 0})), ['limits']);
      expect(codes(graph('a', nodes(['a']), [], {'maxRuns': 1001})), ['limits']);
      expect(codes(graph('a', nodes(['a']), [], {'onLimit': 'halt'})), ['limits']);
      expect(
        codes(graph('a', nodes(['a']), [for (var i = 0; i < 1001; i++) edge('a', 'a')])),
        contains('edges'),
      );
    });

    test('warnings: unreachable, unused routes, a loop', () {
      final v = validatePipeline(
        graph(
          'a',
          [
            {
              'id': 'a',
              'routes': [
                {'label': 'x'},
              ],
            },
            ...nodes(['b', 'lost']),
          ],
          [edge('a', 'b'), edge('b', 'a')],
        ),
      );
      expect([for (final w in v.warnings) w.code], ['routes.unused', 'unreachable', 'cycle']);
      expect(
        () => preparePipeline(graph('z', nodes(['a']), [])),
        throwsA(isA<PipelineValidationError>()),
      );
    });

    test('every edge has an id (its own, or e<position>)', () {
      final n = normalizePipeline(
        graph('a', nodes(['a', 'b']), [
          edge('a', 'b'),
          {'id': 'mine', 'from': 'b', 'to': 'a'},
        ]),
      );
      expect([for (final e in n['edges']! as List) (e as Map)['id']], ['e0', 'mine']);
    });
  });

  test('the route call: the prompt, the label, the reason', () {
    final node = {
      'id': 'review',
      'name': 'Reviewer',
      'instructions': 'Review it.',
      'routes': [
        {'label': 'approved', 'description': 'It is right'},
        {'label': 'changes'},
      ],
    };
    final prompt = renderPipelineRoutePrompt(node, 'Verdict: approved');
    expect(prompt, startsWith('Step: Reviewer\n\nIts role:\nReview it.\n\nRoutes:\n'));
    expect(prompt, contains('- approved: It is right\n- changes'));
    expect(matchPipelineRoute(node, '"Approved".'), 'approved');
    expect(matchPipelineRoute(node, '{"route": "changes"}'), 'changes');
    expect(matchPipelineRoute(node, {'route': 'nope'}), isNull);
    expect(pipelineRouteReason('{"route":"x","reason":"  it  works "}'), 'it works');
    expect(pipelineRouteReason('plain'), isNull);
  });
}
