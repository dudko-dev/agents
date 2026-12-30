// One agent, several runs at once (a host with more than one chat answering): what a run's tools
// are told of it, how a consent mode chosen for one run treats the others, and the time a call
// spends waiting behind another run's call on an MCP server that takes one at a time. The same
// cases as the browser core's tests/several-runs.test.ts.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/host_settings.dart';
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

  static Future<_Gated> make(ToolApprovalMode mode, int runs, {RunPersistence? persistence}) async {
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
        persistence: persistence,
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

/// The changes to the app a run's events say were asked about: the tool and the setting.
List<List<Object?>> _changes(List<AgentEvent> events) => [
  for (final e in _flatten(events))
    if (e['type'] == 'tool.approval-requested') [e['name'], (e['change'] as Map?)?['id']],
];

/// An app with two settings (`createHostSettings`); a run waits in `gate`, then changes the one
/// of its mark.
class _App {
  _App._(this.agent, this.inGate, this._open, this.requests, this.state);
  final Agent agent;

  /// Completes once every run is waiting in `gate`.
  final Future<void> inGate;
  final Completer<void> _open;
  final List<ToolApprovalRequest> requests;
  final Map<String, bool> state;

  void open() => _open.complete();

  static Future<_App> make(ToolApprovalMode mode, int runs) async {
    final state = {'search': false, 'sound': false};
    final host = createHostSettings(
      HostSettingsDeclaration(
        settings: [
          for (final id in ['search', 'sound'])
            HostSetting.boolean(
              id: id,
              label: id,
              read: () => state[id]!,
              write: (v) => state[id] = v,
            ),
        ],
      ),
    );
    final open = Completer<void>();
    final all = Completer<void>();
    var waiting = 0;
    final requests = <ToolApprovalRequest>[];
    List<List<(String, Map<String, Object?>)>> change(String setting) => [
      [('gate', <String, Object?>{})],
      [
        ('set_app_setting', <String, Object?>{'setting': setting, 'value': 'on'}),
      ],
    ];
    final agent = await createAgent(
      AgentConfig(
        model: _scripted({'[[A]]': change('search'), '[[B]]': change('sound')}),
        toolMode: 'native',
        logLevel: 'silent',
        tools: {
          'gate': _tool(readOnly: true, (_) async {
            waiting += 1;
            if (waiting == runs) all.complete();
            await open.future;
            return 'ok';
          }),
          ...host.tools,
        },
        toolApproval: ToolApprovalConfig(
          mode: mode,
          onRequest: (request, _) {
            requests.add(request);
            return const ToolApprovalDecision(true);
          },
        ),
      ),
    );
    return _App._(agent, all.future, open, requests, state);
  }
}

const _appWrite = AppToolCallRequest(
  tool: 'srv__write',
  toolName: 'write',
  server: 'srv',
  resourceUri: 'ui://srv/app',
  input: <String, Object?>{},
  readOnly: false,
);

/// What the gate did with an app's call: the tools it asked a person about.
Future<List<String>> _appAsked(Agent agent, {String? runId, ToolApprovalMode? mode}) async {
  final events = <AgentEvent>[];
  await agent.approveAppToolCall(_appWrite, onEvent: events.add, runId: runId, mode: mode);
  return _asked(events);
}

/// The waits a run's events say: what waited, and behind whose session.
List<String> _waitsOf(List<AgentEvent> events) {
  final open = <Object?>{};
  final said = <String>[];
  for (final e in _flatten(events)) {
    if (e['type'] == 'mcp.call-waiting') {
      open.add(e['id']);
      said.add('${e['server']} ${e['tool']} waits behind ${e['holderSessionId'] ?? 'no run'}');
    } else if (e['type'] == 'mcp.call-resumed') {
      if (!open.remove(e['id'])) throw StateError('a wait that never began: ${e['id']}');
      said.add('${e['server']} ${e['tool']} goes on');
    }
  }
  return said;
}

const _echoWaited = ['wx wx__echo waits behind a', 'wx wx__echo goes on'];

/// A worker that, told its task, calls one host tool back and ends with its answer.
class _CallingWorker extends SubagentWorkerPort {
  _CallingWorker(this.tool, this.input);
  final String tool;
  final Map<String, Object?> input;
  void Function(Object? message)? _on;

  @override
  void post(Object? message) {
    if (message is! Map) return;
    switch (message['type']) {
      case 'run':
        scheduleMicrotask(
          () => _on?.call({'type': 'tool-call', 'callId': 'c1', 'name': tool, 'input': input}),
        );
      case 'tool-result':
        _on?.call({
          'type': 'done',
          'text': message['ok'] == true ? 'it answered' : 'failed: ${message['output']}',
          'usage': <String, Object?>{},
          'steps': 1,
        });
    }
  }

  @override
  void listen(void Function(Object? message) onMessage, [void Function(String reason)? onClose]) =>
      _on = onMessage;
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

  test("a run the host starts from a subagent's event is a run of its own", () async {
    final seen = <String, String?>{};
    Future<RunResult>? second;
    late Agent agent;
    agent = await createAgent(
      AgentConfig(
        model: _scripted({
          '[[A]]': [
            [
              ('researcher', {'task': '[[H]] note'}),
            ],
          ],
          '[[B]]': [
            [('whoami', <String, Object?>{})],
          ],
        }),
        toolMode: 'native',
        logLevel: 'silent',
        tools: {
          'whoami': _tool(readOnly: true, (o) {
            final run = toolRunContextOf(o)!;
            seen[run.runId!] = run.sessionId;
            return 'ok';
          }),
          'researcher': createSubagentTool(
            SubagentToolOptions(
              name: 'researcher',
              description: 'Delegate a task',
              config: AgentConfig(
                model: _scripted({
                  '[[H]]': [
                    [('own', <String, Object?>{})],
                  ],
                }),
                toolMode: 'native',
                logLevel: 'silent',
                tools: {'own': _tool(readOnly: true, (_) => 'ok')},
              ),
            ),
          ),
        },
      ),
    );
    await agent.run(
      '[[A]] delegate',
      RunOptions(
        sessionId: 'chat-a',
        runId: 'run-a',
        onEvent: (e) {
          // The host reacts to the subagent's progress by sending another chat's message.
          if (e is SubagentEventEvent) {
            second ??= agent.run('[[B]] who', RunOptions(sessionId: 'chat-b', runId: 'run-b'));
          }
        },
      ),
    );
    await second;
    expect(seen, {'run-b': 'chat-b'});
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
      // The agent's own mode is as it was: what another chat's next run begins with.
      expect(g.agent.toolApprovalMode, ToolApprovalMode.askWrites);
      final c = _run(g.agent, '[[C]] write', sessionId: 'c');
      await c.done;
      expect(_asked(c.events), ['write']);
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

    test('a chat with no run: a looser mode chosen in it loosens nothing', () async {
      final g = await _Gated.make(ToolApprovalMode.askWrites, 1);
      final a = _run(g.agent, '[[A]] write', runId: 'run-a');
      await g.inGate;
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: null));
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-that-is-over'));
      g.open();
      await a.done;
      expect(_asked(a.events), ['write']);
      // Nor what another chat's next run begins with.
      expect(g.agent.toolApprovalMode, ToolApprovalMode.askWrites);
      final b = _run(g.agent, '[[B]] write');
      await b.done;
      expect(_asked(b.events), ['write']);
      // A stricter one made with `forRun` is taken; only a choice made without it undoes it.
      g.agent.setToolApprovalMode(ToolApprovalMode.readOnly, forRun: (runId: null));
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: null));
      expect(g.agent.toolApprovalMode, ToolApprovalMode.readOnly);
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot);
      expect(g.agent.toolApprovalMode, ToolApprovalMode.autopilot);
      final c = _run(g.agent, '[[C]] write');
      await c.done;
      expect(_asked(c.events), isEmpty);
    });

    test(
      "... so one chat's stricter choice outlives another, with no run, choosing autopilot",
      () async {
        final g = await _Gated.make(ToolApprovalMode.askWrites, 1);
        final first = _run(g.agent, '[[B]] write', runId: 'run-b1', sessionId: 'b');
        await g.inGate;
        g.agent.setToolApprovalMode(ToolApprovalMode.askAll, forRun: (runId: 'run-b1'));
        g.open();
        await first.done;
        // Chat c has no run.
        g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: null));
        final second = _run(g.agent, '[[B]] write', runId: 'run-b2', sessionId: 'b');
        await second.done;
        expect(_asked(second.events), ['gate', 'look', 'write']);
      },
    );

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

    test('askAll chosen over askWrites reaches the writes of a run in autopilot too', () async {
      // For writes the two decide alike; the choice is stricter as a whole, and is taken whole.
      final g = await _Gated.make(ToolApprovalMode.askWrites, 2);
      final a = _run(
        g.agent,
        '[[A]] write',
        runId: 'run-a',
        sessionId: 'a',
        mode: ToolApprovalMode.autopilot,
      );
      final b = _run(g.agent, '[[B]] write', runId: 'run-b', sessionId: 'b');
      await g.inGate;
      g.agent.setToolApprovalMode(ToolApprovalMode.askAll, forRun: (runId: 'run-b'));
      g.open();
      await Future.wait([a.done, b.done]);
      expect(
        [_asked(a.events), _asked(b.events)],
        [
          ['look', 'write'],
          ['look', 'write'],
        ],
      );
    });

    test('a looser or a repeated mode chosen in one chat asks nothing more of another', () async {
      // run-a has a mode of its own; what is chosen elsewhere is the agent's mode again.
      final same = await _Gated.make(ToolApprovalMode.askWrites, 2);
      final a = _run(
        same.agent,
        '[[A]] write',
        runId: 'run-a',
        sessionId: 'a',
        mode: ToolApprovalMode.autopilot,
      );
      final b = _run(same.agent, '[[B]] write', runId: 'run-b', sessionId: 'b');
      await same.inGate;
      same.agent.setToolApprovalMode(ToolApprovalMode.askWrites, forRun: (runId: 'run-b'));
      same.agent.setToolApprovalMode(ToolApprovalMode.askWrites, forRun: (runId: null));
      same.open();
      await Future.wait([a.done, b.done]);
      expect(
        [_asked(a.events), _asked(b.events)],
        [
          <String>[],
          ['write'],
        ],
      );

      // Autopilot given to run-a, then a mode for run-b that is looser than run-b had.
      final looser = await _Gated.make(ToolApprovalMode.askAll, 2);
      final c = _run(looser.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
      final d = _run(looser.agent, '[[B]] write', runId: 'run-b', sessionId: 'b');
      await looser.inGate;
      looser.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-a'));
      looser.agent.setToolApprovalMode(ToolApprovalMode.askWrites, forRun: (runId: 'run-b'));
      looser.open();
      await Future.wait([c.done, d.done]);
      expect(
        [_asked(c.events), _asked(d.events)],
        [
          ['gate'],
          ['gate', 'write'],
        ],
      );
    });

    test("a looser mode chosen for one chat's run is not another chat's next start", () async {
      final one = await _Gated.make(ToolApprovalMode.askWrites, 1);
      final first = _run(one.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
      await one.inGate;
      one.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-a'));
      one.open();
      await first.done;
      final later = _run(one.agent, '[[B]] write', sessionId: 'b');
      await later.done;
      expect(
        [_asked(first.events), _asked(later.events)],
        [
          <String>[],
          ['write'],
        ],
      );

      // Chat b had chosen askAll for its run: that tightened the agent's mode, and stays.
      final g = await _Gated.make(ToolApprovalMode.askWrites, 2);
      final a = _run(g.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
      final b1 = _run(g.agent, '[[B]] write', runId: 'run-b1', sessionId: 'b');
      await g.inGate;
      g.agent.setToolApprovalMode(ToolApprovalMode.askAll, forRun: (runId: 'run-b1'));
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-a'));
      g.open();
      await Future.wait([a.done, b1.done]);
      expect(g.agent.toolApprovalMode, ToolApprovalMode.askAll);
      final b2 = _run(g.agent, '[[B]] write', runId: 'run-b2', sessionId: 'b');
      await b2.done;
      expect(_asked(b2.events), ['gate', 'look', 'write']);
    });

    test('... nor one looser than its run had, though stricter than the agent', () async {
      final g = await _Gated.make(ToolApprovalMode.autopilot, 1);
      final b = _run(g.agent, '[[B]] write', runId: 'run-b', mode: ToolApprovalMode.readOnly);
      await g.inGate;
      g.agent.setToolApprovalMode(ToolApprovalMode.askWrites, forRun: (runId: 'run-b'));
      expect(g.agent.toolApprovalMode, ToolApprovalMode.autopilot);
      g.open();
      await b.done;
      expect(_asked(b.events), ['write']);
      final c = _run(g.agent, '[[C]] write');
      await c.done;
      expect(_asked(c.events), isEmpty);
    });

    test("... a stricter one is taken for reads and writes apart, as a run's own is", () async {
      final g = await _Gated.make(ToolApprovalMode.askAll, 1);
      final b = _run(g.agent, '[[B]] write', runId: 'run-b');
      await g.inGate;
      // Refuses the writes askAll would ask about; would run the reads it asks about.
      g.agent.setToolApprovalMode(ToolApprovalMode.readOnly, forRun: (runId: 'run-b'));
      expect(g.agent.toolApprovalMode, ToolApprovalMode.readOnly);
      g.open();
      await b.done;
      final c = _run(g.agent, '[[C]] write', runId: 'run-c');
      await c.done;
      expect(_asked(c.events), ['gate', 'look']);
      expect(_refused(c.events), ['write: the agent is in read-only mode']);
    });

    test('a resumed run begins with the same', () async {
      final g = await _Gated.make(ToolApprovalMode.askWrites, 1, persistence: MemoryRunStore());
      final stop = AbortController();
      final first = _run(g.agent, '[[A]] write', runId: 'run-r', signal: stop.signal);
      await g.inGate;
      stop.abort();
      g.open();
      await first.done;
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-other'));
      final events = <AgentEvent>[];
      await g.agent.run('', RunOptions(resumeFromRunId: 'run-r', onEvent: events.add));
      expect(_asked(events), ['write']);
      expect(g.written, ['run-r']);
    });

    test('a run still waiting to start does not take a looser mode chosen for another', () async {
      final g = await _Gated.make(ToolApprovalMode.askWrites, 1);
      final first = _run(g.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
      await g.inGate;
      final second = _run(g.agent, '[[B]] write', runId: 'run-b', sessionId: 'b');
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-a'));
      g.open();
      await Future.wait([first.done, second.done]);
      expect(
        [_asked(first.events), _asked(second.events)],
        [
          <String>[],
          ['write'],
        ],
      );
    });

    test('a host reads the mode of each run', () async {
      final g = await _Gated.make(ToolApprovalMode.askAll, 2);
      final a = _run(g.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
      final b = _run(g.agent, '[[B]] write', runId: 'run-b', sessionId: 'b');
      await g.inGate;
      List<ToolApprovalMode?> modes(String id) => [
        g.agent.toolApprovalModeOf(id),
        g.agent.toolApprovalModeOf(id, readOnly: true),
      ];
      expect(modes('run-a'), [ToolApprovalMode.askAll, ToolApprovalMode.askAll]);
      g.agent.setToolApprovalMode(ToolApprovalMode.readOnly, forRun: (runId: 'run-b'));
      expect(modes('run-a'), [ToolApprovalMode.readOnly, ToolApprovalMode.askAll]);
      expect(modes('run-b'), [ToolApprovalMode.readOnly, ToolApprovalMode.readOnly]);
      expect(modes('no-such-run'), [null, null]);
      g.open();
      await Future.wait([a.done, b.done]);
      expect(modes('run-a'), [null, null]);
    });

    test('a looser mode given to one run loosens no app call made elsewhere', () async {
      final g = await _Gated.make(ToolApprovalMode.askWrites, 2);
      final a = _run(g.agent, '[[A]] write', runId: 'run-a', sessionId: 'a');
      final b = _run(g.agent, '[[B]] write', runId: 'run-b', sessionId: 'b');
      await g.inGate;
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-b'));
      // Nothing named: the agent's own mode, which that choice did not loosen.
      expect(await _appAsked(g.agent), ['srv__write']);
      expect(await _appAsked(g.agent, runId: 'run-a'), ['srv__write']);
      expect(await _appAsked(g.agent, runId: 'run-b'), isEmpty);
      // The mode of a chat with no run going is named; a run that is going is asked as it is.
      const autopilot = ToolApprovalMode.autopilot;
      expect(await _appAsked(g.agent, runId: 'run-over', mode: autopilot), isEmpty);
      expect(await _appAsked(g.agent, runId: 'run-over'), ['srv__write']);
      expect(await _appAsked(g.agent, runId: 'run-a', mode: autopilot), ['srv__write']);
      g.open();
      await Future.wait([a.done, b.done]);
    });

    test('... a stricter one reaches it, and one that names no run is its own', () async {
      final g = await _Gated.make(ToolApprovalMode.askWrites, 1);
      final refused = throwsA(isA<ToolDeniedError>());
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot);
      expect(await _appAsked(g.agent), isEmpty);
      g.agent.setToolApprovalMode(ToolApprovalMode.readOnly, forRun: (runId: null));
      await expectLater(_appAsked(g.agent), refused);
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: null));
      await expectLater(_appAsked(g.agent), refused);
      g.agent.setToolApprovalMode(ToolApprovalMode.autopilot);
      expect(await _appAsked(g.agent), isEmpty);
    });

    test(
      'a change to the app is asked in a run in autopilot, its own mode or a named choice',
      () async {
        // The agent refuses every write: each run is let through only by the mode that is its own.
        final app = await _App.make(ToolApprovalMode.readOnly, 2);
        final a = _run(
          app.agent,
          '[[A]] change',
          runId: 'run-a',
          sessionId: 'a',
          mode: ToolApprovalMode.autopilot,
        );
        final b = _run(app.agent, '[[B]] change', runId: 'run-b', sessionId: 'b');
        await app.inGate;
        app.agent.setToolApprovalMode(ToolApprovalMode.autopilot, forRun: (runId: 'run-b'));
        app.open();
        await Future.wait([a.done, b.done]);
        expect(_changes(a.events), [
          ['set_app_setting', 'search'],
        ]);
        expect(_changes(b.events), [
          ['set_app_setting', 'sound'],
        ]);
        expect([for (final r in app.requests) r.change?.id]..sort(), ['search', 'sound']);
        expect(app.state, {'search': true, 'sound': true});
      },
    );

    test('... and refused without a question in a run in read-only', () async {
      const refusal = ['set_app_setting: the agent is in read-only mode'];
      final own = await _App.make(ToolApprovalMode.autopilot, 1);
      own.open();
      final a = _run(own.agent, '[[A]] change', runId: 'run-a', mode: ToolApprovalMode.readOnly);
      await a.done;
      expect(_refused(a.events), refusal);

      final named = await _App.make(ToolApprovalMode.autopilot, 1);
      final b = _run(named.agent, '[[B]] change', runId: 'run-b');
      await named.inGate;
      named.agent.setToolApprovalMode(ToolApprovalMode.readOnly, forRun: (runId: 'run-b'));
      named.open();
      await b.done;
      expect(_refused(b.events), refusal);

      for (final app in [own, named]) {
        expect(app.requests, isEmpty);
        expect(app.state, {'search': false, 'sound': false});
      }
      expect([..._changes(a.events), ..._changes(b.events)], isEmpty);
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
      // The waiting run says what it waits for, and that it went on before the call's result.
      expect(_waitsOf(r.events), _echoWaited);
      final types = [for (final e in r.events) e.type];
      expect(types.indexOf('mcp.call-resumed'), lessThan(types.indexOf('step.tool-result')));
    });

    test("a call waiting behind an app's question does not spend its step's time either", () async {
      final c = await connect();
      final agent = await agentFor({'[[B]]': echo}, {...c.mcp.tools, 'wx__echo': c.echo});
      // A call of no run, as an MCP App's own.
      final app = Future.sync(
        () => c.mcp.tools['wx__elicit_form']!.execute!(
          <String, Object?>{},
          ToolCallOptions(toolCallId: 'app'),
        ),
      );
      await c.asked;
      final b = _run(agent, '[[B]] echo', sessionId: 'b');
      await c.echoCalled;
      await Future<void>.delayed(held);
      c.answer();
      await app;
      final rb = await b.done;
      expect(rb.trace.first.blocked, isFalse, reason: rb.trace.first.summary);
      expect(_resultsOf(b.events, 'wx__echo'), [true]);
      expect(_waitsOf(b.events), ['wx wx__echo waits behind no run', 'wx wx__echo goes on']);
    });

    test('a wait ends when its run is stopped', () async {
      final c = await connect();
      final agent = await agentFor(
        {'[[A]]': form, '[[B]]': echo},
        {...c.mcp.tools, 'wx__echo': c.echo},
      );
      final a = _run(agent, '[[A]] fill in', sessionId: 'a');
      await c.asked;
      final stop = AbortController();
      final b = _run(agent, '[[B]] echo', sessionId: 'b', signal: stop.signal);
      await c.echoCalled;
      await pumpEventQueue();
      stop.abort();
      await b.done;
      await pumpEventQueue();
      expect(_waitsOf(b.events), _echoWaited);
      c.answer();
      await a.done;
    });

    test("... nor a worker subagent's host tool, queued behind another run's call", () async {
      // The host tool runs here for the child in the worker, with no run of its own: the mark the
      // subagent tool puts on the call stops the calling run's clock, and the worker follows it.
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
              worker: () => _CallingWorker('wx__echo', const {'text': 'hi'}),
              workerConfig: const SubagentWorkerConfig(
                model: ProviderModelSpec(
                  providerType: 'openai-compatible',
                  model: 'child',
                  baseURL: 'http://127.0.0.1:9/v1',
                ),
              ),
              tools: {'wx__echo': c.echo},
            ),
          ),
        },
      );
      final r = await queued(c.asked, c.answer, c.echoCalled, agent, '[[B]] delegate');
      expect(r.b.trace.first.blocked, isFalse, reason: r.b.trace.first.summary);
      expect([for (final t in r.b.trace.first.toolCalls) (t.name, t.ok)], [('researcher', true)]);
      expect(r.b.trace.first.toolCalls.single.output, 'it answered');
      // Said on the calling run: the worker's own events know nothing of the queue.
      expect(_waitsOf(r.events), _echoWaited);
      expect(
        _flatten(r.events).where((e) => e['type'] == 'mcp.call-waiting').single['subagent'],
        isNotNull,
      );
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
      expect(_waitsOf(r.events), _echoWaited);
      expect(
        _flatten(r.events).where((e) => e['type'] == 'mcp.call-waiting').single['subagent'],
        isNotNull,
      );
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
      expect(_waitsOf(r.events), _echoWaited);
      expect(
        _flatten(r.events).where((e) => e['type'] == 'mcp.call-waiting').single['subagent'],
        isNotNull,
      );
    });

    test("... and a worker's host tool behind its own run's question says no wait", () async {
      final c = await connect();
      final agent = await agentFor(
        {
          '[[A]]': [
            [
              ('wx__elicit_form', <String, Object?>{}),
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
              worker: () => _CallingWorker('wx__echo', const {'text': 'hi'}),
              workerConfig: const SubagentWorkerConfig(
                model: ProviderModelSpec(
                  providerType: 'openai-compatible',
                  model: 'child',
                  baseURL: 'http://127.0.0.1:9/v1',
                ),
              ),
              tools: {'wx__echo': c.echo},
            ),
          ),
        },
      );
      final r = _run(agent, '[[A]] delegate', sessionId: 'a');
      await c.asked;
      await c.echoCalled;
      await Future<void>.delayed(const Duration(milliseconds: 300));
      c.answer();
      await r.done;
      expect(_resultsOf(r.events, 'researcher'), [true]);
      expect(_waitsOf(r.events), isEmpty);
    });
  });

  // The server asks the user during a call a subagent makes: an in-process child's, a worker
  // child's host tool and a helper's alike.
  group("a server's question during a subagent's call", () {
    const ask = [('wx__elicit_form', <String, Object?>{})];
    const kinds = ['in-process', 'worker', 'helper', 'nested'];

    late LocalMcp server;
    setUpAll(
      () async => server = await LocalMcp.start({'protocol': 'legacy', 'elicitationTools': true}),
    );
    tearDownAll(() => server.close());

    /// The root makes [rounds] of calls, then hands the question to a child of this [kind].
    Future<({List<AgentEvent> events, List<McpElicitationRequest> shown})> delegated(
      String kind, {
      McpElicitationOptions? elicitation,
      int rounds = 0,
    }) async {
      final shown = <McpElicitationRequest>[];
      final mcp = await connectMcpHttp(
        {'wx': McpHttpServerConfig(url: server.url)},
        ConnectMcpOptions(
          elicitation: elicitation,
          onElicitation: (request, _) {
            shown.add(request);
            return McpElicitationResult.accept(const {'name': 'Ada', 'email': 'a@b.test'});
          },
        ),
      );
      addTearDown(mcp.close);
      final form = mcp.tools['wx__elicit_form']!;
      AgentConfig child(Map<String, AgentTool> tools, _Scripts scripts) => AgentConfig(
        model: _scripted(scripts),
        toolMode: 'native',
        logLevel: 'silent',
        tools: tools,
      );
      AgentTool researcher(String name, AgentConfig config) => createSubagentTool(
        SubagentToolOptions(name: name, description: 'Delegate a task', config: config),
      );
      final asks = child(
        {'wx__elicit_form': form},
        {
          '[[H]]': [ask],
        },
      );
      final delegate = switch (kind) {
        'helper' => (
          'spawn_subagent',
          <String, Object?>{
            'task': '[[H]] ask',
            'tools': ['wx__elicit_form'],
          },
        ),
        _ => ('researcher', <String, Object?>{'task': '[[H]] ask'}),
      };
      final agent = await createAgent(
        AgentConfig(
          model: _scripted({
            '[[A]]': [
              for (var i = 0; i < rounds; i += 1) ask,
              [delegate],
            ],
            '[[H]]': [ask],
          }),
          toolMode: 'native',
          logLevel: 'silent',
          subagents: const SubagentsConfig(dynamic: DynamicSubagentsConfig(defaultTools: 'all')),
          tools: {
            'wx__elicit_form': form,
            if (kind == 'in-process') 'researcher': researcher('researcher', asks),
            // A subagent between, which only passes the task on.
            if (kind == 'nested')
              'researcher': researcher(
                'researcher',
                child(
                  {'inner': researcher('inner', asks)},
                  {
                    '[[H]]': [
                      [
                        ('inner', {'task': '[[H]] ask'}),
                      ],
                    ],
                  },
                ),
              ),
            if (kind == 'worker')
              'researcher': createSubagentTool(
                SubagentToolOptions(
                  name: 'researcher',
                  description: 'Delegate a task',
                  worker: () => _CallingWorker('wx__elicit_form', const {}),
                  workerConfig: const SubagentWorkerConfig(
                    model: ProviderModelSpec(
                      providerType: 'openai-compatible',
                      model: 'child',
                      baseURL: 'http://127.0.0.1:9/v1',
                    ),
                  ),
                  tools: {'wx__elicit_form': form},
                ),
              ),
          },
        ),
      );
      final r = _run(agent, '[[A]] delegate');
      await r.done;
      return (events: r.events, shown: shown);
    }

    /// What the server's questions came to, as the run's events say it.
    List<Object?> answered(List<AgentEvent> events) => [
      for (final e in _flatten(events))
        if (e['type'] == 'mcp.elicitation-answered') (e['reason'] ?? e['action']),
    ];

    test('is refused unasked while elicitation.subagents is off, and said on the run', () async {
      for (final kind in kinds) {
        final r = await delegated(kind);
        expect(r.shown, isEmpty, reason: kind);
        expect(answered(r.events), ['subagent'], reason: kind);
      }
    });

    test('is asked when it is on, under the subagent\'s name, with its events', () async {
      for (final kind in kinds) {
        final r = await delegated(kind, elicitation: const McpElicitationOptions(subagents: true));
        expect(r.shown.single.subagent?.depth, 1, reason: kind);
        final asked = _flatten(
          r.events,
        ).where((e) => e['type'] == 'mcp.elicitation-requested').single;
        expect(asked['subagent'], isNotNull, reason: kind);
        expect(answered(r.events), ['accept'], reason: kind);
      }
    });

    test("counts toward the run's cap", () async {
      for (final kind in kinds) {
        final r = await delegated(
          kind,
          elicitation: const McpElicitationOptions(subagents: true, maxPerRun: 1),
          rounds: 1,
        );
        expect(r.shown, hasLength(1), reason: kind);
        expect(answered(r.events), ['accept', 'cap-per-run'], reason: kind);
      }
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

    test('behind a call of its own run the clock runs', () async {
      final s = session();
      final a = Object();
      final held = <String>[];
      final gate = Completer<void>();
      final calls = [
        call(s, a, held, 'a1', gate.future),
        call(s, a, held, 'a2', gate.future),
        // A call of no run has no clock to stop.
        call(s, null, held, 'app', gate.future),
      ];
      await pumpEventQueue();
      expect(held, isEmpty);
      gate.complete();
      await Future.wait(calls);
      expect(held, isEmpty);
    });

    test("behind a call of no run - an app's - the clock stops", () async {
      final s = session();
      final a = Object();
      final held = <String>[];
      final app = Completer<void>();
      final run = Completer<void>();
      final calls = [call(s, null, held, 'app', app.future), call(s, a, held, 'a1', run.future)];
      await pumpEventQueue();
      expect(held, ['stop a1']);
      app.complete();
      await pumpEventQueue();
      expect(held, ['stop a1', 'start a1']);
      run.complete();
      await Future.wait(calls);
    });
  });
}
