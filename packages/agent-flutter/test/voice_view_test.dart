// The cases of agent-web-ui's `voice-view.test.ts`, on the Dart port.
import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

VoiceViewState on({
  VoiceSessionStatus status = VoiceSessionStatus.listening,
  bool working = false,
  VoiceMicrophone microphone = VoiceMicrophone.on,
  bool reconnecting = false,
  bool hearing = false,
  VoiceViewApproval? approval,
  VoiceCloseReason? closing,
  Object? error,
  VoiceViewProblem? problem,
  bool muted = false,
  String heard = '',
  String heardInterim = '',
  String said = '',
  String? assistantName,
}) => VoiceViewState(
  status: status,
  working: working,
  microphone: microphone,
  reconnecting: reconnecting,
  hearing: hearing,
  approval: approval,
  closing: closing,
  error: error,
  problem: problem,
  muted: muted,
  heard: heard,
  heardInterim: heardInterim,
  said: said,
  assistantName: assistantName,
);

VoiceViewApproval asked(
  bool waiting, {
  VoiceApprovalStrictness strict = VoiceApprovalStrictness.off,
  ({String allow, String deny})? say,
}) => VoiceViewApproval(
  id: 'a',
  question: 'Create the file?',
  attempt: 1,
  strict: strict,
  waiting: waiting,
  say: say,
);

void main() {
  final l = AgentLabels.english;

  test('the phase: what the conversation is doing, in the order that matters', () {
    final cases = <(VoiceViewState, VoicePhase)>[
      (on(), VoicePhase.listening),
      (on(status: VoiceSessionStatus.thinking), VoicePhase.thinking),
      (on(status: VoiceSessionStatus.speaking), VoicePhase.speaking),
      (
        on(microphone: VoiceMicrophone.opening, status: VoiceSessionStatus.idle),
        VoicePhase.opening,
      ),
      (on(reconnecting: true, status: VoiceSessionStatus.speaking), VoicePhase.reconnecting),
      (on(closing: VoiceCloseReason.silence, reconnecting: true), VoicePhase.closing),
      (on(working: true), VoicePhase.working),
      (on(working: true, hearing: true), VoicePhase.listening),
      (on(working: true, status: VoiceSessionStatus.speaking), VoicePhase.speaking),
      // The question being said is speech; then its answer is waited for, work or not.
      (on(approval: asked(false), status: VoiceSessionStatus.speaking), VoicePhase.speaking),
      (on(approval: asked(true), working: true), VoicePhase.waiting),
      (on(approval: asked(true), status: VoiceSessionStatus.thinking), VoicePhase.thinking),
      (on(microphone: VoiceMicrophone.off, status: VoiceSessionStatus.idle), VoicePhase.off),
      (
        on(microphone: VoiceMicrophone.off, status: VoiceSessionStatus.idle, error: Exception('x')),
        VoicePhase.error,
      ),
      (
        on(
          microphone: VoiceMicrophone.off,
          status: VoiceSessionStatus.idle,
          problem: VoiceViewProblem.network,
        ),
        VoicePhase.error,
      ),
      // A problem never hides an open microphone.
      (on(error: Exception('x'), problem: VoiceViewProblem.network), VoicePhase.listening),
    ];
    for (final (i, (state, phase)) in cases.indexed) {
      expect(voicePhaseOf(state), phase, reason: 'case $i');
    }
  });

  test('why it failed, from the error the session kept', () {
    final cases = <(Object?, VoiceViewProblem)>[
      (MicError('not-allowed'), VoiceViewProblem.notAllowed),
      (MicError('audio-capture'), VoiceViewProblem.noMicrophone),
      (MicError('busy'), VoiceViewProblem.busy),
      (MicError('unsupported'), VoiceViewProblem.unsupported),
      (MicError('failed'), VoiceViewProblem.unknown),
      (StateError('The microphone was lost'), VoiceViewProblem.lost),
      (StateError('The microphone was stopped by the system'), VoiceViewProblem.lost),
      (StateError('The loudspeaker was stopped by the system'), VoiceViewProblem.lost),
      (StateError('The sound was stopped by the browser or the system'), VoiceViewProblem.lost),
      (
        const GeminiLiveError('The connection to Gemini Live could not be made'),
        VoiceViewProblem.network,
      ),
      (http.ClientException('Failed to fetch'), VoiceViewProblem.network),
      (TimeoutException('slow'), VoiceViewProblem.network),
      (_Named('SocketException: no route'), VoiceViewProblem.network),
      (_Named('HandshakeException: bad certificate'), VoiceViewProblem.network),
      (_Named('NotASocketException'), VoiceViewProblem.unknown),
      (StateError('x'), VoiceViewProblem.unknown),
      (Exception('anything'), VoiceViewProblem.unknown),
      ('a string', VoiceViewProblem.unknown),
      (null, VoiceViewProblem.unknown),
    ];
    for (final (error, problem) in cases) {
      expect(voiceProblemOf(error), problem, reason: '$error');
    }
  });

  test('the running time', () {
    expect(formatVoiceClock(0), '0:00');
    expect(formatVoiceClock(7.9), '0:07');
    expect(formatVoiceClock(760), '12:40');
    expect(formatVoiceClock(3723), '1:02:03');
    expect(formatVoiceClock(-5), '0:00');
    expect(formatVoiceClock(double.nan), '0:00');
  });

  test("a session snapshot with the host's part is a view state", () {
    final state = voiceViewStateOf(
      const VoiceSessionSnapshot(
        status: VoiceSessionStatus.speaking,
        microphone: VoiceMicrophone.on,
      ),
      elapsedSeconds: 3,
      heard: 'a',
      said: 'b',
      level: 0.5,
      autopilot: true,
    );
    expect(voicePhaseOf(state), VoicePhase.speaking);
    expect(state.said, 'b');
    expect(state.autopilot, true);
  });

  test('the state line and the hint say what is going on, and why it failed', () {
    VoiceViewState failed(Object error) =>
        on(microphone: VoiceMicrophone.off, status: VoiceSessionStatus.idle, error: error);
    String line(VoiceViewState s) => voiceStatusText(s, l);
    String hint(VoiceViewState s) => voiceHintText(s, l);
    expect(line(on()), l.t('voice.listening'));
    expect(line(on(muted: true)), l.t('voice.muted'));
    expect(line(on(working: true)), l.t('voice.working'));
    expect(line(on(approval: asked(true))), l.t('voice.waiting'));
    expect(line(on(closing: VoiceCloseReason.silence)), l.t('voice.closingSilence'));
    expect(line(on(closing: VoiceCloseReason.maxDuration)), l.t('voice.closingTime'));
    expect(line(on(closing: VoiceCloseReason.error)), l.t('voice.closing'));
    expect(line(on(microphone: VoiceMicrophone.off)), '');
    expect(line(failed(MicError('not-allowed'))), l.t('voice.errorPermission'));
    expect(hint(failed(MicError('not-allowed'))), l.t('micDenied'));
    expect(line(failed(MicError('busy'))), l.t('voice.errorMicrophone'));
    expect(hint(failed(MicError('busy'))), l.t('micBusy'));
    expect(line(failed(StateError('The microphone was lost'))), l.t('voice.errorLost'));
    expect(line(failed(http.ClientException('x'))), l.t('voice.errorNetwork'));
    expect(hint(failed(http.ClientException('x'))), l.t('voice.networkHint'));
    expect(line(failed(Exception('x'))), l.t('voice.errorUnknown'));
    expect(
      line(on(microphone: VoiceMicrophone.off, problem: VoiceViewProblem.network)),
      l.t('voice.errorNetwork'),
    );
    expect(hint(on(status: VoiceSessionStatus.speaking)), l.t('voice.hintSpeaking'));
    final deaf = voiceViewStateOf(
      const VoiceSessionSnapshot(
        status: VoiceSessionStatus.speaking,
        microphone: VoiceMicrophone.on,
      ),
      elapsedSeconds: 0,
      heard: '',
      said: '',
      level: 0,
      autopilot: false,
      voiceInterrupts: false,
    );
    expect(hint(deaf), l.t('voice.hintSpeakingNoVoice'));
    expect(l.t('voice.hintSpeakingNoVoice'), isNot('voice.hintSpeakingNoVoice'));
    expect(deaf == on(status: VoiceSessionStatus.speaking), isFalse);
    expect(hint(on(working: true)), '');
    expect(hint(on(muted: true)), '');
    // Every key the lines name exists, in every language of the catalogs.
    for (final locale in agentLabelLocales) {
      final labels = AgentLabels.forLocale(locale);
      for (final key in [
        'voice.errorPermission',
        'voice.errorMicrophone',
        'voice.errorLost',
        'voice.errorNetwork',
        'voice.errorUnknown',
        'voice.networkHint',
        'voice.buttonOnly',
        'voice.sayCode',
        'voice.say',
        'voice.sayYesOrNo',
        'voice.closingSilence',
        'voice.closingTime',
        'voice.hintOpening',
        'voice.hintListening',
        'voice.hintThinking',
        'voice.hintSpeaking',
        'voice.hintReconnecting',
        'micDenied',
        'micMissing',
        'micBusy',
        'micUnsupported',
      ]) {
        expect(labels.has(key), true, reason: '$locale $key');
      }
    }
  });

  test('the words shown follow who is talking', () {
    ({String text, String interim}) shown(VoiceViewState s) => voiceCaption(s);
    VoiceViewState words({
      VoiceSessionStatus status = VoiceSessionStatus.listening,
      VoiceCloseReason? closing,
      bool working = false,
      bool reconnecting = false,
    }) => on(
      heard: 'mine',
      heardInterim: 'so far',
      said: 'theirs',
      status: status,
      closing: closing,
      working: working,
      reconnecting: reconnecting,
    );
    expect(shown(words()), (text: 'mine', interim: 'so far'));
    expect(shown(words(status: VoiceSessionStatus.thinking)), (text: 'mine', interim: 'so far'));
    expect(shown(words(status: VoiceSessionStatus.speaking)), (text: 'theirs', interim: ''));
    expect(shown(words(closing: VoiceCloseReason.silence)), (text: 'theirs', interim: ''));
    expect(shown(words(working: true)), (text: '', interim: ''));
    expect(shown(words(reconnecting: true)), (text: '', interim: ''));
  });

  test('the assistant is called by the name it is given, else by the label', () {
    expect(voiceAssistantName(on(), l), l.t('voice.assistantName'));
    expect(voiceAssistantName(on(assistantName: '  '), l), l.t('voice.assistantName'));
    expect(voiceAssistantName(on(assistantName: ' Ada '), l), 'Ada');
  });

  test('what to say to a request for approval', () {
    const say = (allow: 'yes, create it', deny: 'no');
    expect(voiceApprovalSayText(asked(true), l), l.t('voice.sayYesOrNo'));
    expect(
      voiceApprovalSayText(asked(true, say: say), l),
      l.t('voice.say', {'allow': say.allow, 'deny': say.deny}),
    );
    expect(
      voiceApprovalSayText(asked(true, strict: VoiceApprovalStrictness.code, say: say), l),
      l.t('voice.sayCode'),
    );
    expect(
      voiceApprovalSayText(asked(true, strict: VoiceApprovalStrictness.buttonOnly, say: say), l),
      l.t('voice.buttonOnly'),
    );
  });
}

class _Named {
  const _Named(this.text);
  final String text;
  @override
  String toString() => text;
}
