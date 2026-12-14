// The message box (`AgentComposer`, the React composer's port): what the person types goes to
// the agent - a new message, or, while it works, to the run itself (steering). Send / Stop, the
// queue of what waits for the agent's next step, what was not delivered (Send now / Discard), the
// "/" commands (the built-ins, the agent's skills, the host's - with the text they need, a hint and
// examples), the model and thinking chips, attachments (the platform's picker, pictures downscaled,
// text inlined, the bounds of one message), the long-text rule (a paste over the box's limit is
// attached whole, never cut) and a send before the agent is ready (it waits, or says why not).
// The decisions are the pure `composer_logic.dart`, held to the TypeScript. The mic (dictation)
// is `voice/recognizer.dart`: shown only where there is a recognizer - the browser's on Flutter
// web, the host's elsewhere -, and the microphone is asked for on its tap, never before.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart' show RunFile;
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../composer/composer_logic.dart';
import '../composer/image_resize.dart';
import '../composer/pick_files.dart';
import '../controller/controller.dart';
import '../l10n/labels.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import '../voice/recognizer.dart';
import 'model_menu.dart';
import 'parts.dart';
import 'subagents.dart';

export '../composer/composer_logic.dart'
    show ComposerAttachment, SlashCommand, AttachmentBounds, withAttachments, attachmentLabel;
export '../composer/pick_files.dart' show PickedFile, pickComposerFiles, mediaTypeFromName;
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

/// A file turned into text by the host (a PDF converted to Markdown, say).
class ConvertedFile {
  const ConvertedFile({required this.text, this.name, this.note});
  final String text;

  /// The text attachment's name (default: the file's name + ".md").
  final String? name;

  /// Its note (default: `convertedFrom`).
  final String? note;
}

/// How the composer takes attachments (`attachments` of the React composer); these are defaults.
class ComposerAttachmentOptions {
  const ComposerAttachmentOptions({
    this.bounds = const AttachmentBounds(),
    this.imageMaxDimension = 1568,
    this.imageMaxPixels = 1150000,
    this.pick,
  });
  final AttachmentBounds bounds;

  /// Downscale pictures to this longest edge before sending (null: as they are).
  final int? imageMaxDimension;
  final int imageMaxPixels;

  /// The picker (default: the platform's, `pickComposerFiles`).
  final Future<List<PickedFile>> Function()? pick;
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
List<SlashCommand> agentCommands(
  AgentController c,
  AgentLabels l, {
  ComposerThinkingChip? thinking,
  bool builtins = true,
  bool skills = true,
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
      SlashCommand(
        name: 'new',
        description: l.t('cmd.new'),
        group: cmd,
        run: (_) async => c.reset(),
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
          run: (args) async {
            final level = args.trim().toLowerCase();
            if (levels.contains(level)) thinking.onChange(level);
          },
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

/// The message box.
class AgentComposer extends StatefulWidget {
  const AgentComposer({
    super.key,
    required this.running,
    required this.onSend,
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
    this.commands = const [],
    this.showCommands = true,
    this.model,
    this.thinking,
    this.longText,
    this.showInputCounter = true,
    this.toolbar,
    this.showQueued = true,
    this.showAgents = true,
    this.subagents = const [],
    this.onStopSubagent,
    this.graph,
    this.onOpenGraph,
    this.textOnly = false,
    this.showMic = true,
    this.speech,
    this.placeholder,
    this.draft,
  });

  final bool running;

  /// A new message: the typed text and every attachment shown (the host's and the composer's).
  /// What it answers (also later, a Future) is said as a notice when it is words: the message did
  /// not go (its attachments could not be saved, say) - the box and the attachments are kept.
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

  /// Turn a file into text (a PDF the model cannot read, say); null to skip.
  final Future<ConvertedFile?> Function(PickedFile file)? convertFile;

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
  final String? placeholder;

  /// Text to append to the box once per id (an MCP App's message the person accepted): never
  /// sent for them.
  final ({String id, String text})? draft;

  @override
  State<AgentComposer> createState() => _AgentComposerState();
}

class _AgentComposerState extends State<AgentComposer> {
  final _text = TextEditingController();
  final _focus = FocusNode();
  final List<ComposerAttachment> _own = [];
  final List<_Notice> _notices = [];
  bool _paletteOpen = false;
  bool _paletteDismissed = false;
  int _active = 0;
  bool _waiting = false;
  bool _adding = false;
  SpeechToTextController? _stt;
  String? _sttDismissed;

  @override
  void initState() {
    super.initState();
    _openSpeech();
    _takeDraft(null);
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
  void _heard(String heard) {
    if (!mounted || heard.isEmpty) return;
    final now = _text.text;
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
        _setText(now.trim().isEmpty ? heard : '${now.trimRight()} $heard');
      case 'attach':
        _attachLong(heard, 'dictation');
      default:
        _say(_Notice(AgentLabels.of(context).n('longTextRefused', max ?? 0), tone: 'warn'));
    }
  }

  @override
  void didUpdateWidget(AgentComposer old) {
    super.didUpdateWidget(old);
    final wanted = old.showMic && !old.textOnly;
    if (wanted != _wantsMic || old.speech?.createRecognizer != widget.speech?.createRecognizer) {
      _closeSpeech();
      _openSpeech();
    } else {
      _stt?.lang = widget.speech?.lang;
    }
    _takeDraft(old.draft?.id);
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
    if (d == null || d.id == before) return;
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
    _closeSpeech();
    _text.dispose();
    _focus.dispose();
    super.dispose();
  }

  List<ComposerAttachment> get _all => [...widget.attachments, ..._own];

  bool get _canAttach =>
      !widget.textOnly && (widget.onAttach != null || widget.attachmentOptions != null);

  bool get _hasContent => _text.text.trim().isNotEmpty || _all.isNotEmpty;

  void _say(_Notice n) {
    if (!mounted) return;
    setState(() {
      _notices.removeWhere((x) => x.text == n.text);
      _notices.add(n);
      if (_notices.length > 4) _notices.removeAt(0);
    });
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
        if (widget.onSteer!(raw)) _setText('');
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
      );
      switch (intent) {
        case 'needs-text':
          _needsText(c!);
          return;
        case 'run':
          _setText('');
          unawaited(c!.run?.call(s.args));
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
    // The message goes: the mic stops listening (its last words stay in the box).
    if (_stt?.listening ?? false) _stt!.stop();
    final attachments = _all;
    final sent = widget.onSend(text, attachments);
    if (sent is Future<String?>) {
      unawaited(
        sent.then((refused) {
          if (!mounted) return;
          if (refused != null) {
            _say(_Notice(refused, tone: 'error'));
          } else {
            _clearSent();
          }
        }),
      );
      return;
    }
    if (sent != null) {
      _say(_Notice(sent, tone: 'error'));
      return;
    }
    _clearSent();
  }

  void _clearSent() {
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
    List<PickedFile> files;
    try {
      files = await (opts.pick ?? pickComposerFiles)();
    } catch (_) {
      return; // the picker could not open: nothing picked
    }
    await addFiles(files);
  }

  String _mb(int bytes) {
    final mb = bytes / (1024 * 1024);
    return mb == mb.roundToDouble() ? '${mb.round()}' : mb.toStringAsFixed(1);
  }

  /// Add picked files (the picker, a drop, a paste): each judged by the model's inputs, the
  /// bounds of a file and of one message; what does not go is said, never dropped in silence.
  Future<void> addFiles(List<PickedFile> files) async {
    final opts = widget.attachmentOptions ?? const ComposerAttachmentOptions();
    final bounds = opts.bounds;
    final l = AgentLabels.of(context);
    if (widget.running) {
      _say(_Notice(l.t('noAttachmentsWhileBusy'), tone: 'warn'));
      return;
    }
    setState(() => _adding = true);
    final tooMany = <String>[];
    final tooBig = <String>[];
    try {
      for (final f in files) {
        final kind = attachmentKindOf(f.mediaType, f.name);
        final caps = widget.capabilities;
        final converts =
            widget.convertFile != null &&
            ((kind == 'pdf' && caps?.pdf == false) || (kind == 'file' && caps?.files == false));
        final refusal = attachmentRefusal(kind, caps, widget.convertFile != null);
        if (refusal != null) {
          _say(_Notice(refusal, tone: 'warn'));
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
          bytes: f.bytes.length,
          pixels: size == null ? null : size.width * size.height,
          stage: 'original',
          transform: transform,
          bounds: bounds,
        );
        if (original != null) {
          _say(
            _Notice(
              original.bound == 'pixels'
                  ? l.t('tooManyPixels', {'name': f.name, 'mp': original.limit ~/ 1000000})
                  : l.t('tooLarge', {'name': f.name, 'mb': _mb(original.limit)}),
              tone: 'warn',
            ),
          );
          continue;
        }
        ComposerAttachment? item;
        if (transform == 'convert') {
          final converted = await widget.convertFile!(f);
          if (converted == null) {
            final r = attachmentRefusal(kind, caps);
            if (r != null) _say(_Notice(r, tone: 'warn'));
            continue;
          }
          item = ComposerAttachment(
            name: converted.name ?? '${f.name}.md',
            mediaType: 'text/markdown',
            kind: 'text',
            text: converted.text,
            note: converted.note ?? l.t('convertedFrom', {'name': f.name}),
            converted: true,
          );
        } else if (kind == 'text') {
          String text;
          try {
            text = utf8.decode(f.bytes);
          } on FormatException {
            _say(_Notice(l.t('binaryText', {'name': f.name}), tone: 'warn'));
            continue;
          }
          if (text.contains('\u0000')) {
            _say(_Notice(l.t('binaryText', {'name': f.name}), tone: 'warn'));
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
          _say(_Notice(l.t('tooLarge', {'name': f.name, 'mb': _mb(sent.limit)}), tone: 'warn'));
          continue;
        }
        final over = messageOverLimit(
          [for (final a in _all) (kind: a.kind, bytes: a.size ?? 0)],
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
        setState(() => _own.add(item!));
      }
    } finally {
      if (mounted) setState(() => _adding = false);
    }
    if (tooMany.isNotEmpty) {
      _say(
        _Notice(
          l.t('tooManyImages', {'names': tooMany.join(', '), 'max': bounds.maxImages}),
          tone: 'warn',
        ),
      );
    }
    if (tooBig.isNotEmpty) {
      _say(
        _Notice(
          l.t('messageTooLarge', {'names': tooBig.join(', '), 'mb': _mb(bounds.maxTotalBytes)}),
          tone: 'warn',
        ),
      );
    }
  }

  /// A text over the box's limit, attached whole (`pasted-<date-time>.txt`), or refused in words
  /// when the composer takes no attachments.
  void _attachLong(String text, String kind) {
    final l = AgentLabels.of(context);
    final max = widget.longText?.maxInputChars ?? 0;
    if (!_canAttach || widget.onAttach != null && widget.attachmentOptions == null) {
      _say(_Notice(l.n('longTextRefused', max), tone: 'warn'));
      return;
    }
    final bounds = (widget.attachmentOptions ?? const ComposerAttachmentOptions()).bounds;
    final name = longTextName(DateTime.now(), kind, [for (final a in _all) a.name]);
    final bytes = Uint8List.fromList(utf8.encode(text));
    final over = messageOverLimit(
      [for (final a in _all) (kind: a.kind, bytes: a.size ?? 0)],
      (kind: 'text', bytes: bytes.length),
      bounds: bounds,
    );
    if (bytes.length > bounds.maxBytes || over != null) {
      _say(
        _Notice(
          l.t('messageTooLarge', {'names': name, 'mb': _mb(bounds.maxTotalBytes)}),
          tone: 'warn',
        ),
      );
      return;
    }
    setState(() {
      _own.add(
        ComposerAttachment(
          name: name,
          mediaType: 'text/plain',
          kind: 'text',
          text: text,
          size: bytes.length,
          note: l.n(kind == 'pasted' ? 'pastedText' : 'dictatedText', text.length),
        ),
      );
    });
    _say(_Notice(l.n(kind == 'pasted' ? 'pastedAsFile' : 'dictatedAsFile', text.length)));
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
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final running = widget.running;
    final own = _stt;
    // Drawn only where there is a recognizer.
    final stt = own != null && own.supported ? own : null;
    // Listening, and not finishing yet (`stop` keeps `listening` until the recognizer ends).
    final micOn = stt != null && stt.listening && !stt.finishing;
    final micBusy = stt != null && stt.finishing;
    final sttErrorId = stt?.error == null ? null : '${stt!.error}:${stt.errorMessage ?? ''}';
    final sttError = stt?.error == null ? null : micProblemText(stt!.error, stt.errorMessage, l);
    final hint = micBusy
        ? l.t('transcribing')
        : (stt != null && stt.listening)
        ? l.t('listening')
        : widget.placeholder ??
              (running
                  ? l.t('placeholderBusy')
                  : (widget.commands.isNotEmpty ? l.t('placeholder') : '${l.t('message')}…'));
    final palette = _palette;
    final compact = MediaQuery.sizeOf(context).width < 480;
    final max = widget.longText?.maxInputChars;
    final count = boxLength(_text.text);
    final canSend = _hasContent && (!running || widget.onSteer != null);
    final attachments = _all;
    final showSlash = widget.showCommands && widget.commands.isNotEmpty;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (widget.undelivered.isNotEmpty)
          Padding(
            padding: EdgeInsets.only(bottom: t.gap(6)),
            child: ChatCard(
              accent: t.warn,
              padding: EdgeInsets.all(t.gap(8)),
              child: Wrap(
                spacing: t.gap(8),
                runSpacing: t.gap(4),
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    l.n('undelivered', widget.undelivered.length),
                    style: t.text(size: t.fontSize * 0.88),
                  ),
                  if (widget.onSendUndelivered != null)
                    ChatButton(label: l.t('sendUndelivered'), onPressed: widget.onSendUndelivered),
                  if (widget.onDiscardUndelivered != null)
                    ChatButton(
                      label: l.t('discardUndelivered'),
                      onPressed: widget.onDiscardUndelivered,
                    ),
                ],
              ),
            ),
          ),
        if (widget.showQueued)
          for (final q in widget.queued)
            Padding(
              padding: EdgeInsets.only(bottom: t.gap(4)),
              child: Semantics(
                liveRegion: true,
                child: Text(
                  '${q.text} · ${l.t('queuedWaiting')}',
                  style: t.text(size: t.fontSize * 0.84, color: t.muted),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ),
        if (_waiting)
          Padding(
            padding: EdgeInsets.only(bottom: t.gap(6)),
            child: ChatCard(
              key: const ValueKey('send-when-ready'),
              padding: EdgeInsets.only(left: t.gap(12)),
              child: Semantics(
                liveRegion: true,
                child: Row(
                  children: [
                    Expanded(child: Text(l.t('sendWhenReady'), style: t.text())),
                    ChatButton(
                      label: l.t('cancelSendWhenReady'),
                      onPressed: () => setState(() => _waiting = false),
                    ),
                  ],
                ),
              ),
            ),
          ),
        for (final n in _notices)
          Padding(
            padding: EdgeInsets.only(bottom: t.gap(6)),
            child: ChatCard(
              key: ValueKey('notice-${n.text}'),
              accent: n.tone == 'error' ? t.danger : (n.tone == 'warn' ? t.warn : null),
              padding: EdgeInsets.only(left: t.gap(12)),
              child: Semantics(
                liveRegion: true,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(n.text, style: t.text(size: t.fontSize * 0.9)),
                        ),
                        ChatIconButton(
                          icon: Icons.close,
                          tooltip: l.t('dismiss'),
                          onPressed: () => setState(() => _notices.remove(n)),
                        ),
                      ],
                    ),
                    if (n.examples.isNotEmpty)
                      Padding(
                        padding: EdgeInsets.only(right: t.gap(8), bottom: t.gap(8)),
                        child: Wrap(
                          spacing: t.gap(6),
                          runSpacing: t.gap(6),
                          children: [
                            for (final e in n.examples)
                              ChatButton(
                                label: l.t('commandUseExample', {'title': commandExampleTitle(e)}),
                                onPressed: () => _takeExample(n.command!, e),
                              ),
                          ],
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
        if (sttError != null && sttErrorId != _sttDismissed)
          Padding(
            padding: EdgeInsets.only(bottom: t.gap(6)),
            child: ChatCard(
              key: const ValueKey('mic-problem'),
              accent: t.warn,
              padding: EdgeInsets.only(left: t.gap(12)),
              child: Semantics(
                liveRegion: true,
                child: Row(
                  children: [
                    Expanded(
                      child: Text(sttError, style: t.text(size: t.fontSize * 0.9)),
                    ),
                    ChatIconButton(
                      icon: Icons.close,
                      tooltip: l.t('dismiss'),
                      onPressed: () => setState(() => _sttDismissed = sttErrorId),
                    ),
                  ],
                ),
              ),
            ),
          ),
        if (palette.isNotEmpty)
          Padding(
            padding: EdgeInsets.only(bottom: t.gap(6)),
            child: ChatCard(
              key: const ValueKey('command-palette'),
              padding: EdgeInsets.symmetric(vertical: t.gap(4)),
              child: ConstrainedBox(
                // A short screen keeps room for the conversation.
                constraints: BoxConstraints(
                  maxHeight: (MediaQuery.sizeOf(context).height * 0.3).clamp(minTarget * 2, 260),
                ),
                child: Semantics(
                  label: l.t('commands'),
                  child: ListView(
                    shrinkWrap: true,
                    padding: EdgeInsets.zero,
                    children: [
                      for (final s in menuSections(palette, (c) => c.group)) ...[
                        if (s.section != null)
                          Padding(
                            padding: EdgeInsets.fromLTRB(t.gap(12), t.gap(6), t.gap(12), t.gap(2)),
                            child: Semantics(
                              header: true,
                              child: Text(
                                s.section!,
                                style: t.text(
                                  size: t.fontSize * 0.78,
                                  color: t.muted,
                                  weight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ),
                        for (final c in s.options)
                          _CommandRow(
                            command: c,
                            active: palette.indexOf(c) == _active,
                            onTap: () => _pick(c),
                          ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
        if (attachments.isNotEmpty)
          Padding(
            padding: EdgeInsets.only(bottom: t.gap(6)),
            child: Semantics(
              label: l.t('attachments'),
              child: Wrap(
                spacing: t.gap(6),
                runSpacing: t.gap(4),
                children: [
                  for (final a in attachments)
                    InputChip(
                      key: ValueKey('attachment-${a.id}'),
                      avatar: Icon(
                        a.kind == 'image'
                            ? Icons.image_outlined
                            : (a.kind == 'pdf'
                                  ? Icons.picture_as_pdf_outlined
                                  : Icons.description_outlined),
                        size: 16,
                        color: t.icon,
                      ),
                      label: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 220),
                        child: Text(
                          a.note != null ? '${a.name} · ${a.note}' : a.name,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      onDeleted: () => _remove(a),
                      deleteButtonTooltipMessage: l.t('remove', {'name': a.name}),
                      materialTapTargetSize: MaterialTapTargetSize.padded,
                    ),
                ],
              ),
            ),
          ),
        Container(
          decoration: BoxDecoration(
            color: t.composerBg,
            borderRadius: BorderRadius.circular(t.radius),
            border: Border.all(color: t.border),
          ),
          padding: EdgeInsets.symmetric(horizontal: t.gap(6), vertical: t.gap(4)),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Focus(
                onKeyEvent: _onKey,
                skipTraversal: true,
                canRequestFocus: false,
                child: TextField(
                  key: const ValueKey('composer-input'),
                  controller: _text,
                  focusNode: _focus,
                  minLines: 1,
                  maxLines: 6,
                  keyboardType: TextInputType.multiline,
                  textInputAction: TextInputAction.newline,
                  style: t.text(),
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
                  onChanged: (_) => setState(() {
                    _active = 0;
                    _paletteDismissed = false;
                    if (_text.text.isNotEmpty) _paletteOpen = false;
                  }),
                  decoration: InputDecoration(
                    hintText: hint,
                    hintStyle: t.text(color: t.muted),
                    border: InputBorder.none,
                    isDense: true,
                    // One line of text is still a 44 px target.
                    constraints: const BoxConstraints(minHeight: minTarget),
                    contentPadding: EdgeInsets.symmetric(horizontal: t.gap(6), vertical: t.gap(10)),
                  ),
                ),
              ),
              if (max != null && widget.showInputCounter && inputCounterShown(count, max))
                Padding(
                  padding: EdgeInsets.only(right: t.gap(6)),
                  child: Semantics(
                    liveRegion: count >= max,
                    label: count >= max ? l.n('inputLimitFull', max) : null,
                    child: Text(
                      l.t('inputCount', {'n': count, 'max': max}),
                      key: const ValueKey('input-counter'),
                      textAlign: TextAlign.end,
                      style: t.text(
                        size: t.fontSize * 0.78,
                        color: count >= max ? t.danger : t.muted,
                      ),
                    ),
                  ),
                ),
              // Words heard but not final yet; then, stopped, the last words on their way.
              if (stt != null && stt.listening && !micBusy && stt.interim.isNotEmpty)
                Padding(
                  padding: EdgeInsets.symmetric(horizontal: t.gap(6)),
                  child: Text(
                    stt.interim,
                    key: const ValueKey('dictation-interim'),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: t
                        .text(size: t.fontSize * 0.88, color: t.muted)
                        .copyWith(fontStyle: FontStyle.italic),
                  ),
                ),
              if (micBusy)
                Padding(
                  padding: EdgeInsets.symmetric(horizontal: t.gap(6)),
                  child: Semantics(
                    liveRegion: true,
                    child: Text(
                      l.t('transcribing'),
                      key: const ValueKey('dictation-finishing'),
                      style: t.text(size: t.fontSize * 0.88, color: t.muted),
                    ),
                  ),
                ),
              Row(
                children: [
                  if (_canAttach && !running)
                    _adding
                        ? SizedBox(
                            width: minTarget,
                            height: minTarget,
                            child: Center(
                              child: SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(strokeWidth: 2, color: t.accent),
                              ),
                            ),
                          )
                        : ChatIconButton(
                            icon: Icons.add,
                            tooltip: l.t('attach'),
                            onPressed: () => unawaited(_attachFromPicker()),
                          ),
                  if (showSlash)
                    ChatIconButton(
                      icon: Icons.keyboard_command_key,
                      tooltip: l.t('commandsTitle'),
                      color: _paletteOpen ? t.accent : null,
                      onPressed: () => setState(() {
                        _paletteOpen = !_paletteOpen;
                        _active = 0;
                      }),
                    ),
                  if (widget.showAgents)
                    AgentsChip(
                      subagents: widget.subagents,
                      onStop: widget.onStopSubagent,
                      graph: widget.graph,
                      onOpenGraph: widget.onOpenGraph,
                      // On a narrow bar (a phone) an idle chip is its icon alone, shown once the
                      // run has agents.
                      compact: compact,
                    ),
                  Expanded(
                    child: SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (widget.model != null)
                            ModelChipButton(chip: widget.model!, compact: compact),
                          if (widget.thinking != null)
                            ThinkingChipButton(chip: widget.thinking!, compact: compact),
                          ?widget.toolbar,
                        ],
                      ),
                    ),
                  ),
                  if (running && widget.onStop != null)
                    ChatIconButton(
                      icon: Icons.stop_circle_outlined,
                      tooltip: l.t('stop'),
                      color: t.danger,
                      onPressed: widget.onStop,
                    ),
                  if (stt != null)
                    _MicButton(
                      on: micOn,
                      busy: micBusy,
                      enabled: widget.enabled && !micBusy,
                      onPressed: () {
                        _sttDismissed = null;
                        stt.toggle();
                      },
                    ),
                  ChatIconButton(
                    icon: Icons.arrow_upward,
                    tooltip: running ? l.t('steer') : l.t('send'),
                    color: canSend ? t.accent : null,
                    onPressed: canSend ? _send : null,
                  ),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// The mic. Not a toggle: its name says what it is doing and what a tap does - Dictate /
/// Listening, tap to finish / Transcribing - and it has three states, which pressed / not pressed
/// cannot say. Listening, a tap stops it: the stop square, as on the recorder of a phone.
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
    final title = on ? l.t('stopDictation') : (busy ? l.t('transcribing') : l.t('dictateTitle'));
    return Stack(
      clipBehavior: Clip.none,
      alignment: Alignment.center,
      children: [
        Semantics(
          key: const ValueKey('composer-mic'),
          container: true,
          button: true,
          enabled: enabled,
          label: busy ? l.t('transcribing') : (on ? l.t('micListening') : l.t('dictate')),
          tooltip: title,
          onTap: enabled ? onPressed : null,
          excludeSemantics: true,
          child: Tooltip(
            message: title,
            child: IconButton(
              icon: busy
                  ? SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2, color: t.accent),
                    )
                  : Icon(on ? Icons.stop : Icons.mic_none),
              color: on ? t.danger : t.icon,
              disabledColor: t.muted.withValues(alpha: 0.5),
              constraints: const BoxConstraints(minWidth: minTarget, minHeight: minTarget),
              onPressed: enabled ? onPressed : null,
            ),
          ),
        ),
        // The screen reader hears the button's name; the clock is for the eye. Out of the
        // layout: starting dictation never narrows the bar.
        if (on) const Positioned(top: -6, child: IgnorePointer(child: _DictationClock())),
      ],
    );
  }
}

/// How long the mic has listened, above it: mounted only while it listens, so the clock - not the
/// composer - is what is drawn twice a second, and its timer is gone the moment the mic stops.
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
      child: Text(
        formatClock(_halves * 500),
        key: const ValueKey('dictation-clock'),
        style: t.text(size: t.fontSize * 0.68, color: t.danger),
      ),
    );
  }
}

class _CommandRow extends StatelessWidget {
  const _CommandRow({required this.command, required this.active, required this.onTap});
  final SlashCommand command;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Semantics(
      button: true,
      selected: active,
      child: InkWell(
        key: ValueKey('command-${command.name}'),
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: minTarget),
          color: active ? t.accent.withValues(alpha: 0.12) : null,
          padding: EdgeInsets.symmetric(horizontal: t.gap(12), vertical: t.gap(6)),
          child: Row(
            children: [
              Text('/${command.name}', style: t.text(weight: FontWeight.w600)),
              SizedBox(width: t.gap(10)),
              Expanded(
                child: Text(
                  command.description,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: t.text(size: t.fontSize * 0.86, color: t.muted),
                ),
              ),
            ],
          ),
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
