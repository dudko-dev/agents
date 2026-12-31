// What a host tells the screen of a conversation by voice (agent-web-react's `voice/shared.ts`).

import 'package:flutter/foundation.dart';

/// A way to talk the person chooses from: the host's words (provider names, prices).
@immutable
class VoiceScreenWay {
  const VoiceScreenWay({required this.id, required this.title, this.price, this.note});
  final String id;
  final String title;
  final String? price;
  final String? note;
}

/// When a conversation ends by itself, as the dialog says it.
@immutable
class VoiceScreenLimits {
  const VoiceScreenLimits({this.silenceMinutes, this.maxMinutes, this.inSettings = false});

  /// Null or 0: it does not end by itself after a silence.
  final int? silenceMinutes;

  /// Null or 0: no longest conversation.
  final int? maxMinutes;

  /// The person can change them in the host's settings.
  final bool inSettings;
}

/// What the person chose with their tap.
@immutable
class VoiceStartChoice {
  const VoiceStartChoice({this.way, this.autopilot = false});

  /// The `id` of the way chosen, when the host offers ways.
  final String? way;

  /// Turn autopilot on for this conversation: the person was warned and did not refuse it.
  final bool autopilot;

  @override
  bool operator ==(Object other) =>
      other is VoiceStartChoice && other.way == way && other.autopilot == autopilot;

  @override
  int get hashCode => Object.hash(way, autopilot);

  @override
  String toString() => 'VoiceStartChoice(way: $way, autopilot: $autopilot)';
}

/// Where the button into a conversation stands (the web's `VoiceButtonPlace`, without its
/// 'toolbar').
enum VoiceButtonPlace {
  /// In the message box, in Send's place while there is nothing to send. A host whose
  /// `composerBuilder` does not draw the box it is given takes [header] instead.
  send,

  /// In the chat's header. A chat without the message box has it there.
  header,
}

/// How the screen behaves; a new one is set as `VoiceScreenController.options`.
@immutable
class VoiceScreenOptions {
  const VoiceScreenOptions({
    this.buttonPlace = VoiceButtonPlace.send,
    this.ways = const [],
    this.way,
    this.limits,
    this.warnAutopilot = false,
    this.approvalModeName,
    this.confirm = true,
    this.needsChat = false,
    this.disabled = false,
  });

  /// Where the button into a conversation stands (default: in the message box, in Send's place).
  final VoiceButtonPlace buttonPlace;

  /// The ways to talk; with more than one the dialog lets the person choose.
  final List<VoiceScreenWay> ways;

  /// The way chosen, kept by the host (`onWayChange` tells of another); null: the dialog keeps
  /// it itself, from the first.
  final String? way;

  final VoiceScreenLimits? limits;

  /// The conversation turns autopilot on: say so before it, and offer to start without. Asked
  /// also with [confirm] off.
  final bool warnAutopilot;

  /// The approval mode's name now, for the warning (default: the labels' "Ask").
  final String? approvalModeName;

  /// Ask before a conversation. Off, the header's button starts it at once.
  final bool confirm;

  /// Something in the transcript waits for the person that the voice screen does not show (a
  /// question, a form): the screen gives way to the chat.
  final bool needsChat;

  /// A conversation cannot be started now.
  final bool disabled;

  VoiceScreenOptions copyWith({
    VoiceButtonPlace? buttonPlace,
    List<VoiceScreenWay>? ways,
    String? way,
    VoiceScreenLimits? limits,
    bool? warnAutopilot,
    String? approvalModeName,
    bool? confirm,
    bool? needsChat,
    bool? disabled,
  }) => VoiceScreenOptions(
    buttonPlace: buttonPlace ?? this.buttonPlace,
    ways: ways ?? this.ways,
    way: way ?? this.way,
    limits: limits ?? this.limits,
    warnAutopilot: warnAutopilot ?? this.warnAutopilot,
    approvalModeName: approvalModeName ?? this.approvalModeName,
    confirm: confirm ?? this.confirm,
    needsChat: needsChat ?? this.needsChat,
    disabled: disabled ?? this.disabled,
  );
}
