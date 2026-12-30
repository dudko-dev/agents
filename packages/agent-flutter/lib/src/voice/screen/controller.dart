// The state machine of a voice conversation's screen: what stands where (agent-web-react's
// `voice/use-voice-chat.tsx`).

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

import '../../widgets/voice_slot.dart';
import '../session/approvals.dart';
import '../session/view.dart';
import 'options.dart';

/// The screen of a conversation by voice, for `AgentChat(voice: ...)`.
class VoiceScreenController extends ChangeNotifier implements AgentChatVoice {
  VoiceScreenController({
    required this.state,
    required this.onStart,
    required this.onEnd,
    required this.onAnswer,
    this.onMute,
    this.onAutopilotOff,
    this.onSendOverheard,
    this.onRetry,
    this.onDismiss,
    this.onWayChange,
    this.levels,
    VoiceScreenOptions options = const VoiceScreenOptions(),
  }) : _options = options;

  final ValueListenable<VoiceViewState> state;
  final void Function(VoiceStartChoice choice) onStart;
  final VoidCallback onEnd;
  final void Function(String id, VoiceApprovalDecision decision) onAnswer;
  final VoidCallback? onMute;
  final VoidCallback? onAutopilotOff;
  final void Function(String id)? onSendOverheard;
  final VoidCallback? onRetry;
  final VoidCallback? onDismiss;
  final void Function(String id)? onWayChange;
  final ValueListenable<double>? levels;

  VoiceScreenOptions get options => _options;
  VoiceScreenOptions _options;
  set options(VoiceScreenOptions value) {
    _options = value;
    notifyListeners();
  }

  /// What the header's button does, for a host's own button. Call it from a tap.
  void open(BuildContext context) {}

  @override
  AgentChatVoiceParts parts(BuildContext context, {required bool compact}) =>
      const AgentChatVoiceParts(header: SizedBox.shrink());
}
