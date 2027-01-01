// The message box (`AgentComposer`, the React composer's port): what the person types goes to
// the agent - a new message, or, while it works, to the run itself (steering). Send / Stop, the
// queue of what waits for the agent's next step, what was not delivered (Send now / Discard), the
// "/" commands (the built-ins, the agent's skills, the host's - with the text they need, a hint and
// examples), the model and thinking chips, attachments (the platform's picker, files dropped onto
// the drop zone or pasted - all through the same checks -, pictures downscaled, text inlined, the
// bounds of one message), the long-text rule (a paste over the box's limit is
// attached whole, never cut) and a send before the agent is ready (it waits, or says why not).
// The decisions are the pure `composer_logic.dart`, held to the TypeScript. The mic (dictation)
// is `voice/recognizer.dart`: shown only where there is a recognizer - the browser's on Flutter
// web, the host's elsewhere -, and the microphone is asked for on its tap, never before. With
// voice turn by turn ([voiceTurns]) the box has its button and, while it is on, the mode's face.

import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:desktop_drop/desktop_drop.dart';
import 'package:dudko_agent/dudko_agent.dart' show RunFile;
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/scheduler.dart';
import 'package:material_ui/material_ui.dart';

import '../composer/composer_logic.dart';
import '../composer/drop_paste.dart';
import '../composer/image_resize.dart';
import '../composer/paste_platform.dart';
import '../composer/pick_files.dart';
import '../controller/controller.dart';
import '../l10n/labels.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import '../voice/recognizer.dart';
import 'composer_deck.dart';
import 'icons.dart';
import 'messages.dart' show ChatFileChip;
import 'model_menu.dart';
import 'motion.dart';
import 'page_context_chip.dart';
import 'parts.dart';
import 'prompts.dart' show ApprovalModeSwitch;
import 'room.dart';
import 'subagents.dart';
import 'settled_press.dart';
import 'voice_slot.dart';

export '../composer/composer_logic.dart'
    show
        ComposerAttachment,
        AttachmentCompanion,
        attachmentFileName,
        attachmentKindOf,
        SlashCommand,
        AttachmentBounds,
        withAttachments,
        attachmentLabel,
        voiceMessageName;
export '../composer/pick_files.dart' show PickedFile, pickComposerFiles, mediaTypeFromName;
export '../composer/drop_paste.dart'
    show clipboardComposerFiles, droppedComposerFiles, pastedFileName, imageMediaTypeOf;
export 'model_menu.dart';

/// The mic's options (`speech` of the React composer).
class ComposerSpeechOptions {
  const ComposerSpeechOptions({this.lang, this.createRecognizer});

  /// BCP-47 language (default: the device's).
  final String? lang;

  /// The host's recognizer instead of the browser's `SpeechRecognition`: the platform's speech
  /// recognition through a plugin, an on-device model. Keep it the same function while the
  /// composer lives: another one ends the dictation under way.
  final SpeechRecognizerLike Function()? createRecognizer;
}

/// The voice-message button's options (`voiceMessage` of the React composer): the host's
/// microphone ([capture]: a recording plugin) and the longest recording.
class ComposerVoiceMessageOptions {
  const ComposerVoiceMessageOptions({required this.capture, this.maxMs});

  /// Makes the microphone for one recording. Keep it the same function while the composer lives:
  /// another one throws away the recording under way.
  final CreateAudioCapture capture;

  /// The longest recording (default five minutes): it is then stopped and attached.
  final int? maxMs;
}

/// A file turned into text by the host (a PDF converted to Markdown, say).
class ConvertedFile {
  const ConvertedFile({required this.text, this.name, this.note, this.companions = const []});
  final String text;

  /// The text attachment's name (default: the file's name + ".md").
  final String? name;

  /// Its note (default: `convertedFrom`).
  final String? note;

  /// Files kept with it in the workspace when the message is sent, never before (a draft keeps
  /// nothing): the original, a long document's whole text.
  final List<AttachmentCompanion> companions;
}

/// Thrown by `convertFile` when a file cannot be turned into text: [message] is said to the person
/// as it is (one sentence they can act on), and nothing is attached.
class ConvertRefused implements Exception {
  const ConvertRefused(this.message);
  final String message;
  @override
  String toString() => message;
}

/// How the composer takes attachments (`attachments` of the React composer); these are defaults.
class ComposerAttachmentOptions {
  const ComposerAttachmentOptions({
    this.bounds = const AttachmentBounds(),
    this.imageMaxDimension = 1568,
    this.imageMaxPixels = 1150000,
    this.pick,
    this.paste,
  });
  final AttachmentBounds bounds;

  /// Downscale pictures to this longest edge before sending (null: as they are).
  final int? imageMaxDimension;
  final int imageMaxPixels;

  /// The picker (default: the platform's, `pickComposerFiles`).
  final Future<List<PickedFile>> Function()? pick;

  /// What a paste (Ctrl+V / Cmd+V in the box) attaches (default: the platform's clipboard,
  /// `clipboardComposerFiles` - files copied in the file manager, else a picture when there is no
  /// text). Empty: the paste is the box's, as text. Not used on the web, where the page's own
  /// `paste` event carries the files.
  final Future<List<PickedFile>> Function()? paste;
}

/// The message box's limit (`longText`): one character typed into a full box stops; any longer
/// text that would take it over is attached whole as `pasted-<date-time>.txt` - never cut.
class ComposerLongText {
  const ComposerLongText({required this.maxInputChars, this.excerptChars, this.readTool});
  final int maxInputChars;

  /// A text attachment longer than this, saved in the workspace, goes as its beginning and the
  /// file's path (`withAttachments`' `excerptChars`).
  final int? excerptChars;
  final String? readTool;
}

/// The built-in commands of an agent (`builtinCommands`): /compact /new /stop and the consent
/// modes, /think with a thinking chip, and the agent's skills as "/skill-name …" (`skillCommands`).
///
/// Where chats are saved, give [onNewChat] - start a new, empty chat, as the chat list's "New chat"
/// button does: "/new" then does that, is named "New chat", and is not offered while
/// [newChatDisabled] (by default while a run goes, as the button). Without it "/new" is the
/// controller's `reset()`. `AgentChat` with a `history` gives it.
List<SlashCommand> agentCommands(
  AgentController c,
  AgentLabels l, {
  ComposerThinkingChip? thinking,
  bool builtins = true,
  bool skills = true,
  VoidCallback? onNewChat,
  bool? newChatDisabled,
  VoidCallback? onVoice,
}) {
  final out = <SlashCommand>[];
  if (builtins) {
    final cmd = l.t('group.commands');
    final consent = l.t('group.consent');
    SlashCommand mode(String name, String key, String value) => SlashCommand(
      name: name,
      description: l.t('cmd.$key'),
      group: consent,
      run: (_) async => c.setApprovalMode(value),
    );
    out.addAll([
      SlashCommand(
        name: 'compact',
        description: l.t('cmd.compact'),
        group: cmd,
        run: (_) async => c.compact(),
      ),
      if (onNewChat == null || !(newChatDisabled ?? c.value.isRunning))
        SlashCommand(
          name: 'new',
          description: l.t(onNewChat == null ? 'cmd.new' : 'newChat'),
          group: cmd,
          run: (_) async => onNewChat == null ? c.reset() : onNewChat(),
        ),
      if (onVoice != null)
        SlashCommand(
          name: 'voice',
          description: l.t('cmd.voice'),
          group: cmd,
          opensView: true,
          // (Called before anything is awaited: the microphone may be opened from it.)
          run: (_) async => onVoice(),
        ),
      SlashCommand(
        name: 'stop',
        description: l.t('cmd.stop'),
        group: cmd,
        run: (_) async => c.stop(),
      ),
      mode('autopilot', 'autopilot', 'autopilot'),
      mode('ask', 'ask', 'ask-writes'),
      mode('ask-all', 'askAll', 'ask-all'),
      mode('read-only', 'readOnly', 'read-only'),
    ]);
    if (thinking != null) {
      final levels = [for (final o in thinking.options ?? defaultThinkingLevels(l)) o.id];
      out.add(
        SlashCommand(
          name: 'think',
          description: l.t('cmd.think', {'levels': levels.join(' | ')}),
          group: cmd,
          args: 'required',
          accepts: (args) => levels.contains(args.trim().toLowerCase()),
          run: (args) async => thinking.onChange(args.trim().toLowerCase()),
        ),
      );
    }
  }
  if (skills) {
    for (final s in c.skills) {
      final name = '${s['name'] ?? ''}';
      if (name.isEmpty) continue;
      out.add(
        SlashCommand(
          name: name,
          description: '${s['description'] ?? ''}',
          group: l.t('group.skills'),
          kind: 'prefix',
          transform: (args) => 'Use the "$name" skill. $args'.trim(),
        ),
      );
    }
  }
  return out;
}

/// What one message carries to the model: the goal (the typed text and the text attachments
/// inlined), and the pictures / PDFs / files as the core takes them.
({String goal, List<RunFile> files}) composerMessage(
  String text,
  List<ComposerAttachment> attachments, {
  ComposerLongText? longText,
}) => (
  goal: withAttachments(
    text,
    attachments,
    excerptChars: longText?.excerptChars,
    readTool: longText?.readTool ?? 'fs_read',
  ),
  files: [
    for (final a in attachments)
      if (a.kind != 'text' && a.data != null)
        RunFile(data: a.data!, mediaType: a.mediaType, name: a.name),
  ],
);

/// A notice above the box: its words, its tone, and - for a command that needs its text - the
/// examples to take.
class _Notice {
  const _Notice(this.text, {this.tone = 'info', this.command, this.examples = const []});
  final String text;

  /// 'info' | 'warn' | 'error'
  final String tone;
  final String? command;
  final List<String> examples;
}

/// What is typed and attached in each of the chats one composer serves ([AgentComposer.drafts],
/// [AgentComposer.chat]): kept by whoever owns the composer, so it outlives it.
class ComposerDrafts {
  final _kept = <String, _ChatDraft>{};
  final _gone = <String>{};
  // The last [AgentComposer.draft] put into a box: a composer built again does not take it twice.
  String? _taken;

  /// Something is typed or attached, and not sent, in a chat whose box is not shown.
  bool get isNotEmpty => _kept.values.any((d) => !d.isEmpty);

  /// The chat [chat] is gone, and what was typed for it.
  void forget(String chat) {
    _gone.add(chat);
    _kept.remove(chat);
  }

  _ChatDraft? _of(String chat) =>
      _gone.contains(chat) ? null : _kept.putIfAbsent(chat, _ChatDraft.new);
}

class _ChatDraft {
  TextEditingValue text = TextEditingValue.empty;
  final attachments = <ComposerAttachment>[];
  final notices = <_Notice>[];
  bool get isEmpty => text.text.trim().isEmpty && attachments.isEmpty;
}

/// A chat that is being answered, as the composer names it ([AgentComposer.answering]).
@immutable
class AnsweringChat {
  const AnsweringChat({required this.id, required this.title});
  final String id;

  /// Empty for one with no title yet: named "New chat".
  final String title;
}

/// The message box.
class AgentComposer extends StatefulWidget {
  const AgentComposer({
    super.key,
    required this.running,
    required this.onSend,
    this.voiceEntry,
    this.voiceTurns,
    this.onSendSpoken,
    this.onSteer,
    this.onStop,
    this.enabled = true,
    this.status,
    this.ready = true,
    this.queued = const [],
    this.undelivered = const [],
    this.onSendUndelivered,
    this.onDiscardUndelivered,
    this.attachments = const [],
    this.onAttach,
    this.onRemoveAttachment,
    this.attachmentOptions,
    this.capabilities,
    this.convertFile,
    this.convert = 'when-needed',
    this.commands = const [],
    this.showCommands = true,
    this.model,
    this.thinking,
    this.longText,
    this.showInputCounter = true,
    this.toolbar,
    this.toolbarEnd,
    this.showTimer = true,
    this.approvalMode,
    this.onApprovalMode,
    this.compactWidth = 460,
    this.showQueued = true,
    this.showAgents = true,
    this.subagents = const [],
    this.onStopSubagent,
    this.graph,
    this.onOpenGraph,
    this.textOnly = false,
    this.showMic = true,
    this.speech,
    this.voiceMessage,
    this.placeholder,
    this.draft,
    this.dropAndPaste = true,
    this.dropZone,
    this.pageContext,
    this.showPageContext = true,
    this.chat,
    this.drafts,
    this.runStartedAt,
    this.lastRunMs,
    this.refusalOf,
    this.answering = const [],
    this.onOpenChat,
    this.onStopAll,
    this.showStopAll = true,
    this.showRunRefusal = true,
  });

  final bool running;

  /// A new message: the typed text and every attachment shown (the host's and the composer's).
  /// What it answers (also later, a Future) is said as a notice when it is words: the message did
  /// not go (its attachments could not be saved, say) - the box and the attachments are kept. An
  /// empty answer keeps them too, without a notice (the host said why itself). Null: it went.
  final FutureOr<String?> Function(String text, List<ComposerAttachment> attachments) onSend;

  /// Said while the agent works: false when it could not be delivered.
  final bool Function(String text)? onSteer;
  final VoidCallback? onStop;

  /// false: the host turned the box off (a send is refused in words, the text kept).
  final bool enabled;

  /// The agent's status (`idle` | `initializing` | `ready` | `running` | `error`) and whether it
  /// takes a run now: a send while it starts waits for it ("Sends when the assistant is ready"),
  /// one it cannot take is refused in words. Null: always ready.
  final String? status;
  final bool ready;
  final List<QueuedMessageView> queued;
  final List<String> undelivered;
  final VoidCallback? onSendUndelivered;

  /// A conversation by voice can be started here: its button, in Send's place while there is
  /// nothing to send. ("/voice" is a command: `agentCommands(onVoice: ...)`.)
  final AgentChatVoiceEntry? voiceEntry;

  /// Voice turn by turn (`AgentChat(voiceTurns: ...)` passes it): the waveform button beside "+",
  /// and while the mode is on the box's face, what stands in Send's place, no dictation and no
  /// way into a conversation by voice. Never with [textOnly].
  final ComposerVoiceTurns? voiceTurns;

  /// What voice turn by turn heard goes this way, as [onSend] with `byVoice`: the words are the
  /// message, with what is attached; what is typed in the box stays. Null: the mode sends them
  /// itself.
  final FutureOr<String?> Function(String text, List<ComposerAttachment> attachments)? onSendSpoken;
  final VoidCallback? onDiscardUndelivered;

  /// Attachments the HOST keeps (shown as chips beside the composer's own).
  final List<ComposerAttachment> attachments;

  /// The host's own picker: with it "+" calls it instead of the composer's.
  final VoidCallback? onAttach;
  final void Function(ComposerAttachment attachment)? onRemoveAttachment;

  /// The composer's own attachments ("+" through the platform's picker): null = off unless
  /// [onAttach] is given. Pictures are downscaled, text files inlined, PDFs and other files sent
  /// as the model takes them ([capabilities]).
  final ComposerAttachmentOptions? attachmentOptions;
  final ({bool? images, bool? pdf, bool? files})? capabilities;

  /// Turn a file into text (a PDF the model cannot read, say); null to skip. It may throw
  /// [ConvertRefused] with the sentence to say.
  final Future<ConvertedFile?> Function(PickedFile file)? convertFile;

  /// When [convertFile] is used for a PDF (`convert` of the React composer): 'when-needed' - a
  /// model that cannot read PDFs - or 'always' - every PDF, so the model reads (and pays for)
  /// text whatever it is.
  final String convert;

  /// The "/" commands (`agentCommands` + the host's, e.g. `/orchestrate`).
  final List<SlashCommand> commands;

  /// The "/" button that opens the commands (never without any).
  final bool showCommands;

  /// The model chip (and switcher) and the thinking chip.
  final ComposerModelChip? model;
  final ComposerThinkingChip? thinking;

  /// The box's limit (null: none, every text whole in the box).
  final ComposerLongText? longText;

  /// The counter under the box from 90% of the limit on.
  final bool showInputCounter;

  /// Chips of the host's own beside the buttons.
  final Widget? toolbar;

  /// Chips of the host's own at the bar's end, before the consent mode.
  final Widget? toolbarEnd;

  /// The run's clock in the bar (`showTimer`).
  final bool showTimer;

  /// The consent mode's chip at the bar's end (`showApprovalMode` on the web): drawn when both
  /// are given.
  final String? approvalMode;
  final ValueChanged<String>? onApprovalMode;

  /// Under this width of the composer the chips give up their words (`compactWidth`).
  final double compactWidth;
  final bool showQueued;

  /// The agents chip (default true).
  final bool showAgents;
  final List<SubagentView> subagents;
  final void Function(String id)? onStopSubagent;

  /// The run's graph of agents: the agents chip opens it ([onOpenGraph]).
  final GraphView? graph;
  final VoidCallback? onOpenGraph;

  /// A text-only box: no "+", no attachments of any kind (an agent on a server).
  final bool textOnly;

  /// The speech-to-text mic (on by default, as on the web): drawn only where there is a
  /// recognizer - the browser's on Flutter web, or [speech]'s `createRecognizer`. The words go
  /// into the box, for the person to edit before sending.
  final bool showMic;
  final ComposerSpeechOptions? speech;

  /// A voice-message button beside "+" (null: none): tap to record, then attach the recording
  /// (Done) or throw it away (Cancel). Only with attachments, never with [textOnly]; the
  /// microphone is asked for on the tap, never before.
  final ComposerVoiceMessageOptions? voiceMessage;
  final String? placeholder;

  /// Text to append to the box once per id (an MCP App's message the person accepted): never
  /// sent for them.
  final ({String id, String text})? draft;

  /// Files dropped onto the drop zone and pasted into the box become attachments (default true),
  /// through the same checks and notices as "+": desktop (macOS, Windows, Linux), the web and
  /// Android take drops; a paste takes files copied in the file manager (desktop) and pictures
  /// (desktop, the web, iOS with a keyboard, Android's keyboard). Only with the composer's own
  /// attachments ([attachmentOptions]), never with [textOnly]. Text pasted is the box's as ever.
  final bool dropAndPaste;

  /// Where dropping files attaches them (`dropZone` of the React composer): the widget with this
  /// key (`AgentChat` passes its own panel), or the composer itself when null. The drop hint
  /// covers it while files are dragged over.
  final GlobalKey? dropZone;

  /// What the next message shares of the page context (`AgentChat` gives the controller's): the
  /// "Sharing: …" chip over the box, opened to exactly those entries with "Don't share with this
  /// message". Null: no chip.
  final ComposerPageContext? pageContext;

  /// The "Sharing: …" chip (default true).
  final bool showPageContext;

  /// The chat the box writes to, where one composer serves several that answer at once: with
  /// [drafts], each keeps its own text, attachments and notices, and the run's clock is that
  /// chat's ([runStartedAt], [lastRunMs]). Null: one box for whatever is shown.
  final String? chat;
  final ComposerDrafts? drafts;

  /// When the run of [chat] began (milliseconds), and how long its last one took.
  final int? runStartedAt;
  final int? lastRunMs;

  /// Why something cannot be done now because of the chats answering meanwhile, or null: asked
  /// before a command that runs at once, and (with a null command) before a new message goes and
  /// before what was not delivered is sent. What is refused is not done, and the box keeps what is
  /// in it; the reason is said above it ([showRunRefusal]) until it could be done.
  final RunRefusal? Function(SlashCommand? command)? refusalOf;

  /// The OTHER chats being answered: the notice of a refusal names them, each a button that opens
  /// it ([onOpenChat]), and they count for "Stop all".
  final List<AnsweringChat> answering;
  final void Function(String id)? onOpenChat;

  /// Stops every chat: the button of [showStopAll]. Null: no button.
  final VoidCallback? onStopAll;

  /// "Stop all" beside Send while more than one chat is being answered (default true): Stop itself
  /// stops the chat on screen only.
  final bool showStopAll;

  /// Why a send was not made because a limit of chats answered at once refuses it (default true).
  /// The message stays in the box either way.
  final bool showRunRefusal;

  @override
  State<AgentComposer> createState() => AgentComposerState();
}

/// The composer's state: a host (and the tests) adds picked files through [addFiles].
class AgentComposerState extends State<AgentComposer> {
  final _text = TextEditingController();
  final _focus = FocusNode();
  final List<ComposerAttachment> _own = [];
  final List<_Notice> _notices = [];
  bool _paletteOpen = false;
  bool _paletteDismissed = false;
  int _active = 0;
  bool _waiting = false;

  // The conversation's button takes Send's place under a person's finger (a run that ends by
  // itself takes Stop away), and a press meant for Stop or Send must never open the microphone.
  // Something a press may be meant for stood there since it was last the conversation's: Stop,
  // Send, or the End of a conversation, which is about where this button comes back to.
  bool _voiceMeant = false;
  // While it runs, a press starts nothing.
  Timer? _voiceSettle;
  // Whether the pointer's press under way began on the settled button (null: a key, or a screen
  // reader).
  bool? _voicePress;
  // Messages handed to the host and not answered yet.
  int _handing = 0;

  void _voiceTap() {
    final press = _voicePress;
    _voicePress = null;
    final entry = widget.voiceEntry;
    if (entry == null || press == false || _voiceSettle != null) return;
    entry.onStart();
  }

  // What a limit of chats answered at once refused: said while it still would be, in the chat
  // where it was tried.
  ({String? chat, SlashCommand? command})? _limit;
  // The chats files are being added to.
  final _addingIn = <String?>{};
  // The chats a dictation and a recording began in.
  String? _sttChat;
  String? _recChat;
  bool _dragging = false;
  final _dropNote = OverlayPortalController();
  bool _dropListening = false;
  void Function()? _stopPasteListener;
  SpeechToTextController? _stt;
  String? _sttDismissed;
  AudioRecorderController? _recorder;

  // The chat the box shows ([AgentComposer.chat]): what is still on its way for another one goes
  // to that one's draft.
  String? get _chat => widget.drafts == null ? null : widget.chat;

  // Without drafts there is one box, and everything is its.
  bool _shows(String? chat) => widget.drafts == null || chat == _chat;

  _ChatDraft? _draftOf(String? chat) => chat == null ? null : widget.drafts?._of(chat);

  bool get _adding => widget.drafts == null ? _addingIn.isNotEmpty : _addingIn.contains(_chat);

  /// What is in the box, put away as [chat]'s.
  void _keep(ComposerDrafts? drafts, String chat) {
    final d = drafts?._of(chat);
    if (d == null) return;
    d.text = _text.value;
    d.attachments
      ..clear()
      ..addAll(_own);
    d.notices
      ..clear()
      ..addAll(_notices);
  }

  /// [chat]'s own taken into the box.
  void _take(String? chat) {
    final d = chat == null ? null : widget.drafts?._kept.remove(chat);
    _own
      ..clear()
      ..addAll(d?.attachments ?? const []);
    _notices
      ..clear()
      ..addAll(d?.notices ?? const []);
    _text.value = d?.text ?? TextEditingValue.empty;
  }

  /// The box is another chat's from here: what is in it is put away as [before]'s and the new
  /// one's taken out. The microphone stops; what it still brings goes to where it began.
  void _turn(ComposerDrafts? drafts, String before) {
    if (_stt?.listening ?? false) {
      _sttChat ??= before;
      _stt!.stop();
    }
    final rec = _recorder;
    if (rec?.state == 'recording') {
      _recChat ??= before;
      unawaited(_finishRecording());
    } else if (rec?.state == 'starting') {
      rec?.cancel();
    }
    _keep(drafts, before);
    _take(_chat);
    _waiting = false;
    _paletteOpen = false;
    _paletteDismissed = false;
    _active = 0;
  }

  @override
  void initState() {
    super.initState();
    _openSpeech();
    _openRecorder();
    _syncDropAndPaste();
    if (_chat != null) _take(_chat);
    _takeDraft(null);
    _text.addListener(_syncCommandMenu);
    _register();
  }

  // ── voice turn by turn ────────────────────────────────────────────────────────

  ComposerVoiceTurns? get _turns => widget.textOnly ? null : widget.voiceTurns;

  bool get _turnsOn => _turns?.on ?? false;

  /// The box is the mode's face: its own text lies unseen under it.
  bool get _faceOn => _turnsOn && !_turns!.paused && _turns!.face != null;

  VoidCallback? _unregister;

  void _register() {
    if (widget.onSendSpoken == null) return;
    _unregister = _turns?.register(_sendSpoken);
  }

  void _toggleTurns() {
    final turns = _turns;
    if (turns == null) return;
    // The keyboard goes: the box is about to be the mode's face. Dictation lets the mic go.
    _focus.unfocus();
    if (_stt?.listening ?? false) _stt!.stop();
    _into(_chat, turns.onToggle());
  }

  void _pauseTurns() {
    if (_turns case final turns?) _into(_chat, turns.onPause());
  }

  /// A tap on the box while the mode is on: it waits, and the keyboard comes.
  void _tapFace() {
    _pauseTurns();
    _focus.requestFocus();
  }

  /// False: it did not go - the words are kept in the box they were for.
  Future<bool> _sendSpoken(String words) async {
    final send = widget.onSendSpoken;
    if (!mounted || send == null) return false;
    final chat = _chat;
    final shown = widget.chat;
    bool keep([String? why]) {
      _into(chat, words);
      if (why != null && why.isNotEmpty) _sayIn(chat, _Notice(why, tone: 'error'));
      return false;
    }

    // Asked before anything is cleared or written: no run may start, so all stays as it is.
    if (_refused(null)) return keep();
    if (!widget.enabled) return keep(AgentLabels.of(context).t('notSentDisabled'));
    // An agent that is being built (a model just chosen) or has failed takes no run: the words stay.
    if (widget.status == 'initializing' || widget.status == 'error') {
      return keep(
        AgentLabels.of(
          context,
        ).t(widget.status == 'error' ? 'notSentFailed' : 'notSentUnavailable'),
      );
    }
    final attachments = _all;
    setState(() => _handing++);
    try {
      final refused = await send(words, attachments);
      if (!mounted) return false;
      if (refused != null) {
        // (A limit reached while the message was on its way.)
        if (refused.isEmpty && widget.chat == shown) _refused(null);
        return keep(refused);
      }
      // What was attached went with it; what is typed stays.
      _contextSent();
      if (_shows(chat)) {
        setState(() => _own.removeWhere(attachments.contains));
      } else {
        widget.drafts?._kept[chat]?.attachments.removeWhere(attachments.contains);
      }
      return true;
    } catch (_) {
      if (mounted) keep();
      return false;
    } finally {
      if (mounted) setState(() => _handing--);
    }
  }

  // The command list follows the box: shown while there is something to list. Shown at once,
  // not a frame later; never from inside a build (the build's own check runs it after the frame).
  void _syncCommandMenu() {
    if (!mounted) return;
    if (SchedulerBinding.instance.schedulerPhase == SchedulerPhase.persistentCallbacks) return;
    final want = _palette.isNotEmpty;
    if (want == _commandMenu.isShowing) return;
    want ? _commandMenu.show() : _commandMenu.hide();
  }

  @override
  void setState(VoidCallback fn) {
    super.setState(fn);
    _syncCommandMenu();
  }

  // ── speech-to-text ────────────────────────────────────────────────────────────

  bool get _wantsMic => widget.showMic && !widget.textOnly;

  /// The dictation's controller. Building it asks for nothing: the microphone is the
  /// recognizer's `start`, on the person's tap.
  void _openSpeech() {
    if (!_wantsMic) return;
    _stt = SpeechToTextController(
      lang: widget.speech?.lang,
      createRecognizer: widget.speech?.createRecognizer,
      onFinal: _heard,
    )..addListener(_onSpeech);
  }

  void _closeSpeech() {
    _stt?.removeListener(_onSpeech);
    // Leaving (or another engine): the recognizer is aborted - the microphone is let go.
    _stt?.dispose();
    _stt = null;
  }

  void _onSpeech() {
    if (mounted) setState(() {});
  }

  /// A final phrase: into the box when it fits there, else all of it as an attachment.
  void _heard(String heard) => _into(_sttChat ?? _chat, heard);

  /// Words heard, after what [chat]'s box holds.
  void _into(String? chat, String heard) {
    if (!mounted || heard.isEmpty) return;
    final box = _shows(chat) ? _text.text : _draftOf(chat)?.text.text;
    // (Of a chat that is gone.)
    if (box == null) return;
    final now = box;
    final sep = now.trim().isEmpty ? '' : ' ';
    final max = widget.longText?.maxInputChars;
    final route = longTextRoute(
      current: now,
      start: now.length,
      end: now.length,
      inserted: '$sep$heard',
      max: max,
      attachments: _canAttach,
    );
    switch (route) {
      case 'insert':
        final next = now.trim().isEmpty ? heard : '${now.trimRight()} $heard';
        if (_shows(chat)) {
          _setText(next);
        } else {
          _draftOf(chat)?.text = TextEditingValue(
            text: next,
            selection: TextSelection.collapsed(offset: next.length),
          );
        }
      case 'attach':
        _attachLong(heard, 'dictation', chat: chat);
      default:
        _sayIn(chat, _Notice(AgentLabels.of(context).n('longTextRefused', max ?? 0), tone: 'warn'));
    }
  }

  // ── voice messages ────────────────────────────────────────────────────────────

  bool get _wantsVoice => widget.voiceMessage != null && _canAttach;

  /// The voice message's recorder. Building it asks for nothing: the microphone is asked for on
  /// the button's tap.
  void _openRecorder() {
    final v = widget.voiceMessage;
    if (v == null || !_wantsVoice) return;
    _recorder = AudioRecorderController(capture: v.capture, maxMs: v.maxMs)
      ..addListener(_onRecorder);
  }

  void _closeRecorder() {
    _recorder?.removeListener(_onRecorder);
    // Leaving (or another microphone): the recording is thrown away - the microphone let go.
    _recorder?.dispose();
    _recorder = null;
  }

  void _onRecorder() {
    if (!mounted) return;
    // The longest recording was reached: it stopped by itself and is kept.
    final limited = _recorder?.limited;
    if (limited != null) {
      _recorder!.clear();
      _sayIn(_recChat ?? _chat, _Notice(AgentLabels.of(context).t('recordingLimit')));
      _addRecording(limited);
      return;
    }
    setState(() {});
  }

  Future<void> _finishRecording() async {
    final audio = await _recorder?.stop();
    if (audio != null) _addRecording(audio);
    if (mounted) _focus.requestFocus();
  }

  /// A recording becomes an attachment like a file of "+", typed as what it is (no converter, no
  /// refusal: the host turned voice messages on for an agent that transcribes them) - within the
  /// same bounds as any file sent as it is: its own size, then the message's total.
  void _addRecording(RecordedAudio audio) {
    if (!mounted || audio.bytes.isEmpty) return;
    final chat = _recChat ?? _chat;
    final l = AgentLabels.of(context);
    final bounds = (widget.attachmentOptions ?? const ComposerAttachmentOptions()).bounds;
    final name = voiceMessageName(DateTime.now(), audioExtensionOf(audio.mediaType));
    final over = attachmentOverLimit(
      bytes: audio.bytes.length,
      stage: 'sent',
      transform: 'none',
      bounds: bounds,
    );
    if (over != null) {
      _sayIn(
        chat,
        _Notice(
          l.t('tooLarge', {'name': l.t('voiceMessage'), 'mb': _mb(over.limit)}),
          tone: 'warn',
        ),
      );
      return;
    }
    final item = ComposerAttachment(
      name: name,
      mediaType: audio.mediaType,
      kind: 'file',
      data: audio.bytes,
      note: formatClock(audio.durationMs),
    );
    final total = messageOverLimit(
      [for (final a in _allOf(chat)) (kind: a.kind, bytes: a.size ?? 0)],
      (kind: item.kind, bytes: audio.bytes.length),
      bounds: bounds,
    );
    if (total == 'bytes') {
      _sayIn(
        chat,
        _Notice(
          l.t('messageTooLarge', {'names': l.t('voiceMessage'), 'mb': _mb(bounds.maxTotalBytes)}),
          tone: 'warn',
        ),
      );
      return;
    }
    _addTo(chat, item);
  }

  @override
  void didUpdateWidget(AgentComposer oldWidget) {
    super.didUpdateWidget(oldWidget);
    final old = oldWidget.textOnly ? null : oldWidget.voiceTurns;
    if (old?.register != _turns?.register ||
        (oldWidget.onSendSpoken == null) != (widget.onSendSpoken == null)) {
      _unregister?.call();
      _unregister = null;
      _register();
    }
    final wasOn = old?.on ?? false;
    if (_turnsOn && !wasOn) {
      if (_stt?.listening ?? false) _stt!.stop();
      _paletteOpen = false;
    }
    // The face took the box's place: the keyboard goes.
    if (_faceOn && !(wasOn && !old!.paused && old.face != null)) _focus.unfocus();
    final hadVoice =
        oldWidget.voiceMessage != null &&
        !oldWidget.textOnly &&
        (oldWidget.onAttach != null || oldWidget.attachmentOptions != null);
    if (hadVoice != _wantsVoice ||
        oldWidget.voiceMessage?.capture != widget.voiceMessage?.capture ||
        oldWidget.voiceMessage?.maxMs != widget.voiceMessage?.maxMs) {
      _closeRecorder();
      _openRecorder();
    }
    final wanted = oldWidget.showMic && !oldWidget.textOnly;
    if (wanted != _wantsMic ||
        oldWidget.speech?.createRecognizer != widget.speech?.createRecognizer) {
      _closeSpeech();
      _openSpeech();
    } else {
      _stt?.lang = widget.speech?.lang;
    }
    _syncDropAndPaste();
    final before = oldWidget.drafts == null ? null : oldWidget.chat;
    if (widget.drafts == null) {
      // One box from here on: what is in it stays.
    } else if (before != null && before != _chat) {
      _turn(oldWidget.drafts, before);
    } else if (before == null && _chat != null) {
      // (One box until now: what is in it stays as this chat's.)
      widget.drafts?._kept.remove(_chat);
    }
    _takeDraft(oldWidget.draft?.id);
    if (_waiting) {
      final step = waitingSendStep(
        status: widget.status ?? 'ready',
        ready: widget.ready,
        disabled: !widget.enabled,
      );
      if (step == 'send') {
        _waiting = false;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _send();
        });
      } else if (step == 'failed') {
        _waiting = false;
        _say(_Notice(AgentLabels.of(context).t('notSentFailed'), tone: 'error'));
      } else if (step == 'stop') {
        _waiting = false;
      }
    }
  }

  void _takeDraft(String? before) {
    final d = widget.draft;
    if (d == null || d.id == before || d.id == widget.drafts?._taken) return;
    widget.drafts?._taken = d.id;
    final now = _text.text;
    final next = now.trim().isEmpty ? d.text : '$now\n\n${d.text}';
    final max = widget.longText?.maxInputChars;
    // A draft is never cut: over the limit it is attached whole.
    if (max != null && boxLength(next) > max) {
      _attachLong(d.text, 'pasted');
      return;
    }
    _text.text = next;
  }

  @override
  void dispose() {
    if (_chat case final chat?) _keep(widget.drafts, chat);
    _stopDropAndPaste();
    _closeSpeech();
    _closeRecorder();
    _unregister?.call();
    _text.dispose();
    _focus.dispose();
    _voiceSettle?.cancel();
    super.dispose();
  }

  List<ComposerAttachment> get _all => [...widget.attachments, ..._own];

  /// What [chat] has attached: the host's are the shown one's.
  List<ComposerAttachment> _allOf(String? chat) =>
      _shows(chat) ? _all : [...?_draftOf(chat)?.attachments];

  void _addTo(String? chat, ComposerAttachment item) {
    if (_shows(chat)) {
      setState(() => _own.add(item));
    } else {
      _draftOf(chat)?.attachments.add(item);
    }
  }

  bool get _canAttach =>
      !widget.textOnly && (widget.onAttach != null || widget.attachmentOptions != null);

  bool get _hasContent => _text.text.trim().isNotEmpty || _all.isNotEmpty;

  /// Whether something is typed, attached, being added or being recorded and not sent: what a
  /// host asks before it closes the app.
  bool get hasDraft =>
      _hasContent ||
      _addingIn.isNotEmpty ||
      (_stt?.listening ?? false) ||
      (_recorder?.state ?? 'idle') != 'idle' ||
      (widget.drafts?.isNotEmpty ?? false);

  void _say(_Notice n) => _sayIn(_chat, n);

  /// A notice over [chat]'s box: said now when it is the one shown.
  void _sayIn(String? chat, _Notice n) {
    if (!mounted) return;
    final into = _shows(chat) ? _notices : _draftOf(chat)?.notices;
    if (into == null) return;
    void add() {
      into.removeWhere((x) => x.text == n.text);
      into.add(n);
      if (into.length > 4) into.removeAt(0);
    }

    _shows(chat) ? setState(add) : add();
  }

  /// A message or a command that cannot go now: then that is said, and the box stays.
  bool _refused(SlashCommand? command) {
    if (widget.refusalOf?.call(command) == null) return false;
    setState(() => _limit = (chat: widget.chat, command: command));
    return true;
  }

  // ── commands ──────────────────────────────────────────────────────────────────

  ({String name, String args})? get _slash => parseSlash(_text.text);

  List<SlashCommand> get _matches {
    final s = _slash;
    if (s == null || RegExp(r'\s').hasMatch(_text.text.trimLeft())) return const [];
    return filterCommands(
      widget.commands,
      s.name,
      name: (c) => c.name,
      description: (c) => c.description,
    );
  }

  List<SlashCommand> get _palette {
    if (_paletteOpen && _slash == null) return widget.commands;
    return _paletteDismissed ? const [] : _matches;
  }

  SlashCommand? _command(String name) {
    for (final c in widget.commands) {
      if (c.name.toLowerCase() == name) return c;
    }
    return null;
  }

  void _needsText(SlashCommand c) {
    final l = AgentLabels.of(context);
    _say(
      _Notice(
        commandNeedsTextNotice(
          name: c.name,
          description: c.description,
          argsHint: c.argsHint,
          commandNeedsTextLabel: (n) => l.t('commandNeedsText', {'name': n}),
        ),
        command: c.name,
        examples: c.examples,
      ),
    );
  }

  void _pick(SlashCommand c) {
    setState(() {
      _paletteOpen = false;
      _paletteDismissed = false;
    });
    if (commandPickAction(kind: c.kind, args: c.args) == 'prefill') {
      _setText('/${c.name} ');
      _focus.requestFocus();
      if (c.kind != 'prefix' || c.argsHint != null || c.examples.isNotEmpty) _needsText(c);
      return;
    }
    if (_refused(c)) return;
    _setText('');
    unawaited(c.run?.call(''));
  }

  void _setText(String text) {
    _text.value = TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
    setState(() {});
  }

  void _takeExample(String command, String example) {
    final c = _command(command);
    if (c == null) return;
    _setText(commandWithExample(c.name, example));
    setState(() => _notices.removeWhere((n) => n.command == command));
    _focus.requestFocus();
  }

  // ── sending ───────────────────────────────────────────────────────────────────

  void _send() {
    final l = AgentLabels.of(context);
    final text = _text.text;
    final raw = text.trim();
    // An open palette: Enter takes the highlighted command.
    final palette = _palette;
    if (palette.isNotEmpty && _active < palette.length && (_paletteOpen || _matches.isNotEmpty)) {
      final c = palette[_active];
      final s = _slash;
      if (_paletteOpen || s == null || s.name != c.name.toLowerCase()) {
        _pick(c);
        return;
      }
    }
    // "/voice" opens a view and sends nothing: at once, inside this Enter, also while the agent
    // works.
    if (_slash case final s?) {
      if (_command(s.name) case final c? when c.opensView) {
        _setText('');
        unawaited(c.run?.call(s.args));
        return;
      }
    }
    if (widget.running) {
      final intent = steerIntent(
        raw: raw,
        busy: true,
        steering: widget.onSteer != null,
        hasAttachments: _all.isNotEmpty,
      );
      if (intent == 'attachments') {
        _say(_Notice(l.t('noAttachmentsWhileBusy'), tone: 'warn'));
      } else if (intent == 'steer') {
        if (widget.onSteer!(raw)) {
          _setText('');
          _contextSent();
          _typedSent();
        }
      }
      return;
    }
    final s = _slash;
    if (s != null) {
      final c = _command(s.name);
      final intent = commandSubmitIntent(
        hasCommand: c != null,
        kind: c?.kind,
        argsRule: c?.args,
        args: s.args,
        hasAttachments: _all.isNotEmpty,
        accepts: c?.accepts,
      );
      switch (intent) {
        case 'needs-text':
          _needsText(c!);
          return;
        case 'run':
          if (_refused(c)) return;
          _setText('');
          unawaited(c!.run?.call(s.args));
          _typedSent();
          return;
        case 'send':
          _go(c!.transform?.call(s.args) ?? s.args);
          return;
      }
      // 'unknown': sent as the text it is.
    }
    _go(text);
  }

  void _go(String text) {
    final l = AgentLabels.of(context);
    final intent = notReadyIntent(
      status: widget.status ?? 'ready',
      ready: widget.status == null || widget.ready,
      disabled: !widget.enabled,
      hasContent: text.trim().isNotEmpty || _all.isNotEmpty,
    );
    switch (intent) {
      case 'ignore':
        return;
      case 'wait':
        setState(() => _waiting = true);
        return;
      case 'refuse':
        final why = notReadyReason(status: widget.status ?? 'ready', disabled: !widget.enabled);
        _say(
          _Notice(
            l.t(switch (why) {
              'disabled' => 'notSentDisabled',
              'failed' => 'notSentFailed',
              _ => 'notSentUnavailable',
            }),
            tone: 'error',
          ),
        );
        return;
    }
    // Asked before anything is cleared or written: no run may start, so all stays as it is.
    if (_refused(null)) return;
    // The message goes: the mic stops listening (its last words stay in the box).
    if (_stt?.listening ?? false) _stt!.stop();
    final attachments = _all;
    final chat = _chat;
    final shown = widget.chat;
    final sent = widget.onSend(text, attachments);
    if (sent is Future<String?>) {
      _handing++;
      unawaited(
        sent.whenComplete(() => _handing--).then((refused) {
          if (!mounted) return;
          if (refused != null) {
            if (refused.isNotEmpty) {
              _sayIn(chat, _Notice(refused, tone: 'error'));
            } else if (widget.chat == shown) {
              // (A limit reached while the message was on its way.)
              _refused(null);
            }
          } else if (_shows(chat)) {
            _clearSent();
            _typedSent();
          } else {
            // Another chat is shown by now: that one's box is not the one to clear.
            _contextSent();
            final d = widget.drafts?._kept[chat];
            d?.text = TextEditingValue.empty;
            d?.attachments.clear();
            d?.notices.clear();
            _typedSent();
          }
        }),
      );
      return;
    }
    if (sent != null) {
      if (sent.isNotEmpty) _say(_Notice(sent, tone: 'error'));
      return;
    }
    _clearSent();
    _typedSent();
  }

  /// What was typed with the voice paused has gone: the mode listens again.
  void _typedSent() {
    if (_turnsOn) _turns!.onSent();
  }

  final _contextChip = GlobalKey<PageContextChipState>();

  // A message went: the next one shares again, the chip's details fold.
  void _contextSent() {
    widget.pageContext?.reset();
    _contextChip.currentState?.close();
  }

  void _clearSent() {
    _contextSent();
    setState(() {
      _own.clear();
      _notices.clear();
      _waiting = false;
    });
    _setText('');
  }

  // ── attachments ───────────────────────────────────────────────────────────────

  Future<void> _attachFromPicker() async {
    if (widget.onAttach != null) {
      widget.onAttach!();
      return;
    }
    final opts = widget.attachmentOptions;
    if (opts == null) return;
    final chat = _chat;
    List<PickedFile> files;
    try {
      files = await (opts.pick ?? pickComposerFiles)();
    } catch (_) {
      return; // the picker could not open: nothing picked
    }
    await _addFiles(files, chat);
  }

  String _mb(int bytes) {
    final mb = bytes / (1024 * 1024);
    return mb == mb.roundToDouble() ? '${mb.round()}' : mb.toStringAsFixed(1);
  }

  /// Add picked files (the picker, a drop, a paste): each judged by the model's inputs, the
  /// bounds of a file and of one message; what does not go is said, never dropped in silence.
  Future<void> addFiles(List<PickedFile> files) => _addFiles(files, _chat);

  // [chat]: the chat they are for, also when another is shown before they are read.
  Future<void> _addFiles(List<PickedFile> files, String? chat) async {
    if (!mounted) return;
    final opts = widget.attachmentOptions ?? const ComposerAttachmentOptions();
    final bounds = opts.bounds;
    final l = AgentLabels.of(context);
    if (widget.running && _shows(chat)) {
      _say(_Notice(l.t('noAttachmentsWhileBusy'), tone: 'warn'));
      return;
    }
    setState(() => _addingIn.add(chat));
    final tooMany = <String>[];
    final tooBig = <String>[];
    try {
      for (final f in files) {
        final kind = attachmentKindOf(f.mediaType, f.name);
        final caps = widget.capabilities;
        final converts =
            widget.convertFile != null &&
            ((kind == 'pdf' && (caps?.pdf == false || widget.convert == 'always')) ||
                (kind == 'file' && caps?.files == false));
        final refusal = attachmentRefusal(kind, caps, widget.convertFile != null);
        if (refusal != null) {
          _sayIn(chat, _Notice(refusal, tone: 'warn'));
          continue;
        }
        final transform = attachmentTransformOf(
          kind: kind,
          mediaType: f.mediaType,
          imageMaxDimension: opts.imageMaxDimension,
          converts: converts,
        );
        final size = transform == 'downscale' ? imageSizeOf(f.bytes) : null;
        final original = attachmentOverLimit(
          bytes: f.length,
          pixels: size == null ? null : size.width * size.height,
          stage: 'original',
          transform: transform,
          bounds: bounds,
        );
        if (original != null) {
          _sayIn(
            chat,
            _Notice(
              original.bound == 'pixels'
                  ? l.t('tooManyPixels', {'name': f.name, 'mp': original.limit ~/ 1000000})
                  : l.t('tooLarge', {'name': f.name, 'mb': _mb(original.limit)}),
              tone: 'warn',
            ),
          );
          continue;
        }
        if (f.size != null) {
          // Not read (too large to be worth it) yet within the bounds now: refused all the same.
          _sayIn(
            chat,
            _Notice(l.t('tooLarge', {'name': f.name, 'mb': _mb(bounds.maxBytes)}), tone: 'warn'),
          );
          continue;
        }
        ComposerAttachment? item;
        if (transform == 'convert') {
          final ConvertedFile? converted;
          try {
            converted = await widget.convertFile!(f);
          } on ConvertRefused catch (e) {
            _sayIn(chat, _Notice(e.message, tone: 'warn'));
            continue;
          }
          if (converted == null) {
            final r = attachmentRefusal(kind, caps);
            if (r != null) _sayIn(chat, _Notice(r, tone: 'warn'));
            continue;
          }
          item = ComposerAttachment(
            name: converted.name ?? '${f.name}.md',
            mediaType: 'text/markdown',
            kind: 'text',
            text: converted.text,
            note: converted.note ?? l.t('convertedFrom', {'name': f.name}),
            converted: true,
            companions: converted.companions,
          );
        } else if (kind == 'text') {
          String text;
          try {
            text = utf8.decode(f.bytes);
          } on FormatException {
            _sayIn(chat, _Notice(l.t('binaryText', {'name': f.name}), tone: 'warn'));
            continue;
          }
          if (text.contains('\u0000')) {
            _sayIn(chat, _Notice(l.t('binaryText', {'name': f.name}), tone: 'warn'));
            continue;
          }
          item = ComposerAttachment(
            name: f.name,
            mediaType: f.mediaType,
            kind: 'text',
            text: text,
            size: f.bytes.length,
          );
        } else if (transform == 'downscale') {
          final small = await downscaleImage(
            f.bytes,
            f.mediaType,
            maxDimension: opts.imageMaxDimension!,
            maxPixels: opts.imageMaxPixels,
          );
          final smaller = !identical(small.bytes, f.bytes);
          item = ComposerAttachment(
            name: f.name,
            mediaType: small.mediaType,
            kind: 'image',
            data: small.bytes,
            note: smaller ? l.t('downscaledFrom', {'size': _mb(f.bytes.length)}) : null,
          );
        } else {
          item = ComposerAttachment(
            name: f.name,
            mediaType: f.mediaType,
            kind: kind,
            data: f.bytes,
          );
        }
        if (!mounted) return;
        final sent = attachmentOverLimit(
          bytes: item.size ?? 0,
          stage: 'sent',
          transform: transform,
          bounds: bounds,
        );
        if (sent != null) {
          _sayIn(
            chat,
            _Notice(l.t('tooLarge', {'name': f.name, 'mb': _mb(sent.limit)}), tone: 'warn'),
          );
          continue;
        }
        final over = messageOverLimit(
          [for (final a in _allOf(chat)) (kind: a.kind, bytes: a.size ?? 0)],
          (kind: item.kind, bytes: item.size ?? 0),
          bounds: bounds,
        );
        if (over == 'images') {
          tooMany.add(f.name);
          continue;
        }
        if (over == 'bytes') {
          tooBig.add(f.name);
          continue;
        }
        _addTo(chat, item);
      }
    } finally {
      if (mounted) setState(() => _addingIn.remove(chat));
    }
    if (tooMany.isNotEmpty) {
      _sayIn(
        chat,
        _Notice(
          l.t('tooManyImages', {'names': tooMany.join(', '), 'max': bounds.maxImages}),
          tone: 'warn',
        ),
      );
    }
    if (tooBig.isNotEmpty) {
      _sayIn(
        chat,
        _Notice(
          l.t('messageTooLarge', {'names': tooBig.join(', '), 'mb': _mb(bounds.maxTotalBytes)}),
          tone: 'warn',
        ),
      );
    }
  }

  /// A text over the box's limit, attached whole (`pasted-<date-time>.txt`), or refused in words
  /// when the composer takes no attachments.
  void _attachLong(String text, String kind, {String? chat}) {
    final into = chat ?? _chat;
    final l = AgentLabels.of(context);
    final max = widget.longText?.maxInputChars ?? 0;
    if (!_canAttach || widget.onAttach != null && widget.attachmentOptions == null) {
      _sayIn(into, _Notice(l.n('longTextRefused', max), tone: 'warn'));
      return;
    }
    final bounds = (widget.attachmentOptions ?? const ComposerAttachmentOptions()).bounds;
    final name = longTextName(DateTime.now(), kind, [for (final a in _allOf(into)) a.name]);
    final bytes = Uint8List.fromList(utf8.encode(text));
    final over = messageOverLimit(
      [for (final a in _allOf(into)) (kind: a.kind, bytes: a.size ?? 0)],
      (kind: 'text', bytes: bytes.length),
      bounds: bounds,
    );
    if (bytes.length > bounds.maxBytes || over != null) {
      _sayIn(
        into,
        _Notice(
          l.t('messageTooLarge', {'names': name, 'mb': _mb(bounds.maxTotalBytes)}),
          tone: 'warn',
        ),
      );
      return;
    }
    _addTo(
      into,
      ComposerAttachment(
        name: name,
        mediaType: 'text/plain',
        kind: 'text',
        text: text,
        size: bytes.length,
        note: l.n(kind == 'pasted' ? 'pastedText' : 'dictatedText', text.length),
      ),
    );
    _sayIn(into, _Notice(l.n(kind == 'pasted' ? 'pastedAsFile' : 'dictatedAsFile', text.length)));
  }

  // ── drop and paste ────────────────────────────────────────────────────────────

  /// Drops and pastes are the composer's own attachments' (never [AgentComposer.textOnly], never
  /// a host's picker alone).
  bool get _wantsDropAndPaste =>
      widget.dropAndPaste && !widget.textOnly && widget.attachmentOptions != null;

  int get _readCap {
    final b = (widget.attachmentOptions ?? const ComposerAttachmentOptions()).bounds;
    return readCapOf(maxBytes: b.maxBytes, maxSourceBytes: b.maxSourceBytes);
  }

  void _syncDropAndPaste() {
    final want = _wantsDropAndPaste;
    if (want && !_dropListening) {
      DesktopDrop.instance.init();
      DesktopDrop.instance.addRawDropEventListener(_onDropEvent);
      _dropListening = true;
      if (kIsWeb) {
        _stopPasteListener = listenForPastedFiles(
          wants: () => mounted && _wantsDropAndPaste && _focus.hasFocus && widget.enabled,
          onFiles: (files) {
            if (mounted && files.isNotEmpty) unawaited(addFiles(files));
          },
          readCap: _readCap,
        );
      }
    } else if (!want && _dropListening) {
      _stopDropAndPaste();
      if (_dragging) {
        setState(() => _dragging = false);
        // Not from inside a build: the hint goes after this frame.
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _syncDropNote();
        });
      }
    }
  }

  void _stopDropAndPaste() {
    if (_dropListening) DesktopDrop.instance.removeRawDropEventListener(_onDropEvent);
    _dropListening = false;
    _stopPasteListener?.call();
    _stopPasteListener = null;
  }

  /// The drop zone's box, when it is on screen and its route on top (a page pushed over the chat
  /// takes no drops meant for it).
  RenderBox? get _zoneBox {
    if (!mounted || !(ModalRoute.of(context)?.isCurrent ?? true)) return null;
    final at = widget.dropZone?.currentContext ?? context;
    final box = at.findRenderObject();
    return box is RenderBox && box.attached && box.hasSize ? box : null;
  }

  void _onDropEvent(DropEvent event) {
    final box = _zoneBox;
    if (box == null) {
      _setDragging(false);
      return;
    }
    // Windows and Android report physical pixels (`desktop_drop`'s DropTarget scales the same way).
    final scale =
        !kIsWeb &&
            (defaultTargetPlatform == TargetPlatform.windows ||
                defaultTargetPlatform == TargetPlatform.android)
        ? MediaQuery.devicePixelRatioOf(context)
        : 1.0;
    final inside = (Offset.zero & box.size).contains(
      box.globalToLocal(event.location.scale(1 / scale, 1 / scale)),
    );
    if (event is DropDoneEvent) {
      _setDragging(false);
      if (!inside || !widget.enabled || event.files.isEmpty) return;
      unawaited(_addDropped(event.files));
    } else if (event is DropExitEvent) {
      _setDragging(false);
    } else {
      _setDragging(inside);
    }
  }

  Future<void> _addDropped(List<DropItem> items) async {
    final chat = _chat;
    final files = await droppedComposerFiles(items, readCap: _readCap);
    if (files.isNotEmpty) await _addFiles(files, chat);
  }

  void _setDragging(bool on) {
    if (!mounted || on == _dragging) return;
    setState(() => _dragging = on);
    _syncDropNote();
  }

  void _syncDropNote() {
    if (_dragging == _dropNote.isShowing) return;
    _dragging ? _dropNote.show() : _dropNote.hide();
  }

  /// Ctrl+V (Cmd+V on Apple's systems) in the box, off the web.
  bool _isPasteKey(LogicalKeyboardKey key) {
    if (kIsWeb || !_wantsDropAndPaste || key != LogicalKeyboardKey.keyV) return false;
    final k = HardwareKeyboard.instance;
    if (k.isShiftPressed || k.isAltPressed) return false;
    final apple =
        defaultTargetPlatform == TargetPlatform.macOS ||
        defaultTargetPlatform == TargetPlatform.iOS;
    return apple ? k.isMetaPressed && !k.isControlPressed : k.isControlPressed && !k.isMetaPressed;
  }

  /// A paste: the clipboard's files (or picture) attached; nothing of the kind - the box's own
  /// paste of the text, with its limit (`longText`) as ever.
  Future<void> _paste() async {
    final opts = widget.attachmentOptions;
    final chat = _chat;
    var files = const <PickedFile>[];
    if (opts != null) {
      try {
        files = await (opts.paste ?? () => clipboardComposerFiles(readCap: _readCap))();
      } catch (_) {
        files = const [];
      }
    }
    if (!mounted) return;
    if (files.isEmpty) {
      // (Another chat by now: its box is not the one pasted into.)
      if (!_shows(chat)) return;
      final at = _focus.context;
      if (at != null) {
        Actions.maybeInvoke(at, const PasteTextIntent(SelectionChangedCause.keyboard));
      }
      return;
    }
    if (!widget.enabled) return;
    await _addFiles(files, chat);
  }

  /// Content a phone's keyboard inserts (Android: a picture from the keyboard's clipboard, a GIF).
  void _inserted(KeyboardInsertedContent content) {
    final data = content.data;
    if (!mounted || data == null || data.isEmpty || !widget.enabled) return;
    final last = Uri.tryParse(content.uri)?.pathSegments.lastOrNull ?? '';
    final type = content.mimeType.isNotEmpty
        ? content.mimeType
        : imageMediaTypeOf(data) ?? 'application/octet-stream';
    final name = last.contains('.') ? last : pastedFileName(DateTime.now(), type);
    unawaited(addFiles([PickedFile(name: name, mediaType: type, bytes: data)]));
  }

  void _remove(ComposerAttachment a) {
    if (_own.remove(a)) {
      setState(() {});
    } else {
      widget.onRemoveAttachment?.call(a);
    }
  }

  // ── keys ──────────────────────────────────────────────────────────────────────

  KeyEventResult _onKey(FocusNode node, KeyEvent e) {
    if (e is! KeyDownEvent && e is! KeyRepeatEvent) return KeyEventResult.ignored;
    // Typing is a tap on the box: the mode waits. (Enter alone sends nothing hidden under it.)
    if (_faceOn && !_passing.contains(e.logicalKey)) {
      _pauseTurns();
      if (e.logicalKey == LogicalKeyboardKey.enter ||
          e.logicalKey == LogicalKeyboardKey.numpadEnter) {
        return KeyEventResult.handled;
      }
    }
    final palette = _palette;
    final open = palette.isNotEmpty;
    final key = e.logicalKey;
    if (open) {
      final name = key == LogicalKeyboardKey.arrowDown
          ? 'ArrowDown'
          : key == LogicalKeyboardKey.arrowUp
          ? 'ArrowUp'
          : null;
      if (name != null) {
        final to = menuKeyTarget(name, _active, palette.length);
        if (to != null) setState(() => _active = to);
        return KeyEventResult.handled;
      }
      if (key == LogicalKeyboardKey.tab) {
        _pick(palette[_active.clamp(0, palette.length - 1)]);
        return KeyEventResult.handled;
      }
      if (key == LogicalKeyboardKey.escape) {
        setState(() {
          _paletteOpen = false;
          _paletteDismissed = true;
        });
        return KeyEventResult.handled;
      }
    }
    if ((key == LogicalKeyboardKey.enter || key == LogicalKeyboardKey.numpadEnter) &&
        !HardwareKeyboard.instance.isShiftPressed) {
      _send();
      return KeyEventResult.handled;
    }
    if (e is KeyDownEvent && _isPasteKey(key)) {
      unawaited(_paste());
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  /// Keys that write nothing: they leave the mode on.
  static final _passing = {
    LogicalKeyboardKey.tab,
    LogicalKeyboardKey.shiftLeft,
    LogicalKeyboardKey.shiftRight,
    LogicalKeyboardKey.controlLeft,
    LogicalKeyboardKey.controlRight,
    LogicalKeyboardKey.altLeft,
    LogicalKeyboardKey.altRight,
    LogicalKeyboardKey.metaLeft,
    LogicalKeyboardKey.metaRight,
    LogicalKeyboardKey.escape,
  };

  /// The mode's toolbar is as high with and without its button and what stands in Send's place.
  static const _turnsRow = 46.0;

  Widget _tall(bool on, Widget child) => on
      ? SizedBox(
          height: _turnsRow,
          child: Center(widthFactor: 1, heightFactor: 1, child: child),
        )
      : child;

  /// The face's height (128, 88 in a low chat, 46 in a tiny one), more where large text needs it.
  double _faceHeight(
    BuildContext context,
    AgentChatTheme t, {
    required bool low,
    required bool tiny,
  }) {
    final scaled = MediaQuery.textScalerOf(context).scale(t.fontSize) * 1.5;
    final head = math.max(22.0, scaled);
    final words = math.max(21.0, scaled) * (low ? 1 : 2);
    final wave = tiny ? 0.0 : (low ? 22.0 : 52.0);
    return math.max(
      tiny ? 46.0 : (low ? 88.0 : 128.0),
      2 + head + (tiny ? 0 : 4 + wave + 4 + words),
    );
  }

  final _commandMenu = OverlayPortalController();

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final running = widget.running;
    final coarse = ChatPointerScope.coarseOf(context);
    final turns = _turns;
    final turnsOn = _turnsOn;
    final faceOn = _faceOn;
    final paused = turnsOn && turns!.paused;
    final slot = turnsOn && !paused ? turns!.slot : null;
    final turnsButton = turns != null && turns.showButton;
    final own = _stt;
    // Drawn only where there is a recognizer, and not while the voice mode has the microphone.
    final stt = own != null && own.supported && !turnsOn ? own : null;
    // Listening, and not finishing yet (`stop` keeps `listening` until the recognizer ends).
    final micOn = stt != null && stt.listening && !stt.finishing;
    final micBusy = stt != null && stt.finishing;
    final sttErrorId = stt?.error == null ? null : '${stt!.error}:${stt.errorMessage ?? ''}';
    final sttError = stt?.error == null ? null : micProblemText(stt!.error, stt.errorMessage, l);
    final recorder = _recorder != null && _recorder!.supported ? _recorder : null;
    // Recording (or asking for the microphone, or collecting the last bytes).
    final recordingOn = recorder != null && recorder.state != 'idle';
    // Not beside the voice mode's button (the two wear the same picture), nor while it is on.
    final rec = recordingOn || !(turnsButton || turnsOn) ? recorder : null;
    final hint = micBusy
        ? l.t('transcribing')
        : (stt != null && stt.listening)
        ? l.t('listening')
        : widget.placeholder ??
              (running
                  ? l.t('placeholderBusy')
                  : (widget.commands.isNotEmpty ? l.t('placeholder') : '${l.t('message')}…'));
    final palette = _palette;
    // The command list follows the box: shown while there is something to list.
    if (palette.isNotEmpty != _commandMenu.isShowing) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _syncCommandMenu();
      });
    }
    final max = widget.longText?.maxInputChars;
    final count = boxLength(_text.text);
    final hasText = _hasContent;
    final canSend = hasText && !running && !recordingOn;
    final voice = turnsOn ? null : widget.voiceEntry;
    // In Send's place: while there is nothing to send and nothing on its way.
    final talks =
        voice != null &&
        !running &&
        !hasText &&
        !_waiting &&
        _handing == 0 &&
        _addingIn.isEmpty &&
        !recordingOn &&
        !(stt?.listening ?? false);
    // Whatever stood there instead - Stop, Send, nothing while a conversation was on -, the
    // button's arrival is under a finger that meant something else.
    if (!talks) {
      _voiceMeant = true;
    } else if (_voiceMeant) {
      _voiceMeant = false;
      _voiceSettle?.cancel();
      _voiceSettle = Timer(pressSettles, () => _voiceSettle = null);
    }
    final canSteer = running && widget.onSteer != null && _text.text.trim().isNotEmpty;
    final attachments = _all;
    final showSlash = widget.showCommands && widget.commands.isNotEmpty;
    final mode = widget.approvalMode;
    final contextRows = widget.showPageContext
        ? composerPageContextRows(widget.pageContext)
        : const <({String key, String value})>[];

    Widget notice(
      String text, {
      Key? key,
      String tone = 'info',
      required VoidCallback onDismiss,
      String? dismissLabel,
      List<Widget> actions = const [],
    }) {
      final color = switch (tone) {
        'warn' => t.warn.withValues(alpha: 0.14),
        'error' => t.danger.withValues(alpha: 0.12),
        _ => t.subtle,
      };
      // `.awr-notice`: 12 px on a quiet fill, its × 22 px.
      return Container(
        key: key,
        padding: const EdgeInsets.fromLTRB(10, 6, 4, 6),
        decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(8)),
        child: Semantics(
          liveRegion: true,
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(text, style: t.text(size: 12, color: tone == 'error' ? t.danger : t.fg)),
                    if (actions.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      for (var i = 0; i < actions.length; i++) ...[
                        if (i > 0) const SizedBox(height: 4),
                        actions[i],
                      ],
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 8),
              ChatIconButton(
                icon: AwrIcons.x,
                iconSize: 14,
                size: coarse ? null : 22,
                tooltip: dismissLabel ?? l.t('dismiss'),
                onPressed: onDismiss,
              ),
            ],
          ),
        ),
      );
    }

    final limit = _limit;
    final refusal = limit == null || limit.chat != widget.chat
        ? null
        : widget.refusalOf?.call(limit.command);
    // Gone once it could be done: a limit reached again later is not said by itself.
    if (limit != null && limit.chat == widget.chat && refusal == null) _limit = null;

    final notices = <Widget>[
      if (refusal != null && widget.showRunRefusal)
        notice(
          switch (refusal) {
            TooManyChatsRefusal(:final limit) => l.n('tooManyChatsAnswering', limit),
            DeviceBusyRefusal() => l.t('deviceModelBusy'),
            MessagePendingRefusal() => l.t('notSentUnavailable'),
          },
          key: const ValueKey('run-refusal'),
          tone: 'warn',
          onDismiss: () => setState(() => _limit = null),
          actions: [
            // (What is still on its way is this chat's own: no other chat to go to.)
            if (widget.onOpenChat case final open? when refusal is! MessagePendingRefusal)
              for (final chat in widget.answering)
                ChatLinkButton(
                  key: ValueKey('run-refusal-open-${chat.id}'),
                  label:
                      '${l.t('chatUnsavedOpen')}: '
                      '${chat.title.isEmpty ? l.t('newChat') : chat.title}',
                  onPressed: () => open(chat.id),
                ),
          ],
        ),
      if (_waiting)
        notice(
          l.t('sendWhenReady'),
          key: const ValueKey('send-when-ready'),
          dismissLabel: l.t('cancelSendWhenReady'),
          onDismiss: () => setState(() => _waiting = false),
        ),
      for (final n in _notices)
        notice(
          n.text,
          key: ValueKey('notice-${n.text}'),
          tone: n.tone,
          onDismiss: () => setState(() => _notices.remove(n)),
          actions: [
            for (final e in n.examples)
              ChatLinkButton(
                label: l.t('commandUseExample', {'title': commandExampleTitle(e)}),
                onPressed: () => _takeExample(n.command!, e),
              ),
          ],
        ),
      if (sttError != null && sttErrorId != _sttDismissed)
        notice(
          sttError,
          key: const ValueKey('mic-problem'),
          tone: 'warn',
          onDismiss: () => setState(() => _sttDismissed = sttErrorId),
        ),
      if (rec?.error != null)
        notice(
          micProblemText(rec!.error, null, l),
          key: const ValueKey('recording-problem'),
          tone: 'warn',
          onDismiss: rec.clear,
        ),
    ];

    // `.awr-queued__item`: a dashed box on the quiet fill, what waits and for what.
    final low = ChatRoom.lowOf(context);
    Widget queuedItem({
      required AwrIconData icon,
      required String text,
      String? state,
      bool undelivered = false,
      List<Widget> actions = const [],
    }) {
      final line = Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          AwrIcon(icon, size: 13, color: undelivered ? t.warn : t.muted),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              text,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: t.text(size: 12.5),
            ),
          ),
        ],
      );
      return CustomPaint(
        foregroundPainter: ChatDashedBorder(color: undelivered ? t.warn : t.border, radius: 8),
        child: Container(
          padding: EdgeInsets.symmetric(horizontal: 10, vertical: low ? 3 : 5),
          decoration: BoxDecoration(color: t.subtle, borderRadius: BorderRadius.circular(8)),
          child: Semantics(
            liveRegion: true,
            // A low chat: one line, without the word of what it waits for.
            child: low && actions.isEmpty
                ? line
                : Wrap(
                    spacing: 8,
                    runSpacing: 2,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      line,
                      if (state != null) Text(state, style: t.text(size: 12.5, color: t.muted)),
                      ...actions,
                    ],
                  ),
          ),
        ),
      );
    }

    final queued = <Widget>[
      if (widget.showQueued)
        for (final q in widget.queued)
          queuedItem(icon: AwrIcons.clock, text: q.text, state: l.t('queuedWaiting')),
      if (widget.undelivered.isNotEmpty)
        queuedItem(
          icon: AwrIcons.alert,
          undelivered: true,
          text:
              '${l.n('undelivered', widget.undelivered.length)}: ${widget.undelivered.join(' · ')}',
          actions: [
            if (widget.onSendUndelivered != null)
              ChatLinkButton(
                label: l.t('sendUndelivered'),
                onPressed: () {
                  if (!_refused(null)) widget.onSendUndelivered!();
                },
              ),
            if (widget.onDiscardUndelivered != null)
              ChatLinkButton(
                label: l.t('discardUndelivered'),
                onPressed: widget.onDiscardUndelivered,
              ),
          ],
        ),
    ];

    Widget inputOf({required int lines, required double minHeight, required bool oneLineHint}) =>
        Focus(
          onKeyEvent: _onKey,
          skipTraversal: true,
          canRequestFocus: false,
          child: TextField(
            key: const ValueKey('composer-input'),
            controller: _text,
            focusNode: _focus,
            minLines: 1,
            maxLines: lines,
            keyboardType: TextInputType.multiline,
            textInputAction: TextInputAction.newline,
            textAlignVertical: TextAlignVertical.top,
            contentInsertionConfiguration: _wantsDropAndPaste
                ? ContentInsertionConfiguration(onContentInserted: _inserted)
                : null,
            // 16 px under a finger: iOS zooms into a smaller field.
            style: t.text(size: coarse ? 16 : null),
            cursorColor: t.accent,
            inputFormatters: [
              if (max != null)
                _LongTextFormatter(
                  max: max,
                  attachments: _canAttach,
                  onAttach: (text) => scheduleMicrotask(() {
                    if (mounted) _attachLong(text, 'pasted');
                  }),
                  onRefuse: () => scheduleMicrotask(() {
                    if (mounted) _say(_Notice(l.n('longTextRefused', max), tone: 'warn'));
                  }),
                ),
            ],
            onChanged: (_) {
              setState(() {
                _active = 0;
                _paletteDismissed = false;
                if (_text.text.isNotEmpty) _paletteOpen = false;
              });
              // An input method writes without key events: that is typing too.
              if (_faceOn) _pauseTurns();
            },
            decoration: InputDecoration(
              hintText: hint,
              hintMaxLines: oneLineHint ? 1 : null,
              hintStyle: t.text(size: coarse ? 16 : null, color: t.muted),
              border: InputBorder.none,
              isDense: true,
              // `.awr-composer2__input`: 4 / 6 px inside, 2.6em at least (a low chat: one line).
              constraints: BoxConstraints(minHeight: minHeight),
              contentPadding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
            ),
          ),
        );

    final room = ChatRoom.of(context);
    final motion = ChatMotion.of(context);
    return LayoutBuilder(
      builder: (context, box) {
        // `compactWidth`: under 460 px the chips give up their words.
        final compact = box.maxWidth < widget.compactWidth;
        DeckPart tool(
          String key,
          Widget child, {
          DeckRole role = DeckRole.lead,
          DeckGive? give,
          double? snug,
        }) {
          // A host's flexible part takes what the others leave.
          final flexible = child is Flexible ? child : null;
          return DeckPart(
            key: ValueKey('deck-$key'),
            role: role,
            give: give ?? (flexible != null ? DeckGive.rest : DeckGive.keep),
            snug: snug,
            child: flexible?.child ?? child,
          );
        }

        final tools = <DeckPart>[
          if (_canAttach)
            tool(
              'attach',
              _adding
                  ? SizedBox(
                      width: coarse ? 38 : 30,
                      height: coarse ? 38 : 30,
                      child: Center(child: AwrSpinner(size: 16, color: t.icon)),
                    )
                  : ChatIconButton(
                      key: const ValueKey('composer-attach'),
                      icon: AwrIcons.plus,
                      iconSize: 18,
                      tooltip: l.t('attach'),
                      onPressed: widget.enabled ? () => unawaited(_attachFromPicker()) : null,
                    ),
            ),
          if (turnsButton)
            tool(
              'turns',
              SizedBox(
                height: turnsOn ? _turnsRow : null,
                child: Center(
                  widthFactor: 1,
                  heightFactor: 1,
                  child: _TurnsButton(
                    key: const ValueKey('composer-turns'),
                    label: turns.label,
                    on: turnsOn,
                    paused: paused,
                    onPressed: turnsOn || (widget.enabled && !turns.disabled) ? _toggleTurns : null,
                  ),
                ),
              ),
            ),
          // `.awr-voicebtn`: the wave; while recording `.is-on`, in the danger colour.
          if (rec != null)
            tool(
              'voice',
              ChatIconButton(
                key: const ValueKey('composer-voice'),
                icon: AwrIcons.wave,
                iconSize: 18,
                tooltip: l.t('recordVoiceMessage'),
                on: recordingOn,
                toggled: recordingOn,
                color: recordingOn ? t.danger : null,
                onPressed: widget.enabled && !recordingOn && !(stt?.listening ?? false)
                    ? () {
                        _recChat = _chat;
                        unawaited(rec.start());
                      }
                    : null,
              ),
            ),
          if (showSlash)
            tool(
              'slash',
              give: DeckGive.command,
              ChatIconButton(
                key: const ValueKey('composer-commands'),
                icon: AwrIcons.slash,
                iconSize: 18,
                tooltip: l.t('commandsTitle'),
                on: _paletteOpen,
                expanded: _paletteOpen,
                onPressed: () => setState(() {
                  _paletteOpen = !_paletteOpen;
                  _paletteDismissed = false;
                  _active = 0;
                }),
              ),
            ),
          if (widget.toolbar case final own?) tool('toolbar', own),
          if (widget.showTimer)
            tool(
              'timer',
              role: DeckRole.middle,
              give: DeckGive.clock,
              _RunTimer(
                running: running,
                compact: compact,
                chat: widget.chat,
                startedAt: widget.runStartedAt,
                lastMs: widget.lastRunMs,
              ),
            ),
          if (widget.showAgents)
            tool(
              'agents',
              role: DeckRole.middle,
              give: DeckGive.words,
              snug: compact ? 38 : 42,
              AgentsChip(
                subagents: widget.subagents,
                onStop: widget.onStopSubagent,
                graph: widget.graph,
                onOpenGraph: widget.onOpenGraph,
                // On a narrow bar (a phone) an idle chip is its icon alone, shown once the
                // run has agents.
                compact: compact,
              ),
            ),
          if (widget.model != null || widget.thinking != null)
            tool(
              'model',
              role: DeckRole.middle,
              give: DeckGive.name,
              ModelThinkingChip(model: widget.model, thinking: widget.thinking, compact: compact),
            ),
          if (widget.toolbarEnd case final own?) tool('toolbar-end', role: DeckRole.end, own),
          if (mode != null && widget.onApprovalMode != null)
            tool(
              'mode',
              role: DeckRole.end,
              give: DeckGive.words,
              snug: compact ? 28 : 32,
              ApprovalModeSwitch(mode: mode, onChanged: widget.onApprovalMode!, compact: compact),
            ),
          if (widget.showStopAll && widget.answering.length + (running ? 1 : 0) > 1)
            if (widget.onStopAll case final stopAll?)
              tool(
                'stop-all',
                role: DeckRole.end,
                give: DeckGive.words,
                snug: compact ? 28 : 32,
                ToolbarChip(
                  key: const ValueKey('composer-stop-all'),
                  tooltip: l.t('stopAll'),
                  semanticLabel: l.t('stopAll'),
                  compact: compact,
                  onPressed: stopAll,
                  children: [
                    AwrIcon(AwrIcons.stopAll, size: 14),
                    if (!compact) ChipWords(l.t('stopAll')),
                  ],
                ),
              ),
          if (canSteer && slot == null)
            tool(
              'steer',
              role: DeckRole.end,
              _SendButton(
                key: const ValueKey('composer-steer'),
                icon: const AwrIcon(AwrIcons.send, size: 16),
                label: l.t('steer'),
                onPressed: _send,
              ),
            ),
          tool(
            'go',
            role: DeckRole.end,
            _tall(
              turnsOn,
              running
                  ? _SendButton(
                      key: const ValueKey('composer-stop'),
                      icon: AwrIcon(AwrIcons.stop, size: 16),
                      label: l.t('stop'),
                      stop: true,
                      onPressed: widget.onStop,
                    )
                  : slot ??
                        Focus(
                          canRequestFocus: false,
                          skipTraversal: true,
                          // A key held down presses over and over: none of that is a new press.
                          onKeyEvent: (_, event) =>
                              talks &&
                                  event is KeyRepeatEvent &&
                                  (event.logicalKey == LogicalKeyboardKey.enter ||
                                      event.logicalKey == LogicalKeyboardKey.numpadEnter ||
                                      event.logicalKey == LogicalKeyboardKey.space)
                              ? KeyEventResult.handled
                              : KeyEventResult.ignored,
                          child: Listener(
                            onPointerDown: (_) => _voicePress = talks && _voiceSettle == null,
                            // (After the tap it may have made: that one still reads it.)
                            onPointerUp: (_) => scheduleMicrotask(() => _voicePress = null),
                            onPointerCancel: (_) => _voicePress = null,
                            child: _SendButton(
                              // Another button for another use: a press begun on Send ends with it.
                              key: ValueKey(talks ? 'voice-entry' : 'composer-send'),
                              focusNode: talks ? voice.focusNode : null,
                              icon: talks
                                  ? AwrIcon(voice.icon, size: 17)
                                  : _waiting
                                  ? const AwrSpinner(size: 16)
                                  : const AwrIcon(AwrIcons.send, size: 16),
                              label: talks ? voice.label : l.t('send'),
                              onPressed: talks
                                  ? (voice.disabled || !widget.enabled ? null : _voiceTap)
                                  : (canSend ? _send : null),
                            ),
                          ),
                        ),
            ),
          ),
        ];

        // What stands above the field. It scrolls in the room the field and the toolbar leave,
        // its end in view: the newest message that waits, what is attached.
        final extras = <Widget>[
          if (queued.isNotEmpty)
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                for (var i = 0; i < queued.length; i++) ...[
                  if (i > 0) const SizedBox(height: 4),
                  queued[i],
                ],
              ],
            ),
          if (notices.isNotEmpty)
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                for (var i = 0; i < notices.length; i++) ...[
                  if (i > 0) const SizedBox(height: 4),
                  notices[i],
                ],
              ],
            ),
          if (attachments.isNotEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: Semantics(
                label: l.t('attachments'),
                child: Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    for (final a in attachments)
                      ChatFileChip(
                        key: ValueKey('attachment-${a.id}'),
                        name: a.name,
                        note: a.note,
                        kind: a.mediaType.startsWith('audio/') ? 'audio' : 'file',
                        thumb: a.kind == 'image' && a.data != null
                            ? ClipRRect(
                                borderRadius: BorderRadius.circular(4),
                                child: Image.memory(
                                  a.data!,
                                  width: 28,
                                  height: 28,
                                  fit: BoxFit.cover,
                                  gaplessPlayback: true,
                                  errorBuilder: (_, _, _) =>
                                      AwrIcon(AwrIcons.image, size: 14, color: t.muted),
                                ),
                              )
                            : null,
                        removeLabel: l.t('remove', {'name': a.name}),
                        onRemove: () => _remove(a),
                      ),
                  ],
                ),
              ),
            ),
          if (contextRows.isNotEmpty)
            PageContextChip(key: _contextChip, pageContext: widget.pageContext!, rows: contextRows),
          if (rec != null && recordingOn)
            _RecordingBar(
              recorder: rec,
              onCancel: rec.cancel,
              onDone: rec.state == 'recording' ? () => unawaited(_finishRecording()) : null,
            ),
        ];

        // The box's own height, else what the chat leaves it: the field takes the lines that
        // fit, and Send or Stop stays.
        final height = box.maxHeight.isFinite ? box.maxHeight : room?.composer ?? double.infinity;
        final inputStyle = t.text(size: coarse ? 16 : null);
        var lines = 8;
        final measure = TextPainter(
          text: TextSpan(text: 'M', style: inputStyle),
          textDirection: TextDirection.ltr,
          textScaler: MediaQuery.textScalerOf(context),
        )..layout();
        final line = measure.preferredLineHeight;
        measure.dispose();
        final boxTop = low ? 4.0 : t.gap(8);
        final boxBottom = low ? 4.0 : t.gap(6);
        if (height.isFinite) {
          // The box, its border, the field's own padding, the toolbar where it goes under the
          // field, and a row of what stands above.
          final beside = low && box.maxWidth >= 520;
          final chrome =
              boxTop +
              boxBottom +
              10 +
              (beside ? 0 : (coarse ? 44 : 32) + t.gap(6)) +
              (extras.isEmpty ? 0 : 32 + t.gap(6));
          lines = ((height - chrome) / line).floor().clamp(1, 8);
        }
        // The mode's face, or paused its line under the box's own text: one height in every state.
        final tiny = room?.tiny ?? false;
        final faced = turnsOn && (faceOn || paused);
        final faceHeight = faced ? _faceHeight(context, t, low: low, tiny: tiny) : 0.0;
        // (The paused field's own lines.)
        final pausedHeight = math.max(low ? 40.0 : 72.0, line + 8);
        final input = inputOf(
          lines: faced && !faceOn
              ? ((pausedHeight - 8) / line).floor().clamp(1, 8)
              : (faced ? 1 : lines),
          minHeight: faced ? line + 8 : (low ? line + 8 : (coarse ? 16 : t.fontSize) * 2.6 + 8),
          // The hint does not push away a low chat's row, or what waits above the field.
          oneLineHint: low || faced || extras.isNotEmpty,
        );
        final area = !faced
            ? input
            : SizedBox(
                key: const ValueKey('turns-box'),
                height: faceHeight,
                child: Stack(
                  children: [
                    Positioned(
                      key: const ValueKey('turns-field'),
                      left: 0,
                      right: 0,
                      top: 0,
                      height: faceOn ? faceHeight : pausedHeight,
                      // Unseen under the face, it still takes the keyboard a tap asks for.
                      child: IgnorePointer(
                        ignoring: faceOn,
                        child: Opacity(opacity: faceOn ? 0 : 1, child: input),
                      ),
                    ),
                    if (faceOn)
                      Positioned.fill(
                        child: Semantics(
                          container: true,
                          explicitChildNodes: true,
                          label: l.t('message'),
                          onTap: _tapFace,
                          child: GestureDetector(
                            key: const ValueKey('turns-face'),
                            behavior: HitTestBehavior.opaque,
                            excludeFromSemantics: true,
                            onTap: _tapFace,
                            child: turns!.face,
                          ),
                        ),
                      )
                    else if (turns!.face case final line?)
                      Positioned(left: 0, right: 0, bottom: 0, child: line),
                  ],
                ),
              );

        final field = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(child: area),
                if (stt != null) ...[
                  const SizedBox(width: 4),
                  _MicButton(
                    on: micOn,
                    busy: micBusy,
                    enabled: widget.enabled && !micBusy && !recordingOn,
                    onPressed: () {
                      _sttDismissed = null;
                      if (!stt.listening) _sttChat = _chat;
                      stt.toggle();
                    },
                  ),
                ],
              ],
            ),
            if (max != null && widget.showInputCounter && inputCounterShown(count, max))
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6),
                child: Semantics(
                  liveRegion: count >= max,
                  label: count >= max ? l.n('inputLimitFull', max) : null,
                  child: Text(
                    l.t('inputCount', {'n': count, 'max': max}),
                    key: const ValueKey('input-counter'),
                    textAlign: TextAlign.end,
                    style: t
                        .text(size: 11, color: count >= max ? t.warn : t.muted)
                        .copyWith(
                          height: 14 / 11,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                  ),
                ),
              ),
            // Words heard but not final yet; then, stopped, the last words on their way.
            if (stt != null && stt.listening && !micBusy && stt.interim.isNotEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6),
                child: Text(
                  stt.interim,
                  key: const ValueKey('dictation-interim'),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: t.text(size: 12, color: t.muted).copyWith(fontStyle: FontStyle.italic),
                ),
              ),
            if (micBusy)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6),
                child: Semantics(
                  liveRegion: true,
                  child: Text(
                    l.t('transcribing'),
                    key: const ValueKey('dictation-finishing'),
                    style: t.text(size: 12, color: t.muted).copyWith(fontStyle: FontStyle.italic),
                  ),
                ),
              ),
          ],
        );

        // `.awr-composer2`: the bubble's corner, a 1 px border that takes the accent while the
        // box has the focus, 8 / 8 / 6 px inside, its parts 6 px apart.
        final composer = ChatMenuAnchor(
          controller: _commandMenu,
          align: ChatMenuAlign.stretch,
          takeFocus: false,
          menuKey: const ValueKey('command-palette'),
          semanticLabel: l.t('commands'),
          onDismiss: () => setState(() {
            _paletteOpen = false;
            _paletteDismissed = true;
          }),
          menu: (menuContext, close) => [
            for (final c in _palette)
              ChatMenuItem(
                key: ValueKey('command-${c.name}'),
                label: '/${c.name}',
                mono: true,
                description: c.description,
                group: c.group,
                active: _palette.indexOf(c) == _active,
                checked: _palette.indexOf(c) == _active,
                onPressed: () => _pick(c),
              ),
          ],
          builder: (context, open, toggle) => ListenableBuilder(
            listenable: _focus,
            builder: (context, _) => CustomPaint(
              // `.awr-composer2.is-dragging`: the border dashed, in the accent.
              foregroundPainter: _dragging
                  ? ChatDashedBorder(color: t.accent, radius: t.radiusBubble)
                  : null,
              child: Container(
                key: const ValueKey('composer-box'),
                padding: EdgeInsets.fromLTRB(t.gap(8), boxTop, t.gap(8), boxBottom),
                // (The mode: a 2 px line in the colour of whose turn it is, no shadow.)
                decoration: BoxDecoration(
                  color: t.composerBg,
                  borderRadius: BorderRadius.circular(t.radiusBubble),
                  border: Border.all(
                    width: turnsOn ? 2 : 1,
                    color: _dragging
                        ? Colors.transparent
                        : turnsOn
                        ? switch (turns!.tone) {
                            ChatTurnsTone.person => t.turn,
                            ChatTurnsTone.answer => t.turnAnswer,
                            ChatTurnsTone.working => t.muted.withValues(alpha: t.muted.a * 0.55),
                          }
                        : _focus.hasFocus
                        ? Color.lerp(t.border, t.accent, 0.55)!
                        : t.border,
                  ),
                  boxShadow: !turnsOn
                      ? t.shadow
                      : [
                          if (_focus.hasFocus && !faceOn)
                            BoxShadow(color: t.focus, spreadRadius: 1),
                        ],
                ),
                // A host that gives the box no bound of its own: the chat's.
                constraints: BoxConstraints(maxHeight: height),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (extras.isNotEmpty) ...[
                      Flexible(
                        key: const ValueKey('composer-extras'),
                        child: SingleChildScrollView(
                          reverse: true,
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              for (var i = 0; i < extras.length; i++) ...[
                                if (i > 0) SizedBox(height: t.gap(6)),
                                extras[i],
                              ],
                            ],
                          ),
                        ),
                      ),
                      SizedBox(key: const ValueKey('composer-extras-gap'), height: t.gap(6)),
                    ],
                    ComposerDeck(
                      key: const ValueKey('composer-deck'),
                      inRow: low,
                      wordless: coarse ? 44 : 42,
                      space: t.gap(6),
                      duration: motion.move,
                      curve: motion.curve,
                      children: [
                        DeckPart(
                          key: const ValueKey('deck-field'),
                          role: DeckRole.field,
                          child: field,
                        ),
                        ...tools,
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
        // `.awr-dropnote`: over the whole drop zone while files are dragged over it.
        return OverlayPortal(
          controller: _dropNote,
          overlayChildBuilder: (overlayContext) {
            final zone = _zoneBox;
            final overlay = Overlay.maybeOf(overlayContext)?.context.findRenderObject();
            if (zone == null || overlay is! RenderBox) return const SizedBox.shrink();
            final at = overlay.globalToLocal(zone.localToGlobal(Offset.zero));
            return Positioned(
              left: at.dx,
              top: at.dy,
              width: zone.size.width,
              height: zone.size.height,
              child: _DropNote(text: l.t('dropHint')),
            );
          },
          // A node between the two portals: each names one as the parent its overlay is read
          // under, and a node keeps one name - merged, the command list would be in no tree a
          // screen reader walks.
          child: Semantics(container: true, explicitChildNodes: true, child: composer),
        );
      },
    );
  }
}

/// The drop hint over the drop zone (`.awr-dropnote`): a 2 px dashed accent frame on a wash of
/// the accent, the hint in its middle; it takes no pointer.
class _DropNote extends StatelessWidget {
  const _DropNote({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return IgnorePointer(
      child: ExcludeSemantics(
        child: CustomPaint(
          key: const ValueKey('composer-drop-note'),
          foregroundPainter: ChatDashedBorder(color: t.accent, radius: t.radius, width: 2),
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: t.accent.withValues(alpha: 0.10),
              borderRadius: BorderRadius.circular(t.radius),
            ),
            child: Center(
              child: Padding(
                padding: const EdgeInsets.all(8),
                child: Text(
                  text,
                  textAlign: TextAlign.center,
                  style: t
                      .text(size: 16, color: t.accent)
                      .copyWith(fontWeight: FontWeight.w600, decoration: TextDecoration.none),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The round button at the bar's end (`.awr-sendbtn`): Send in the accent, Stop in the text's
/// colour; 32 px (38 px under a finger).
class _SendButton extends StatelessWidget {
  const _SendButton({
    super.key,
    required this.icon,
    required this.label,
    required this.onPressed,
    this.stop = false,
    this.focusNode,
  });
  final Widget icon;
  final String label;
  final VoidCallback? onPressed;
  final bool stop;
  final FocusNode? focusNode;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final size = ChatPointerScope.coarseOf(context) ? 38.0 : 32.0;
    final fg = stop ? t.bg : t.accentFg;
    return ChatPressable(
      onPressed: onPressed,
      focusNode: focusNode,
      tooltip: label,
      semanticLabel: label,
      excludeSemantics: true,
      builder: (context, state) => Opacity(
        opacity: onPressed == null ? 0.4 : 1,
        child: Container(
          width: size,
          height: size,
          alignment: Alignment.center,
          foregroundDecoration: state.focused
              ? BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(color: t.focus, width: 2),
                )
              : const BoxDecoration(),
          decoration: BoxDecoration(shape: BoxShape.circle, color: stop ? t.fg : t.accentFill),
          child: IconTheme.merge(
            data: IconThemeData(color: fg),
            child: icon,
          ),
        ),
      ),
    );
  }
}

/// The voice mode's button (`.awr-turnsbtn`): the waveform; on - a filled circle with a ring,
/// paused - a dashed one.
class _TurnsButton extends StatelessWidget {
  const _TurnsButton({
    super.key,
    required this.label,
    required this.on,
    required this.paused,
    required this.onPressed,
  });
  final String label;
  final bool on;
  final bool paused;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    if (!on) {
      return ChatIconButton(
        icon: AwrIcons.wave,
        iconSize: 18,
        tooltip: label,
        toggled: false,
        onPressed: onPressed,
      );
    }
    final size = ChatPointerScope.coarseOf(context) ? 38.0 : 30.0;
    return ChatPressable(
      onPressed: onPressed,
      tooltip: label,
      semanticLabel: label,
      toggled: true,
      excludeSemantics: true,
      builder: (context, state) {
        final circle = Container(
          width: size,
          height: size,
          alignment: Alignment.center,
          margin: const EdgeInsets.symmetric(horizontal: 4),
          foregroundDecoration: state.focused
              ? BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(color: t.focus, width: 2),
                )
              : const BoxDecoration(),
          decoration: paused
              ? const BoxDecoration()
              : BoxDecoration(
                  shape: BoxShape.circle,
                  color: t.turn,
                  boxShadow: [
                    BoxShadow(color: t.turn, spreadRadius: 4),
                    BoxShadow(color: t.bg, spreadRadius: 2),
                  ],
                ),
          child: AwrIcon(AwrIcons.wave, size: 18, color: paused ? t.fg : t.bg),
        );
        return paused
            ? CustomPaint(foregroundPainter: _DashedCircle(t.turn, inset: 4), child: circle)
            : circle;
      },
    );
  }
}

/// A dashed ring inside the margins of the paused button.
class _DashedCircle extends CustomPainter {
  const _DashedCircle(this.color, {required this.inset});
  final Color color;

  /// The margin on each side of the circle.
  final double inset;

  @override
  void paint(Canvas canvas, Size size) {
    final box = Offset(inset, 0) & Size(size.width - 2 * inset, size.height);
    final ring = Path()..addOval(box.deflate(1));
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2;
    for (final metric in ring.computeMetrics()) {
      for (var at = 0.0; at < metric.length; at += 7) {
        canvas.drawPath(metric.extractPath(at, math.min(at + 4, metric.length)), paint);
      }
    }
  }

  @override
  bool shouldRepaint(_DashedCircle old) => old.color != color || old.inset != inset;
}

/// The run's clock (`.awr-tchip` with the clock): how long the run has gone, then how long the
/// last one took. On a narrow bar only while a run goes. Its own widget: the clock - not the
/// composer - is what is drawn every second.
class _RunTimer extends StatefulWidget {
  const _RunTimer({
    required this.running,
    required this.compact,
    this.chat,
    this.startedAt,
    this.lastMs,
  });
  final bool running;
  final bool compact;

  /// The chat the time is of, where one composer serves several: then it is that chat's run's,
  /// from [startedAt], or [lastMs] once it is over.
  final String? chat;
  final int? startedAt;
  final int? lastMs;

  @override
  State<_RunTimer> createState() => _RunTimerState();
}

class _RunTimerState extends State<_RunTimer> {
  final _watch = Stopwatch();
  Timer? _tick;
  Duration? _last;

  @override
  void initState() {
    super.initState();
    if (widget.running) _start();
  }

  void _start() {
    _watch
      ..reset()
      ..start();
    _tick?.cancel();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void didUpdateWidget(_RunTimer oldWidget) {
    super.didUpdateWidget(oldWidget);
    // Another chat's run, or the next one begun between two frames: counted from here until it
    // says when it began.
    final another = widget.chat != oldWidget.chat || widget.startedAt != oldWidget.startedAt;
    if (widget.running == oldWidget.running && !(widget.running && another)) return;
    if (widget.running) {
      _start();
    } else {
      _watch.stop();
      _last = _watch.elapsed;
      _tick?.cancel();
      _tick = null;
    }
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = AgentLabels.of(context);
    final Duration? elapsed;
    if (widget.chat == null) {
      elapsed = widget.running ? _watch.elapsed : _last;
    } else if (widget.running) {
      final from = widget.startedAt;
      elapsed = from == null
          ? _watch.elapsed
          : Duration(milliseconds: math.max(0, DateTime.now().millisecondsSinceEpoch - from));
    } else {
      final last = widget.lastMs;
      elapsed = last == null ? null : Duration(milliseconds: last);
    }
    if (elapsed == null || (!widget.running && widget.compact)) return const SizedBox.shrink();
    final text = formatElapsed(elapsed.inMilliseconds);
    final title = l.t(widget.running ? 'timerRunning' : 'timerLast');
    return ToolbarChip(
      key: const ValueKey('composer-timer'),
      tooltip: title,
      semanticLabel: '$title: $text',
      compact: widget.compact,
      children: [
        AwrIcon(AwrIcons.clock, size: 14),
        Text(text, style: const TextStyle(fontFeatures: [FontFeature.tabularFigures()])),
      ],
    );
  }
}

/// The mic (`.awr-mic`). Not a toggle: its name says what it is doing and what a tap does -
/// Dictate / Listening, tap to finish / Transcribing. Idle it is an icon button like the others;
/// listening, a solid danger disc with the stop square and a ring around it; finishing, a quiet
/// disc with a spinner.
class _MicButton extends StatelessWidget {
  const _MicButton({
    required this.on,
    required this.busy,
    required this.enabled,
    required this.onPressed,
  });
  final bool on;
  final bool busy;
  final bool enabled;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final size = ChatPointerScope.coarseOf(context) ? 38.0 : 30.0;
    final title = on ? l.t('stopDictation') : (busy ? l.t('transcribing') : l.t('dictateTitle'));
    return Stack(
      clipBehavior: Clip.none,
      alignment: Alignment.center,
      children: [
        ChatPressable(
          key: const ValueKey('composer-mic'),
          onPressed: enabled ? onPressed : null,
          tooltip: title,
          semanticLabel: busy ? l.t('transcribing') : (on ? l.t('micListening') : l.t('dictate')),
          excludeSemantics: true,
          builder: (context, state) {
            final lit = !on && !busy && state.hovered && enabled;
            return Opacity(
              opacity: enabled || busy ? 1 : 0.45,
              child: Container(
                width: size,
                height: size,
                alignment: Alignment.center,
                foregroundDecoration: on
                    ? const BoxDecoration()
                    : busy
                    ? BoxDecoration(
                        shape: BoxShape.circle,
                        border: Border.all(color: t.border, width: 2),
                      )
                    : chatFocusRing(t, state.focused, t.radiusControl),
                decoration: on
                    ? BoxDecoration(shape: BoxShape.circle, color: t.danger)
                    : busy
                    ? BoxDecoration(shape: BoxShape.circle, color: t.subtle)
                    : BoxDecoration(
                        color: lit ? t.subtle : null,
                        borderRadius: BorderRadius.circular(t.radiusControl),
                      ),
                child: busy
                    ? AwrSpinner(size: 18, color: t.fg)
                    : on
                    ? AwrIcon(AwrIcons.stop, size: 16, color: t.dangerFg)
                    : AwrIcon(AwrIcons.mic, size: 18, color: lit ? t.fg : t.icon),
              ),
            );
          },
        ),
        // The still ring of the listening mic (the web's pulses; still with reduced motion).
        if (on)
          Positioned(
            left: -4,
            top: -4,
            right: -4,
            bottom: -4,
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(color: t.danger.withValues(alpha: 0.5), width: 2),
                ),
              ),
            ),
          ),
        // The screen reader hears the button's name; the clock is for the eye. Out of the
        // layout (`.awr-mic__time`): left of the button, over the input's end.
        if (on)
          Positioned(
            right: size + 4,
            child: const IgnorePointer(child: _DictationClock()),
          ),
      ],
    );
  }
}

/// The recording under way (`.awr-recording`): a pulsing dot, "Recording 0:07", Cancel and Done
/// (Attach the recording) - a flex row, 8 px apart, 4 / 6 px inside, a 10 px corner, the danger
/// colour at 10 %, 13 px tabular figures.
class _RecordingBar extends StatefulWidget {
  const _RecordingBar({required this.recorder, required this.onCancel, required this.onDone});
  final AudioRecorderController recorder;
  final VoidCallback onCancel;
  final VoidCallback? onDone;

  @override
  State<_RecordingBar> createState() => _RecordingBarState();
}

class _RecordingBarState extends State<_RecordingBar> {
  // Counted in the timer's own half-seconds (a widget test's clock moves them too), as the
  // dictation's clock.
  var _halves = 0;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(milliseconds: 500), (_) => setState(() => _halves += 1));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final recording = widget.recorder.state == 'recording';
    return Semantics(
      liveRegion: true,
      container: true,
      child: Container(
        key: const ValueKey('recording-bar'),
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
        decoration: BoxDecoration(
          color: t.danger.withValues(alpha: 0.10),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          children: [
            // `.awr-recording__dot`: 10 px, the danger colour (the web's pulse; still here).
            Container(
              width: 10,
              height: 10,
              decoration: BoxDecoration(color: t.danger, shape: BoxShape.circle),
            ),
            const SizedBox(width: 8),
            // `.awr-recording__time`: takes the room, cut with an ellipsis.
            Expanded(
              child: Text(
                l.t('recording', {'elapsed': formatClock(recording ? _halves * 500 : 0)}),
                key: const ValueKey('recording-time'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: t
                    .text(size: 13)
                    .copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
              ),
            ),
            const SizedBox(width: 8),
            ChatIconButton(
              key: const ValueKey('recording-cancel'),
              icon: AwrIcons.x,
              iconSize: 16,
              tooltip: l.t('recordingCancel'),
              onPressed: widget.onCancel,
            ),
            const SizedBox(width: 8),
            // `.awr-recording__done:not(:disabled)`: the accent.
            ChatIconButton(
              key: const ValueKey('recording-done'),
              icon: AwrIcons.check,
              iconSize: 16,
              tooltip: l.t('recordingDone'),
              color: widget.onDone != null ? t.accent : null,
              onPressed: widget.onDone,
            ),
          ],
        ),
      ),
    );
  }
}

/// How long the mic has listened, beside it: mounted only while it listens, so the clock - not
/// the composer - is what is drawn twice a second, and its timer is gone the moment the mic stops.
class _DictationClock extends StatefulWidget {
  const _DictationClock();

  @override
  State<_DictationClock> createState() => _DictationClockState();
}

class _DictationClockState extends State<_DictationClock> {
  // Counted in the timer's own half-seconds (a widget test's clock moves them too).
  var _halves = 0;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(milliseconds: 500), (_) => setState(() => _halves += 1));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return ExcludeSemantics(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
        decoration: BoxDecoration(color: t.bg, borderRadius: BorderRadius.circular(999)),
        child: Text(
          formatClock(_halves * 500),
          key: const ValueKey('dictation-clock'),
          style: t
              .text(size: 13, color: t.danger, weight: FontWeight.w600)
              .copyWith(height: 1.4, fontFeatures: const [FontFeature.tabularFigures()]),
        ),
      ),
    );
  }
}

/// The long-text rule at the box's edge: an edit that would take the box over [max] is not
/// applied; one character typed into a full box stops there, any longer text goes to [onAttach]
/// whole (or [onRefuse] without attachments) - never cut (`longTextRoute`, `overflowOf`).
class _LongTextFormatter extends TextInputFormatter {
  _LongTextFormatter({
    required this.max,
    required this.attachments,
    required this.onAttach,
    required this.onRefuse,
  });
  final int max;
  final bool attachments;
  final void Function(String text) onAttach;
  final VoidCallback onRefuse;

  @override
  TextEditingValue formatEditUpdate(TextEditingValue oldValue, TextEditingValue newValue) {
    final next = newValue.text.replaceAll(RegExp(r'\r\n?'), '\n');
    final inserted = overflowOf(oldValue.text, next, max);
    if (inserted == null) return newValue;
    final sel = oldValue.selection;
    final start = sel.isValid ? sel.start : oldValue.text.length;
    final end = sel.isValid ? sel.end : oldValue.text.length;
    switch (longTextRoute(
      current: oldValue.text,
      start: start,
      end: end,
      inserted: inserted,
      max: max,
      attachments: attachments,
      fromBox: true,
    )) {
      case 'insert':
        return newValue;
      case 'attach':
        onAttach(inserted);
        return oldValue;
      case 'refuse':
        onRefuse();
        return oldValue;
      default: // 'stop'
        return oldValue;
    }
  }
}
