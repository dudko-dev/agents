// The transcript (`MessageList`): the person's messages, and each answer with ITS OWN activity -
// a summary ("2 steps · 3 tool calls"), open while the answer is produced; the steps and tool
// calls; the plan; the answer's thoughts; the answer as Markdown; a usage line with its duration.
// A stopped answer that wrote nothing shows `answerStopped`. While the view is at the end it
// follows the answer; once the person scrolls up, nothing that arrives moves what they read.

import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'graph.dart';
import 'markdown_view.dart';
import 'parts.dart';
import 'steps.dart';

/// Builds one message yourself; [fallback] is the default.
typedef MessageBuilder =
    Widget Function(BuildContext context, ChatMessageView message, Widget fallback);

/// What of an answer's activity is shown (`showActivity`, `showToolCalls`, ...).
class TranscriptOptions {
  const TranscriptOptions({
    this.showActivity = true,
    this.showToolCalls = true,
    this.showUsage = true,
    this.showThoughts = true,
    this.showPlan = true,
    this.activityOpen = false,
    this.showGraph = true,
    this.showLearned = true,
    this.showToolCards = true,
  });
  final bool showActivity;
  final bool showToolCalls;
  final bool showUsage;
  final bool showThoughts;
  final bool showPlan;

  /// Keep finished answers' activity expanded.
  final bool activityOpen;

  /// A run in the Orchestrator mode: the "Graph of agents" button under its answer and its visit
  /// rows opening the graph (nothing without `MessageList.onOpenGraph`).
  final bool showGraph;

  /// The lessons an answer wrote down (`learned: a, b`) under it.
  final bool showLearned;

  /// The host's cards for an answer's tool calls (`MessageList.toolCardBuilder`).
  final bool showToolCards;
}

/// A tool call as a card in the answer itself - outside the folded activity, above the text - for
/// the calls the person should see without opening it (a fact remembered: `MemoryCard`). Return
/// null for the rest.
typedef ToolCardBuilder =
    Widget? Function(BuildContext context, ToolCallView call, ChatMessageView message);

/// Draws an MCP App of an answer (`AgentChat.mcpApps` passes `McpAppFrame`); null: none.
typedef AppBuilder =
    Widget? Function(BuildContext context, Map<String, Object?> app, ChatMessageView message);

/// Draws what an answer hands over under its text (`AgentChat` with `files`: the files it wrote and
/// the ones it names); null: nothing.
typedef AnswerFilesBuilder = Widget? Function(BuildContext context, ChatMessageView message);

/// The transcript.
class MessageList extends StatefulWidget {
  const MessageList({
    super.key,
    required this.state,
    this.options = const TranscriptOptions(),
    this.messageBuilder,
    this.toolCallBuilder,
    this.emptyState,
    this.onOpenLink,
    this.onOpenFile,
    this.footer,
    this.onOpenGraph,
    this.toolCardBuilder,
    this.appBuilder,
    this.filesBuilder,
  });
  final AgentUiState state;

  /// An answer's files, under its text.
  final AnswerFilesBuilder? filesBuilder;

  /// The host's cards for an answer's tool calls (nothing is drawn without it).
  final ToolCardBuilder? toolCardBuilder;

  /// The MCP Apps of an answer, between its activity and its text.
  final AppBuilder? appBuilder;
  final TranscriptOptions options;
  final MessageBuilder? messageBuilder;
  final Widget Function(BuildContext, ToolCallView, Widget)? toolCallBuilder;
  final Widget? emptyState;
  final void Function(String href)? onOpenLink;
  final void Function(String path)? onOpenFile;

  /// Drawn after the last message (the waiting cards).
  final Widget? footer;

  /// Opens the graph of agents of an answer (the Orchestrator mode), at a visit when [focus].
  final void Function(String messageId, GraphFocus? focus)? onOpenGraph;

  @override
  State<MessageList> createState() => _MessageListState();
}

class _MessageListState extends State<MessageList> {
  final _scroll = ScrollController();
  bool _following = true;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (!_scroll.hasClients) return;
      final p = _scroll.position;
      // A move up, however small, stops following; the end starts it again.
      _following = p.pixels >= p.maxScrollExtent - 4;
    });
  }

  @override
  void didUpdateWidget(MessageList oldWidget) {
    super.didUpdateWidget(oldWidget);
    final sent =
        widget.state.messages.length > oldWidget.state.messages.length &&
        (widget.state.messages.lastOrNull?.pending ?? false);
    if (sent) _following = true;
    if (_following) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
      });
    }
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final messages = widget.state.messages;
    if (messages.isEmpty && widget.footer == null) {
      return Center(
        child: Padding(
          padding: EdgeInsets.all(t.gap(24)),
          child:
              widget.emptyState ??
              Text(
                l.t('emptyState'),
                textAlign: TextAlign.center,
                style: t.text(color: t.muted),
              ),
        ),
      );
    }
    return ListView.builder(
      controller: _scroll,
      padding: EdgeInsets.symmetric(horizontal: t.gap(12), vertical: t.gap(12)),
      itemCount: messages.length + (widget.footer == null ? 0 : 1),
      itemBuilder: (context, i) {
        if (i == messages.length) return widget.footer!;
        final m = messages[i];
        final isRun = m.id == widget.state.runMessageId;
        final fallback = m.isUser
            ? _UserMessage(message: m)
            : _AssistantMessage(
                message: m,
                plan: isRun ? widget.state.plan : null,
                planThought: isRun ? widget.state.planThought : null,
                replan: isRun ? widget.state.replan : null,
                options: widget.options,
                toolCallBuilder: widget.toolCallBuilder,
                toolCardBuilder: widget.toolCardBuilder,
                appBuilder: widget.appBuilder,
                filesBuilder: widget.filesBuilder,
                onOpenLink: widget.onOpenLink,
                onOpenFile: widget.onOpenFile,
                onOpenGraph: widget.onOpenGraph == null || !widget.options.showGraph
                    ? null
                    : (focus) => widget.onOpenGraph!(m.id, focus),
              );
        final built = widget.messageBuilder?.call(context, m, fallback) ?? fallback;
        return Padding(
          key: ValueKey(m.id),
          padding: EdgeInsets.only(bottom: t.gap(12)),
          child: built,
        );
      },
    );
  }
}

class _UserMessage extends StatelessWidget {
  const _UserMessage({required this.message});
  final ChatMessageView message;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    return Align(
      alignment: AlignmentDirectional.centerEnd,
      child: FractionallySizedBox(
        widthFactor: 0.88,
        alignment: AlignmentDirectional.centerEnd,
        child: Align(
          alignment: AlignmentDirectional.centerEnd,
          child: Container(
            padding: EdgeInsets.symmetric(horizontal: t.gap(12), vertical: t.gap(8)),
            decoration: BoxDecoration(
              color: t.userBg,
              borderRadius: BorderRadius.circular(t.radiusBubble),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              mainAxisSize: MainAxisSize.min,
              children: [
                if (message.content.isNotEmpty)
                  SelectableText(message.content, style: t.text(color: t.userFg)),
                if (message.content.isEmpty && message.attachments.isNotEmpty)
                  Text(l.t('attachmentsOnly'), style: t.text(color: t.userFg)),
                for (final a in message.attachments)
                  Text(
                    '📎 ${a.name}',
                    style: t.text(size: t.fontSize * 0.86, color: t.userFg),
                    overflow: TextOverflow.ellipsis,
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _AssistantMessage extends StatefulWidget {
  const _AssistantMessage({
    required this.message,
    required this.options,
    this.plan,
    this.planThought,
    this.replan,
    this.toolCallBuilder,
    this.toolCardBuilder,
    this.appBuilder,
    this.filesBuilder,
    this.onOpenLink,
    this.onOpenFile,
    this.onOpenGraph,
  });
  final ToolCardBuilder? toolCardBuilder;
  final AnswerFilesBuilder? filesBuilder;

  /// The MCP Apps of an answer, between its activity and its text.
  final AppBuilder? appBuilder;
  final ChatMessageView message;
  final TranscriptOptions options;
  final PlanView? plan;
  final String? planThought;
  final ReplanStateView? replan;
  final Widget Function(BuildContext, ToolCallView, Widget)? toolCallBuilder;
  final void Function(String href)? onOpenLink;
  final void Function(String path)? onOpenFile;
  final void Function(GraphFocus? focus)? onOpenGraph;

  @override
  State<_AssistantMessage> createState() => _AssistantMessageState();
}

class _AssistantMessageState extends State<_AssistantMessage> {
  bool? _open;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final m = widget.message;
    final o = widget.options;
    final steps = m.steps;
    final calls = steps.fold<int>(0, (n, s) => n + s.toolCalls.length);
    final open = _open ?? (m.pending || o.activityOpen);
    // A graph's run: its visits and the agents (nodes) that ran - its steps are theirs.
    final graph = m.graph;
    final visits = graph?.run.visits ?? const <PipelineVisitView>[];
    final graphCalls = visits.fold<int>(0, (n, v) => n + v.tools.length);
    final summary = [
      if (graph != null) ...[
        l.n('graphVisits', visits.length),
        l.n('agents', {for (final v in visits) v.nodeId}.length),
      ] else if (steps.isNotEmpty)
        l.n('steps', steps.length),
      if (calls + graphCalls > 0) l.n('toolCalls', calls + graphCalls),
    ].join(' · ');
    final hasActivity =
        o.showActivity &&
        (steps.isNotEmpty ||
            visits.isNotEmpty ||
            (o.showPlan && widget.plan != null && widget.plan!.steps.length > 1));
    final content = m.content;
    final body = content.isNotEmpty
        ? AgentMarkdown(
            content,
            streaming: m.pending,
            onOpenLink: widget.onOpenLink,
            onOpenFile: widget.onOpenFile,
          )
        : m.stopped
        ? Text(l.t('answerStopped'), style: t.text(color: t.muted))
        : m.pending
        ? Semantics(
            label: l.t('status.running'),
            child: SizedBox(
              height: 20,
              child: Align(
                alignment: AlignmentDirectional.centerStart,
                child: SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2, color: t.accent),
                ),
              ),
            ),
          )
        : const SizedBox.shrink();
    final usage = m.usage;
    final footer = [
      if (o.showUsage && usage != null && !usage.isEmpty)
        UsageBadge(usage: usage, title: l.t('usageTitle')),
      if (m.durationMs != null)
        Text(
          formatDuration(m.durationMs!),
          style: t.text(size: t.fontSize * 0.86, color: t.muted),
        ),
    ];
    return Container(
      padding: EdgeInsets.all(t.gap(12)),
      decoration: BoxDecoration(
        color: t.assistantBg,
        borderRadius: BorderRadius.circular(t.radiusBubble),
        border: m.error ? Border.all(color: t.danger) : null,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (graph != null && widget.onOpenGraph != null)
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: Padding(
                padding: EdgeInsets.only(bottom: t.gap(6)),
                child: ChatButton(
                  key: ValueKey('graph-open-${m.id}'),
                  icon: Icons.smart_toy_outlined,
                  label:
                      '${l.t('graphOpen')} · ${l.t('graphVersion', {'count': graph.latest?.version ?? 1})}',
                  onPressed: () => widget.onOpenGraph!(null),
                ),
              ),
            ),
          if (hasActivity) ...[
            Semantics(
              button: true,
              expanded: open,
              child: InkWell(
                onTap: () => setState(() => _open = !open),
                borderRadius: BorderRadius.circular(t.radiusControl),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: minTarget),
                  child: Row(
                    children: [
                      Icon(Icons.timeline, size: 16, color: t.icon),
                      SizedBox(width: t.gap(6)),
                      Expanded(
                        child: Text(
                          summary.isEmpty ? l.t('planned') : summary,
                          style: t.text(size: t.fontSize * 0.88, color: t.muted),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      Icon(open ? Icons.expand_less : Icons.expand_more, size: 18, color: t.icon),
                    ],
                  ),
                ),
              ),
            ),
            if (open)
              Container(
                margin: EdgeInsets.only(bottom: t.gap(8)),
                padding: EdgeInsets.all(t.gap(8)),
                decoration: BoxDecoration(
                  color: t.cardBg,
                  borderRadius: BorderRadius.circular(t.radiusCard),
                  border: Border.all(color: t.cardBorder),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (graph != null) GraphVisitRows(graph: graph, onOpen: widget.onOpenGraph),
                    if (graph == null &&
                        o.showPlan &&
                        widget.plan != null &&
                        widget.plan!.steps.length > 1)
                      PlanStepsView(
                        plan: widget.plan!,
                        thought: widget.planThought,
                        replan: widget.replan,
                      ),
                    StepList(
                      steps: steps,
                      showToolCalls: o.showToolCalls,
                      showThoughts: o.showThoughts,
                      showUsage: o.showUsage,
                      notes: m.notes,
                      approvals: m.approvals,
                      subagents: graph != null ? const [] : m.subagents,
                      toolCallBuilder: widget.toolCallBuilder,
                    ),
                  ],
                ),
              ),
          ],
          if (o.showThoughts && m.reasoning.trim().isNotEmpty)
            Padding(
              padding: EdgeInsets.only(bottom: t.gap(6)),
              child: Text(
                '${l.t('answerThoughts')}: ${m.reasoning.trim()}',
                style: t.text(size: t.fontSize * 0.86, color: t.muted),
              ),
            ),
          // The host's cards for this answer's tool calls, above its text.
          if (o.showToolCards && widget.toolCardBuilder != null)
            for (final s in steps)
              for (final c in s.toolCalls)
                if (widget.toolCardBuilder!(context, c, m) case final card?)
                  Padding(
                    padding: EdgeInsets.only(bottom: t.gap(6)),
                    child: card,
                  ),
          if (widget.appBuilder != null && !m.isUser)
            for (final a in m.apps)
              if (widget.appBuilder!(context, a, m) case final frame?)
                Padding(
                  padding: EdgeInsets.only(bottom: t.gap(6)),
                  child: frame,
                ),
          body,
          if (widget.filesBuilder?.call(context, m) case final files?)
            Padding(
              padding: EdgeInsets.only(top: t.gap(8)),
              child: files,
            ),
          if (o.showLearned && m.learned.isNotEmpty)
            Padding(
              padding: EdgeInsets.only(top: t.gap(6)),
              child: Row(
                children: [
                  Icon(Icons.menu_book_outlined, size: 14, color: t.icon),
                  SizedBox(width: t.gap(4)),
                  Expanded(
                    child: Text(
                      l.t('learnedNow', {'names': m.learned.join(', ')}),
                      style: t.text(size: t.fontSize * 0.86, color: t.muted),
                    ),
                  ),
                ],
              ),
            ),
          if (footer.isNotEmpty)
            Padding(
              padding: EdgeInsets.only(top: t.gap(6)),
              child: Wrap(
                spacing: t.gap(10),
                runSpacing: t.gap(2),
                crossAxisAlignment: WrapCrossAlignment.center,
                children: footer,
              ),
            ),
        ],
      ),
    );
  }
}
