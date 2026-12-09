// The reducer's own cases (beyond the client traces): the parts no trace exercises - subagents,
// escalation, a stop with cards open, a run error, the person's own words - and the SSE parser.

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
