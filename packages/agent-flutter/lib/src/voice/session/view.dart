// What a screen of a hands-free conversation is drawn from, and what follows from it: the state
// shown, why it failed, the running time. Pure data and functions: no sound, no agent. A port of
// agent-web-ui's `voice/view.ts` (test/voice_view_test.dart has its cases).
//
// Different on purpose: the errors of a platform are Dart's, so why a conversation failed is read
// from them ([voiceProblemOf]); the problem is [VoiceViewProblem] (`VoiceProblem` is an event of
// the session).

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../../l10n/labels.dart';
import '../record.dart';
import 'approvals.dart';
import 'gemini_live_connection.dart';
import 'session.dart';

/// A request for approval as a screen draws it: the session's, with the host's own words.
@immutable
class VoiceViewApproval {
  const VoiceViewApproval({
    required this.id,
    required this.question,
    required this.attempt,
    this.strict = VoiceApprovalStrictness.off,
    required this.waiting,
    this.title,
    this.detail,
    this.say,
    this.auto,
    this.task,
  });

  /// The session's request, as it is.
  VoiceViewApproval.of(
    PendingVoiceApproval p, {
    this.title,
    String? detail,
    this.say,
    this.auto,
    this.task,
  }) : id = p.id,
       detail = detail ?? p.detail,
       question = p.question,
       attempt = p.attempt,
       strict = p.strict,
       waiting = p.waiting;

  final String id;

  /// The question as it was last asked.
  final String question;
  final int attempt;
  final VoiceApprovalStrictness strict;

  /// The question has been said: the answer is waited for.
  final bool waiting;

  /// What is asked, in short ("Create the file?"); without it the card says so itself.
  final String? title;

  /// All of what it is about (the request's own `detail`); without it the question.
  final String? detail;

  /// What to say ("yes, create it" / "no"); without it the language's yes and no.
  final ({String allow, String deny})? say;

  /// It runs by itself after a wait (autopilot announcing it): `line` stands where what to say
  /// does, and the card has one button, `stop`, which answers "deny".
  final ({String line, String stop})? auto;

  /// The title of the background task that asks, said on the card (`VoiceChatApproval.taskId`).
  final String? task;

  VoiceViewApproval withDetail(String text) => _with(detail: text);
  VoiceViewApproval withTask(String title) => _with(task: title);

  VoiceViewApproval _with({String? detail, String? task}) => VoiceViewApproval(
    id: id,
    question: question,
    attempt: attempt,
    strict: strict,
    waiting: waiting,
    title: title,
    detail: detail ?? this.detail,
    say: say,
    auto: auto,
    task: task ?? this.task,
  );

  @override
  bool operator ==(Object other) =>
      other is VoiceViewApproval &&
      other.id == id &&
      other.question == question &&
      other.attempt == attempt &&
      other.strict == strict &&
      other.waiting == waiting &&
      other.title == title &&
      other.detail == detail &&
      other.say == say &&
      other.auto == auto &&
      other.task == task;

  @override
  int get hashCode =>
      Object.hash(id, question, attempt, strict, waiting, title, detail, say, auto, task);
}

/// Why a conversation could not go on: the permission refused, no microphone, one held by another
/// app, a place that cannot record, one lost in the middle, no connection, or something else.
enum VoiceViewProblem { notAllowed, noMicrophone, busy, unsupported, lost, network, unknown }

/// The state of a conversation as the views draw it: a [VoiceSessionSnapshot] (the same names and
/// values) and what its host knows besides.
@immutable
class VoiceViewState {
  const VoiceViewState({
    this.status = VoiceSessionStatus.idle,
    this.working = false,
    this.microphone = VoiceMicrophone.off,
    this.reconnecting = false,
    this.hearing = false,
    this.approval,
    this.closing,
    this.error,
    this.elapsedSeconds = 0,
    this.heard = '',
    this.heardInterim = '',
    this.said = '',
    this.level = 0,
    this.autopilot = false,
    this.muted = false,
    this.problem,
    this.assistantName,
    this.overheard,
    this.voiceInterrupts = true,
  });

  final VoiceSessionStatus status;

  /// Tasks run in the background while the conversation goes on.
  final bool working;
  final VoiceMicrophone microphone;
  final bool reconnecting;

  /// Somebody is speaking right now.
  final bool hearing;
  final VoiceViewApproval? approval;

  /// About to close by itself, and why.
  final VoiceCloseReason? closing;

  /// Why the last conversation failed.
  final Object? error;
  final int elapsedSeconds;

  /// What is heard of the person: the words that are settled.
  final String heard;

  /// The words still being recognised, after [heard].
  final String heardInterim;

  /// What the agent says.
  final String said;

  /// The microphone's level, 0 to 1. A host with many values a second gives the views a
  /// `ValueListenable` instead.
  final double level;

  /// Actions run without questions in this conversation.
  final bool autopilot;

  /// The person turned the microphone off for a while (a host that can mute).
  final bool muted;

  /// Why it failed, when the host knows better than [voiceProblemOf].
  final VoiceViewProblem? problem;

  /// What the assistant is called, for the person to call it by. Without it the label.
  final String? assistantName;

  /// Words it heard and judged not said to it, until they are sent or dropped.
  final ({String id, String text})? overheard;

  /// False: the person's voice cannot stop what is said here.
  final bool voiceInterrupts;

  VoiceViewState copyWith({
    VoiceViewApproval? approval,
    VoiceViewProblem? problem,
    double? level,
    bool? muted,
  }) => VoiceViewState(
    status: status,
    working: working,
    microphone: microphone,
    reconnecting: reconnecting,
    hearing: hearing,
    approval: approval ?? this.approval,
    closing: closing,
    error: error,
    elapsedSeconds: elapsedSeconds,
    heard: heard,
    heardInterim: heardInterim,
    said: said,
    level: level ?? this.level,
    autopilot: autopilot,
    muted: muted ?? this.muted,
    problem: problem ?? this.problem,
    assistantName: assistantName,
    overheard: overheard,
    voiceInterrupts: voiceInterrupts,
  );

  @override
  bool operator ==(Object other) =>
      other is VoiceViewState &&
      other.status == status &&
      other.working == working &&
      other.microphone == microphone &&
      other.reconnecting == reconnecting &&
      other.hearing == hearing &&
      other.approval == approval &&
      other.closing == closing &&
      identical(other.error, error) &&
      other.elapsedSeconds == elapsedSeconds &&
      other.heard == heard &&
      other.heardInterim == heardInterim &&
      other.said == said &&
      other.level == level &&
      other.autopilot == autopilot &&
      other.muted == muted &&
      other.problem == problem &&
      other.assistantName == assistantName &&
      other.overheard == overheard &&
      other.voiceInterrupts == voiceInterrupts;

  @override
  int get hashCode => Object.hash(
    status,
    working,
    microphone,
    reconnecting,
    hearing,
    approval,
    closing,
    identityHashCode(error),
    elapsedSeconds,
    heard,
    heardInterim,
    said,
    level,
    autopilot,
    muted,
    problem,
    assistantName,
    overheard,
    voiceInterrupts,
  );
}

/// A session's snapshot and the host's part of the state, as one.
VoiceViewState voiceViewStateOf(
  VoiceSessionSnapshot snapshot, {
  required int elapsedSeconds,
  required String heard,
  String heardInterim = '',
  required String said,
  required double level,
  required bool autopilot,
  bool muted = false,
  VoiceViewProblem? problem,
  String? assistantName,
  ({String id, String text})? overheard,
  bool voiceInterrupts = true,
}) => VoiceViewState(
  status: snapshot.status,
  working: snapshot.working,
  microphone: snapshot.microphone,
  reconnecting: snapshot.reconnecting,
  hearing: snapshot.hearing,
  approval: switch (snapshot.approval) {
    final p? => VoiceViewApproval.of(p),
    null => null,
  },
  closing: snapshot.closing,
  error: snapshot.error,
  elapsedSeconds: elapsedSeconds,
  heard: heard,
  heardInterim: heardInterim,
  said: said,
  level: level,
  autopilot: autopilot,
  muted: muted,
  problem: problem,
  assistantName: assistantName,
  overheard: overheard,
  voiceInterrupts: voiceInterrupts,
);

/// The one thing a view says the conversation is doing.
enum VoicePhase {
  /// No conversation, and nothing to say about one.
  off,
  opening,
  listening,
  thinking,
  speaking,

  /// On the line while the agent works in the background.
  working,

  /// A question for approval was said: the answer is waited for.
  waiting,
  reconnecting,
  closing,
  error,
}

VoicePhase voicePhaseOf(VoiceViewState state) {
  if (state.microphone == VoiceMicrophone.off) {
    return state.error != null || state.problem != null ? VoicePhase.error : VoicePhase.off;
  }
  if (state.closing != null) return VoicePhase.closing;
  if (state.microphone == VoiceMicrophone.opening) return VoicePhase.opening;
  if (state.reconnecting) return VoicePhase.reconnecting;
  if (state.status == VoiceSessionStatus.speaking) return VoicePhase.speaking;
  if ((state.approval?.waiting ?? false) && state.status != VoiceSessionStatus.thinking) {
    return VoicePhase.waiting;
  }
  if (state.status == VoiceSessionStatus.thinking) return VoicePhase.thinking;
  if (state.working && !state.hearing) return VoicePhase.working;
  return VoicePhase.listening;
}

/// What the hosts' microphones say when one is lost in the middle of a conversation.
final _lostWords = RegExp(
  r'microphone was (lost|stopped)|sound was stopped|loudspeaker was stopped',
  caseSensitive: false,
);

/// A request that never reached its server, as `dart:io` and `package:http` name it.
final _networkWords = RegExp(
  r'^(SocketException|HandshakeException|WebSocketException|HttpException|ClientException)\b',
);

/// Why a conversation failed, from the error its session kept.
VoiceViewProblem voiceProblemOf(Object? error) {
  final message = switch (error) {
    MicError(:final message) => message,
    GeminiLiveError(:final message) => message,
    StateError(:final message) => message,
    _ => '',
  };
  if (_lostWords.hasMatch(message)) return VoiceViewProblem.lost;
  if (error is MicError) {
    return switch (error.code) {
      'not-allowed' => VoiceViewProblem.notAllowed,
      'audio-capture' => VoiceViewProblem.noMicrophone,
      'busy' => VoiceViewProblem.busy,
      'unsupported' => VoiceViewProblem.unsupported,
      _ => VoiceViewProblem.unknown,
    };
  }
  if (error is GeminiLiveError || error is TimeoutException || error is http.ClientException) {
    return VoiceViewProblem.network;
  }
  if (error != null && _networkWords.hasMatch('$error')) return VoiceViewProblem.network;
  return VoiceViewProblem.unknown;
}

/// The running time of a conversation: `0:07`, `12:40`, `1:02:03`.
String formatVoiceClock(num seconds) {
  final total = seconds.isFinite ? (seconds < 0 ? 0 : seconds.floor()) : 0;
  String two(int n) => '$n'.padLeft(2, '0');
  final hours = total ~/ 3600;
  final minutes = total ~/ 60 % 60;
  return hours > 0 ? '$hours:${two(minutes)}:${two(total % 60)}' : '$minutes:${two(total % 60)}';
}

VoiceViewProblem _problemOf(VoiceViewState state) => state.problem ?? voiceProblemOf(state.error);

/// The state line: what the conversation is doing, or why it could not go on.
String voiceStatusText(VoiceViewState state, AgentLabels l) => switch (voicePhaseOf(state)) {
  VoicePhase.off => '',
  VoicePhase.listening => l.t(state.muted ? 'voice.muted' : 'voice.listening'),
  VoicePhase.closing => l.t(switch (state.closing) {
    VoiceCloseReason.silence => 'voice.closingSilence',
    VoiceCloseReason.maxDuration => 'voice.closingTime',
    _ => 'voice.closing',
  }),
  VoicePhase.error => l.t(switch (_problemOf(state)) {
    VoiceViewProblem.notAllowed => 'voice.errorPermission',
    VoiceViewProblem.noMicrophone ||
    VoiceViewProblem.busy ||
    VoiceViewProblem.unsupported => 'voice.errorMicrophone',
    VoiceViewProblem.lost => 'voice.errorLost',
    VoiceViewProblem.network => 'voice.errorNetwork',
    VoiceViewProblem.unknown => 'voice.errorUnknown',
  }),
  VoicePhase.opening => l.t('voice.opening'),
  VoicePhase.thinking => l.t('voice.thinking'),
  VoicePhase.speaking => l.t('voice.speaking'),
  VoicePhase.working => l.t('voice.working'),
  VoicePhase.waiting => l.t('voice.waiting'),
  VoicePhase.reconnecting => l.t('voice.reconnecting'),
};

/// The line under it: what the person may do now, or how to put it right.
String voiceHintText(VoiceViewState state, AgentLabels l) => switch (voicePhaseOf(state)) {
  VoicePhase.opening => l.t('voice.hintOpening'),
  VoicePhase.listening => state.muted ? '' : l.t('voice.hintListening'),
  VoicePhase.thinking => l.t('voice.hintThinking'),
  VoicePhase.speaking => l.t(
    state.voiceInterrupts ? 'voice.hintSpeaking' : 'voice.hintSpeakingNoVoice',
  ),
  VoicePhase.reconnecting => l.t('voice.hintReconnecting'),
  VoicePhase.error => switch (_problemOf(state)) {
    VoiceViewProblem.notAllowed => l.t('micDenied'),
    VoiceViewProblem.noMicrophone => l.t('micMissing'),
    VoiceViewProblem.busy => l.t('micBusy'),
    VoiceViewProblem.unsupported => l.t('micUnsupported'),
    VoiceViewProblem.network => l.t('voice.networkHint'),
    _ => '',
  },
  _ => '',
};

/// What the assistant is called here.
String voiceAssistantName(VoiceViewState state, AgentLabels l) {
  final own = state.assistantName?.trim() ?? '';
  return own.isEmpty ? l.t('voice.assistantName') : own;
}

/// The words shown: what the agent says, else what is heard of the person.
({String text, String interim}) voiceCaption(VoiceViewState state) => switch (voicePhaseOf(state)) {
  VoicePhase.speaking || VoicePhase.closing => (text: state.said, interim: ''),
  VoicePhase.listening || VoicePhase.thinking => (text: state.heard, interim: state.heardInterim),
  _ => (text: '', interim: ''),
};

/// What to say to a request for approval. With a code, or by the button only, the host's phrases
/// do not apply.
String voiceApprovalSayText(VoiceViewApproval approval, AgentLabels l) {
  if (approval.strict == VoiceApprovalStrictness.buttonOnly) return l.t('voice.buttonOnly');
  if (approval.strict == VoiceApprovalStrictness.code) return l.t('voice.sayCode');
  return switch (approval.say) {
    final say? => l.t('voice.say', {'allow': say.allow, 'deny': say.deny}),
    null => l.t('voice.sayYesOrNo'),
  };
}
