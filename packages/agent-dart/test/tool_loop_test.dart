// The tool loop in both modes on a scripted model object: rounds, results fed back, the
// prompted JSON salvage with its stutter guard and [BLOCKER], bad arguments and unknown tools
// as failed calls the model sees, the round cap - and the wait clock under the step's limit.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

/// A model answering from a list, one reply per call; records what it was sent.
class ListModel extends LanguageModel {
  ListModel(this.replies, {this.provider = 'test'});
  final List<StreamPart Function()> Function(int call, ModelCallOptions o) replies;
  @override
  final String provider;
  @override
  String get modelId => 'list';
  final sent = <ModelCallOptions>[];
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final n = sent.length;
    sent.add(options);
    for (final p in replies(n, options)) {
      yield p();
    }
  }
}

StreamPart Function() text(String t) =>
    () => TextDeltaPart(t);
StreamPart Function() call(String name, Object args, [String id = 'c']) =>
    () => ToolCallStreamPart(toolCallId: id, toolName: name, inputText: jsonEncode(args));
StreamPart Function() finish([String r = 'stop']) =>
    () => FinishPart(finishReason: r, usage: const Usage(inputTokens: 1, outputTokens: 1));

final echo = defineTool(
  description: 'Echo',
  inputSchema: const {
    'type': 'object',
    'properties': {
      'v': {'type': 'string'},
    },
    'required': ['v'],
  },
  execute: (input, _) => 'echo:${(input as Map)['v']}',
);

void main() {
  test('native: a call, its result fed back as a tool message, then the answer', () async {
    final m = ListModel(
      (n, o) => n == 0
          ? [
              call('echo', {'v': 'a'}),
              finish('tool-calls'),
            ]
          : [text('done'), finish()],
    );
    final seen = <String>[];
    final r = await runToolLoop(
      m,
      ToolLoopOptions(
        mode: 'native',
        prompt: 'go',
        tools: {'echo': echo},
        callbacks: ToolLoopCallbacks(onToolResult: (n, o, ok) => seen.add('$n $o $ok')),
      ),
    );
    expect(r.text, 'done');
    expect(seen, ['echo echo:a true']);
    expect(r.usage.totalTokens, 4);
    final second = m.sent[1].messages;
    expect(second.map((x) => x.role), ['user', 'assistant', 'tool']);
    final result = second.last.content.single as ToolResultPart;
    expect((result.toolCallId, result.output.type, result.output.value), ('c', 'text', 'echo:a'));
  });

  test('native: bad arguments and an unknown tool are failed calls the model sees', () async {
    final m = ListModel(
      (n, o) => n == 0
          ? [
              call('echo', {'x': 1}, 'c1'),
              call('nope', {}, 'c2'),
              finish('tool-calls'),
            ]
          : [text('ok'), finish()],
    );
    final r = await runToolLoop(
      m,
      ToolLoopOptions(mode: 'native', prompt: 'go', tools: {'echo': echo}),
    );
    expect(r.toolCalls.map((c) => c.ok), [false, false]);
    final results = m.sent[1].messages.last.content.cast<ToolResultPart>();
    expect(results.first.output.type, 'error-text');
    expect('${results.first.output.value}', startsWith('Invalid input for tool echo:'));
    expect('${results.last.output.value}', contains("unavailable tool 'nope'"));
    expect(isInvalidArgumentsOutput(r.toolCalls.first.output), isTrue);
  });

  test('native: maxSteps bounds the rounds', () async {
    final m = ListModel(
      (n, o) => [
        call('echo', {'v': '$n'}),
        finish('tool-calls'),
      ],
    );
    final r = await runToolLoop(
      m,
      ToolLoopOptions(mode: 'native', prompt: 'go', tools: {'echo': echo}, maxSteps: 3),
    );
    expect(m.sent, hasLength(3));
    expect(r.toolCalls, hasLength(3));
  });

  test('native: shouldStop ends the loop at a round boundary', () async {
    final m = ListModel(
      (n, o) => [
        call('echo', {'v': '$n'}),
        finish('tool-calls'),
      ],
    );
    final r = await runToolLoop(
      m,
      ToolLoopOptions(
        mode: 'native',
        prompt: 'go',
        tools: {'echo': echo},
        maxSteps: 9,
        shouldStop: (u) => u.totalTokens >= 4,
      ),
    );
    expect(r.stoppedByBudget, isTrue);
    expect(m.sent, hasLength(2));
  });

  test('prompted: actions dispatched, TOOL RESULTS shown, the final reply surfaced once', () async {
    final m = ListModel(
      (n, o) => n == 0
          ? [text('{"reply":"calling","actions":[{"tool":"echo","args":{"v":"z"}}]}'), finish()]
          : [text('{"reply":"all done","actions":[]}'), finish()],
    );
    final deltas = <String>[];
    final r = await runToolLoop(
      m,
      ToolLoopOptions(
        mode: 'prompted',
        prompt: 'go',
        tools: {'echo': echo},
        callbacks: ToolLoopCallbacks(onTextDelta: deltas.add),
      ),
    );
    expect(r.text, 'all done');
    expect(deltas, ['all done']);
    expect(r.toolCalls.single.output, 'echo:z');
    expect(m.sent[0].tools, isNull);
    final feedback = m.sent[1].messages.last.text;
    expect(feedback, startsWith('TOOL RESULTS:\n- echo {"v":"z"} → ok: "echo:z"'));
  });

  test('prompted: a repeated batch is a stutter, [BLOCKER] stops without dispatching', () async {
    final m = ListModel(
      (n, o) => [text('{"reply":"again","actions":[{"tool":"echo","args":{"v":"s"}}]}'), finish()],
    );
    final r = await runToolLoop(
      m,
      ToolLoopOptions(mode: 'prompted', prompt: 'go', tools: {'echo': echo}, maxSteps: 5),
    );
    expect(r.toolCalls, hasLength(1));
    expect(m.sent, hasLength(2));
    final b = ListModel(
      (n, o) => [
        text('{"reply":"cannot [BLOCKER]","actions":[{"tool":"echo","args":{"v":"s"}}]}'),
        finish(),
      ],
    );
    final rb = await runToolLoop(
      b,
      ToolLoopOptions(mode: 'prompted', prompt: 'go', tools: {'echo': echo}),
    );
    expect(rb.toolCalls, isEmpty);
    expect(rb.text, contains(blockerToken));
  });

  test('prompted: invalid args are a failed call; the model gets the reason', () async {
    final m = ListModel(
      (n, o) => n == 0
          ? [text('{"actions":[{"tool":"echo","args":{}}]}'), finish()]
          : [text('{"reply":"fixed","actions":[]}'), finish()],
    );
    final r = await runToolLoop(
      m,
      ToolLoopOptions(mode: 'prompted', prompt: 'go', tools: {'echo': echo}),
    );
    expect(r.toolCalls.single.ok, isFalse);
    expect('${r.toolCalls.single.output}', 'invalid args for "echo": "v" is required');
  });

  test('selectToolMode: local runtimes get the prompted path', () {
    expect(selectToolMode(ListModel((n, o) => [], provider: 'web-llm')), 'prompted');
    expect(selectToolMode(ListModel((n, o) => [], provider: 'openai.chat')), 'native');
    expect(selectToolMode(ListModel((n, o) => [], provider: 'web-llm'), 'native'), 'native');
  });

  group('a tool that ignores its signal', () {
    AgentTool deaf(Future<Object?> answer, Completer<void> started) => defineTool(
      description: 'Never looks at its signal',
      inputSchema: const {'type': 'object'},
      execute: (_, _) {
        started.complete();
        return answer;
      },
    );

    for (final mode in ['native', 'prompted']) {
      test('guard: a stop is not held by it ($mode)', () async {
        final answer = Completer<Object?>();
        final started = Completer<void>();
        final stop = AbortController();
        final m = ListModel(
          (n, o) => mode == 'native'
              ? [
                  call('echo', {'v': 'a'}, 'c1'),
                  call('wait', const {}, 'c2'),
                  finish('tool-calls'),
                ]
              : [
                  n == 0
                      ? text('{"actions":[{"tool":"echo","args":{"v":"a"}}]}')
                      : text('{"actions":[{"tool":"wait","args":{}}]}'),
                  finish(),
                ],
        );
        final seen = <String>[];
        final run = runToolLoop(
          m,
          ToolLoopOptions(
            mode: mode,
            prompt: 'go',
            tools: {'echo': echo, 'wait': deaf(answer.future, started)},
            abortSignal: stop.signal,
            callbacks: ToolLoopCallbacks(onToolResult: (n, o, ok) => seen.add('$n $ok')),
          ),
        );
        unawaited(started.future.then((_) => stop.abort()));
        if (mode == 'native') {
          await expectLater(run.timeout(const Duration(seconds: 5)), throwsA(isA<AbortError>()));
        } else {
          // The prompted loop ends with what it has, as the browser core's does.
          await run.timeout(const Duration(seconds: 5));
        }
        // What had finished is still reported; the one let go of is a failed call.
        expect(seen, ['echo true', 'wait false']);
        // Its late failure is dropped: an unhandled error would fail this test.
        answer.completeError(StateError('late'));
        await pumpEventQueue();
      });
    }
  });

  test('a tool that finishes while the run is stopped is recorded as it ended', () async {
    for (final answer in <FutureOr<Object?> Function(AbortController)>[
      // Stopped by the tool itself, answering at once.
      (stop) async {
        stop.abort();
        return 'saved';
      },
      // One that watches the signal and needs a moment to wind down.
      (stop) async {
        stop.abort();
        await Future<void>.delayed(const Duration(milliseconds: 50));
        return 'saved';
      },
    ]) {
      final stop = AbortController();
      final m = ListModel((n, o) => [call('save', const {}), finish('tool-calls')]);
      final seen = <String>[];
      await expectLater(
        runToolLoop(
          m,
          ToolLoopOptions(
            mode: 'native',
            prompt: 'go',
            tools: {
              'save': defineTool(
                description: 'Save',
                inputSchema: const {'type': 'object'},
                execute: (_, _) => answer(stop),
              ),
            },
            abortSignal: stop.signal,
            callbacks: ToolLoopCallbacks(onToolResult: (n, o, ok) => seen.add('$n $o $ok')),
          ),
        ),
        throwsA(isA<AbortError>()),
      );
      expect(seen, ['save saved true']);
    }
  });

  group('the time limit of a call', () {
    // Every timer started under [body], to see which are still pending when it is over.
    Future<List<Timer>> timersOf(Future<void> Function() body) async {
      final timers = <Timer>[];
      await runZoned(
        body,
        zoneSpecification: ZoneSpecification(
          createTimer: (self, parent, zone, duration, f) {
            final timer = parent.createTimer(zone, duration, f);
            if (duration >= const Duration(seconds: 30)) timers.add(timer);
            return timer;
          },
        ),
      );
      return timers;
    }

    test('leaves no timer and no listener behind once the call is over', () async {
      final calls = <String, Future<void> Function(LanguageModel, AbortSignal)>{
        'generate': (m, signal) =>
            generate(m, GenerateOptions(prompt: 'go', abortSignal: signal, timeoutMs: 60000)),
        'stream': (m, signal) => stream(
          m,
          GenerateOptions(prompt: 'go', abortSignal: signal, timeoutMs: 60000),
        ).drain<void>(),
        'runToolLoop': (m, signal) => runToolLoop(
          m,
          ToolLoopOptions(
            mode: 'native',
            prompt: 'go',
            tools: {},
            abortSignal: signal,
            timeoutMs: 60000,
          ),
        ),
      };
      for (final MapEntry(key: name, value: run) in calls.entries) {
        final m = ListModel((n, o) => [text('ok'), finish()]);
        final outer = AbortController();
        final timers = await timersOf(() => run(m, outer.signal));
        expect(timers, isNotEmpty, reason: name);
        expect(timers.where((t) => t.isActive), isEmpty, reason: name);
        // Let go of the caller's signal too: it no longer reaches what the call was given.
        outer.abort();
        expect(m.sent.single.abortSignal!.aborted, isFalse, reason: name);
      }
    });

    test('a signal disposed of does not fire; one that fired lets go by itself', () async {
      final outer = AbortController();
      final timers = await timersOf(() async {
        timeoutSignal(outer.signal, 60000)!.dispose();
        timeoutSignal(outer.signal, 60000);
        outer.abort();
      });
      expect(timers.length, 2);
      expect(timers.where((t) => t.isActive), isEmpty);
    });
  });

  group('wait clock', () {
    test('a deadline does not run while a person is asked', () async {
      final clock = WaitClock();
      final d = deadlineSignal(clock, null, 60);
      final resume = clock.pause();
      await Future<void>.delayed(const Duration(milliseconds: 120));
      expect(d.signal!.aborted, isFalse);
      resume();
      await Future<void>.delayed(const Duration(milliseconds: 120));
      expect(d.signal!.aborted, isTrue);
      expect(d.signal!.reason, isA<TimeoutError>());
    });

    test('an outer stop passes through at once, paused or not', () {
      final clock = WaitClock();
      final outer = AbortController();
      final d = deadlineSignal(clock, outer.signal, 10000);
      clock.pause();
      outer.abort();
      expect(d.signal!.aborted, isTrue);
      expect(d.signal!.reason, isA<AbortError>());
    });

    test('no limit is the outer signal itself', () {
      final outer = AbortController();
      expect(deadlineSignal(WaitClock(), outer.signal, 0).signal, same(outer.signal));
    });
  });
}
