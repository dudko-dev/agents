// Where a conversation by voice stands in the chat (the web's `<AgentChat voice>`): the seam alone.
// The screen itself is an entry of its own (`voice_screen.dart`), so a chat without it imports none
// of it.

import 'package:flutter/widgets.dart';

import 'icons.dart';

/// The way into a conversation by voice from the message box (the web's `ComposerVoiceEntry`): the
/// button stands in Send's place while there is nothing to send, and "/voice" does the same.
@immutable
class AgentChatVoiceEntry {
  const AgentChatVoiceEntry({
    required this.onStart,
    required this.label,
    required this.icon,
    this.disabled = false,
    this.focusNode,
  });

  /// Start the conversation, or open its dialog. Called inside the person's tap or Enter, so the
  /// microphone may be opened from here.
  final VoidCallback onStart;

  /// The button's name and tooltip.
  final String label;
  final AwrIconData icon;

  /// The button is off, and "/voice" is not offered.
  final bool disabled;

  /// The button's focus: where it goes back after a conversation.
  final FocusNode? focusNode;
}

/// What a conversation by voice puts into [AgentChat], and where.
@immutable
class AgentChatVoiceParts {
  const AgentChatVoiceParts({
    this.active = false,
    this.approvalId,
    this.header,
    this.entry,
    this.screen,
    this.dock,
    this.dockAlone = false,
    this.side,
    this.extra,
  });

  /// A conversation is on: the message box's own microphones are put away, and the header's
  /// status gives its place to [header].
  final bool active;

  /// The request for approval the conversation asks about on its own card: the chat does not ask
  /// about it a second time.
  final String? approvalId;

  /// In the header, before the files' button (a row of its own when the chat draws no header): the
  /// indicator of a conversation, or the way in where it is not the message box's.
  final Widget? header;

  /// The way in for the message box; null while the microphone is on.
  final AgentChatVoiceEntry? entry;

  /// In place of the transcript and the message box, which stay as they are underneath: not seen,
  /// not focused, not read out.
  final Widget? screen;

  /// Right above the message box.
  final Widget? dock;

  /// [dock] stands in the message box's place: the box keeps what is in it and is not shown.
  final bool dockAlone;

  /// A column of its own after a wide chat (the list of background tasks); the chat gives it its
  /// width.
  final Widget? side;

  /// Over the whole chat, its side panels too. It takes no taps of its own.
  final Widget? extra;
}

/// A conversation by voice for `AgentChat(voice: ...)`: the chat asks it for its [parts] whenever
/// it is drawn, and is drawn again when it notifies.
abstract interface class AgentChatVoice implements Listenable {
  /// [compact]: the chat is narrow, or low (a phone on its side). [composer]: the chat draws the
  /// message box, so the way in can stand in it.
  AgentChatVoiceParts parts(BuildContext context, {required bool compact, bool composer = true});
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

// ── voice turn by turn (the web's `<AgentChat voiceTurns>`) ──

/// The colour of the message box while the mode is on: whose turn it is.
enum ChatTurnsTone { person, working, answer }

/// Voice turn by turn in the message box (the web's `ComposerVoiceTurns`): the waveform button,
/// and while the mode is on the box's face and what stands in Send's place.
@immutable
class ComposerVoiceTurns {
  const ComposerVoiceTurns({
    required this.label,
    required this.onToggle,
    required this.register,
    required this.onPause,
    required this.onSent,
    this.on = false,
    this.paused = false,
    this.tone = ChatTurnsTone.person,
    this.face,
    this.slot,
    this.showButton = true,
    this.disabled = false,
  });

  /// The button's name and tooltip.
  final String label;

  /// Switch the mode on or off, or open its dialog. Called inside the person's tap, so the
  /// microphone may be opened from here. Gives back the words heard and not sent.
  final String Function() onToggle;

  /// The message box's way to send what was heard (with what is attached to it): false when it
  /// did not go. Gives back the removal.
  final VoidCallback Function(Future<bool> Function(String words) send) register;

  /// The person taps the box or types while the mode is on: the microphone is closed. Gives back
  /// the words heard and not sent.
  final String Function() onPause;

  /// What was typed with the mode paused has gone: it listens again.
  final VoidCallback onSent;

  final bool on;
  final bool paused;
  final ChatTurnsTone tone;

  /// Over the box's own text while the mode is on; paused, the line under it.
  final Widget? face;

  /// In Send's place while the mode is on and the agent does not work.
  final Widget? slot;

  /// The waveform button in the toolbar.
  final bool showButton;

  /// The button is off (a mode that is on can still be switched off).
  final bool disabled;
}

/// What voice turn by turn does to the answers of the transcript.
@immutable
class ChatTurnsReading {
  const ChatTurnsReading({
    required this.read,
    required this.stop,
    required this.finish,
    this.on = false,
    this.current,
    this.showReadMark = true,
    this.showFinishReading = true,
    this.showPlayingMark = true,
  });

  /// The mode is on: Listen and "Finish reading" go through it.
  final bool on;

  /// The answer being read now, and from where.
  final ({String messageId, int from})? current;
  final void Function(String messageId) read;
  final VoidCallback stop;
  final void Function(String messageId) finish;

  /// The "read up to here" line, and the text after it quieter.
  final bool showReadMark;

  /// "Finish reading" beside Listen.
  final bool showFinishReading;

  /// The outline around the answer being read.
  final bool showPlayingMark;
}

/// What voice turn by turn puts into [AgentChat], and where.
@immutable
class AgentChatTurnsParts {
  const AgentChatTurnsParts({
    this.active = false,
    this.header,
    this.clocked = false,
    this.composer,
    this.reading,
    this.dock,
    this.extra,
  });

  /// The mode is on: the header offers no conversation by voice, and what is pressed in the chat
  /// is 44 px high.
  final bool active;

  /// The mode's indicator in the header (autopilot and the clock).
  final Widget? header;

  /// [header] shows the clock: it says what the chat's status would, which gives way to it - and,
  /// on a phone, so does the conversation's total.
  final bool clocked;
  final ComposerVoiceTurns? composer;
  final ChatTurnsReading? reading;

  /// Right above the message box.
  final Widget? dock;

  /// Over the whole chat: what a screen reader is told. It takes no taps of its own.
  final Widget? extra;
}

/// Voice turn by turn for `AgentChat(voiceTurns: ...)`: the chat asks it for its [parts]
/// whenever it is drawn, and is drawn again when it notifies.
abstract interface class AgentChatTurns implements Listenable {
  /// [compact]: the chat is narrow, or low. [chatId]: the chat shown. [composer]: the chat
  /// draws the message box.
  AgentChatTurnsParts parts(
    BuildContext context, {
    required bool compact,
    required String chatId,
    bool composer = true,
  });
}
