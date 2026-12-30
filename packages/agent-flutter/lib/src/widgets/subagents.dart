// The run's subagents (`SubagentTree`, `SubagentRow` of the React package) and the composer's
// agents chip (`showAgents`): a button that opens the run's agents - the tree, a Stop for a
// running one. Static subagents and the helpers the model started, at any depth, nested by
// `parentId` (`subagentTree`).

import 'dart:async';

import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../state/reducer.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'icons.dart';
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

/// Model-written Markdown as one line of words. Only its beginning is read: a preview of a long
/// answer does not go through all of it on every delta.
String _line(String text, int max) =>
    previewValue(plainText(text.substring(0, math.min(text.length, max * 6))), max);

/// What a running subagent is doing, in the labels' words.
String _doingWords(SubagentView sub, AgentLabels l) {
  final doing = sub.doing;
  return switch (doing?['kind']) {
    'starting' => l.t('subagentStarting'),
    'writing' => l.t('pipelineActivityAnswering'),
    'tool' => '→ ${doing!['name']}',
    'step' => l.t('subagentStep', {
      'place': '${doing!['place']}',
      'step': _line('${doing['text'] ?? ''}', 160),
    }),
    // A state saved, or folded, without the parts.
    _ => sub.activity,
  };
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
    // `.awr-subagent__meta` / `__tools`: 11 px, `__activity`: 12 px, the row itself 13 px.
    final small = t
        .text(size: 11, color: t.muted)
        .copyWith(fontFeatures: const [FontFeature.tabularFigures()]);
    // A helper's role is what the model wrote for it: plain text, shown as its name.
    final role = sub.dynamic ? _line(sub.role ?? '', 48) : '';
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
      return Wrap(
        spacing: 6,
        children: [
          Text(
            l.t('subagentStatus.${sub.status}'),
            style: small.copyWith(fontWeight: FontWeight.w600, color: _statusColor(t)),
          ),
          for (final p in parts) Text('· $p', style: small),
        ],
      );
    }

    final icon = running
        ? AwrSpinner(size: 13, color: t.accent)
        : AwrIcon(
            switch (sub.status) {
              'done' => AwrIcons.bot,
              'stopped' => AwrIcons.stop,
              _ => AwrIcons.alert,
            },
            size: 13,
            color: _statusColor(t),
          );
    final activity = switch (sub.status) {
      'error' => sub.error ?? '',
      'stopped' => l.t('subagentStopped'),
      'done' => _line(sub.text, 160),
      _ =>
        '${_doingWords(sub, l)}${!showUsage && sub.toolCalls > 0 ? ' · ${l.n('toolCalls', sub.toolCalls)}' : ''}',
    };
    final started = sub.startedAt;
    final name = role.isNotEmpty ? role : (sub.dynamic ? l.t('subagentHelper') : sub.name);
    return Semantics(
      container: true,
      child: CustomPaint(
        foregroundPainter: ChatDashedBorder(color: t.border, radius: 8),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              _HeadRow(
                children: [
                  Row(mainAxisSize: MainAxisSize.min, children: [icon, const SizedBox(width: 6)]),
                  Tooltip(
                    message: sub.role ?? sub.name,
                    child: Text(
                      name,
                      style: t.text(size: 13, weight: FontWeight.w600),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  // The tags give way first when the row is too narrow for them.
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (sub.dynamic && role.isNotEmpty)
                        Flexible(child: _Tag(text: l.t('subagentHelper'))),
                      if (sub.profile != null) Flexible(child: _Tag(text: sub.profile!)),
                    ],
                  ),
                  Padding(
                    padding: const EdgeInsetsDirectional.only(start: 6),
                    child: Text(
                      _line(sub.task, 90),
                      style: t.text(size: 13, color: t.muted),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  if (running && onStop != null)
                    Padding(
                      padding: const EdgeInsetsDirectional.only(start: 6),
                      child: ChatIconButton(
                        key: ValueKey('subagent-stop-${sub.id}'),
                        icon: AwrIcons.stop,
                        iconSize: 12,
                        tooltip: l.t('stopSubagent'),
                        color: t.danger,
                        onPressed: () => onStop!(sub.id),
                      ),
                    )
                  else
                    const SizedBox.shrink(),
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
                      size: 12,
                      color: switch (sub.status) {
                        'error' => t.danger,
                        'stopped' => t.warn,
                        _ => t.muted,
                      },
                    ),
                  ),
                ),
              if (children.isNotEmpty)
                Container(
                  margin: const EdgeInsets.only(left: 6, top: 4),
                  padding: const EdgeInsets.only(left: 8),
                  decoration: BoxDecoration(
                    border: Border(left: BorderSide(color: t.border)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      for (final (i, c) in children.indexed)
                        Padding(
                          padding: EdgeInsets.only(top: i == 0 ? 0 : 4),
                          child: c,
                        ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// `.awr-subagent__head`: the icon, the name at most 45% of the row, then the tags, the task in
/// what is left and the stop button at the end - a row that also answers intrinsic sizes.
class _HeadRow extends MultiChildRenderObjectWidget {
  const _HeadRow({required super.children});
  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderHeadRow()..rtl = Directionality.of(context) == TextDirection.rtl;

  @override
  void updateRenderObject(BuildContext context, _RenderHeadRow renderObject) =>
      renderObject.rtl = Directionality.of(context) == TextDirection.rtl;
}

class _HeadRowParentData extends ContainerBoxParentData<RenderBox> {}

class _RenderHeadRow extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, _HeadRowParentData>,
        RenderBoxContainerDefaultsMixin<RenderBox, _HeadRowParentData> {
  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! _HeadRowParentData) child.parentData = _HeadRowParentData();
  }

  @override
  double computeMinIntrinsicWidth(double height) {
    final parts = getChildrenAsList();
    return parts[0].getMinIntrinsicWidth(height) + parts[4].getMinIntrinsicWidth(height);
  }

  @override
  double computeMaxIntrinsicWidth(double height) {
    var width = 0.0;
    for (final c in getChildrenAsList()) {
      width += c.getMaxIntrinsicWidth(height);
    }
    return width;
  }

  @override
  double computeMinIntrinsicHeight(double width) => computeMaxIntrinsicHeight(width);

  @override
  double computeMaxIntrinsicHeight(double width) {
    var height = 0.0;
    for (final c in getChildrenAsList()) {
      height = math.max(height, c.getMaxIntrinsicHeight(double.infinity));
    }
    return height;
  }

  @override
  void performLayout() {
    final parts = getChildrenAsList();
    final width = constraints.maxWidth;
    parts[0].layout(BoxConstraints(maxWidth: width), parentUsesSize: true);
    parts[1].layout(BoxConstraints(maxWidth: width * 0.45), parentUsesSize: true);
    var rest = math.max(0.0, width - parts[0].size.width - parts[1].size.width);
    // The stop button keeps its size; the tags take what they need of the rest; the task the
    // remainder.
    parts[4].layout(BoxConstraints(maxWidth: rest), parentUsesSize: true);
    rest = math.max(0.0, rest - parts[4].size.width);
    parts[2].layout(BoxConstraints(maxWidth: rest), parentUsesSize: true);
    rest = math.max(0.0, rest - parts[2].size.width);
    parts[3].layout(BoxConstraints.tightFor(width: rest), parentUsesSize: true);
    var height = 0.0;
    for (final c in parts) {
      height = math.max(height, c.size.height);
    }
    final rtl = _rtl;
    var x = 0.0;
    for (final c in parts) {
      final left = rtl ? width - x - c.size.width : x;
      (c.parentData! as _HeadRowParentData).offset = Offset(left, (height - c.size.height) / 2);
      x += c.size.width;
    }
    size = constraints.constrain(Size(width, height));
  }

  bool _rtl = false;
  set rtl(bool value) {
    if (value == _rtl) return;
    _rtl = value;
    markNeedsLayout();
  }

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      defaultHitTestChildren(result, position: position);

  @override
  void paint(PaintingContext context, Offset offset) => defaultPaint(context, offset);
}

class _Tag extends StatelessWidget {
  const _Tag({required this.text});
  final String text;
  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Container(
      margin: const EdgeInsets.only(left: 6),
      padding: const EdgeInsets.symmetric(horizontal: 6),
      decoration: BoxDecoration(
        border: Border.all(color: t.border),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        text,
        style: t.text(size: 11, color: t.muted).copyWith(height: 18 / 11),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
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
    final rows = branch(roots);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (i, row) in rows.indexed)
          Padding(
            padding: EdgeInsets.only(top: i == 0 ? 0 : 4),
            child: row,
          ),
      ],
    );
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
    final width = math.min(380.0, MediaQuery.sizeOf(context).width - 24);
    return ChatMenuAnchor(
      menuKey: const ValueKey('agents-menu'),
      semanticLabel: l.t('agentsTitle'),
      minWidth: width,
      maxWidth: width,
      maxHeight: math.min(MediaQuery.sizeOf(context).height * 0.6, 480),
      builder: (context, open, toggle) => ToolbarChip(
        key: const ValueKey('agents-chip'),
        tooltip: l.t('agentsTitle'),
        semanticLabel: '${l.t('agentsTitle')}: ${l.n('agents', running)}',
        compact: compact,
        open: open,
        onPressed: toggle,
        children: [
          if (!compact || running > 0)
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: running > 0 ? t.ok : t.border,
              ),
            ),
          AwrIcon(AwrIcons.bot, size: 14),
          if (!compact)
            ChipWords(l.n('agents', running))
          else if (running > 0)
            ChipWords('$running'),
        ],
      ),
      // `.awr-agentsmenu`: 10 / 12 px inside (the menu's own 4 px are part of it).
      menu: (menuContext, close) => [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Semantics(
                header: true,
                child: Text(l.t('agentsTitle'), style: t.text(size: 13, weight: FontWeight.w600)),
              ),
              const SizedBox(height: 6),
              if (graph != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: ChatButton(
                      key: const ValueKey('agents-graph'),
                      icon: AwrIcons.bot,
                      minHeight: 40,
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      label:
                          '${l.t('graphOpen')} · ${l.t('graphVersion', {'count': graph.latest?.version ?? 1})}',
                      onPressed: () {
                        close();
                        onOpenGraph!();
                      },
                    ),
                  ),
                ),
              if (subagents.isEmpty)
                Text(l.t('agentsNone'), style: t.text(size: 13, color: t.muted))
              else
                SubagentTree(subagents: subagents, onStop: onStop),
            ],
          ),
        ),
      ],
    );
  }
}
