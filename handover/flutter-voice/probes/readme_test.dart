import 'dart:convert';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:material_ui/material_ui.dart';
Widget f(AgentController controller, VoiceChat voice) {

final view = ValueNotifier(const VoiceViewState());

// `voice` is the VoiceChat of the last section. A notifier of your own, so that a failure of
// `start` is shown too.
void show([Object? failure]) {
  final now = voice.value;
  final asked = now.approval;
  final error = failure ?? now.closed?.error;
  view.value = VoiceViewState(
    status: now.session.status,
    working: now.session.working,
    microphone: now.session.microphone,
    reconnecting: now.session.reconnecting,
    hearing: now.session.hearing,
    closing: now.session.closing,
    error: error,
    elapsedSeconds: now.seconds,
    heard: now.heard,
    said: now.saying,
    level: now.level,
    autopilot: now.autopilot,
    assistantName: now.assistantName,
    overheard: now.overheard,
    approval: asked == null
        ? null
        : VoiceViewApproval(
            id: asked.id,
            question: 'Allow ${asked.name}?', // your words for this call
            attempt: 0,
            waiting: asked.stage != VoiceChatApprovalStage.announcing,
            detail: jsonEncode(asked.input),
            auto: asked.stage == VoiceChatApprovalStage.asking
                ? null
                : (line: 'It runs in a moment. Speak to be asked.', stop: 'Stop'),
          ),
  );
}

voice.addListener(show);

final screen = VoiceScreenController(
  state: view,
  options: const VoiceScreenOptions(
    ways: [VoiceScreenWay(id: 'chain', title: 'Speech to text and a voice', price: r'$0.01 a minute')],
    limits: VoiceScreenLimits(silenceMinutes: 1, maxMinutes: 30),
    warnAutopilot: true,
  ),
  onStart: (choice) { // inside the tap: open the microphone from here, await nothing before it
    voice.setAutopilot(choice.autopilot);
    voice.start().catchError((Object error) => show(error));
  },
  onEnd: voice.stop,
  onAnswer: (id, decision) => decision == VoiceApprovalDecision.allow
      ? controller.approve(id)
      : controller.deny(id),
  onAutopilotOff: () => voice.setAutopilot(false),
  onSendOverheard: voice.sendOverheard,
);

return AgentChat(controller: controller, voice: screen);
}
void main(){}
