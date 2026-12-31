// The session as a store: agent-web-ui's `tests/voice-session.test.ts`, case by case (but "a source
// nobody knows": Dart's enum leaves none).
import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:dudko_agent_flutter/src/voice/session/clock.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/voice_clock.dart';

/// A transport driven by the test, as a realtime one would drive the session.
class FakeTransport implements VoiceTransport {
  Future<void> Function() opening = () async {};
  void Function()? onClose;
  final calls = <String>[];

  /// `interrupt` and `hold` throw it.
  Object? broken;
  late VoiceTransportHandlers on;
  Completer<SpokenText>? _saying;

  void said() => _saying!.complete(const SpokenText(completed: true, spoken: ''));

  @override
  Future<void> open(VoiceTransportHandlers handlers, {required num echoGuardMs}) {
    expect(echoGuardMs, 250);
    calls.add('open');
    on = handlers;
    return opening();
  }

  @override
  void close() {
    calls.add('close');
    onClose?.call();
  }

  @override
  void respond({String? id, required String text, required VoiceSource source}) =>
      calls.add('respond $id ${source.name} $text');

  @override
  Future<SpokenText> say(String text) {
    calls.add('say $text');
    return (_saying = Completer()).future;
  }

  @override
  Future<SpokenText> ask(
    String text, {
    required AbortSignal signal,
    required void Function() onStart,
  }) async {
    calls.add('ask $text');
    onStart();
    return SpokenText(completed: true, spoken: text);
  }

  @override
  void hold(bool on) {
    calls.add('hold $on');
    if (broken case final error?) throw error;
  }

  @override
  void interrupt() {
    calls.add('interrupt');
    if (broken case final error?) throw error;
  }

  @override
  void sendFunctionResult(String id, Object? output) => calls.add('result $id $output');
}

class Harness {
  Harness({
    VoiceApprovalOptions approvals = const VoiceApprovalOptions(),
    num silenceTimeoutMs = voiceSilenceTimeoutMs,
    num maxDurationMs = voiceMaxDurationMs,
    num goodbyeMs = 10000,
    this.onEvent,
    void Function(VoicePartial partial)? onPartial,
    void Function() Function(void Function() run, num ms)? setTimer,
  }) {
    session = VoiceSession(
      transport: transport,
      approvals: approvals,
      silenceTimeoutMs: silenceTimeoutMs,
      maxDurationMs: maxDurationMs,
      goodbyeMs: goodbyeMs,
      now: clock.now,
      setTimer: setTimer ?? clock.setTimer,
      onEvent: (event) {
        events.add(wireEvent(event));
        onEvent?.call(event);
      },
      onPartial: onPartial,
    );
  }
  void Function(VoiceSessionEvent event)? onEvent;
  final clock = FakeClock();
  final transport = FakeTransport();
  final events = <Map<String, Object?>>[];
  late final VoiceSession session;
  VoiceTransportHandlers get on => transport.on;
  List<String> get calls => transport.calls;
  VoiceSessionSnapshot get now => session.value;
  List<Object?> get types => [for (final e in events) e['type']];

  void utterance(String id, String text, {VoiceSource source = VoiceSource.owner, num agoMs = 0}) {
    on.onUtteranceStart(id: id, source: source, agoMs: agoMs);
    on.onUtteranceEnd(id);
    on.onTranscript(id, text);
  }

  Future<VoiceApprovalResult> request([String id = 'a']) =>
      session.requestApproval(VoiceApprovalRequest(id: id, question: 'Send?'));
}

VoiceApprovalOptions reading(
  VoiceApprovalVerdict Function(String reply) read, {
  int maxAsks = 3,
  num timeoutMs = 30000,
}) => VoiceApprovalOptions(
  read: ({required question, required reply, required signal}) async => read(reply),
  maxAsks: maxAsks,
  timeoutMs: timeoutMs,
);

Matcher failsWith(String words) => throwsA(predicate((e) => '$e'.contains(words), words));

const on = VoiceMicrophone.on;
const off = VoiceMicrophone.off;
const owner = VoiceSource.owner;

void main() {
  test(
    'guard: nothing listens until start(), and the microphone is said at every moment',
    () async {
      final h = Harness();
      final opened = Completer<void>();
      h.transport.opening = () => opened.future;
      h.session.setWorking(true);
      await h.session.say('hello');
      await h.request();
      h.session.interrupt();
      await h.clock.advance(3600000);
      expect(h.calls, isEmpty);
      expect(h.now.microphone, off);

      final seen = <String>[];
      h.session.addListener(() => seen.add('${h.now.microphone.name} ${h.now.status.name}'));
      final starting = h.session.start();
      expect(h.calls, ['open'], reason: 'in the same task as the tap');
      expect(h.now.microphone, VoiceMicrophone.opening);
      opened.complete();
      await starting;
      h.on.onAgentSpeech(true);
      h.session.stop();
      expect(seen, ['opening idle', 'on listening', 'on speaking', 'off idle']);
      await h.clock.advance(3600000);
      expect(h.calls.where((c) => c == 'open'), hasLength(1), reason: 'it never starts by itself');
    },
  );

  test('the states of a turn', () async {
    final h = Harness();
    await h.session.start();
    h.on.onUtteranceStart(id: 'u', source: owner, agoMs: 100);
    expect(h.now.hearing, isTrue);
    expect(h.now.status, VoiceSessionStatus.listening);
    h.on.onUtteranceEnd('u');
    expect(h.now.hearing, isFalse);
    expect(h.now.status, VoiceSessionStatus.thinking);
    h.on.onTranscript('u', ' Hi ');
    expect(h.calls, ['open', 'respond u owner Hi']);
    h.on.onTurnStart('t');
    expect(h.now.status, VoiceSessionStatus.thinking);
    h.on.onAgentSpeech(true);
    expect(h.now.status, VoiceSessionStatus.speaking);
    h.on.onAgentSpeech(false);
    h.on.onTurnEnd(
      const VoiceTurn(id: 't', text: 'Hello. More.', spoken: 'Hello.', interrupted: true),
    );
    h.on.onBargeIn();
    expect(h.now.status, VoiceSessionStatus.listening);
    final all = [
      {'type': 'started'},
      {'type': 'user', 'id': 'u', 'source': 'owner', 'text': 'Hi', 'at': 900, 'forApproval': false},
      {'type': 'agent', 'id': 't', 'text': 'Hello. More.', 'spoken': 'Hello.', 'interrupted': true},
      {'type': 'barge-in'},
    ];
    expect(h.events, all);
    // A noise is nobody's turn.
    h.utterance('n', '');
    expect(h.events, all);
    expect(h.now.status, VoiceSessionStatus.listening);
  });

  test('the snapshot is the same until a change; working is told in any state', () async {
    final h = Harness();
    var changes = 0;
    void listener() => changes++;
    h.session.addListener(listener);
    final before = h.now;
    h.session.setWorking(false);
    expect(h.now, same(before));
    h.session.setWorking(true);
    expect(h.now.working, isTrue);
    await h.session.start();
    h.on.onAgentSpeech(true);
    expect(h.now.working, isTrue);
    expect(h.now.status, VoiceSessionStatus.speaking);
    final count = changes;
    final speaking = h.now;
    h.on.onAgentSpeech(true);
    expect(h.now, same(speaking));
    expect(changes, count);
    h.session.removeListener(listener);
    h.session.stop();
    expect(changes, count);
  });

  test('silence closes the session, said why first; the goodbye is bounded', () async {
    for (final finish in [true, false]) {
      final h = Harness(
        silenceTimeoutMs: 60000,
        goodbyeMs: 5000,
        onEvent: (e) {
          if (e is VoiceClosing) e.say('Closing: ${wireName(e.reason)}');
        },
      );
      await h.session.start();
      await h.clock.advance(59000);
      expect(h.now.closing, isNull);
      await h.clock.advance(1000);
      expect(h.now.closing, VoiceCloseReason.silence);
      expect(h.now.microphone, on);
      expect(h.calls, contains('say Closing: silence'));
      // Too late to be answered.
      h.utterance('u', 'wait');
      expect(h.calls.where((c) => c.startsWith('respond')), isEmpty);
      if (finish) {
        h.transport.said();
      } else {
        await h.clock.advance(5000);
      }
      await settled();
      expect(h.now.microphone, off);
      expect(h.events.last, {'type': 'ended', 'reason': 'silence'});
      expect(h.clock.pending, 0);
    }
  });

  test('without a goodbye it closes at once; a handler that throws holds nothing open', () async {
    final reported = <Object>[];
    final before = FlutterError.onError;
    FlutterError.onError = (details) => reported.add(details.exception);
    addTearDown(() => FlutterError.onError = before);
    final h = Harness(
      silenceTimeoutMs: 1000,
      onEvent: (e) {
        if (e is VoiceClosing) throw StateError('host');
      },
    );
    await h.session.start();
    await h.clock.advance(1000);
    expect(h.types, ['started', 'closing', 'ended']);
    expect(h.now.microphone, off);
    expect(h.calls.last, 'close');
    expect(reported, hasLength(1));
  });

  test('silence does not count while the agent or a subagent works, then from zero', () async {
    final h = Harness(silenceTimeoutMs: 60000, maxDurationMs: double.infinity);
    await h.session.start();
    await h.clock.advance(50000);
    h.session.setWorking(true);
    await h.clock.advance(3600000);
    expect(h.now.microphone, on);
    h.session.setWorking(false);
    await h.clock.advance(59000);
    expect(h.now.microphone, on);
    await h.clock.advance(1000);
    expect(h.now.microphone, off);
  });

  test(
    'silence does not count while anybody speaks, the agent thinks, or a yes is awaited',
    () async {
      final h = Harness(
        silenceTimeoutMs: 10000,
        approvals: reading((_) => VoiceApprovalVerdict.unclear, timeoutMs: 20000),
      );
      await h.session.start();
      Future<void> still() async {
        await h.clock.advance(15000);
        expect(h.now.microphone, on);
      }

      h.on.onUtteranceStart(id: 'u', source: VoiceSource.other, agoMs: 0);
      await still();
      h.on.onUtteranceEnd('u');
      await still();
      h.on.onTranscript('u', 'words');
      h.on.onTurnStart('t');
      await still();
      h.on.onAgentSpeech(true);
      h.on.onTurnEnd(const VoiceTurn(id: 't', text: '', spoken: '', interrupted: false));
      await still();
      h.on.onAgentSpeech(false);
      final asked = h.request();
      await still();
      await h.clock.advance(5000);
      expect((await asked).reason, VoiceApprovalReason.timeout);
      await h.clock.advance(9000);
      expect(h.now.microphone, on);
      await h.clock.advance(1000);
      expect(h.types.last, 'ended');
    },
  );

  test('the longest session ends whatever happens; the defaults are 3 and 30 minutes', () async {
    final h = Harness();
    await h.session.start();
    h.session.setWorking(true);
    h.on.onAgentSpeech(true);
    await h.clock.advance(30 * 60000 - 1);
    expect(h.now.microphone, on);
    await h.clock.advance(1);
    expect(h.events.last, {'type': 'ended', 'reason': 'max-duration'});

    final quiet = Harness();
    await quiet.session.start();
    await quiet.clock.advance(3 * 60000 - 1);
    expect(quiet.now.microphone, on);
    await quiet.clock.advance(1);
    expect(quiet.events.last, {'type': 'ended', 'reason': 'silence'});

    final never = Harness(silenceTimeoutMs: 0, maxDurationMs: double.infinity);
    await never.session.start();
    expect(never.clock.pending, 0);
  });

  test(
    'an approval through the session: the answer is held, the reply is not the agent’s',
    () async {
      final h = Harness(
        approvals: reading(
          (reply) => reply == 'yes' ? VoiceApprovalVerdict.allow : VoiceApprovalVerdict.unclear,
        ),
      );
      await h.session.start();
      final result = h.request();
      await h.clock.advance(1000);
      expect(wirePending(h.now.approval), {
        'id': 'a',
        'question': 'Send?',
        'attempt': 1,
        'strict': 'off',
        'waiting': true,
      });
      h.utterance('u', 'yes', agoMs: 200);
      expect(wireResult(await result), {
        'id': 'a',
        'decision': 'allow',
        'reason': 'spoken',
        'reply': 'yes',
      });
      expect(h.calls, ['open', 'hold true', 'ask Send?', 'hold true', 'hold false']);
      expect(h.now.approval, isNull);
      expect(h.types.last, 'approval');
    },
  );

  test(
    'guard: agoMs is trusted for the start of the speech: a yes over the question is none',
    () async {
      final h = Harness(approvals: reading((_) => VoiceApprovalVerdict.allow, maxAsks: 1));
      await h.session.start();
      unawaited(h.request());
      await h.clock.advance(1000);
      h.utterance('u', 'yes', agoMs: 1000);
      await settled();
      expect(h.now.approval?.id, 'a');
    },
  );

  // Dart's own: the approvals' test of it, through the session.
  test('guard: a yes over what the agent says after the question is none', () async {
    final h = Harness(approvals: reading((_) => VoiceApprovalVerdict.allow, maxAsks: 1));
    await h.session.start();
    unawaited(h.request());
    await h.clock.advance(1000);
    h.on.onAgentSpeech(true);
    h.utterance('u', 'yes');
    await settled();
    expect(h.now.approval?.id, 'a');
  });

  test('stop denies what is pending; the button of the host answers', () async {
    final h = Harness();
    await h.session.start();
    final one = h.request();
    await settled();
    expect(h.session.answerApproval('a', VoiceApprovalDecision.allow), isTrue);
    expect((await one).reason, VoiceApprovalReason.button);
    final two = h.request('b');
    final three = h.request('c');
    await settled();
    expect(h.session.cancelApproval('b'), isTrue);
    h.session.stop();
    expect((await two).reason, VoiceApprovalReason.cancelled);
    expect(wireResult(await three), {'id': 'c', 'decision': 'deny', 'reason': 'closed'});
    expect(h.session.answerApproval('c', VoiceApprovalDecision.allow), isFalse);
  });

  test(
    'stop while it opens: start fails, the transport is closed, a late event is nothing',
    () async {
      final h = Harness();
      final opened = Completer<void>();
      h.transport.opening = () => opened.future;
      final starting = expectLater(h.session.start(), failsWith('stopped'));
      await expectLater(h.session.start(), failsWith('already running'));
      h.session.stop();
      await starting;
      opened.complete();
      await settled();
      h.on.onAgentSpeech(true);
      h.on.onTranscript('u', 'hello');
      expect(h.now.microphone, off);
      expect(h.now.status, VoiceSessionStatus.idle);
      expect(h.calls, ['open', 'close']);
      expect(h.clock.pending, 0);
    },
  );

  test('functions pass through; a session can be started again, not after dispose', () async {
    final h = Harness();
    await h.session.start();
    h.on.onFunctionCall(id: 'f', name: 'task_start', arguments: {'goal': 'x'});
    expect(h.events.last, {
      'type': 'function-call',
      'id': 'f',
      'name': 'task_start',
      'arguments': {'goal': 'x'},
    });
    h.session.sendFunctionResult('f', 'ok');
    expect(h.calls.last, 'result f ok');
    h.on.onError(StateError('x'), fatal: true);
    expect('${h.now.error}', contains('x'));
    await h.session.start();
    expect(h.now.error, isNull);
    h.session.dispose();
    expect(h.now.microphone, off);
    await expectLater(h.session.start(), failsWith('disposed'));
  });

  test('ended is the last event and comes once, whatever a handler calls', () async {
    late final Harness h;
    h = Harness(
      onEvent: (e) {
        // As a careless host may: stop again from what a stop causes.
        if (e is VoiceAgentSaid || e is VoiceApprovalDecided) h.session.stop();
      },
    );
    await h.session.start();
    final asked = h.request();
    h.on.onTurnStart('t');
    h.transport.onClose = () =>
        h.on.onTurnEnd(const VoiceTurn(id: 't', text: 'x', spoken: '', interrupted: true));
    h.session.stop();
    expect((await asked).reason, VoiceApprovalReason.closed);
    await settled();
    expect(h.types, ['started', 'approval', 'agent', 'ended']);
  });

  test('a session started from the ended event runs; one disposed does not come back', () async {
    var again = true;
    late Future<void> restarted;
    late final Harness h;
    h = Harness(
      onEvent: (e) {
        if (e is! VoiceEnded || !again) return;
        again = false;
        restarted = h.session.start()..ignore();
      },
    );
    await h.session.start();
    h.session.stop();
    await restarted;
    expect(h.now.microphone, on);
    expect(h.types, ['started', 'ended', 'started']);
    again = true;
    h.session.dispose();
    await expectLater(restarted, failsWith('disposed'));
    expect(h.now.microphone, off);
  });

  // Dart's own: a `ChangeNotifier` would assert here.
  test('a listener may stop and dispose the session it is told of', () async {
    final h = Harness();
    await h.session.start();
    h.session.addListener(h.session.dispose);
    h.on.onAgentSpeech(true);
    expect(h.now.microphone, off);
    expect(h.types, ['started', 'ended']);
  });

  test('the transport fails while it opens: start fails at once', () async {
    final h = Harness();
    h.transport.opening = () => Completer<void>().future;
    final starting = expectLater(h.session.start(), failsWith('no route'));
    h.on.onError(StateError('no route'), fatal: true);
    await starting;
    expect(h.now.microphone, off);
  });

  test('reconnecting is shown and is no silence; a call taken back is told', () async {
    final h = Harness(silenceTimeoutMs: 1000);
    await h.session.start();
    h.on.onReconnecting(true);
    expect(h.now.reconnecting, isTrue);
    expect(h.now.microphone, on);
    await h.clock.advance(5000);
    expect(h.now.microphone, on);
    h.on.onReconnecting(false);
    h.on.onFunctionCallCancelled('f');
    expect(h.events.last, {'type': 'function-call-cancelled', 'id': 'f'});
    await h.clock.advance(1000);
    expect(h.now.microphone, off);
    expect(h.now.reconnecting, isFalse);
  });

  test('partial words reach onPartial only while they are being said or written', () async {
    final partials = <String>[];
    final h = Harness(
      onPartial: (p) => partials.add('${p.fromUser ? 'user' : 'agent'} ${p.id} ${p.text}'),
    );
    await h.session.start();
    h.on
      ..onPartialTranscript('u', 'nobody speaks')
      ..onTurnText('t', 'no turn')
      ..onUtteranceStart(id: 'u', source: owner, agoMs: 0)
      ..onPartialTranscript('u', 'hel')
      ..onTranscript('u', 'hello')
      ..onPartialTranscript('u', 'too late')
      ..onTurnStart('t')
      ..onTurnText('t', 'Hi')
      ..onTurnEnd(const VoiceTurn(id: 't', text: 'Hi', spoken: 'Hi', interrupted: false))
      ..onTurnText('t', 'too late');
    expect(partials, ['user u hel', 'agent t Hi']);
    expect(h.types, ['started', 'user', 'agent'], reason: 'the events are as before');
    h.on
      ..onUtteranceStart(id: 'v', source: owner, agoMs: 0)
      ..onTurnStart('w');
    h.session.stop();
    h.on
      ..onPartialTranscript('v', 'after the end')
      ..onTurnText('w', 'after the end');
    expect(partials, hasLength(2));
  });

  test('an onPartial that throws does not reach the transport', () async {
    final h = Harness(onPartial: (_) => throw StateError("the host's"));
    await h.session.start();
    final told = FlutterError.onError;
    FlutterError.onError = (_) {};
    addTearDown(() => FlutterError.onError = told);
    h.on
      ..onUtteranceStart(id: 'u', source: owner, agoMs: 0)
      ..onPartialTranscript('u', 'hel')
      ..onTranscript('u', 'hello')
      ..onTurnStart('t')
      ..onTurnText('t', 'Hi');
    expect(h.types, ['started', 'user']);
    h.session.stop();
  });

  // Dart's own: the clock a host gets by default is not the tests'.
  test('guard: the default timer keeps its time, and one it cannot hold runs at once', () async {
    final clock = Stopwatch()..start();
    final from = voiceNow();
    final cancelled = voiceTimer(() => fail('cancelled'), 20);
    cancelled();
    Future<int> after(num ms) {
      final done = Completer<int>();
      voiceTimer(() => done.complete(clock.elapsedMilliseconds), ms);
      return done.future;
    }

    final (soon, never, late) = await (after(150), after(double.infinity), after(1e12)).wait;
    expect(soon, inInclusiveRange(149, 1200));
    expect(never, lessThan(soon));
    expect(late, lessThan(soon));
    expect(voiceNow() - from, closeTo(clock.elapsedMilliseconds, 50));
  });

  test('guard: a goodbye that would wait for ever ends the session', () async {
    final h = Harness(silenceTimeoutMs: 1000, goodbyeMs: double.infinity, setTimer: voiceTimer);
    h.onEvent = (event) {
      if (event is VoiceClosing) event.say('Bye.');
    };
    await h.session.start();
    await Future<void>.delayed(const Duration(milliseconds: 1200));
    expect(h.calls, contains('say Bye.'));
    expect(h.now.microphone, off);
    expect(h.types.last, 'ended');
  });

  test('guard: a transport that throws while it closes leaves no open microphone', () async {
    final h = Harness();
    await h.session.start();
    h.transport.onClose = () => throw StateError("the host's");
    final told = FlutterError.onError;
    FlutterError.onError = (_) {};
    addTearDown(() => FlutterError.onError = told);
    h.session.stop();
    expect(h.now.microphone, off);
    expect(h.types.last, 'ended');
  });

  test('a listener removed by the one before it is not called', () async {
    final h = Harness();
    var called = 0;
    void second() => called++;
    h.session
      ..addListener(() => h.session.removeListener(second))
      ..addListener(second);
    await h.session.start();
    expect(called, 0);
    h.session.stop();
  });

  test('a goodbye is said from the event only; a call while it closes is not passed on', () async {
    final h = Harness(silenceTimeoutMs: 1000);
    late VoiceClosing closing;
    h.onEvent = (event) {
      if (event is VoiceClosing) (closing = event).say('Bye.');
    };
    await h.session.start();
    await h.clock.advance(1000);
    closing.say('Too late.');
    h.on.onFunctionCall(id: 'f', name: 'x', arguments: null);
    expect(h.calls, isNot(contains('say Too late.')));
    expect(h.types, isNot(contains('function-call')));
    h.session.stop();
  });

  test('guard: a sound that cannot be stopped keeps no microphone past the limit', () async {
    final h = Harness(maxDurationMs: 1000);
    await h.session.start();
    final report = FlutterError.onError;
    FlutterError.onError = (_) {};
    addTearDown(() => FlutterError.onError = report);
    h.transport.broken = StateError('no sound');
    await h.clock.advance(1000);
    FlutterError.onError = report;
    expect(h.now.microphone, VoiceMicrophone.off);
    expect(h.calls.last, 'close');
  });
}
