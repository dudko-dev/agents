// What a conversation on autopilot does with a call the agent asks about: a port of agent-web-ui's
// `voice/autopilot.ts`. A SECURITY BOUNDARY: `run` only for what can be undone, `announce` (said
// aloud, then run unless the owner speaks) for what cannot or is not known to, and `ask` whenever a
// person has to decide.

import '../../state/types.dart' show ApprovalView;

enum VoiceAutopilotStep {
  /// Allowed at once.
  run,

  /// Said aloud, then allowed after a wait in which nobody spoke.
  announce,

  /// A question: the card, and a spoken yes.
  ask,
}

/// [autopilot]: the conversation's. [mode]: the chat's own (`approvalMode`); a stricter one than
/// "ask about writes" is kept. [undoable]: the call can be undone. [earlier]: it was asked before the
/// conversation began - the person has the card in front of them.
VoiceAutopilotStep voiceAutopilotStep(
  ApprovalView request, {
  required bool autopilot,
  required String mode,
  required bool undoable,
  required bool earlier,
}) {
  if (!autopilot || earlier) return VoiceAutopilotStep.ask;
  if (mode != 'autopilot' && mode != 'ask-writes') return VoiceAutopilotStep.ask;
  // A change of the app, an app's own call, a server's skill, an explicit rule, code under a
  // server's skill: each is a person's to decide. A read asked about is one of these too.
  if (request.change != null || request.app != null || request.skill != null) {
    return VoiceAutopilotStep.ask;
  }
  if ((request.rule ?? '').isNotEmpty) return VoiceAutopilotStep.ask;
  if (request.mcpSkills.isNotEmpty || request.readOnly) return VoiceAutopilotStep.ask;
  return undoable ? VoiceAutopilotStep.run : VoiceAutopilotStep.announce;
}

/// The tools of the workspace's files (the core's `createFileTools`): counted as undoable, they
/// change nothing outside the app. A host that means otherwise gives its own `undoable`.
const voiceUndoableTools = ['fs_write', 'fs_delete'];
