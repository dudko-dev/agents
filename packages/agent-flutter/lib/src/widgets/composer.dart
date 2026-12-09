// The message box (`AgentComposer`): what the person types goes to the agent - a new message,
// or, while it works, to the run itself (steering). Send / Stop, the queue of what waits for the
// agent's next step, what was not delivered (Send now / Discard), and attachments kept minimal:
// the host's own picker (`onAttach`) adds them, the box shows them as chips to remove.

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../l10n/labels.dart';
import '../state/json.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'parts.dart';
import 'subagents.dart';

/// A pending attachment as the composer shows it (`ChatAttachment`).
class ComposerAttachment {
  const ComposerAttachment({required this.name, required this.mediaType, this.size});
  final String name;
  final String mediaType;
  final int? size;
  Json toJson() => {'name': name, 'mediaType': mediaType, 'size': ?size};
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
    this.queued = const [],
    this.undelivered = const [],
    this.onSendUndelivered,
    this.onDiscardUndelivered,
    this.attachments = const [],
    this.onAttach,
    this.onRemoveAttachment,
    this.toolbar,
    this.showQueued = true,
    this.showAgents = true,
    this.subagents = const [],
    this.onStopSubagent,
    this.graph,
    this.onOpenGraph,
    this.textOnly = false,
    this.placeholder,
    this.draft,
  });

  final bool running;

  /// A new message (with the attachments shown).
  final void Function(String text, List<ComposerAttachment> attachments) onSend;

  /// Said while the agent works: false when it could not be delivered.
  final bool Function(String text)? onSteer;
  final VoidCallback? onStop;
  final bool enabled;
  final List<QueuedMessageView> queued;
  final List<String> undelivered;
  final VoidCallback? onSendUndelivered;
  final VoidCallback? onDiscardUndelivered;
  final List<ComposerAttachment> attachments;

  /// The host's picker: "+" is drawn only with it (and not [textOnly]).
  final VoidCallback? onAttach;
  final void Function(ComposerAttachment attachment)? onRemoveAttachment;

  /// Chips of the host's own (the model, the consent mode) beside the buttons.
  final Widget? toolbar;
  final bool showQueued;

  /// The agents chip (default true): the run's agents at work, a menu of them with a Stop for a
  /// running one (`showAgents`).
  final bool showAgents;
  final List<SubagentView> subagents;
  final void Function(String id)? onStopSubagent;

  /// The run's graph of agents: the agents chip opens it ([onOpenGraph]).
  final GraphView? graph;
  final VoidCallback? onOpenGraph;
  final bool textOnly;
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

  @override
  void initState() {
    super.initState();
    _takeDraft(null);
  }

  @override
  void didUpdateWidget(AgentComposer old) {
    super.didUpdateWidget(old);
    _takeDraft(old.draft?.id);
  }

  void _takeDraft(String? before) {
    final d = widget.draft;
    if (d == null || d.id == before) return;
    final now = _text.text;
    _text.text = now.trim().isEmpty ? d.text : '$now\n\n${d.text}';
  }

  @override
  void dispose() {
    _text.dispose();
    _focus.dispose();
    super.dispose();
  }

  bool get _canSend =>
      widget.enabled && (_text.text.trim().isNotEmpty || widget.attachments.isNotEmpty);

  void _send() {
    final text = _text.text;
    if (!_canSend) return;
    if (widget.running) {
      if (text.trim().isEmpty || widget.onSteer == null) return;
      if (widget.onSteer!(text.trim())) _text.clear();
    } else {
      widget.onSend(text, widget.attachments);
      _text.clear();
    }
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final running = widget.running;
    // The catalogs' `placeholder` names the "/" commands, which this composer does not have (yet):
    // its `message` is the box's name in every language.
    final hint = widget.placeholder ?? (running ? l.t('placeholderBusy') : '${l.t('message')}…');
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
        if (widget.attachments.isNotEmpty)
          Padding(
            padding: EdgeInsets.only(bottom: t.gap(6)),
            child: Wrap(
              spacing: t.gap(6),
              runSpacing: t.gap(4),
              children: [
                for (final a in widget.attachments)
                  InputChip(
                    label: Text(a.name, overflow: TextOverflow.ellipsis),
                    onDeleted: widget.onRemoveAttachment == null
                        ? null
                        : () => widget.onRemoveAttachment!(a),
                    deleteButtonTooltipMessage: l.t('remove', {'name': a.name}),
                    materialTapTargetSize: MaterialTapTargetSize.padded,
                  ),
              ],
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
              CallbackShortcuts(
                bindings: {
                  const SingleActivator(LogicalKeyboardKey.enter): _send,
                  const SingleActivator(LogicalKeyboardKey.numpadEnter): _send,
                },
                child: TextField(
                  controller: _text,
                  focusNode: _focus,
                  enabled: widget.enabled,
                  minLines: 1,
                  maxLines: 6,
                  keyboardType: TextInputType.multiline,
                  textInputAction: TextInputAction.newline,
                  style: t.text(),
                  cursorColor: t.accent,
                  onChanged: (_) => setState(() {}),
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
              Row(
                children: [
                  if (widget.onAttach != null && !widget.textOnly && !running)
                    ChatIconButton(
                      icon: Icons.add,
                      tooltip: l.t('attach'),
                      onPressed: widget.enabled ? widget.onAttach : null,
                    ),
                  if (widget.showAgents)
                    AgentsChip(
                      subagents: widget.subagents,
                      onStop: widget.onStopSubagent,
                      graph: widget.graph,
                      onOpenGraph: widget.onOpenGraph,
                      // On a narrow bar (a phone) an idle chip is its icon alone, shown once the
                      // run has agents.
                      compact: MediaQuery.sizeOf(context).width < 480,
                    ),
                  Expanded(
                    child: SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: widget.toolbar ?? const SizedBox.shrink(),
                    ),
                  ),
                  if (running && widget.onStop != null)
                    ChatIconButton(
                      icon: Icons.stop_circle_outlined,
                      tooltip: l.t('stop'),
                      color: t.danger,
                      onPressed: widget.onStop,
                    ),
                  ChatIconButton(
                    icon: Icons.arrow_upward,
                    tooltip: running ? l.t('steer') : l.t('send'),
                    color: _canSend ? t.accent : null,
                    onPressed: _canSend && (!running || widget.onSteer != null) ? _send : null,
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
