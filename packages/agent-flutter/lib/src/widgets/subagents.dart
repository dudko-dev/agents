// The run's subagents (`SubagentTree`, `SubagentRow` of the React package) and the composer's
// agents chip (`showAgents`): a button that opens the run's agents - the tree, a Stop for a
// running one. Static subagents and the helpers the model started, at any depth, nested by
// `parentId` (`subagentTree`).

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../state/reducer.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'parts.dart';

/// Seconds a running node has been going, ticking (`useElapsed`).
class _Elapsed extends StatefulWidget {
  const _Elapsed({required this.startedAt, required this.builder});
  final int startedAt;
  final Widget Function(BuildContext context, int elapsedMs) builder;
  @override
  State<_Elapsed> createState() => _ElapsedState();
}

class _ElapsedState extends State<_Elapsed> {
  Timer? _timer;
  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ms = DateTime.now().millisecondsSinceEpoch - widget.startedAt;
    return widget.builder(context, ms < 0 ? 0 : ms);
  }
}

/// One subagent - a static one or a helper the model started: who it is, its task, its status
/// with the model, tokens and time, what it is doing, and its answer when done. With [onStop], a
/// running one gets a stop button (the run and its siblings go on).
class SubagentRow extends StatelessWidget {
  const SubagentRow({
    super.key,
    required this.sub,
    this.onStop,
    this.showUsage = true,
    this.showTools = true,
    this.children = const [],
  });
  final SubagentView sub;
  final void Function(String id)? onStop;

  /// Its status line: status, model, tokens, tool calls, time (default true).
  final bool showUsage;

  /// The tools a helper was given (default true).
  final bool showTools;

  /// The subagents this one started (the tree puts them here).
  final List<Widget> children;

  Color _statusColor(AgentChatTheme t) => switch (sub.status) {
    'running' => t.accent,
    'done' => t.ok,
    'error' => t.danger,
    _ => t.warn,
  };

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final running = sub.status == 'running';
    final small = t.text(size: t.fontSize * 0.8, color: t.muted);
    // A helper's role is what the model wrote for it: plain text, shown as its name.
    final role = sub.dynamic ? previewValue(sub.role ?? '', 48) : '';
    Widget meta(int? time) {
      final parts = [
        sub.model ?? '',
        sub.tier != null ? l.t('tier.${sub.tier}') : '',
        sub.usage.totalTokens > 0
            ? l.t('subagentTokens', {'tokens': formatTokens(sub.usage.totalTokens)})
            : '',
        sub.toolCalls > 0 ? l.n('toolCalls', sub.toolCalls) : '',
        time != null ? formatDuration(time) : '',
      ].where((p) => p.isNotEmpty);
      return Text.rich(
        TextSpan(
          children: [
            TextSpan(
              text: l.t('subagentStatus.${sub.status}'),
              style: small.copyWith(fontWeight: FontWeight.w600, color: _statusColor(t)),
            ),
            for (final p in parts) TextSpan(text: ' · $p'),
          ],
        ),
        style: small,
      );
    }

    final icon = running
        ? SizedBox(
            width: 13,
            height: 13,
            child: CircularProgressIndicator(strokeWidth: 2, color: t.accent),
          )
        : Icon(
            switch (sub.status) {
              'done' => Icons.smart_toy_outlined,
              'stopped' => Icons.stop_circle_outlined,
              _ => Icons.error_outline,
            },
            size: 14,
            color: _statusColor(t),
          );
    final activity = switch (sub.status) {
      'error' => sub.error ?? '',
      'stopped' => l.t('subagentStopped'),
      'done' => previewValue(sub.text, 160),
      _ =>
        '${sub.activity}${!showUsage && sub.toolCalls > 0 ? ' · ${l.n('toolCalls', sub.toolCalls)}' : ''}',
    };
    final started = sub.startedAt;
    return Semantics(
      container: true,
      child: Padding(
        padding: EdgeInsets.symmetric(vertical: t.gap(3)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                icon,
                SizedBox(width: t.gap(6)),
                Flexible(
                  child: Tooltip(
                    message: sub.role ?? sub.name,
                    child: Text(
                      role.isNotEmpty ? role : (sub.dynamic ? l.t('subagentHelper') : sub.name),
                      style: t.text(size: t.fontSize * 0.9, weight: FontWeight.w600),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ),
                if (sub.dynamic && role.isNotEmpty) _Tag(text: l.t('subagentHelper')),
                if (sub.profile != null) _Tag(text: sub.profile!),
                SizedBox(width: t.gap(6)),
                Expanded(
                  child: Text(
                    previewValue(sub.task, 90),
                    style: t.text(size: t.fontSize * 0.86, color: t.muted),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                if (running && onStop != null)
                  ChatIconButton(
                    icon: Icons.stop_circle_outlined,
                    tooltip: l.t('stopSubagent'),
                    color: t.danger,
                    onPressed: () => onStop!(sub.id),
                  ),
              ],
            ),
            if (showUsage)
              Padding(
                padding: const EdgeInsets.only(left: 19),
                child: running && started != null && sub.durationMs == null
                    ? _Elapsed(startedAt: started, builder: (_, ms) => meta(ms))
                    : meta(sub.durationMs),
              ),
            if (showTools && sub.tools != null)
              Padding(
                padding: const EdgeInsets.only(left: 19),
                child: Text(
                  sub.tools!.isNotEmpty
                      ? l.t('subagentTools', {'names': sub.tools!.join(', ')})
                      : l.t('subagentNoTools'),
                  style: small,
                ),
              ),
            if (activity.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(left: 19),
                child: Text(
                  activity,
                  style: t.text(
                    size: t.fontSize * 0.86,
                    color: sub.status == 'error' ? t.danger : null,
                  ),
                ),
              ),
            if (children.isNotEmpty)
              Container(
                margin: const EdgeInsets.only(left: 6, top: 2),
                padding: const EdgeInsets.only(left: 8),
                decoration: BoxDecoration(
                  border: Border(left: BorderSide(color: t.border)),
                ),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
              ),
          ],
        ),
      ),
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag({required this.text});
  final String text;
  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Container(
      margin: EdgeInsets.only(left: t.gap(4)),
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
      decoration: BoxDecoration(
        border: Border.all(color: t.border),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        text,
        style: t.text(size: t.fontSize * 0.75, color: t.muted),
      ),
    );
  }
}

/// The run's subagents as an indented tree (`SubagentTree`): each node with its status, model,
/// tokens and time, what it is doing, and - while it runs - a stop button. A helper's own
/// helpers sit under it. Draws nothing when there are none.
class SubagentTree extends StatelessWidget {
  const SubagentTree({
    super.key,
    required this.subagents,
    this.onStop,
    this.showUsage = true,
    this.showTools = true,
    this.subagentBuilder,
  });

  /// The flat list (`agent.subagents`, or a message's); nested by `parentId`.
  final List<SubagentView> subagents;
  final void Function(String id)? onStop;
  final bool showUsage;
  final bool showTools;

  /// Draw a node yourself: [fallback] is the built-in row (with its children).
  final Widget Function(BuildContext context, SubagentView node, Widget fallback)? subagentBuilder;

  @override
  Widget build(BuildContext context) {
    if (subagents.isEmpty) return const SizedBox.shrink();
    List<Widget> branch(List<SubagentView> nodes) => [
      for (final node in nodes)
        Builder(
          builder: (context) {
            final row = SubagentRow(
              sub: node,
              onStop: onStop,
              showUsage: showUsage,
              showTools: showTools,
              children: branch(node.children),
            );
            return subagentBuilder?.call(context, node, row) ?? row;
          },
        ),
    ];
    final roots = [
      for (final j in subagentTree([for (final s in subagents) s.json])) SubagentView(j),
    ];
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: branch(roots));
  }
}

/// The composer's agents chip (`showAgents`): the number of agents at work, and a menu of the
/// run's agents - the tree, a Stop for a running one. On a narrow bar an idle chip is its icon
/// alone, shown once the run has agents.
class AgentsChip extends StatelessWidget {
  const AgentsChip({
    super.key,
    required this.subagents,
    this.onStop,
    this.compact = false,
    this.graph,
    this.onOpenGraph,
  });
  final List<SubagentView> subagents;
  final void Function(String id)? onStop;
  final bool compact;

  /// The run's graph of agents (the Orchestrator mode): with [onOpenGraph], the menu's first entry
  /// opens it.
  final GraphView? graph;
  final VoidCallback? onOpenGraph;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final running = subagents.where((s) => s.status == 'running').length;
    final graph = onOpenGraph != null ? this.graph : null;
    if (compact && subagents.isEmpty && graph == null) return const SizedBox.shrink();
    return MenuAnchor(
      menuChildren: [
        ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 380, maxHeight: 480),
          child: SingleChildScrollView(
            primary: false,
            padding: EdgeInsets.symmetric(horizontal: t.gap(12), vertical: t.gap(10)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                Semantics(
                  header: true,
                  child: Text(
                    l.t('agentsTitle'),
                    style: t.text(size: t.fontSize * 0.92, weight: FontWeight.w600),
                  ),
                ),
                SizedBox(height: t.gap(6)),
                if (graph != null)
                  Padding(
                    padding: EdgeInsets.only(bottom: t.gap(6)),
                    child: ChatButton(
                      key: const ValueKey('agents-graph'),
                      icon: Icons.smart_toy_outlined,
                      label:
                          '${l.t('graphOpen')} · ${l.t('graphVersion', {'count': graph.latest?.version ?? 1})}',
                      onPressed: () {
                        MenuController.maybeOf(context)?.close();
                        onOpenGraph!();
                      },
                    ),
                  ),
                if (subagents.isEmpty && graph == null)
                  Text(l.t('agentsNone'), style: t.text(color: t.muted))
                else
                  SubagentTree(subagents: subagents, onStop: onStop),
              ],
            ),
          ),
        ),
      ],
      builder: (context, menu, _) => Semantics(
        button: true,
        expanded: menu.isOpen,
        label: '${l.t('agentsTitle')}: ${l.n('agents', running)}',
        excludeSemantics: true,
        child: Tooltip(
          message: l.t('agentsTitle'),
          child: InkWell(
            borderRadius: BorderRadius.circular(999),
            onTap: () => menu.isOpen ? menu.close() : menu.open(),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: minTarget, minWidth: minTarget),
              child: Padding(
                padding: EdgeInsets.symmetric(horizontal: t.gap(8)),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (!compact || running > 0)
                      Container(
                        width: 7,
                        height: 7,
                        margin: EdgeInsets.only(right: t.gap(4)),
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: running > 0 ? t.accent : t.muted.withValues(alpha: 0.5),
                        ),
                      ),
                    Icon(Icons.smart_toy_outlined, size: 16, color: t.icon),
                    if (compact)
                      if (running > 0)
                        Text(' $running', style: t.text(size: t.fontSize * 0.84))
                      else
                        const SizedBox.shrink()
                    else
                      Text(
                        ' ${l.n('agents', running)}',
                        style: t.text(size: t.fontSize * 0.84, color: t.muted),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
