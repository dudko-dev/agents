// A hands-free conversation as a store: a port of agent-web-ui's `voice/session.ts`
// (`createVoiceSession`), in the shape of this package's controllers - a `ValueListenable` whose
// `value` is the snapshot, the same object until something changes.
//
// It listens only between `start()` and its end, never by itself, and the snapshot's `microphone`
// says so at every moment: a host shows it. It closes itself after a silence and at its longest,
// and says why first (`VoiceClosing`).

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';

import 'approvals.dart';
import 'clock.dart';
import 'transport.dart';

enum VoiceSessionStatus {
  /// Not running: the microphone is off.
  idle,
  listening,

  /// Recognizing what was said, or writing the answer.
  thinking,
  speaking,
}

enum VoiceCloseReason {
  /// [VoiceSession.stop].
  stopped,

  /// Nobody spoke and nothing worked for `silenceTimeoutMs`.
  silence,

  /// `maxDurationMs` is over.
  maxDuration,

  /// The transport could not go on (`error`).
  error,
}

enum VoiceMicrophone { off, opening, on }

@immutable
class VoiceSessionSnapshot {
  const VoiceSessionSnapshot({
    this.status = VoiceSessionStatus.idle,
    this.working = false,
    this.microphone = VoiceMicrophone.off,
    this.reconnecting = false,
    this.hearing = false,
    this.approval,
    this.closing,
    this.error,
  });
  final VoiceSessionStatus status;

  /// Tasks are running in the background while the conversation goes on
  /// ([VoiceSession.setWorking]).
  final bool working;

  /// `opening` from [VoiceSession.start] on, `on` while it is listened to - also while the agent
  /// thinks and speaks. Show an indicator for anything but `off`.
  final VoiceMicrophone microphone;

  /// The transport is connecting again: nothing is heard meanwhile, and no silence counts.
  final bool reconnecting;

  /// Somebody is speaking right now.
  final bool hearing;

  /// The request for approval that is being asked.
  final PendingVoiceApproval? approval;

  /// The session is about to close, and why.
  final VoiceCloseReason? closing;

  /// Why the last session failed.
  final Object? error;

  bool _same(VoiceSessionSnapshot o) =>
      status == o.status &&
      working == o.working &&
      microphone == o.microphone &&
      reconnecting == o.reconnecting &&
      hearing == o.hearing &&
      approval == o.approval &&
      closing == o.closing &&
      identical(error, o.error);
}

/// Words that are still being said or written ([VoiceSession.onPartial]).
class VoicePartial {
  const VoicePartial({required this.fromUser, required this.id, required this.text});

  /// The person's; else the agent's.
  final bool fromUser;
  final String id;
  final String text;
}

sealed class VoiceSessionEvent {
  const VoiceSessionEvent();
}

/// `started`: it listens.
class VoiceStarted extends VoiceSessionEvent {
  const VoiceStarted();
}

/// `user`: somebody said something, and began to at [at] (the session's clock, `now`).
/// [forApproval]: it answered a request for approval, not the agent.
class VoiceUserSaid extends VoiceSessionEvent {
  const VoiceUserSaid({
    required this.id,
    required this.source,
    required this.text,
    required this.at,
    required this.forApproval,
  });
  final String id;
  final VoiceSource source;
  final String text;
  final num at;
  final bool forApproval;
}

/// `agent`: an answer ended. When it was `interrupted` the transcript should show its `spoken`.
class VoiceAgentSaid extends VoiceSessionEvent {
  const VoiceAgentSaid(this.turn);
  final VoiceTurn turn;
}

/// `barge-in`: the person spoke over the agent and it stopped; its [VoiceAgentSaid] came just
/// before.
class VoiceBargeIn extends VoiceSessionEvent {
  const VoiceBargeIn();
}

/// `approval`: a request was decided.
class VoiceApprovalDecided extends VoiceSessionEvent {
  const VoiceApprovalDecided(this.result);
  final VoiceApprovalResult result;
}

/// `function-call`: answer it with [VoiceSession.sendFunctionResult].
class VoiceFunctionCall extends VoiceSessionEvent {
  const VoiceFunctionCall({required this.id, required this.name, required this.arguments});
  final String id;
  final String name;
  final Object? arguments;
}

/// `function-call-cancelled`: the model takes a call back, its result is not wanted.
class VoiceFunctionCallCancelled extends VoiceSessionEvent {
  const VoiceFunctionCallCancelled(this.id);
  final String id;
}

/// `closing`: the session is about to close by itself. Call [say] in the handler to have the reason
/// said first (cut after `goodbyeMs`); without it the session closes at once.
class VoiceClosing extends VoiceSessionEvent {
  const VoiceClosing(this.reason, this.say);

  /// [VoiceCloseReason.silence] or [VoiceCloseReason.maxDuration].
  final VoiceCloseReason reason;
  final void Function(String text) say;
}

/// `ended`: the last event of a session, exactly once.
class VoiceEnded extends VoiceSessionEvent {
  const VoiceEnded(this.reason, [this.error]);
  final VoiceCloseReason reason;
  final Object? error;
}

/// `error`: something failed and the session goes on (a recognition, a sentence's audio).
class VoiceProblem extends VoiceSessionEvent {
  const VoiceProblem(this.error);
  final Object error;
}

const voiceSilenceTimeoutMs = 3 * 60000;
const voiceMaxDurationMs = 30 * 60000;

/// What one run of the session holds; a new one for every `start`.
class _Run {
  var opened = false;

  /// Its end has begun: it ends once, whatever a host's handler calls.
  var ending = false;
  var speaking = false;
  var reconnecting = false;
  final talking = <String, ({VoiceSource source, num at})>{};

  /// Utterances whose words are being recognized.
  final recognizing = <String>{};
  final turns = <String>{};
  late final VoiceApprovals approvals;
  VoiceCloseReason? closing;
  void Function()? stopSilence;
  void Function()? stopMax;
  void Function()? stopGoodbye;

  /// Fails `start` while it is pending.
  Completer<void>? abandon;
}

/// A hands-free conversation (`createVoiceSession`).
class VoiceSession implements ValueListenable<VoiceSessionSnapshot> {
  /// [silenceTimeoutMs]: close after this much silence (0 or infinity: never). It counts only
  /// while nobody speaks, the agent neither thinks nor speaks, no approval is asked and nothing
  /// works ([setWorking]) - and from the beginning after each of these. [maxDurationMs]: close
  /// after this much time whatever happens (0 or infinity: never). [goodbyeMs]: the longest goodbye
  /// ([VoiceClosing.say]). [approvals]: approvals by voice ([requestApproval]); without a `read`
  /// only the host's button allows. [now] and [setTimer]: a monotonic clock in ms and its timers
  /// (tests).
  VoiceSession({
    required this.transport,
    this.approvals = const VoiceApprovalOptions(),
    this.silenceTimeoutMs = voiceSilenceTimeoutMs,
    this.maxDurationMs = voiceMaxDurationMs,
    this.goodbyeMs = 10000,
    this.onEvent,
    this.onPartial,
    this.now = voiceNow,
    this.setTimer = voiceTimer,
  });

  final VoiceTransport transport;
  final VoiceApprovalOptions approvals;
  final num silenceTimeoutMs;
  final num maxDurationMs;
  final num goodbyeMs;
  final void Function(VoiceSessionEvent event)? onEvent;

  /// The words so far of who is speaking ([VoicePartial.fromUser]), where the transport has them,
  /// or of the answer being written: for the screen.
  final void Function(VoicePartial partial)? onPartial;
  final num Function() now;
  final VoiceSetTimer setTimer;

  var _snapshot = const VoiceSessionSnapshot();
  var _working = false;
  _Run? _run;
  var _disposed = false;
  Object? _error;
  // Not a `ChangeNotifier`: a listener may stop or dispose the session it is told of.
  final _listeners = <VoidCallback>[];

  /// The state now; the same object until something changes.
  @override
  VoiceSessionSnapshot get value => _snapshot;

  /// Call [listener] after every change, never at once.
  @override
  void addListener(VoidCallback listener) {
    if (!_disposed) _listeners.add(listener);
  }

  @override
  void removeListener(VoidCallback listener) => _listeners.remove(listener);

  /// Open the microphone and listen. Call it from the person's tap: nothing else ever starts a
  /// session. Completes when it listens; fails when it cannot (or was stopped before it did).
  Future<void> start() async {
    if (_disposed) throw StateError('The voice session is disposed');
    if (_run != null) throw StateError('The voice session is already running');
    final r = _Run();
    r.approvals = VoiceApprovals(
      approvals,
      ask: (text, {required signal, required onStart}) async =>
          (await transport.ask(text, signal: signal, onStart: onStart)).completed,
      now: now,
      setTimer: setTimer,
      onChange: (pending) {
        if (_run != r || r.closing != null) return;
        transport.hold(pending != null);
        _update();
      },
      onResult: (result) => _emit(VoiceApprovalDecided(result)),
    );
    _run = r;
    _error = null;
    final abandon = r.abandon = Completer<void>();
    abandon.future.ignore();
    // In this very task: a browser counts the tap only so long.
    final opening = (() async =>
        transport.open(_Handlers(this, r), echoGuardMs: approvals.echoGuardMs))();
    _update();
    try {
      await Future.any([opening, abandon.future]);
    } catch (err) {
      _end(r, VoiceCloseReason.error, err);
      rethrow;
    }
    r.abandon = null;
    if (_run != r) throw StateError('The voice session was stopped');
    r.opened = true;
    r.stopMax = _ceiling(() => _close(r, VoiceCloseReason.maxDuration), maxDurationMs);
    _update();
    _emit(const VoiceStarted());
  }

  /// End it now: the microphone off, the sound stopped, a pending approval denied.
  void stop() {
    if (_run case final r?) _end(r, VoiceCloseReason.stopped);
  }

  /// Stop the answer under way; the session goes on.
  void interrupt() {
    if (_running) transport.interrupt();
  }

  /// Say a text of the host's ("The report is ready") in the next pause.
  Future<SpokenText> say(String text) async =>
      _running ? transport.say(text) : const SpokenText(completed: false, spoken: '');

  /// [VoiceAnnouncer.announce]: null with a transport that is none, else its turn (whose id is null
  /// when it cannot be taken now).
  ({String? turn})? announce(String note) {
    if (!_running) return (turn: null);
    return switch (transport) {
      final VoiceAnnouncer of => (turn: of.announce(note)),
      _ => null,
    };
  }

  /// [VoiceAnnouncer.note].
  void note(String text) {
    if (!_running) return;
    if (transport case final VoiceAnnouncer of) of.note(text);
  }

  /// [VoiceLanguageAware.languageChanged], while it goes.
  void languageChanged() {
    if (!_running) return;
    if (transport case final VoiceLanguageAware of) of.languageChanged();
  }

  /// The agent or a subagent has begun, or all have finished, working in the background.
  void setWorking(bool working) {
    if (_disposed || _working == working) return;
    _working = working;
    _update();
  }

  /// Ask for approval by voice. Always completes: "deny" too when nobody answers, when the session
  /// ends, or when none is running.
  Future<VoiceApprovalResult> requestApproval(VoiceApprovalRequest request) async {
    final r = _run;
    if (r == null || r.closing != null) {
      return VoiceApprovalResult(
        id: request.id,
        decision: VoiceApprovalDecision.deny,
        reason: VoiceApprovalReason.closed,
      );
    }
    return r.approvals.request(request);
  }

  /// Answer a pending request from the host's own button.
  bool answerApproval(String id, VoiceApprovalDecision decision) =>
      _run?.approvals.answer(id, decision) ?? false;

  /// Take a request back: denied.
  bool cancelApproval(String id) => _run?.approvals.cancel(id) ?? false;

  /// Answer a [VoiceFunctionCall]. [output] is a JSON value.
  void sendFunctionResult(String id, Object? output) {
    if (_running) transport.sendFunctionResult(id, output);
  }

  /// Stop, and let every listener go. It cannot be started again.
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    stop();
    _listeners.clear();
  }

  bool get _running => _run != null && _run!.closing == null;

  /// A ceiling: none for 0, infinity or more than a timer holds.
  void Function() _ceiling(void Function() run, num ms) =>
      ms > 0 && ms <= 0x7fffffff ? setTimer(run, ms) : () {};

  /// A host's callback that throws must not leave a microphone open.
  void _safely(void Function() call) {
    try {
      call();
    } catch (err, stack) {
      FlutterError.reportError(
        FlutterErrorDetails(
          exception: err,
          stack: stack,
          library: 'dudko_agent_flutter',
          context: ErrorDescription('while a voice session told its host'),
        ),
      );
    }
  }

  void _emit(VoiceSessionEvent event) => _safely(() => onEvent?.call(event));

  /// Take the state into the snapshot. True: it changed.
  bool _refresh() {
    final r = _run;
    final next = VoiceSessionSnapshot(
      status: r == null || !r.opened
          ? VoiceSessionStatus.idle
          : r.speaking
          ? VoiceSessionStatus.speaking
          // A question for approval waits for the person, whatever answer it holds up.
          : !(r.approvals.pending?.waiting ?? false) &&
                (r.recognizing.isNotEmpty || r.turns.isNotEmpty)
          ? VoiceSessionStatus.thinking
          : VoiceSessionStatus.listening,
      working: _working,
      microphone: r == null
          ? VoiceMicrophone.off
          : r.opened
          ? VoiceMicrophone.on
          : VoiceMicrophone.opening,
      reconnecting: r?.reconnecting ?? false,
      hearing: r != null && r.talking.length > r.recognizing.length,
      approval: r?.approvals.pending,
      closing: r?.closing,
      error: _error,
    );
    if (next._same(_snapshot)) return false;
    _snapshot = next;
    return true;
  }

  void _notify() {
    for (final listener in List.of(_listeners)) {
      // One before it may have removed it.
      if (_listeners.contains(listener)) _safely(listener);
    }
  }

  void _update() {
    final changed = _refresh();
    _watchSilence();
    if (changed) _notify();
  }

  /// Count the silence while there is one; from the beginning after anything that is not.
  void _watchSilence() {
    final r = _run;
    if (r == null) return;
    final silent =
        r.opened &&
        r.closing == null &&
        !r.reconnecting &&
        !_working &&
        !r.speaking &&
        r.talking.isEmpty &&
        r.recognizing.isEmpty &&
        r.turns.isEmpty &&
        r.approvals.pending == null;
    if (!silent) {
      r.stopSilence?.call();
      r.stopSilence = null;
    } else {
      r.stopSilence ??= _ceiling(() => _close(r, VoiceCloseReason.silence), silenceTimeoutMs);
    }
  }

  /// The session's own end: said why, then closed.
  void _close(_Run r, VoiceCloseReason reason) {
    if (_run != r || r.closing != null) return;
    r.closing = reason;
    r.approvals.close();
    // The session ends whatever the sound does.
    _safely(transport.interrupt);
    _safely(() => transport.hold(false));
    Future<SpokenText>? goodbye;
    var open = true;
    _emit(
      VoiceClosing(reason, (text) {
        if (open && _run == r) goodbye ??= transport.say(text);
      }),
    );
    open = false;
    if (_run != r) return;
    final saying = goodbye;
    if (saying == null) return _end(r, reason);
    r.stopGoodbye = setTimer(() => _end(r, reason), goodbyeMs);
    _update();
    unawaited(saying.then((_) => _end(r, reason), onError: (_) => _end(r, reason)));
  }

  void _end(_Run r, VoiceCloseReason reason, [Object? failure]) {
    if (_run != r || r.ending) return;
    r.ending = true;
    _error = failure;
    r.closing ??= reason;
    r.stopSilence?.call();
    r.stopMax?.call();
    r.stopGoodbye?.call();
    r.approvals.close();
    // Before the transport is closed: its own refusal of `open` would say less.
    r.abandon?.completeError(failure ?? StateError('The voice session was stopped'));
    // The answer it cuts is still told (`onTurnEnd`), and then nothing more.
    _safely(transport.close);
    _run = null;
    // The event before the listeners: one that starts anew must not have it follow its `started`.
    final changed = _refresh();
    _emit(VoiceEnded(reason, failure));
    if (changed) _notify();
  }
}

/// What one run hears from the transport; nothing once the run is over.
class _Handlers implements VoiceTransportHandlers {
  _Handlers(this.s, this.r);
  final VoiceSession s;
  final _Run r;

  bool get live => s._run == r;

  @override
  void onUtteranceStart({required String id, required VoiceSource source, required num agoMs}) {
    if (!live) return;
    final at = s.now() - math.max(0, agoMs);
    r.talking[id] = (source: source, at: at);
    r.approvals.utteranceStarted(id: id, source: source, at: at);
    s._update();
  }

  @override
  void onUtteranceEnd(String id) {
    if (!live || !r.talking.containsKey(id)) return;
    r.recognizing.add(id);
    s._update();
  }

  @override
  void onPartialTranscript(String id, String text) {
    if (!live || !r.talking.containsKey(id)) return;
    _partial(VoicePartial(fromUser: true, id: id, text: text));
  }

  @override
  void onTurnText(String id, String text) {
    if (!live || !r.turns.contains(id)) return;
    _partial(VoicePartial(fromUser: false, id: id, text: text));
  }

  void _partial(VoicePartial partial) => s._safely(() => s.onPartial?.call(partial));

  @override
  void onTranscript(String id, String text, {bool incomplete = false, String? over}) {
    if (!live) return;
    final utterance = r.talking.remove(id);
    if (utterance == null) return;
    final (:source, :at) = utterance;
    r.recognizing.remove(id);
    final words = text.trim();
    final forApproval = r.approvals.utteranceEnded(id, words, incomplete: incomplete);
    if (words.isNotEmpty) {
      s._emit(VoiceUserSaid(id: id, source: source, text: words, at: at, forApproval: forApproval));
      if (!forApproval && live && r.closing == null) {
        s.transport.respond(id: id, text: words, source: source);
      }
    }
    s._update();
  }

  @override
  void onAgentSpeech(bool speaking) {
    if (!live) return;
    r.speaking = speaking;
    r.approvals.agentSpeaking(speaking);
    s._update();
  }

  @override
  void onBargeIn() {
    if (live) s._emit(const VoiceBargeIn());
  }

  @override
  void onTurnStart(String id) {
    if (!live) return;
    r.turns.add(id);
    s._update();
  }

  @override
  void onTurnEnd(VoiceTurn turn) {
    if (!live) return;
    r.turns.remove(turn.id);
    s._emit(VoiceAgentSaid(turn));
    s._update();
  }

  @override
  void onFunctionCall({required String id, required String name, required Object? arguments}) {
    if (live && r.closing == null) {
      s._emit(VoiceFunctionCall(id: id, name: name, arguments: arguments));
    }
  }

  @override
  void onFunctionCallCancelled(String id) {
    if (live && r.closing == null) s._emit(VoiceFunctionCallCancelled(id));
  }

  @override
  void onReconnecting(bool reconnecting) {
    if (!live) return;
    r.reconnecting = reconnecting;
    s._update();
  }

  @override
  void onError(Object error, {required bool fatal, String? utterance}) {
    if (!live) return;
    if (fatal) {
      s._end(r, VoiceCloseReason.error, error);
    } else {
      s._emit(VoiceProblem(error));
    }
  }
}
