// The reducer's own cases (beyond the client traces): the parts no trace exercises - subagents,
// escalation, a stop with cards open, a run error, the person's own words - and the SSE parser.

import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

Json fold(List<Json> events, {Json? from}) {
  var s = from ?? createInitialAgentState();
  var at = 1000;
  for (final e in events) {
    s = agentStateReducer(s, EventAction(e, at: at += 1000));
  }
  return s;
}

const step = {'id': 's1', 'description': 'Do it'};

void main() {
  test('a spoken message is marked through the run, and a stopped reading on its answer', () {
    var state = createInitialAgentState();
    void act(AgentAction action) => state = agentStateReducer(state, action);
    ChatMessageView at(int i) => AgentUiState(state).messages[i];
    act(const SubmittedAction('Sum up', byVoice: true));
    expect(at(0).byVoice, isTrue);
    // The run's own turn takes its place: the mark stays, with or without saying it again.
    act(const EventAction({'type': 'run.start', 'goal': 'Sum up'}, at: 1000));
    expect(at(0).byVoice, isTrue);
    act(const EventAction({'type': 'run.start', 'goal': 'Again'}, at: 2000, byVoice: true));
    expect(AgentUiState(state).messages.lastWhere((m) => m.role == 'user').byVoice, isTrue);
    act(const EventAction({'type': 'synthesize.delta', 'delta': 'One. Two.'}, at: 3000));
    final id = AgentUiState(state).messages.last.id;
    ChatMessageView answer() => AgentUiState(state).messages.last;
    act(HeardAction(id, 5));
    expect(answer().heardUpTo, isNull, reason: 'not while it is written');
    act(
      LoadAction([
        for (final m in AgentUiState(state).messages) {...m.json, 'pending': false},
      ]),
    );
    act(HeardAction(id, 9999));
    expect(answer().heardUpTo, answer().content.length);
    act(HeardAction(id, null));
    expect(answer().json.containsKey('heardUpTo'), isFalse);
  });

  test('a compaction without a summary says so', () {
    final s = AgentUiState(
      fold([
        {'type': 'context.compacted', 'scope': 'history', 'beforeTokens': 9, 'afterTokens': 3},
        {
          'type': 'context.compacted',
          'scope': 'trace',
          'beforeTokens': 9,
          'afterTokens': 3,
          'fallback': true,
        },
      ]),
    );
    expect([for (final c in s.compactions) c.fallback], [false, true]);
    expect(s.compactions.first.json.containsKey('fallback'), isFalse);
  });

  test('a run: user turn, steps, tool calls with timing, the answer on its message', () {
    final s = AgentUiState(
      fold([
        {'type': 'run.start', 'goal': 'Go'},
        {'type': 'step.start', 'step': step, 'index': 1, 'total': 1},
        {
          'type': 'step.tool-call',
          'step': step,
          'name': 'lookup',
          'input': {'q': 'x'},
        },
        {'type': 'step.tool-result', 'step': step, 'name': 'lookup', 'output': 'found', 'ok': true},
        {'type': 'final', 'text': 'Done.'},
      ]),
    );
    expect(s.messages.map((m) => m.role), ['user', 'assistant']);
    final call = s.messages.last.steps.single.toolCalls.single;
    expect(call.durationMs, 1000);
    expect(call.inputTokens, 3);
    expect(s.messages.last.content, 'Done.');
    expect(s.messages.last.durationMs, 4000);
  });

  test('a saved unfinished answer is interrupted; the run takes the place of its copy', () {
    final saved = <String, Object?>{
      'id': 'msg-3',
      'role': 'assistant',
      'content': 'half',
      'pending': true,
      'runId': 'r1',
      'steps': [
        {'id': 's1', 'status': 'done'},
        {'id': 's2', 'status': 'running'},
      ],
      'subagents': [
        {'id': 'h', 'status': 'running'},
      ],
    };
    final read = asLoaded(saved);
    expect(read['pending'], false);
    expect(read['interrupted'], true);
    expect((read['steps']! as List).map((x) => (x as Map)['status']), ['done', 'done']);
    expect(((read['steps']! as List)[1] as Map)['blocked'], true);
    expect(((read['subagents']! as List)[0] as Map)['status'], 'stopped');
    final done = <String, Object?>{'id': 'a', 'role': 'assistant', 'pending': false};
    expect(identical(asLoaded(done), done), true);

    final sent = agentStateReducer(
      createInitialAgentState(),
      const SubmittedAction('q', runId: 'r1'),
    );
    expect(AgentUiState(sent).messages.map((m) => m.runId), ['r1', 'r1']);

    final loaded = agentStateReducer(
      createInitialAgentState(),
      LoadAction([
        {'id': 'msg-0', 'role': 'user', 'content': 'earlier', 'pending': false, 'runId': 'r0'},
        {'id': 'msg-2', 'role': 'user', 'content': 'q', 'pending': false, 'runId': 'r1'},
        saved,
      ]),
    );
    expect(AgentUiState(loaded).messages.last.interrupted, true);
    final followed = agentStateReducer(
      loaded,
      const EventAction({'type': 'run.start', 'goal': 'q', 'runId': 'r1'}, at: 1, remote: true),
    );
    expect(AgentUiState(followed).messages.map((m) => m.content), ['earlier', 'q', '']);
    expect(AgentUiState(followed).messages.last.pending, true);
  });

  // What a reload reads: the transcript as it was saved, through a store's JSON.
  Json reload(Json s) => agentStateReducer(
    createInitialAgentState(),
    LoadAction([for (final m in jsonDecode(jsonEncode(s['messages'])) as List) (m as Map).cast()]),
  );

  List<Json> running() => [
    {'type': 'run.start', 'goal': 'q', 'runId': 'r1'},
    {'type': 'step.start', 'step': step, 'index': 1, 'total': 2},
  ];

  test('what is said to a run is kept with its turn, and offered back when read again', () {
    final s = fold([
      ...running(),
      {'type': 'message.queued', 'id': 'msg-1', 'text': 'also this'},
    ]);
    expect(AgentUiState(s).messages.last.queued.map((q) => q.text), ['also this']);
    final read = reload(s);
    expect(read['undelivered'], ['also this']);
    expect(read['queued'], isEmpty);
    // Sent again or discarded: no longer kept, so a second reload does not offer it.
    final dealt = agentStateReducer(read, const UndeliveredAction([], settle: true));
    expect(AgentUiState(dealt).messages.last.queued, isEmpty);
    expect(reload(dealt)['undelivered'], isEmpty);
    // Without `settle` nothing is dropped.
    final other = agentStateReducer(read, const UndeliveredAction([]));
    expect(identical(other['messages'], read['messages']), true);
    // Delivered: a note, and no longer waiting.
    final delivered = fold([
      {'type': 'message.delivered', 'id': 'msg-1', 'text': 'also this', 'at': 'round'},
    ], from: s);
    expect(AgentUiState(delivered).messages.last.queued, isEmpty);
    expect(AgentUiState(delivered).messages.last.json.containsKey('queued'), false);
    // Said as the run ends is kept too.
    final late = fold([
      ...running(),
      {'type': 'final', 'text': 'done'},
      {'type': 'message.queued', 'id': 'msg-2', 'text': 'too late'},
    ]);
    expect(reload(late)['undelivered'], ['too late']);
  });

  test('a turn waiting for consent says what was asked; read again it was not answered', () {
    final s = fold([
      ...running(),
      {'type': 'step.tool-call', 'step': step, 'name': 'write', 'input': <String, Object?>{}},
      {
        'type': 'tool.approval-requested',
        'id': 'a1',
        'name': 'write',
        'input': <String, Object?>{},
        'readOnly': false,
        'step': step,
        'skill': {'server': 'srv', 'name': 'sk', 'description': 'd', 'body': 'THE SERVER TEXT'},
      },
    ]);
    final kept = AgentUiState(s).messages.last.approvals.single;
    expect(kept.status, 'pending');
    expect(jsonEncode(s['messages']).contains('THE SERVER TEXT'), false);
    // The same map until the request changes.
    final after = fold([
      {'type': 'step.text-delta', 'step': step, 'delta': 'x'},
    ], from: s);
    expect(identical(AgentUiState(after).messages.last.approvals.single.json, kept.json), true);
    final read = AgentUiState(reload(s)).messages.last;
    expect(read.interrupted, true);
    final asked = read.approvals.single;
    expect([asked.status, asked.unanswered, asked.automatic], ['denied', true, true]);
    final call = read.steps.single.toolCalls.single;
    expect([call.calling, call.ok, call.unfinished], [false, false, true]);
    expect([read.steps.single.running, read.steps.single.blocked], [false, true]);
    // Settled once: the next read changes nothing.
    expect(identical(asLoaded(read.json), read.json), true);
  });

  test('guard: a call beyond its run\'s grant says so, its own and a helper\'s', () {
    Map<String, Object?> asks(String id, Object? beyond) => {
      'type': 'tool.approval-requested',
      'id': id,
      'name': 'write',
      'input': <String, Object?>{},
      'readOnly': false,
      'step': step,
      'beyondGrant': ?beyond,
    };
    final s = fold([
      ...running(),
      asks('a1', true),
      asks('a2', null),
      asks('a3', 'yes'),
      {
        'type': 'subagent.event',
        'id': 'h',
        'name': 'research',
        'depth': 1,
        'event': {
          ...asks('a4', true),
          'subagent': {'id': 'h', 'depth': 1},
        },
      },
    ]);
    expect(
      [for (final a in AgentUiState(s).messages.last.approvals) a.json['beyondGrant']],
      [true, null, null, true],
    );
  });

  test('a call that waits for consent had not begun: read again it has no row', () {
    final input = <String, Object?>{'code': '1 + 2'};
    final call = {'type': 'step.tool-call', 'step': step, 'name': 'run_js', 'input': input};
    Map<String, Object?> asks(String name, [Map<String, Object?>? args]) => {
      'type': 'tool.approval-requested',
      'id': 'a-$name',
      'name': name,
      'input': args ?? input,
      'readOnly': false,
      'step': step,
    };
    List<String> rows(List<Map<String, Object?>> events) => [
      for (final c in AgentUiState(
        reload(fold([...running(), ...events])),
      ).messages.last.steps.single.toolCalls)
        c.name,
    ];
    // Whichever of the two was told first.
    expect(rows([call, asks('run_js')]), isEmpty);
    expect(rows([asks('run_js'), call]), isEmpty);
    // Asked by a call that was running already: it keeps its row.
    expect(
      rows([
        call,
        asks('write', {'path': '/a'}),
      ]),
      ['run_js'],
    );
    expect(
      rows([
        call,
        asks('run_js', {'code': 'other'}),
      ]),
      ['run_js'],
    );
  });

  test('subagents nest into a tree; a helper asks through the run', () {
    final s = fold([
      {'type': 'run.start', 'goal': 'Go'},
      {'type': 'step.start', 'step': step, 'index': 1, 'total': 1},
      {'type': 'subagent.start', 'id': 'a', 'name': 'research', 'task': 'look'},
      {
        'type': 'subagent.event',
        'id': 'a',
        'name': 'research',
        'event': {'type': 'subagent.start', 'id': 'g', 'name': 'helper', 'task': 'deeper'},
      },
      {
        'type': 'subagent.event',
        'id': 'a',
        'name': 'research',
        'event': {
          'type': 'tool.approval-requested',
          'id': 'p1',
          'name': 'write',
          'input': {},
          'readOnly': false,
          'subagent': {'id': 'a', 'depth': 1},
        },
      },
      {
        'type': 'subagent.complete',
        'id': 'a',
        'name': 'research',
        'text': 'ok',
        'usage': {'inputTokens': 1, 'outputTokens': 1, 'totalTokens': 2},
      },
    ]);
    final tree = subagentTree(objs(s, 'subagents'));
    expect(tree.single['id'], 'a');
    expect((tree.single['children'] as List).single['id'], 'g');
    expect(tree.single['stepId'], 's1');
    expect(tree.single['status'], 'done');
    final card = ApprovalView(objs(s, 'approvals').single);
    expect(card.stepId, 's1');
    expect(card.subagent!['name'], 'research');
  });

  test('a site question (`egress.ask`) keeps its host and address, whole or not at all', () {
    const site = {'host': 'example.com', 'url': 'https://example.com/pricing?q=1'};
    Json asked(String id, Object? question) => {
      'type': 'tool.approval-requested',
      'id': id,
      'name': 'web_fetch',
      'input': {'url': 'HTTPS://Example.com/pricing?q=1'},
      'readOnly': true,
      'site': question,
    };
    final start = {'type': 'run.start', 'goal': 'x'};
    final s = fold([start, asked('a1', site)]);
    expect(AgentUiState(s).approvals.single.site, (host: site['host'], url: site['url']));
    // A helper's question carries it too.
    final helper = fold(from: s, [
      {
        'type': 'subagent.event',
        'id': 'h1',
        'name': 'helper',
        'event': {
          ...asked('a2', site),
          'subagent': {'id': 'h1', 'depth': 1},
        },
      },
    ]);
    expect(AgentUiState(helper).approvals.last.site?.host, 'example.com');
    // Half of one is none: the card falls back to the ordinary one.
    for (final half in <Object?>[
      {'host': 'example.com'},
      {'url': 'https://example.com/'},
      null,
      'example.com',
    ]) {
      final other = fold(from: s, [asked('a3', half)]);
      expect(AgentUiState(other).approvals.last.site, isNull, reason: '$half');
    }
    // It stays once answered.
    final done = fold(from: s, [
      {
        'type': 'tool.approval-resolved',
        'id': 'a1',
        'name': 'web_fetch',
        'approved': true,
        'automatic': false,
      },
    ]);
    expect(AgentUiState(done).approvals.single.site?.url, site['url']);
  });

  test('stop: open cards denied, questions stopped, the answer marked stopped', () {
    final s = AgentUiState(
      fold([
        {'type': 'run.start', 'goal': 'Go'},
        {'type': 'step.start', 'step': step, 'index': 1, 'total': 1},
        {
          'type': 'tool.approval-requested',
          'id': 'p',
          'name': 'w',
          'input': {},
          'readOnly': false,
          'step': step,
        },
        {
          'type': 'user.question-asked',
          'id': 'q',
          'question': '?',
          'options': [
            {'label': 'a'},
            {'label': 'b'},
          ],
          'multiple': false,
          'allowOther': false,
        },
        {'type': 'stopped'},
      ]),
    );
    expect(s.approvals.single.status, 'denied');
    expect(s.approvals.single.reason, 'stopped');
    expect(s.questions.single.status, 'stopped');
    expect(s.messages.last.stopped, isTrue);
    expect(s.messages.last.content, '');
    expect(s.stopped, isTrue);
  });

  test('a run error finishes the answer with the error', () {
    final s = AgentUiState(
      fold([
        {'type': 'run.start', 'goal': 'Go'},
        {'type': 'error', 'phase': 'run', 'error': 'boom', 'code': 'no-plan'},
      ]),
    );
    expect(s.error, 'boom');
    expect(s.errorCode, 'no-plan');
    expect(s.messages.last.content, 'Error: boom');
    expect(s.messages.last.error, isTrue);
  });

  test('escalation: the failed attempt moves onto the escalation, its calls marked', () {
    final s = AgentUiState(
      fold([
        {'type': 'run.start', 'goal': 'Go'},
        {'type': 'step.start', 'step': step, 'index': 1, 'total': 1, 'tier': 'light'},
        {'type': 'step.text-delta', 'step': step, 'delta': 'trying'},
        {'type': 'step.tool-call', 'step': step, 'name': 't', 'input': 1},
        {
          'type': 'step.escalated',
          'step': step,
          'from': 'light',
          'to': 'strong',
          'reason': 'failed',
          'model': 'big',
        },
      ]),
    );
    final st = s.steps.single;
    expect(st.tier, 'strong');
    expect(st.text, '');
    expect(st.toolCalls.single.attempt, 1);
    expect(st.json['escalations'], [
      {'from': 'light', 'to': 'strong', 'reason': 'failed', 'model': 'big', 'text': 'trying'},
    ]);
  });

  test("the person's own words are taken out of every event", () {
    final s = fold([
      {'type': 'run.start', 'goal': 'Go'},
      {'type': 'step.start', 'step': step, 'index': 1, 'total': 1},
      {'type': 'step.tool-call', 'step': step, 'name': 'ask_user', 'input': {}},
      {
        'type': 'step.tool-result',
        'step': step,
        'name': 'ask_user',
        'ok': true,
        'output': 'The user answered in their own words: my secret',
      },
    ]);
    expect(jsStringify(s), isNot(contains('my secret')));
    final kept = fold([
      {
        'type': 'step.tool-result',
        'step': step,
        'name': 'ask_user',
        'ok': true,
        'output': 'The user chose: Blue',
      },
    ]);
    expect(jsStringify(kept), contains('The user chose: Blue'));
  });

  test('BLOCKER never shows, even split across deltas', () {
    final s = AgentUiState(
      fold([
        {'type': 'run.start', 'goal': 'Go'},
        {'type': 'step.start', 'step': step, 'index': 1, 'total': 1},
        {'type': 'step.text-delta', 'step': step, 'delta': 'cannot [BLOC'},
        {'type': 'step.text-delta', 'step': step, 'delta': 'KER] go'},
      ]),
    );
    expect(s.steps.single.text, 'cannot  go');
  });

  test('the event log is capped', () {
    var s = createInitialAgentState();
    for (var i = 0; i < 5; i++) {
      s = agentStateReducer(s, EventAction({'type': 'retry'}, maxEvents: 3));
    }
    expect(list(s, 'events'), hasLength(3));
  });

  test('guard: run.start takes over the turn shown at submit - the same message ids, place and seq '
      '(never a copy that replaces it)', () {
    Json event(Json s, Json e) => agentStateReducer(s, EventAction(e));
    List<Object?> ids(Json s) => [for (final m in AgentUiState(s).messages) m.id];
    var s = createInitialAgentState();
    s = event(s, {'type': 'run.start', 'goal': 'earlier'});
    s = event(s, {'type': 'final', 'text': 'Done.'});
    s = agentStateReducer(s, const SubmittedAction('привет'));
    final shown = ids(s).sublist(2);
    final seq = s['seq'];
    s = agentStateReducer(
      s,
      const EventAction({'type': 'run.start', 'goal': 'привет'}, at: 1700000000000),
    );
    expect(ids(s).sublist(2), shown);
    expect(ids(s), hasLength(4));
    expect(s['seq'], seq, reason: 'no new ids were made');
    expect(s['runMessageId'], shown[1]);
    expect(s.containsKey('submitted'), isFalse);
    final messages = (s['messages']! as List).cast<Json>();
    expect(messages[2]['content'], 'привет');
    expect(messages[2]['startedAt'], 1700000000000);
    expect(messages[3]['pending'], isTrue);
    // The run's answer goes into the message drawn at the send.
    s = event(s, {'type': 'final', 'text': 'Привет!'});
    expect(AgentUiState(s).messages.last.id, shown[1]);
    expect(AgentUiState(s).messages.last.content, 'Привет!');
    // The label shown at the send is replaced by the run's goal in the same message; attachments
    // given at the send stay when the start names none.
    var a = agentStateReducer(
      createInitialAgentState(),
      const SubmittedAction(
        'look',
        attachments: [
          {'name': 'a.png', 'mediaType': 'image/png', 'size': 1},
        ],
      ),
    );
    a = event(a, {'type': 'run.start', 'goal': 'look at this'});
    expect(ids(a), ['msg-0', 'msg-1']);
    final first = (a['messages']! as List).cast<Json>().first;
    expect(first['content'], 'look at this');
    expect(((first['attachments']! as List).first as Map)['name'], 'a.png');
    // Without a turn shown at submit (a run started elsewhere): new messages, as before.
    var b = event(createInitialAgentState(), {'type': 'run.start', 'goal': 'x'});
    expect(ids(b), ['msg-0', 'msg-1']);
    b = event(b, {'type': 'stopped'});
    b = event(b, {'type': 'run.start', 'goal': 'y'});
    expect(ids(b), ['msg-0', 'msg-1', 'msg-2', 'msg-3']);
  });

  group('SSE', () {
    test('frames across chunks, CRLF split, comments, retry', () {
      final frames = <RemoteFrame>[];
      var retry = 0;
      final p = SseParser(frames.add, (ms) => retry = ms);
      p.push('retry: 2000\r');
      p.push('\nid: 1:0:0\r\ndata: {"a":');
      p.push('1}\r\n\r\n: keep-alive\n\nid: 1:1:1\ndata: x\ndata: y\n');
      p.push('\n');
      expect(retry, 2000);
      expect(frames.map((f) => f.id), ['1:0:0', '1:1:1']);
      expect(frames.first.data, '{"a":1}');
      expect(frames.last.data, 'x\ny');
    });

    test('cursors order by turn, attempt, seq', () {
      final a = RemoteCursor.parse('1:2147483647:0')!;
      final b = RemoteCursor.parse('2:0:0')!;
      expect(a.compareTo(b), lessThan(0));
      expect(RemoteCursor.parse('x'), isNull);
    });

    test('a later attempt replaces a step, the answer, the plan', () {
      expect(remoteEventScope({'type': 'step.start', 'step': step}), 'step:s1');
      expect(remoteEventScope({'type': 'final.text-delta'}), 'final');
      expect(remoteEventScope({'type': 'replan.decision'}), 'plan');
      expect(remoteEventScope({'type': 'usage'}), isNull);
    });
  });
}
