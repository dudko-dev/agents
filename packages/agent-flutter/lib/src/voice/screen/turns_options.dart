// What a host tells the widgets of voice turn by turn (agent-web-react's `useVoiceTurns`
// options).

import 'package:flutter/widgets.dart';

import '../session/turns.dart';
import 'options.dart';

/// What the engine of a mode about to start is made with.
@immutable
class VoiceTurnsChoice {
  const VoiceTurnsChoice({this.autopilot = false, this.bargeIn = VoiceTurnsBargeIn.off, this.send});

  /// The person was warned and started with autopilot.
  final bool autopilot;

  /// [VoiceTurnsScreenOptions.bargeIn], so that the mode does what the start dialog said.
  final VoiceTurnsBargeIn bargeIn;

  /// The message box's way to send what was heard (`VoiceTurns.send`), when it has one.
  final Future<bool> Function(String words)? send;
}

/// What turns speech into text and reads the answers, as the start dialog says it.
@immutable
class VoiceTurnsEngines {
  const VoiceTurnsEngines({required this.recognition, required this.voice, this.note});
  final String recognition;
  final String voice;

  /// Under the two names: what it costs, what is sent where.
  final String? note;
}

/// How voice turn by turn behaves and what it shows; a new one is set as
/// `VoiceTurnsController.options`.
@immutable
class VoiceTurnsScreenOptions {
  const VoiceTurnsScreenOptions({
    this.create,
    this.onSetUp,
    this.engines,
    this.onSettings,
    this.limits,
    this.bargeIn = VoiceTurnsBargeIn.off,
    this.warnAutopilot = false,
    this.approvalModeName,
    this.confirm = true,
    this.consentKey,
    this.disabled = false,
    this.showButton = true,
    this.showFace = true,
    this.showWave = true,
    this.showTimer = true,
    this.showAutopilot = true,
    this.showReadMark = true,
    this.showFinishReading = true,
    this.showPlayingMark = true,
    this.showClosed = true,
    this.faceBuilder,
  });

  /// The engine of the mode, made at each start; called inside the person's tap, so nothing may
  /// be awaited before the microphone is asked for. Null: nothing here turns speech into text,
  /// and the button says what is missing.
  final VoiceTurns Function(VoiceTurnsChoice choice)? create;

  /// The way to set recognition up, in the dialog shown without [create].
  final VoidCallback? onSetUp;

  /// What recognises and what reads, in the start dialog.
  final VoiceTurnsEngines? engines;

  /// "Change in settings" of the start dialog.
  final VoidCallback? onSettings;

  /// When the mode switches itself off, as the dialog says it.
  final VoiceScreenLimits? limits;

  /// What the person's voice does to a reading (`VoiceTurns.bargeIn`, default `off`): the start
  /// dialog says it, and [create] gets it.
  final VoiceTurnsBargeIn bargeIn;

  /// The mode turns autopilot on: say so before it, and offer to start without. Asked also with
  /// [confirm] off.
  final bool warnAutopilot;

  /// The approval mode's name now, for the warning (default: the labels' "Ask").
  final String? approvalModeName;

  /// Ask before the mode. Off, the button starts it at once.
  final bool confirm;

  /// Who hears and reads: another value asks again in a chat that agreed.
  final String? consentKey;

  /// The mode cannot be started now.
  final bool disabled;

  /// The waveform button of the message box.
  final bool showButton;

  /// The mode's face in the message box.
  final bool showFace;

  /// The wave of the face.
  final bool showWave;

  /// The clock in the header.
  final bool showTimer;

  /// "Autopilot" in the header while the mode runs with it.
  final bool showAutopilot;

  /// The "read up to here" line, and the text after it quieter.
  final bool showReadMark;

  /// "Finish reading" beside Listen.
  final bool showFinishReading;

  /// The outline around the answer being read.
  final bool showPlayingMark;

  /// The line that says why the mode switched itself off.
  final bool showClosed;

  /// The face drawn your way (the web's `renderFace`); [built] is the default.
  final Widget Function(BuildContext context, VoiceTurnsSnapshot snapshot, Widget built)?
  faceBuilder;

  VoiceTurnsScreenOptions copyWith({
    VoiceTurns Function(VoiceTurnsChoice choice)? create,
    VoidCallback? onSetUp,
    VoiceTurnsEngines? engines,
    VoidCallback? onSettings,
    VoiceScreenLimits? limits,
    VoiceTurnsBargeIn? bargeIn,
    bool? warnAutopilot,
    String? approvalModeName,
    bool? confirm,
    String? consentKey,
    bool? disabled,
    bool? showButton,
    bool? showFace,
    bool? showWave,
    bool? showTimer,
    bool? showAutopilot,
    bool? showReadMark,
    bool? showFinishReading,
    bool? showPlayingMark,
    bool? showClosed,
    Widget Function(BuildContext context, VoiceTurnsSnapshot snapshot, Widget built)? faceBuilder,
  }) => VoiceTurnsScreenOptions(
    create: create ?? this.create,
    onSetUp: onSetUp ?? this.onSetUp,
    engines: engines ?? this.engines,
    onSettings: onSettings ?? this.onSettings,
    limits: limits ?? this.limits,
    bargeIn: bargeIn ?? this.bargeIn,
    warnAutopilot: warnAutopilot ?? this.warnAutopilot,
    approvalModeName: approvalModeName ?? this.approvalModeName,
    confirm: confirm ?? this.confirm,
    consentKey: consentKey ?? this.consentKey,
    disabled: disabled ?? this.disabled,
    showButton: showButton ?? this.showButton,
    showFace: showFace ?? this.showFace,
    showWave: showWave ?? this.showWave,
    showTimer: showTimer ?? this.showTimer,
    showAutopilot: showAutopilot ?? this.showAutopilot,
    showReadMark: showReadMark ?? this.showReadMark,
    showFinishReading: showFinishReading ?? this.showFinishReading,
    showPlayingMark: showPlayingMark ?? this.showPlayingMark,
    showClosed: showClosed ?? this.showClosed,
    faceBuilder: faceBuilder ?? this.faceBuilder,
  );
}
