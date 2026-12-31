/// The screen of a conversation by voice for `AgentChat(voice: ...)`: the header's button and
/// indicator, the dialog before a start, the bar in the message box's place and the whole screen of
/// a narrow or low chat. An entry of its own: a chat without voice imports none of it. It is drawn
/// from a [VoiceViewState] and opens no microphone itself. The background tasks it is given
/// ([VoiceScreenController.tasks]) are listed by [VoiceTaskList].
library;

export 'src/voice/screen/controller.dart' show VoiceScreenController;
export 'src/voice/screen/options.dart';
export 'src/voice/screen/tasks.dart' show VoiceTaskList, VoiceTasksAnnouncer;
export 'src/voice/session/approvals.dart' show VoiceApprovalDecision;
export 'src/voice/session/view.dart';
export 'src/widgets/settled_press.dart' show SettledPress, pressSettles;
