// The consent gate (tools/approval.dart): every rule of `decideToolPermission`'s one order and
// every way `gateToolCall` ends. A security boundary - each guard here has a mutation check
// (see the PR: the rule order, the read-only refusal, the "always allow" never answering a rule,
// the timeout, the stop, the missing handler).

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

ToolPermission decide(
  ToolApprovalMode mode, {
  bool readOnly = false,
  Map<String, ToolPermission>? rules,
  Set<String>? remembered,
  String name = 'tool',
}) => decideToolPermission(
  toolName: name,
  readOnly: readOnly,
  mode: mode,
  rules: rules,
  remembered: remembered,
);

class Recorder {
  final requested = <ToolApprovalRequest>[];
  final resolved = <Map<String, Object?>>[];
  var paused = 0;
  var resumed = 0;
  ApprovalEvents get events => ApprovalEvents(
    requested: requested.add,
    resolved:
        ({
          required String id,
          required String name,
          required bool approved,
          String? reason,
          required bool automatic,
        }) => resolved.add({
          'id': id,
          'name': name,
          'approved': approved,
          'reason': reason,
          'automatic': automatic,
        }),
    wait: () {
      paused += 1;
      return () => resumed += 1;
    },
  );
}

void main() {
  group('decideToolPermission', () {
    test('the modes', () {
      expect(decide(ToolApprovalMode.autopilot), ToolPermission.allow);
      expect(decide(ToolApprovalMode.askWrites), ToolPermission.ask);
      expect(decide(ToolApprovalMode.askWrites, readOnly: true), ToolPermission.allow);
      expect(decide(ToolApprovalMode.askAll, readOnly: true), ToolPermission.ask);
      expect(decide(ToolApprovalMode.readOnly), ToolPermission.deny);
      expect(decide(ToolApprovalMode.readOnly, readOnly: true), ToolPermission.allow);
    });

    test('a rule wins over the mode: ask under autopilot, deny under autopilot', () {
      expect(
        decide(ToolApprovalMode.autopilot, rules: {'tool': ToolPermission.ask}),
        ToolPermission.ask,
      );
      expect(
        decide(ToolApprovalMode.autopilot, rules: {'tool': ToolPermission.deny}),
        ToolPermission.deny,
      );
      expect(
        decide(ToolApprovalMode.readOnly, rules: {'tool': ToolPermission.allow}),
        ToolPermission.allow,
      );
    });

    test('"always allow" never answers a rule nor outranks the read-only refusal', () {
      final remembered = {'tool'};
      expect(
        decide(
          ToolApprovalMode.autopilot,
          rules: {'tool': ToolPermission.ask},
          remembered: remembered,
        ),
        ToolPermission.ask,
      );
      expect(decide(ToolApprovalMode.readOnly, remembered: remembered), ToolPermission.deny);
      expect(decide(ToolApprovalMode.askAll, remembered: remembered), ToolPermission.allow);
    });

    test('the most specific rule: exact name, else the longest glob', () {
      final rules = {
        'github__*': ToolPermission.ask,
        'github__delete_*': ToolPermission.deny,
        'github__delete_branch': ToolPermission.allow,
      };
      expect(matchRule(rules, 'github__delete_branch'), ToolPermission.allow);
      expect(matchRule(rules, 'github__delete_repo'), ToolPermission.deny);
      expect(matchRule(rules, 'github__list'), ToolPermission.ask);
      expect(matchRule(rules, 'gitlab__list'), isNull);
      // A glob's dots are literal, not "any character".
      expect(matchRule({'a.b*': ToolPermission.deny}, 'axb'), isNull);
      expect(matchRuleEntry(rules, 'github__delete_repo')?.pattern, 'github__delete_*');
    });
  });

  group('gateToolCall', () {
    test('allow: no event, no question', () async {
      final r = Recorder();
      await gateToolCall(
        ApprovalState(const ToolApprovalConfig()),
        toolName: 'x',
        input: 1,
        readOnly: false,
        events: r.events,
      );
      expect(r.requested, isEmpty);
      expect(r.resolved, isEmpty);
    });

    test('read-only mode refuses a write automatically, saying why', () async {
      final r = Recorder();
      await expectLater(
        gateToolCall(
          ApprovalState(const ToolApprovalConfig(mode: ToolApprovalMode.readOnly)),
          toolName: 'x',
          input: 1,
          readOnly: false,
          events: r.events,
        ),
        throwsA(
          isA<ToolDeniedError>().having(
            (e) => e.message,
            'message',
            'Tool call denied by the user: the agent is in read-only mode. Do not retry it; continue without it, or report what is blocked.',
          ),
        ),
      );
      expect(r.requested, isEmpty);
      expect(r.resolved.single, containsPair('automatic', true));
    });

    test('a deny rule is "blocked by policy"', () async {
      final r = Recorder();
      await expectLater(
        gateToolCall(
          ApprovalState(const ToolApprovalConfig(rules: {'x': ToolPermission.deny})),
          toolName: 'x',
          input: 1,
          readOnly: true,
          events: r.events,
        ),
        throwsA(isA<ToolDeniedError>().having((e) => e.reason, 'reason', 'blocked by policy')),
      );
    });

    test('ask without a handler is denied, never allowed', () async {
      final r = Recorder();
      await expectLater(
        gateToolCall(
          ApprovalState(const ToolApprovalConfig(mode: ToolApprovalMode.askAll)),
          toolName: 'x',
          input: 1,
          readOnly: true,
          events: r.events,
        ),
        throwsA(
          isA<ToolDeniedError>().having((e) => e.reason, 'r', 'no approval handler configured'),
        ),
      );
    });

    test('ask: the request, the person\'s yes, the clock paused for the wait', () async {
      final r = Recorder();
      final state = ApprovalState(
        ToolApprovalConfig(
          mode: ToolApprovalMode.askWrites,
          onRequest: (req, ctx) => const ToolApprovalDecision.allow(),
        ),
      );
      await gateToolCall(
        state,
        toolName: 'write',
        input: {'a': 1},
        readOnly: false,
        summarize: (input) => 'Writes\u0007 a\u202e file',
        events: r.events,
      );
      expect(r.requested.single.toolName, 'write');
      expect(r.requested.single.summary, 'Writes a file');
      expect(r.requested.single.rule, isNull);
      expect(r.resolved.single, containsPair('approved', true));
      expect(r.resolved.single, containsPair('automatic', false));
      expect((r.paused, r.resumed), (1, 1));
    });

    test("the person's no is a denial with their reason, decided by a person", () async {
      final r = Recorder();
      final state = ApprovalState(
        ToolApprovalConfig(
          mode: ToolApprovalMode.askAll,
          onRequest: (req, ctx) => const ToolApprovalDecision.deny('not now'),
        ),
      );
      await expectLater(
        gateToolCall(state, toolName: 'x', input: 1, readOnly: true, events: r.events),
        throwsA(isA<ToolDeniedError>().having((e) => e.reason, 'reason', 'not now')),
      );
      expect(r.resolved.single, containsPair('automatic', false));
      expect(r.resolved.single, containsPair('approved', false));
      // A no with "remember" grants nothing.
      expect(state.remembered, isEmpty);
    });

    test('remember: an approval with remember allows the tool from then on', () async {
      var asked = 0;
      final state = ApprovalState(
        ToolApprovalConfig(
          mode: ToolApprovalMode.askAll,
          onRequest: (req, ctx) {
            asked += 1;
            return const ToolApprovalDecision.allow(remember: true);
          },
        ),
      );
      for (var i = 0; i < 3; i += 1) {
        await gateToolCall(
          state,
          toolName: 'x',
          input: i,
          readOnly: false,
          events: Recorder().events,
        );
      }
      expect(asked, 1);
      expect(state.remembered, {'x'});
    });

    test('no decision within timeoutMs is a denial, and the host signal aborts', () async {
      AbortSignal? hostSignal;
      final state = ApprovalState(
        ToolApprovalConfig(
          mode: ToolApprovalMode.askAll,
          timeoutMs: 20,
          onRequest: (req, ctx) {
            hostSignal = ctx.signal;
            return Completer<ToolApprovalDecision>().future;
          },
        ),
      );
      final r = Recorder();
      await expectLater(
        gateToolCall(state, toolName: 'x', input: 1, readOnly: false, events: r.events),
        throwsA(
          isA<ToolDeniedError>().having(
            (e) => e.reason,
            'reason',
            'no approval decision within 20 ms',
          ),
        ),
      );
      expect(hostSignal!.aborted, isTrue);
      expect(r.resolved.single, containsPair('automatic', true));
      expect((r.paused, r.resumed), (1, 1));
    });

    test('a stop ends the wait at once', () async {
      final stop = AbortController();
      final state = ApprovalState(
        ToolApprovalConfig(
          mode: ToolApprovalMode.askAll,
          onRequest: (req, ctx) => Completer<ToolApprovalDecision>().future,
        ),
      );
      Timer(const Duration(milliseconds: 10), stop.abort);
      await expectLater(
        gateToolCall(
          state,
          toolName: 'x',
          input: 1,
          readOnly: false,
          events: Recorder().events,
          signal: stop.signal,
        ),
        throwsA(isA<ToolDeniedError>()),
      );
    });

    test('a handler that throws is a denial', () async {
      final state = ApprovalState(
        ToolApprovalConfig(
          mode: ToolApprovalMode.askAll,
          onRequest: (req, ctx) => throw StateError('ui gone'),
        ),
      );
      await expectLater(
        gateToolCall(state, toolName: 'x', input: 1, readOnly: false, events: Recorder().events),
        throwsA(isA<ToolDeniedError>()),
      );
    });

    test('an ask rule asks every time and the request names it', () async {
      final state = ApprovalState(
        ToolApprovalConfig(
          rules: const {'x*': ToolPermission.ask},
          onRequest: (req, ctx) => const ToolApprovalDecision.allow(remember: true),
        ),
      );
      final r = Recorder();
      await gateToolCall(state, toolName: 'xy', input: 1, readOnly: false, events: r.events);
      await gateToolCall(state, toolName: 'xy', input: 1, readOnly: false, events: r.events);
      expect(r.requested, hasLength(2));
      expect(r.requested.first.rule, 'x*');
    });
  });

  test('resolveApprovalTimeout', () {
    expect(resolveApprovalTimeout(null), 300000);
    expect(resolveApprovalTimeout(0), 0);
    expect(resolveApprovalTimeout(3000000000), 0);
    expect(resolveApprovalTimeout(5), 5);
    expect(() => resolveApprovalTimeout(-1), throwsArgumentError);
  });
}
