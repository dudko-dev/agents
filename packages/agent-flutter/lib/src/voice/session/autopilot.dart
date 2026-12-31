// What a conversation on autopilot does with a call the agent asks about: a port of agent-web-ui's
// `voice/autopilot.ts`. A SECURITY BOUNDARY: `run` for a call that is the agent's to make - also one
// that cannot be undone: that is what autopilot is - and `ask` whenever a person has to decide. With
// `announce`, what cannot be undone or is not known to is `announce`: said aloud, then run unless the
// owner speaks.

import '../../state/types.dart' show ApprovalView;

enum VoiceAutopilotStep {
  /// Allowed at once.
  run,

  /// Said aloud, then allowed after a wait in which nobody spoke (only with `announce`).
  announce,

  /// A question: the card, and a spoken yes.
  ask,
}

/// [autopilot]: the conversation's. [mode]: the chat's own (`approvalMode`); a stricter one than
/// "ask about writes" is kept. [undoable]: the call can be undone. [earlier]: it was asked before the
/// conversation began - the person has the card in front of them. [announce]: say what cannot be
/// undone before it runs.
VoiceAutopilotStep voiceAutopilotStep(
  ApprovalView request, {
  required bool autopilot,
  required String mode,
  required bool undoable,
  required bool earlier,
  bool announce = false,
}) {
  if (!autopilot || earlier) return VoiceAutopilotStep.ask;
  if (mode != 'autopilot' && mode != 'ask-writes') return VoiceAutopilotStep.ask;
  // A change of the app, an app's own call, a server's skill, an explicit rule, code under a
  // server's skill, a tool outside what a schedule's run was allowed (`beyondGrant`, of an agent
  // that has schedules): each is a person's to decide. A read asked about is one of these too.
  if (request.change != null || request.app != null || request.skill != null) {
    return VoiceAutopilotStep.ask;
  }
  if ((request.rule ?? '').isNotEmpty) return VoiceAutopilotStep.ask;
  if (request.mcpSkills.isNotEmpty || request.readOnly) return VoiceAutopilotStep.ask;
  if ((request.json['beyondGrant'] ?? false) != false) return VoiceAutopilotStep.ask;
  return undoable || !announce ? VoiceAutopilotStep.run : VoiceAutopilotStep.announce;
}

/// The tools of the workspace's files (the core's `createFileTools`): counted as undoable, they
/// change nothing outside the app. A host that means otherwise gives its own `undoable`.
const voiceUndoableTools = ['fs_write', 'fs_delete'];
