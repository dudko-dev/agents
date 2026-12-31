// Where a conversation by voice stands in the chat (the web's `<AgentChat voice>`): the seam alone.
// The screen itself is an entry of its own (`voice_screen.dart`), so a chat without it imports none
// of it.

import 'package:flutter/widgets.dart';

/// What a conversation by voice puts into [AgentChat], and where.
@immutable
class AgentChatVoiceParts {
  const AgentChatVoiceParts({
    this.active = false,
    this.approvalId,
    required this.header,
    this.screen,
    this.dock,
    this.dockAlone = false,
    this.extra,
  });

  /// A conversation is on: the message box's own microphones are put away, and the header's
  /// status gives its place to [header].
  final bool active;

  /// The request for approval the conversation asks about on its own card: the chat does not ask
  /// about it a second time.
  final String? approvalId;

  /// In the header, before the files' button; a row of its own when the chat draws no header.
  final Widget header;

  /// In place of the transcript and the message box, which stay as they are underneath: not seen,
  /// not focused, not read out.
  final Widget? screen;

  /// Right above the message box.
  final Widget? dock;

  /// [dock] stands in the message box's place: the box keeps what is in it and is not shown.
  final bool dockAlone;

  /// Over the whole chat, its side panels too. It takes no taps of its own.
  final Widget? extra;
}

/// A conversation by voice for `AgentChat(voice: ...)`: the chat asks it for its [parts] whenever
/// it is drawn, and is drawn again when it notifies.
abstract interface class AgentChatVoice implements Listenable {
  /// [compact]: the chat is narrow, or low (a phone on its side).
  AgentChatVoiceParts parts(BuildContext context, {required bool compact});
}

/// Above [AgentChatVoiceParts.extra]: whether something of the chat's own lies over its header.
class AgentChatVoiceCover extends InheritedWidget {
  const AgentChatVoiceCover({super.key, required this.covered, required super.child});

  /// A side panel is open over a narrow chat.
  final bool covered;

  static bool of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<AgentChatVoiceCover>()?.covered ?? false;

  @override
  bool updateShouldNotify(AgentChatVoiceCover oldWidget) => oldWidget.covered != covered;
}
