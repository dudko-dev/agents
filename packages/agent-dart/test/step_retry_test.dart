// A step that fails for good (a model error, its time limit) after a write: its calls are not
// lost, and the step a revised plan puts in its place does not make the write again. The same
// cases as the browser core's tests/step-retry.test.ts.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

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

String _plan(List<String> steps) => jsonEncode({
  'thought': 'Plan.',
  'steps': [
    for (final s in steps)
      {
        'description': 'Step $s',
        'expectedOutcome': '',
        'requiresTools': true,
        'suggestedTools': <String>[],
      },
  ],
});

/// What a call of the executor model knows: its step, and the tool results it has been given.
typedef _Info = ({String step, int toolResults});

List<StreamPart> _send([String id = 'c']) => [
  ToolCallStreamPart(toolCallId: id, toolName: 'send', inputText: '{"to":"a"}'),
  _more,
];

List<StreamPart> _say(String text) => [TextDeltaPart(text), _done];

Future<({RunResult result, String replanner, String synthesizer})> _run(
  List<StreamPart> Function(_Info info) executor,
  List<String> decisions,
  FutureOr<Object?> Function(ToolCallOptions options) send, {
  List<String> steps = const ['s1'],
  int? chatTimeoutMs,
}) async {
  var replanner = '';
  var synthesizer = '';
  final model = _Model((o) {
    final role = RegExp(r'You are the ([A-Z]+)').firstMatch(o.system ?? '')?.group(1);
    final user = [
      for (final m in o.messages)
        if (m.role == 'user') m.text,
    ].join('\n');
    switch (role) {
      case 'PLANNER':
        return _say(_plan(steps));
      case 'REPLANNER':
        if (replanner.isEmpty) replanner = user;
        final decision = decisions.isEmpty ? 'finish' : decisions.removeAt(0);
        return _say(
          jsonEncode({
            'decision': decision,
            'reason': 'r',
            'plan': decision == 'revise' ? ['Step s2'] : <String>[],
          }),
        );
      case 'EXECUTOR':
        return executor((
          step: RegExp(r'STEP \d+/\d+: Step (\w+)').firstMatch(user)?.group(1) ?? '?',
          toolResults: o.messages.where((m) => m.role == 'tool').length,
        ));
      default:
        synthesizer = user;
        return _say('All done.');
    }
  });
  final agent = await createAgent(
    AgentConfig(
      model: model,
      toolMode: 'native',
      synthesize: true,
      logLevel: 'silent',
      chatTimeoutMs: chatTimeoutMs,
      tools: {
        'send': AgentTool(
          description: 'Send a message.',
          inputSchema: const {
            'type': 'object',
            'properties': {
              'to': {'type': 'string'},
            },
          },
          execute: (_, options) => send(options),
        ),
      },
    ),
  );
  final result = await agent.run('send it').timeout(const Duration(seconds: 20));
  return (result: result, replanner: replanner, synthesizer: synthesizer);
}

// s1 sends, then its next model call fails; s2 (the revision) asks for the same write.
List<StreamPart> _failingStep(_Info info) {
  if (info.toolResults == 0) return _send();
  if (info.step == 's1') throw StateError('the provider is overloaded');
  return _say('sent');
}

final _already = RegExp(r'already done by this step before it failed.*send \{"to":"a"\}');

void main() {
  test(
    'a failed step keeps its calls, and the step in its place does not repeat the write',
    () async {
      var sent = 0;
      final r = await _run(_failingStep, ['revise'], (_) => 'sent ${sent += 1}');

      expect(sent, 1, reason: 'the write ran exactly once');
      final [first, second] = r.result.trace;
      expect(first.blocked, isTrue);
      expect([for (final c in first.toolCalls) (c.name, c.ok)], [('send', true)]);
      expect(first.summary, matches(_already));
      expect(r.replanner, matches(_already));
      expect('${second.toolCalls.single.output}', contains('not run again'));
      expect('${second.toolCalls.single.output}', contains('sent 1'));
      expect(r.result.applied, 1);
    },
  );

  test('a failed step that the replanner finishes on is not reported as nothing done', () async {
    var sent = 0;
    final r = await _run(_failingStep, ['finish'], (_) => 'sent ${sent += 1}');
    expect(r.synthesizer, contains('already done by this step'));
    expect(r.synthesizer, isNot(contains('NOTHING WAS DONE')));
  });

  // A write the time limit cut off, by a tool that fails on its signal and by one that never
  // looks at it.
  for (final watches in [true, false]) {
    final kind = watches ? 'fails on the signal' : 'ignores it';
    test('a write the time limit cut off is of unknown outcome, not held back ($kind)', () async {
      var sent = 0;
      final r = await _run((info) => info.toolResults == 0 ? _send() : _say('sent'), ['revise'], (
        options,
      ) {
        if ((sent += 1) > 1) return 'sent';
        final never = Completer<Object?>();
        if (watches) {
          options.abortSignal?.addListener(() => never.completeError(StateError('cut off')));
        }
        return never.future;
      }, chatTimeoutMs: 300);
      expect(r.result.trace.first.blocked, isTrue);
      expect(
        r.result.trace.first.summary,
        matches(RegExp(r'with no result.*unknown.*send \{"to":"a"\}')),
      );
      expect(sent, 2);
    });
  }

  test('a write that failed is neither listed nor held back', () async {
    var sent = 0;
    final r = await _run(_failingStep, ['revise'], (_) {
      if ((sent += 1) == 1) throw StateError('refused');
      return 'sent';
    });
    expect(sent, 2);
    expect(r.result.trace.first.summary, isNot(contains('by this step')));
  });

  test('after a step that succeeded, an identical write runs again', () async {
    var sent = 0;
    await _run(
      (info) => info.toolResults == 0 ? _send() : _say('sent'),
      [],
      (_) => 'sent ${sent += 1}',
      steps: ['s1', 's2'],
    );
    expect(sent, 2);
  });
}
