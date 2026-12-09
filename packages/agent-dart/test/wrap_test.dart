// The per-run tool wrapper (tools/wrap.dart): the call budget, the model-facing output cap, the
// gate around `execute`, the built-ins that skip both, and the write guard of an escalated step.
// Security guards - each has a mutation check (see the PR).

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/src/tools/wrap.dart';
import 'package:test/test.dart';

ToolSet wrap(
  ToolSet tools, {
  ToolApprovalConfig approval = const ToolApprovalConfig(),
  int? cap,
  int maxChars = 0,
  Set<String> builtins = const {},
  List<AgentEvent>? events,
  StepWrites? writes,
}) {
  final counter = CallCounter(cap);
  return wrapToolsForRun(
    tools,
    WrapToolsOptions(
      approval: ApprovalState(approval),
      builtins: builtins,
      emit: (e) => events?.add(e),
      step: () => null,
      addUsage: (u, [p]) {},
      countCall: counter.count,
      maxToolOutputChars: maxChars,
      stepWrites: () => writes,
    ),
  );
}

Future<Object?> call(AgentTool t, [Object? input = const {}]) async =>
    t.execute!(input, ToolCallOptions(toolCallId: 'c1'));

void main() {
  test('CallCounter: the cap is per run, <= 0 is unlimited', () {
    final c = CallCounter(2);
    c.count();
    c.count();
    expect(c.exhausted, isTrue);
    expect(c.count, throwsA(isA<ToolBudgetError>()));
    expect(c.calls, 2);
    final free = CallCounter(0);
    for (var i = 0; i < 100; i += 1) {
      free.count();
    }
    expect(free.exhausted, isFalse);
    // A resumed run's count carries over.
    expect(CallCounter(3, 3).exhausted, isTrue);
  });

  test('the budget refuses the call past the cap before it runs', () async {
    var ran = 0;
    final tools = wrap({'t': defineTool(description: 't', execute: (_, _) => ran += 1)}, cap: 2);
    await call(tools['t']!);
    await call(tools['t']!);
    await expectLater(call(tools['t']!), throwsA(isA<ToolBudgetError>()));
    expect(ran, 2);
  });

  test('a built-in skips the budget and the gate', () async {
    var ran = 0;
    final tools = wrap(
      {'ask_user': AgentTool(execute: (_, _) => ran += 1)},
      cap: 1,
      approval: const ToolApprovalConfig(mode: ToolApprovalMode.readOnly),
      builtins: {'ask_user'},
    );
    await call(tools['ask_user']!);
    await call(tools['ask_user']!);
    expect(ran, 2);
  });

  test('the gate runs before execute: a denied write never runs', () async {
    var ran = false;
    final events = <AgentEvent>[];
    final tools = wrap(
      {'w': defineTool(description: 'w', execute: (_, _) => ran = true)},
      approval: const ToolApprovalConfig(mode: ToolApprovalMode.readOnly),
      events: events,
    );
    await expectLater(call(tools['w']!), throwsA(isA<ToolDeniedError>()));
    expect(ran, isFalse);
    expect(events.single, isA<ToolApprovalResolvedEvent>());
  });

  test('a read-only tool passes read-only mode', () async {
    final tools = wrap({
      'r': defineTool(description: 'r', readOnly: true, execute: (_, _) => 'ok'),
    }, approval: const ToolApprovalConfig(mode: ToolApprovalMode.readOnly));
    expect(await call(tools['r']!), 'ok');
  });

  test('a denied call costs no budget', () async {
    var ran = 0;
    final tools = wrap(
      {
        'w': defineTool(description: 'w', execute: (_, _) => 0),
        'r': defineTool(description: 'r', readOnly: true, execute: (_, _) => ran += 1),
      },
      cap: 1,
      approval: const ToolApprovalConfig(mode: ToolApprovalMode.readOnly),
    );
    await expectLater(call(tools['w']!), throwsA(isA<ToolDeniedError>()));
    await call(tools['r']!);
    expect(ran, 1);
  });

  test('the run context reaches the tool', () async {
    ToolRunContext? seen;
    final tools = wrap({
      't': AgentTool(
        execute: (_, o) {
          seen = toolRunContextOf(o);
          return null;
        },
      ),
    });
    await call(tools['t']!);
    expect(seen, isNotNull);
  });

  group('output cap', () {
    test('a text over the cap is cut and says so', () async {
      final limit = limitModelOutput(null, 10);
      final out = await limit('x' * 25);
      expect(out.type, 'text');
      expect(out.value, '${'x' * 10}… [truncated 15 chars]');
    });

    test('JSON over the cap becomes cut text; under it stays JSON', () async {
      final limit = limitModelOutput(null, 12);
      final big = await limit({'key': 'a long value'});
      expect(big.type, 'text');
      expect('${big.value}', startsWith('{"key":"a lo… [truncated'));
      final small = await limit({'a': 1});
      expect(small.type, 'json');
    });

    test('an error text keeps its kind', () async {
      final limit = limitModelOutput((_) => const ToolResultOutput('error-text', 'boom boom'), 4);
      final out = await limit(null);
      expect(out.type, 'error-text');
      expect(out.value, 'boom… [truncated 5 chars]');
    });

    test('the wrapper installs the cap only when it is on', () async {
      final t = defineTool(description: 't', execute: (_, _) => 'y' * 50);
      expect(wrap({'t': t}, maxChars: 0)['t']!.toModelOutput, isNull);
      final capped = wrap({'t': t}, maxChars: 5)['t']!;
      expect((await capped.toModelOutput!('y' * 50)).value, startsWith('yyyyy… [truncated'));
    });
  });

  group('the write guard of an escalated step', () {
    test('a write that succeeded in an earlier attempt is answered, not run again', () async {
      var ran = 0;
      final writes = StepWrites();
      final tools = wrap({
        'w': defineTool(description: 'w', execute: (_, _) => 'written ${ran += 1}'),
      }, writes: writes);
      expect(await call(tools['w']!, {'a': 1}), 'written 1');
      // Within one attempt a repeat runs as it always could.
      expect(await call(tools['w']!, {'a': 1}), 'written 2');
      writes.attempt += 1;
      final replay = await call(tools['w']!, {'a': 1});
      expect(replay, startsWith(replayNote));
      expect(ran, 2);
      // Other arguments run.
      expect(await call(tools['w']!, {'a': 2}), 'written 3');
    });

    test('key order does not make a call new', () {
      expect(toolCallKey('w', {'a': 1, 'b': 2}), toolCallKey('w', {'b': 2, 'a': 1}));
    });
  });
}
