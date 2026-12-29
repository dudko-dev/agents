// One agent, several runs at once (a host with more than one chat answering): what a run's tools
// are told of it, how a consent mode chosen for one run treats the others, and the time a call
// spends waiting behind another run's call on an MCP server that takes one at a time. The same
// cases as the browser core's tests/several-runs.test.ts.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/mcp_servers.dart';

class _Model extends LanguageModel {
  _Model(this.reply);
  final List<StreamPart> Function(ModelCallOptions o) reply;
  @override
  String get provider => 'test';
  @override
  String get modelId => 'scripted';
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    for (final part in reply(options)) {
      yield part;
    }
  }
}

const _done = FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 1, outputTokens: 1));
const _more = FinishPart(finishReason: 'tool-calls', usage: Usage(inputTokens: 1, outputTokens: 1));

List<StreamPart> _say(String text) => [TextDeltaPart(text), _done];

/// A script per run: the executor's rounds of tool calls, by the mark in its goal.
typedef _Scripts = Map<String, List<List<(String, Map<String, Object?>)>>>;

_Model _scripted(_Scripts scripts, {List<StreamPart>? Function(String system, String user)? own}) =>
    _Model((o) {
      final system = o.system ?? '';
      final user = [
        for (final m in o.messages)
          if (m.role == 'user') m.text,
      ].join('\n');
      final said = own?.call(system, user);
      if (said != null) return said;
      final role = RegExp(r'You are the ([A-Za-z]+)').firstMatch(system)?.group(1)?.toUpperCase();
      switch (role) {
        case 'PLANNER':
          return _say(
            jsonEncode({
              'thought': 'Plan.',
              'steps': [
                {'description': 'Do it'},
              ],
            }),
          );
        case 'REPLANNER':
          return _say(jsonEncode({'decision': 'finish', 'reason': 'done'}));
        case 'SYNTHESIZER':
          return _say('All done.');
      }
      // The innermost mark wins: a helper's task carries its own, not its caller's.
      final mark = ['[[H]]', '[[A]]', '[[B]]', '[[C]]'].firstWhere(user.contains, orElse: () => '');
      final round = o.messages.where((m) => m.role == 'tool').length;
      final rounds = scripts[mark];
      if (rounds == null || round >= rounds.length) return _say('Done.');
      return [
        for (final (i, call) in rounds[round].indexed)
          ToolCallStreamPart(
            toolCallId: 'c$round-$i',
            toolName: call.$1,
            inputText: jsonEncode(call.$2),
          ),
        _more,
      ];
    });

const _none = <String, Object?>{'type': 'object', 'properties': <String, Object?>{}};

AgentTool _tool(FutureOr<Object?> Function(ToolCallOptions options) run, {bool readOnly = false}) =>
    defineTool(
      description: 'A tool.',
      inputSchema: _none,
      readOnly: readOnly,
      execute: (_, o) => run(o),
    );

/// Every event of a run as JSON, the helpers' and children's unwrapped (a graph node's arrive as
/// JSON already).
Iterable<Map<Object?, Object?>> _flatten(Iterable<AgentEvent> events) sync* {
  Iterable<Map<Object?, Object?>> walk(Object? event) sync* {
    final e = event is AgentEvent ? event.toJson() : event as Map<Object?, Object?>;
    yield e;
    if (e['type'] == 'subagent.event') yield* walk(e['event']);
  }

  for (final e in events) {
    yield* walk(e);
  }
}

/// The tools a run's events say were asked about.
List<String> _asked(List<AgentEvent> events) => [
  for (final e in _flatten(events))
    if (e['type'] == 'tool.approval-requested') '${e['name']}',
];

/// The tools a run's events say were refused, with the reason.
List<String> _refused(List<AgentEvent> events) => [
  for (final e in _flatten(events))
    if (e['type'] == 'tool.approval-resolved' && e['approved'] == false)
      '${e['name']}: ${e['reason']}',
];

/// Whether each call of [tool] a run's events report went through.
List<Object?> _resultsOf(List<AgentEvent> events, String tool) => [
  for (final e in _flatten(events))
    if (e['type'] == 'step.tool-result' && e['name'] == tool) e['ok'],
];

({List<AgentEvent> events, Future<RunResult> done}) _run(
  Agent agent,
  String goal, {
  String? runId,
  String? sessionId,
  ToolApprovalMode? mode,
  AbortSignal? signal,
}) {
  final events = <AgentEvent>[];
  final done = agent.run(
    goal,
    RunOptions(
      onEvent: events.add,
      runId: runId,
      sessionId: sessionId,
      toolApprovalMode: mode,
      signal: signal,
    ),
  );
  return (events: events, done: done);
}

/// An agent whose runs call `gate` (read-only, held until the test opens it), `look` (read-only)
/// and then `write`: what happens to them is what the mode decides.
class _Gated {
  _Gated._(this.agent, this.inGate, this._open, this.written);
  final Agent agent;

  /// Completes once every run is waiting in `gate`.
  final Future<void> inGate;
  final Completer<void> _open;
  final List<String> written;

  void open() => _open.complete();

  static Future<_Gated> make(ToolApprovalMode mode, int runs) async {
    final open = Completer<void>();
    final all = Completer<void>();
    var waiting = 0;
    final written = <String>[];
    final rounds = [
      [('gate', <String, Object?>{})],
      [('look', <String, Object?>{})],
      [('write', <String, Object?>{})],
    ];
    final agent = await createAgent(
      AgentConfig(
        model: _scripted({'[[A]]': rounds, '[[B]]': rounds, '[[C]]': rounds}),
        toolMode: 'native',
        logLevel: 'silent',
        tools: {
          'gate': _tool(readOnly: true, (_) async {
            waiting += 1;
            if (waiting == runs) all.complete();
            await open.future;
            return 'ok';
          }),
          'look': _tool(readOnly: true, (_) => 'ok'),
          'write': _tool((o) {
            written.add(toolRunContextOf(o)?.runId ?? '?');
            return 'ok';
          }),
        },
        toolApproval: ToolApprovalConfig(
          mode: mode,
          onRequest: (_, _) => const ToolApprovalDecision(true),
        ),
      ),
    );
    return _Gated._(agent, all.future, open, written);
  }
}

void main() {
  group('the session a tool is told of', () {
    test('two runs at once, and a run that names none', () async {
      final seen = <String, String?>{};
      final together = Completer<void>();
      var inside = 0;
      final calls = [
        [('whoami', <String, Object?>{})],
      ];
      final agent = await createAgent(
        AgentConfig(
          model: _scripted({'[[A]]': calls, '[[B]]': calls, '[[C]]': calls}),
          toolMode: 'native',
          sessionId: 'chat-default',
          logLevel: 'silent',
          tools: {
            'whoami': _tool(readOnly: true, (o) async {
              inside += 1;
              if (inside == 2) together.complete();
              await together.future;
              final run = toolRunContextOf(o)!;
              seen[run.runId!] = run.sessionId;
              return 'ok';
            }),
          },
        ),
      );
      await Future.wait([
        _run(agent, '[[A]] who', runId: 'run-a', sessionId: 'chat-a').done,
        _run(agent, '[[B]] who', runId: 'run-b', sessionId: 'chat-b').done,
      ]);
      await _run(agent, '[[C]] who', runId: 'run-c').done;
      expect(seen, {'run-a': 'chat-a', 'run-b': 'chat-b', 'run-c': 'chat-default'});
    });

    test("a helper's and a subagent's tools are told their caller's", () async {
      final sessions = <String?>[];
      final note = _tool(readOnly: true, (o) {
        sessions.add(toolRunContextOf(o)?.sessionId);
        return 'ok';
      });
      final child = _scripted({
        '[[H]]': [
          [('own', <String, Object?>{}), ('host', <String, Object?>{})],
        ],
      });
      final agent = await createAgent(
        AgentConfig(
          model: _scripted({
            '[[A]]': [
              [
                (
                  'spawn_subagent',
                  {
                    'task': '[[H]] note',
                    'tools': ['note'],
                  },
                ),
                ('researcher', {'task': '[[H]] note'}),
              ],
            ],
            '[[H]]': [
              [('note', <String, Object?>{})],
            ],
          }),
          toolMode: 'native',
          logLevel: 'silent',
          subagents: const SubagentsConfig(dynamic: true),
          tools: {
            'note': note,
            'researcher': createSubagentTool(
              SubagentToolOptions(
                name: 'researcher',
                description: 'Delegate a task',
                config: AgentConfig(
                  model: child,
                  toolMode: 'native',
                  logLevel: 'silent',
                  tools: {'own': note},
                ),
                tools: {'host': note},
              ),
            ),
          },
        ),
      );
      await _run(agent, '[[A]] delegate', sessionId: 'chat-a').done;
      expect(sessions, ['chat-a', 'chat-a', 'chat-a']);
    });
  });

  group('the consent mode, per run', () {
    test('a looser mode given to one run approves nothing of another', () async {
      final g = await _Gated.make(ToolApprovalMode.askWrites, 2);
      final a = _run(g.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
      final b = _run(g.agent, '[[B]] write', runId: 'run-b', sessionId: 'b');
      await g.inGate;
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-b'));
      g.open();
      await Future.wait([a.done, b.done]);
      expect(_asked(a.events), ['write']);
      expect(_asked(b.events), isEmpty);
      expect(g.agent.toolApprovalMode, ToolApprovalMode.autopilot);
      final c = _run(g.agent, '[[C]] write', sessionId: 'c');
      await c.done;
      expect(_asked(c.events), isEmpty);
    });

    test('a looser mode that names no run loosens neither of two, and starts the next', () async {
      final g = await _Gated.make(ToolApprovalMode.askWrites, 2);
      final a = _run(g.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
      final b = _run(g.agent, '[[B]] write', runId: 'run-b', sessionId: 'b');
      await g.inGate;
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot);
      g.open();
      await Future.wait([a.done, b.done]);
      expect(
        [_asked(a.events), _asked(b.events)],
        [
          ['write'],
          ['write'],
        ],
      );
      final c = _run(g.agent, '[[C]] write', sessionId: 'c');
      await c.done;
      expect(_asked(c.events), isEmpty);
    });

    for (final named in [false, true]) {
      test(
        'a stricter mode applies to every run at once (${named ? 'named' : 'unnamed'})',
        () async {
          final g = await _Gated.make(ToolApprovalMode.autopilot, 2);
          final a = _run(g.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
          final b = _run(g.agent, '[[B]] write', runId: 'run-b', sessionId: 'b');
          await g.inGate;
          g.agent.setToolApprovalMode(
            ToolApprovalMode.readOnly,
            forRun: named ? (runId: 'run-b') : null,
          );
          g.open();
          await Future.wait([a.done, b.done]);
          for (final events in [a.events, b.events]) {
            expect(_refused(events), ['write: the agent is in read-only mode']);
          }
          expect(g.written, isEmpty);
        },
      );
    }

    test('a chat with no run: a looser mode chosen in it loosens no run that is going', () async {
      final g = await _Gated.make(ToolApprovalMode.askWrites, 1);
      final a = _run(g.agent, '[[A]] write', runId: 'run-a');
      await g.inGate;
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: null));
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-that-is-over'));
      g.open();
      await a.done;
      expect(_asked(a.events), ['write']);
    });

    test('with one run going, a looser mode applies to it, as before', () async {
      final g = await _Gated.make(ToolApprovalMode.askWrites, 1);
      final a = _run(g.agent, '[[A]] write', runId: 'run-a');
      await g.inGate;
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot);
      g.open();
      await a.done;
      expect(_asked(a.events), isEmpty);
      expect(g.written, ['run-a']);
    });

    test('a run that was stopped is not one of the runs going', () async {
      final g = await _Gated.make(ToolApprovalMode.askWrites, 2);
      final stop = AbortController();
      final stopped = _run(g.agent, '[[A]] write', sessionId: 'a', signal: stop.signal);
      final b = _run(g.agent, '[[B]] write', sessionId: 'b');
      await g.inGate;
      stop.abort();
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot);
      g.open();
      await Future.wait([stopped.done, b.done]);
      expect(_asked(b.events), isEmpty);
    });

    test('a mode chosen before a run has started reaches it: named, or stricter', () async {
      final named = await _Gated.make(ToolApprovalMode.askWrites, 1);
      final first = _run(named.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
      await named.inGate;
      final second = _run(named.agent, '[[B]] write', runId: 'run-b', sessionId: 'b');
      named.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-b'));
      named.open();
      await Future.wait([first.done, second.done]);
      expect(
        [_asked(first.events), _asked(second.events)],
        [
          ['write'],
          <String>[],
        ],
      );

      final own = await _Gated.make(ToolApprovalMode.askWrites, 1);
      final c = _run(own.agent, '[[C]] write', mode: ToolApprovalMode.autopilot);
      own.agent.setToolApprovalMode(ToolApprovalMode.readOnly);
      own.open();
      await c.done;
      expect(_refused(c.events), ['write: the agent is in read-only mode']);
    });

    test("a run's own mode is that run's alone", () async {
      final g = await _Gated.make(ToolApprovalMode.askWrites, 2);
      final a = _run(g.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
      final b = _run(
        g.agent,
        '[[B]] write',
        runId: 'run-b',
        sessionId: 'b',
        mode: ToolApprovalMode.autopilot,
      );
      await g.inGate;
      expect(g.agent.toolApprovalMode, ToolApprovalMode.askWrites);
      g.open();
      await Future.wait([a.done, b.done]);
      expect(
        [_asked(a.events), _asked(b.events)],
        [
          ['write'],
          <String>[],
        ],
      );
      expect(g.written..sort(), ['run-a', 'run-b']);
    });

    test('askAll and then readOnly: the other run is still asked about reads', () async {
      final g = await _Gated.make(ToolApprovalMode.askAll, 2);
      final a = _run(g.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
      final b = _run(g.agent, '[[B]] write', runId: 'run-b', sessionId: 'b');
      await g.inGate;
      g.agent.setToolApprovalMode(ToolApprovalMode.readOnly, forRun: (runId: 'run-b'));
      g.open();
      await Future.wait([a.done, b.done]);
      expect(g.written, isEmpty);
      for (final events in [a.events, b.events]) {
        expect(_refused(events), ['write: the agent is in read-only mode']);
      }
      expect(_asked(a.events), ['gate', 'look']);
      expect(_asked(b.events), ['gate']);
    });

    test("a helper is asked as its own run is, not as the agent's last choice says", () async {
      final open = Completer<void>();
      final all = Completer<void>();
      var waiting = 0;
      final spawn = [
        [('gate', <String, Object?>{})],
        [
          (
            'spawn_subagent',
            <String, Object?>{
              'task': '[[H]] write',
              'tools': ['write'],
            },
          ),
        ],
      ];
      final agent = await createAgent(
        AgentConfig(
          model: _scripted({
            '[[A]]': spawn,
            '[[B]]': spawn,
            '[[H]]': [
              [('write', <String, Object?>{})],
            ],
          }),
          toolMode: 'native',
          logLevel: 'silent',
          subagents: const SubagentsConfig(dynamic: DynamicSubagentsConfig(defaultTools: 'all')),
          tools: {
            'gate': _tool(readOnly: true, (_) async {
              waiting += 1;
              if (waiting == 2) all.complete();
              await open.future;
              return 'ok';
            }),
            'write': _tool((_) => 'ok'),
          },
          toolApproval: ToolApprovalConfig(
            mode: ToolApprovalMode.askWrites,
            onRequest: (_, _) => const ToolApprovalDecision(true),
          ),
        ),
      );
      final a = _run(agent, '[[A]] delegate', runId: 'run-a', sessionId: 'a');
      final b = _run(agent, '[[B]] delegate', runId: 'run-b', sessionId: 'b');
      await all.future;
      agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-b'));
      open.complete();
      await Future.wait([a.done, b.done]);
      expect(
        [_asked(a.events), _asked(b.events)],
        [
          ['write'],
          <String>[],
        ],
      );
    });

    test("an Orchestrator's nodes and graph edit are its own run's", () async {
      final graph = jsonEncode({
        'thought': 'Build, then ship.',
        'entry': 'build',
        'nodes': [
          {
            'id': 'build',
            'role': 'Builds',
            'instructions': 'Build it.',
            'tools': ['gate', 'write'],
          },
          {'id': 'ship', 'role': 'Ships', 'instructions': 'Ship it.'},
        ],
        'edges': [
          {'from': 'build', 'to': 'ship'},
        ],
      });
      // Gives the new node a tool that may write: a widening edit, which askWrites asks about.
      final edit = jsonEncode({
        'mode': 'edit',
        'reason': 'build failed: a fixer, then ship',
        'ops': [
          {
            'op': 'add_node',
            'node': {
              'id': 'fixer',
              'role': 'Fixes',
              'instructions': 'Fix.',
              'tools': ['save'],
            },
          },
          {
            'op': 'add_edge',
            'from': ['fixer'],
            'to': 'ship',
          },
          {
            'op': 'enqueue',
            'id': 'fixer',
            'from': ['build'],
          },
        ],
      });
      final open = Completer<void>();
      final all = Completer<void>();
      var waiting = 0;
      final sessions = <String?>[];
      final model = _Model((o) {
        final system = o.system ?? '';
        if (system.contains('You are the Graph Editor')) return _say(edit);
        if (system.contains('You are the Orchestrator')) return _say(graph);
        final user = [
          for (final m in o.messages)
            if (m.role == 'user') m.text,
        ].join('\n');
        if (!user.contains('You are the node "build"')) return _say('Done.');
        final round = o.messages.where((m) => m.role == 'tool').length;
        if (round >= 2) return _say('[BLOCKER] the builder is down');
        return [
          ToolCallStreamPart(
            toolCallId: 'c$round',
            toolName: round == 0 ? 'gate' : 'write',
            inputText: '{}',
          ),
          _more,
        ];
      });
      final agent = await createAgent(
        AgentConfig(
          model: model,
          toolMode: 'native',
          mode: 'orchestrator',
          logLevel: 'silent',
          tools: {
            'gate': _tool(readOnly: true, (_) async {
              waiting += 1;
              if (waiting == 2) all.complete();
              await open.future;
              return 'ok';
            }),
            'write': _tool((o) {
              sessions.add(toolRunContextOf(o)?.sessionId);
              return 'ok';
            }),
            'save': _tool((_) => 'ok'),
          },
          toolApproval: ToolApprovalConfig(
            mode: ToolApprovalMode.askWrites,
            onRequest: (_, _) => const ToolApprovalDecision(true),
          ),
        ),
      );
      final a = _run(agent, 'build a', runId: 'run-a', sessionId: 'a');
      final b = _run(agent, 'build b', runId: 'run-b', sessionId: 'b');
      await all.future;
      agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-b'));
      open.complete();
      await Future.wait([a.done, b.done]);
      expect(
        [_asked(a.events), _asked(b.events)],
        [
          ['write', 'orchestrator.edit'],
          <String>[],
        ],
      );
      expect(sessions..sort(), ['a', 'b']);
    });
  });

  group('a call that waits for its turn on an MCP server', () {
    const stepMs = 2000;
    // Longer than the step limit by enough that a loaded machine does not decide the result.
    const held = Duration(milliseconds: 2 * stepMs);
    const form = [
      [('wx__elicit_form', <String, Object?>{})],
    ];
    const echo = [
      [
        ('wx__echo', {'text': 'hi'}),
      ],
    ];

    late LocalMcp server;
    setUpAll(
      () async => server = await LocalMcp.start({'protocol': 'legacy', 'elicitationTools': true}),
    );
    tearDownAll(() => server.close());

    /// The server connected with elicitation on; its first question waits for [answer].
    Future<
      ({
        ConnectedMcp mcp,
        Future<void> asked,
        void Function() answer,
        AgentTool echo,
        Future<void> echoCalled,
      })
    >
    connect() async {
      final asked = Completer<void>();
      final answered = Completer<void>();
      final mcp = await connectMcpHttp(
        {'wx': McpHttpServerConfig(url: server.url)},
        ConnectMcpOptions(
          onElicitation: (_, _) async {
            if (!asked.isCompleted) asked.complete();
            await answered.future;
            return McpElicitationResult.accept(const {'name': 'Ada', 'email': 'a@b.test'});
          },
        ),
      );
      addTearDown(mcp.close);
      final called = Completer<void>();
      final tool = mcp.tools['wx__echo']!;
      return (
        mcp: mcp,
        asked: asked.future,
        answer: () {
          if (!answered.isCompleted) answered.complete();
        },
        echo: tool.copyWith(
          execute: (input, o) {
            final out = tool.execute!(input, o);
            if (!called.isCompleted) called.complete();
            return out;
          },
        ),
        echoCalled: called.future,
      );
    }

    Future<Agent> agentFor(_Scripts scripts, Map<String, AgentTool> tools) => createAgent(
      AgentConfig(
        model: _scripted(scripts),
        toolMode: 'native',
        chatTimeoutMs: stepMs,
        logLevel: 'silent',
        subagents: const SubagentsConfig(dynamic: DynamicSubagentsConfig(defaultTools: 'all')),
        tools: tools,
      ),
    );

    /// A asks its form; [b] starts and its echo waits behind it for longer than a step may take.
    Future<({RunResult b, List<AgentEvent> events})> queued(
      Future<void> asked,
      void Function() answer,
      Future<void> echoCalled,
      Agent agent,
      String b,
    ) async {
      final first = _run(agent, '[[A]] fill in', sessionId: 'a');
      await asked;
      final second = _run(agent, b, sessionId: 'b');
      await echoCalled;
      await Future<void>.delayed(held);
      answer();
      final ra = await first.done;
      final rb = await second.done;
      expect(ra.trace.first.blocked, isFalse, reason: ra.trace.first.summary);
      return (b: rb, events: second.events);
    }

    test("a call waiting behind another run's question does not spend its step's time", () async {
      final c = await connect();
      final agent = await agentFor(
        {'[[A]]': form, '[[B]]': echo},
        {...c.mcp.tools, 'wx__echo': c.echo},
      );
      final r = await queued(c.asked, c.answer, c.echoCalled, agent, '[[B]] echo');
      expect(r.b.trace.first.blocked, isFalse, reason: r.b.trace.first.summary);
      expect([for (final t in r.b.trace.first.toolCalls) (t.name, t.ok)], [('wx__echo', true)]);
    });

    test("... nor the time of the run whose helper's call is the one waiting", () async {
      final c = await connect();
      final agent = await agentFor(
        {
          '[[A]]': form,
          '[[B]]': [
            [
              (
                'spawn_subagent',
                {
                  'task': '[[H]] echo',
                  'tools': ['wx__echo'],
                },
              ),
            ],
          ],
          '[[H]]': echo,
        },
        {...c.mcp.tools, 'wx__echo': c.echo},
      );
      final r = await queued(c.asked, c.answer, c.echoCalled, agent, '[[B]] delegate');
      expect(r.b.trace.first.blocked, isFalse, reason: r.b.trace.first.summary);
      expect(_resultsOf(r.events, 'wx__echo'), [true]);
    });

    test('... and the same for the tool of a subagent the host defined', () async {
      final c = await connect();
      final agent = await agentFor(
        {
          '[[A]]': form,
          '[[B]]': [
            [
              ('researcher', {'task': '[[H]] echo'}),
            ],
          ],
        },
        {
          ...c.mcp.tools,
          'researcher': createSubagentTool(
            SubagentToolOptions(
              name: 'researcher',
              description: 'Delegate a task',
              config: AgentConfig(
                model: _scripted({'[[H]]': echo}),
                toolMode: 'native',
                chatTimeoutMs: stepMs,
                logLevel: 'silent',
                tools: {'wx__echo': c.echo},
              ),
            ),
          ),
        },
      );
      final r = await queued(c.asked, c.answer, c.echoCalled, agent, '[[B]] delegate');
      expect(r.b.trace.first.blocked, isFalse, reason: r.b.trace.first.summary);
      expect(_resultsOf(r.events, 'wx__echo'), [true]);
    });
  });

  // A server's queue tells runs apart by the key of their tools' context.
  test("a helper's and a subagent's calls count as their run's own, on a queue", () async {
    final keys = <String, List<Object?>>{};
    final note = _tool(readOnly: true, (o) {
      final run = toolRunContextOf(o)!;
      (keys[run.sessionId!] ??= []).add(run.runKey);
      return 'ok';
    });
    final scripts = <String, List<List<(String, Map<String, Object?>)>>>{
      '[[H]]': [
        [('note', <String, Object?>{})],
      ],
    };
    final delegate = <List<(String, Map<String, Object?>)>>[
      [
        ('note', <String, Object?>{}),
        (
          'spawn_subagent',
          {
            'task': '[[H]] note',
            'tools': ['note'],
          },
        ),
        ('researcher', {'task': '[[H]] note'}),
      ],
    ];
    final agent = await createAgent(
      AgentConfig(
        model: _scripted({...scripts, '[[A]]': delegate, '[[B]]': delegate}),
        toolMode: 'native',
        logLevel: 'silent',
        subagents: const SubagentsConfig(dynamic: true),
        tools: {
          'note': note,
          'researcher': createSubagentTool(
            SubagentToolOptions(
              name: 'researcher',
              description: 'Delegate a task',
              config: AgentConfig(
                model: _scripted(scripts),
                toolMode: 'native',
                logLevel: 'silent',
                tools: {'note': note},
              ),
            ),
          ),
        },
      ),
    );
    await _run(agent, '[[A]] delegate', sessionId: 'a').done;
    await _run(agent, '[[B]] delegate', sessionId: 'b').done;
    for (final session in ['a', 'b']) {
      expect(keys[session], hasLength(3));
      expect(keys[session]!.toSet(), hasLength(1));
    }
    expect(keys['a']!.first, isNot(same(keys['b']!.first)));
  });

  // The queue itself, one call at a time: whose wait stops whose clock.
  group('the turn on a connection that takes one call at a time', () {
    McpElicitationSession session() => McpElicitationSession(
      's',
      McpElicitationDeps(
        handler: (_, _) => const McpElicitationResult.decline(),
        options: resolveMcpElicitationOptions(null),
        log: (_, _) {},
      ),
    );

    /// One call of [run] ('' for a call of no run); [held] counts its clock's stops and starts.
    Future<Map<String, Object?>> call(
      McpElicitationSession s,
      Object? run,
      List<String> held,
      String name,
      Future<void> answer,
    ) => s.call(
      'legacy',
      McpElicitationCallInfo(
        tool: name,
        toolName: name,
        runKey: run,
        holdForTurn: run == null
            ? null
            : () {
                held.add('stop $name');
                return () => held.add('start $name');
              },
      ),
      (_) async {
        await answer;
        return <String, Object?>{};
      },
    );

    test("a wait behind another run's call stops the clock until the turn", () async {
      final s = session();
      final a = Object();
      final b = Object();
      final held = <String>[];
      final first = Completer<void>();
      final second = Completer<void>();
      final calls = [
        call(s, a, held, 'a1', first.future),
        call(s, b, held, 'b1', second.future),
        // Behind its own run's call once that has the turn: its time counts again.
        call(s, b, held, 'b2', second.future),
      ];
      await pumpEventQueue();
      expect(held, ['stop b1', 'stop b2']);
      first.complete();
      await pumpEventQueue();
      expect(held.sublist(2), unorderedEquals(['start b1', 'start b2']));
      second.complete();
      await Future.wait(calls);
      expect(held, hasLength(4));
    });

    test('behind a call of its own run, or of none, the clock runs', () async {
      final s = session();
      final a = Object();
      final held = <String>[];
      final gate = Completer<void>();
      final calls = [
        call(s, a, held, 'a1', gate.future),
        call(s, a, held, 'a2', gate.future),
        call(s, null, held, 'app', gate.future),
      ];
      await pumpEventQueue();
      expect(held, isEmpty);
      gate.complete();
      await Future.wait(calls);
      expect(held, isEmpty);

      // A run behind an app's call: as before, its time counts.
      final app = Completer<void>();
      final later = [call(s, null, held, 'app2', app.future), call(s, a, held, 'a3', gate.future)];
      await pumpEventQueue();
      expect(held, isEmpty);
      app.complete();
      await Future.wait(later);
    });
  });
}
