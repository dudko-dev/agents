// A clock moved by hand, and a voice session's events in the words of agent-web-ui's own (its
// tests' `helpers/voice.ts`, and the traces of `tool/gen_voice_fixtures.mjs`).
import 'package:dudko_agent_flutter/voice_session.dart';

/// Let every future that can complete do so.
Future<void> settled() async {
  for (var i = 0; i < 3; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

class _Timer {
  _Timer(this.at, this.run);
  final num at;
  final void Function() run;
}

class FakeClock {
  num _time = 1000;
  final _timers = <_Timer>[];

  num now() => _time;
  void Function() setTimer(void Function() run, num ms) {
    final timer = _Timer(_time + ms, run);
    _timers.add(timer);
    return () => _timers.remove(timer);
  }

  /// Timers still set: a session that ended must have none.
  int get pending => _timers.length;

  Future<void> advance(num ms) async {
    final to = _time + ms;
    for (;;) {
      await settled();
      _Timer? due;
      for (final t in _timers) {
        if (t.at <= to && (due == null || t.at < due.at)) due = t;
      }
      if (due == null) break;
      _timers.remove(due);
      if (due.at > _time) _time = due.at;
      due.run();
    }
    _time = to;
    await settled();
  }
}

/// `ms` of the same thing in frames of 50 ms.
List<VoiceFrame> frames(bool speech, int ms) =>
    List.filled((ms / 50).round(), VoiceFrame(speech: speech, ms: 50));

/// `maxDuration` as agent-web-ui writes it: `max-duration`.
String wireName(Enum value) =>
    value.name.replaceAllMapped(RegExp('[A-Z]'), (m) => '-${m[0]!.toLowerCase()}');

/// The words of an error, without its class.
String messageOf(Object error) => switch (error) {
  GeminiLiveError(:final message) || StateError(:final message) => message,
  _ => '$error',
};

Map<String, Object?> wireResult(VoiceApprovalResult r) => {
  'id': r.id,
  'decision': r.decision.name,
  'reason': wireName(r.reason),
  'reply': ?r.reply,
};

Map<String, Object?>? wirePending(PendingVoiceApproval? p) => p == null
    ? null
    : {
        'id': p.id,
        'question': p.question,
        'attempt': p.attempt,
        'strict': wireName(p.strict),
        'waiting': p.waiting,
      };

/// An event as agent-web-ui tells it.
Map<String, Object?> wireEvent(VoiceSessionEvent event) => switch (event) {
  VoiceStarted() => {'type': 'started'},
  VoiceUserSaid(:final id, :final source, :final text, :final at, :final forApproval) => {
    'type': 'user',
    'id': id,
    'source': source.name,
    'text': text,
    'at': at,
    'forApproval': forApproval,
  },
  VoiceAgentSaid(:final turn) => {
    'type': 'agent',
    'id': turn.id,
    'text': turn.text,
    'spoken': turn.spoken,
    'interrupted': turn.interrupted,
    if (turn.error case final error?) 'error': messageOf(error),
  },
  VoiceBargeIn() => {'type': 'barge-in'},
  VoiceApprovalDecided(:final result) => {'type': 'approval', ...wireResult(result)},
  VoiceFunctionCall(:final id, :final name, :final arguments) => {
    'type': 'function-call',
    'id': id,
    'name': name,
    'arguments': arguments,
  },
  VoiceFunctionCallCancelled(:final id) => {'type': 'function-call-cancelled', 'id': id},
  VoiceClosing(:final reason) => {'type': 'closing', 'reason': wireName(reason)},
  VoiceEnded(:final reason, :final error) => {
    'type': 'ended',
    'reason': wireName(reason),
    if (error != null) 'error': messageOf(error),
  },
  VoiceProblem(:final error) => {'type': 'error', 'error': messageOf(error)},
};
