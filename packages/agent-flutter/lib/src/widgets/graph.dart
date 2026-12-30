// The graph of agents of a run in the Orchestrator mode (the React package's `GraphSheet`,
// `GraphVisits` and the activity's visit rows), read-only: the nodes in layers from the entry with
// their live status, the edges with the ones that fired, the versions of the graph (the planner's,
// then each edit; picking one draws it with what changed - added nodes marked, removed ones as
// ghosts), the edits refused or waiting, a summary of the graph, and each node's visits - what it
// was handed (a reviewer's notes among them), its steps and tool calls, its answer (Markdown), the
// route it took and why, its tokens and time, the error in full. No editor: nothing here changes
// the graph.

import 'dart:async';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../state/json.dart';
import '../state/pipeline_state.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'markdown_view.dart';
import 'graph_canvas.dart';
import 'motion.dart';
import 'parts.dart';

/// A node (and a visit of it) a sheet opens at.
typedef GraphFocus = ({String nodeId, int? visit});

String _nameOf(Json definition, String id) {
  final n = objs(definition, 'nodes').where((x) => x['id'] == id).firstOrNull;
  final name = str(n, 'name');
  return name != null && name.isNotEmpty ? name : id;
}

/// The status of a visit as the labels name it (`graphRunStatus.*`).
String _statusLabel(AgentLabels l, String status) => l.t('graphRunStatus.$status');

Color _statusColor(AgentChatTheme t, String status) => switch (status) {
  'running' => t.accent,
  'done' => t.ok,
  'failed' => t.danger,
  'stopped' => t.warn,
  _ => t.muted,
};

/// A status in words, its colour on a dot beside them (the words stay in the text colour: the
/// status colours are not all readable as small text).
class GraphStatusTag extends StatelessWidget {
  const GraphStatusTag({super.key, required this.label, required this.color});
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 8,
          height: 8,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
        SizedBox(width: t.gap(4)),
        Flexible(
          child: Text(
            label,
            overflow: TextOverflow.ellipsis,
            style: t.text(size: t.fontSize * 0.82, weight: FontWeight.w600, color: t.fg),
          ),
        ),
      ],
    );
  }
}

/// A disclosure: a header a person taps (at least [minTarget]), its body below when open.
class GraphFold extends StatefulWidget {
  const GraphFold({
    super.key,
    required this.title,
    required this.child,
    this.initiallyOpen = false,
  });
  final Widget title;
  final Widget child;
  final bool initiallyOpen;

  @override
  State<GraphFold> createState() => _GraphFoldState();
}

class _GraphFoldState extends State<GraphFold> {
  late bool _open = widget.initiallyOpen;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Semantics(
          button: true,
          expanded: _open,
          child: InkWell(
            borderRadius: BorderRadius.circular(t.radiusControl),
            onTap: () => setState(() => _open = !_open),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: minTarget),
              child: Row(
                children: [
                  Icon(_open ? Icons.expand_more : Icons.chevron_right, size: 18, color: t.icon),
                  SizedBox(width: t.gap(4)),
                  Expanded(child: widget.title),
                ],
              ),
            ),
          ),
        ),
        if (_open)
          Padding(
            padding: EdgeInsetsDirectional.only(start: t.gap(22), bottom: t.gap(6)),
            child: widget.child,
          ),
      ],
    );
  }
}

// ── the canvas: graph_canvas.dart ─────────────────────────────────────────

/// A node's kind in a definition the Orchestrator made (`pipelineNodeKind`).
String pipelineKindOf(Json node) {
  final o = obj(obj(node, 'settings'), 'orchestrator');
  final kind = o?['kind'];
  return kind == 'review' || kind == 'human' ? kind as String : 'agent';
}

// ── a node's visits ────────────────────────────────────────────────────────

/// One node of a graph's run, visit by visit (`GraphVisits`): its task, what each visit was
/// handed (the outputs of the nodes before it - a reviewer's notes on a revise among them), what
/// its agent did (its steps and tool calls), its answer, the route it took and why, its tokens
/// and time, and - when it failed - the error in full. A node the run never reached says so.
class GraphVisitsPanel extends StatelessWidget {
  const GraphVisitsPanel({
    super.key,
    required this.nodeId,
    required this.definition,
    required this.run,
    this.visit,
    required this.onClose,
    this.onOpenLink,
  });
  final String nodeId;
  final Json definition;
  final PipelineRunView run;

  /// The visit to open (the last one when null).
  final int? visit;
  final VoidCallback onClose;
  final void Function(String href)? onOpenLink;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final node = objs(definition, 'nodes').where((n) => n['id'] == nodeId).firstOrNull;
    final visits = [
      for (final v in run.visits)
        if (v.nodeId == nodeId) v,
    ];
    final open = visit ?? visits.lastOrNull?.visit;
    final instructions = str(node, 'instructions');
    final notRun = visits.isEmpty && run.status != 'running' && run.status != 'idle';
    String? textOf(({String nodeId, int? visit}) input) => input.visit == null
        ? null
        : run.visits
              .where((v) => v.nodeId == input.nodeId && v.visit == input.visit)
              .firstOrNull
              ?.text;
    Widget heading(String text) => Padding(
      padding: EdgeInsets.only(top: t.gap(8), bottom: t.gap(2)),
      child: Semantics(
        header: true,
        child: Text(
          text,
          style: t.text(size: t.fontSize * 0.86, weight: FontWeight.w700),
        ),
      ),
    );
    Widget markdown(String text) => AgentMarkdown(text, onOpenLink: onOpenLink);
    Widget plain(String text, {bool mono = false}) => SelectableText(
      text,
      style: t.text(size: t.fontSize * (mono ? 0.8 : 0.9), mono: mono),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          children: [
            Expanded(
              child: Semantics(
                header: true,
                child: Text(
                  _nameOf(definition, nodeId),
                  style: t.text(size: t.fontSize * 1.05, weight: FontWeight.w700),
                ),
              ),
            ),
            ChatIconButton(icon: Icons.close, tooltip: l.t('close'), onPressed: onClose),
          ],
        ),
        if (instructions != null && instructions.isNotEmpty)
          GraphFold(
            title: Text(l.t('graphVisitTask'), style: t.text(weight: FontWeight.w600)),
            child: plain(instructions),
          ),
        if (notRun)
          Padding(
            padding: EdgeInsets.symmetric(vertical: t.gap(6)),
            child: Text(l.t('graphNotRun'), style: t.text(color: t.muted)),
          ),
        for (final v in visits)
          Container(
            key: ValueKey('graph-visit-${v.nodeId}#${v.visit}'),
            margin: EdgeInsets.only(top: t.gap(6)),
            padding: EdgeInsets.symmetric(horizontal: t.gap(8)),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(t.radiusCard),
              border: Border.all(color: v.status == 'failed' ? t.danger : t.cardBorder),
            ),
            child: GraphFold(
              initiallyOpen: v.visit == open,
              title: Wrap(
                spacing: t.gap(8),
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    l.t('graphVisitOf', {'name': _nameOf(definition, nodeId), 'visit': v.visit}),
                    style: t.text(weight: FontWeight.w600),
                  ),
                  GraphStatusTag(
                    label: _statusLabel(l, v.status),
                    color: _statusColor(t, v.status),
                  ),
                  if (v.route != null)
                    Text(
                      l.t('graphVisitRoute', {'route': v.route}),
                      style: t.text(size: t.fontSize * 0.82),
                    ),
                ],
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (v.error != null) ...[
                    heading(l.t('graphVisitFailed')),
                    Semantics(
                      liveRegion: true,
                      child: SelectableText(v.error!, style: t.text(color: t.danger)),
                    ),
                  ],
                  if (v.inputs.isNotEmpty) ...[
                    heading(l.t('graphVisitGot')),
                    for (final input in v.inputs)
                      GraphFold(
                        title: Text(
                          input.visit != null
                              ? l.t('graphVisitOf', {
                                  'name': _nameOf(definition, input.nodeId),
                                  'visit': input.visit,
                                })
                              : _nameOf(definition, input.nodeId),
                        ),
                        child: textOf(input) != null
                            ? markdown(textOf(input)!)
                            : const SizedBox.shrink(),
                      ),
                  ],
                  if (v.steps.isNotEmpty || v.tools.isNotEmpty) ...[
                    heading(
                      '${l.t('graphVisitDid')}${v.tools.isNotEmpty ? ' · ${l.n('toolCalls', v.tools.length)}' : ''}',
                    ),
                    for (final s in v.steps)
                      GraphFold(
                        title: Text(
                          plainText(s.description),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: s.blocked ? t.text(color: t.warn) : null,
                        ),
                        child: s.summary != null ? plain(s.summary!) : const SizedBox.shrink(),
                      ),
                    for (final c in v.tools)
                      GraphFold(
                        title: Text(
                          c.name,
                          style: t.text(mono: true, color: c.ok == false ? t.danger : t.fg),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            plain(c.input, mono: true),
                            if (c.output != null) plain('→ ${c.output}', mono: true),
                          ],
                        ),
                      ),
                  ],
                  if (v.text != null && v.text!.isNotEmpty) ...[
                    heading(l.t('graphVisitAnswer')),
                    markdown(v.text!),
                  ],
                  if (v.route != null && v.reason != null) ...[
                    heading(l.t('graphVisitRoute', {'route': v.route})),
                    Text.rich(
                      TextSpan(
                        children: [
                          TextSpan(
                            text: '${l.t('graphVisitWhy')}: ',
                            style: t.text(weight: FontWeight.w600),
                          ),
                          TextSpan(text: v.reason),
                        ],
                      ),
                      style: t.text(),
                    ),
                  ],
                  if ((v.usage?.totalTokens ?? 0) > 0 || (v.startedAt != null && v.endedAt != null))
                    Padding(
                      padding: EdgeInsets.only(top: t.gap(6), bottom: t.gap(4)),
                      child: Text(
                        [
                          if ((v.usage?.totalTokens ?? 0) > 0)
                            l.t('subagentTokens', {'tokens': formatTokens(v.usage!.totalTokens)}),
                          if (v.startedAt != null && v.endedAt != null)
                            formatDuration(math.max(0, v.endedAt! - v.startedAt!)),
                        ].join(' · '),
                        style: t.text(size: t.fontSize * 0.82, color: t.muted),
                      ),
                    ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}

/// A graph's visits in an answer's activity, in the order they ran: each a row that opens the
/// graph sheet at that visit ([onOpen]); without it, rows to read.
class GraphVisitRows extends StatelessWidget {
  const GraphVisitRows({super.key, required this.graph, this.onOpen});
  final GraphView graph;
  final void Function(GraphFocus focus)? onOpen;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final definition = graph.latest?.definition ?? const {};
    final visits = graph.run.visits;
    if (visits.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final v in visits)
          () {
            final body = Wrap(
              spacing: t.gap(8),
              runSpacing: t.gap(2),
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  l.t('graphVisitOf', {'name': _nameOf(definition, v.nodeId), 'visit': v.visit}),
                  style: t.text(size: t.fontSize * 0.9),
                ),
                GraphStatusTag(label: _statusLabel(l, v.status), color: _statusColor(t, v.status)),
                if (v.route != null)
                  Text(
                    l.t('graphVisitRoute', {'route': v.route}),
                    style: t.text(size: t.fontSize * 0.82),
                  ),
                if (v.error != null)
                  Text(
                    v.error!,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: t.text(size: t.fontSize * 0.82, color: t.danger),
                  ),
              ],
            );
            final row = ConstrainedBox(
              constraints: const BoxConstraints(minHeight: minTarget),
              child: Align(alignment: AlignmentDirectional.centerStart, child: body),
            );
            return onOpen == null
                ? row
                : Semantics(
                    button: true,
                    child: InkWell(
                      key: ValueKey('graph-row-${v.nodeId}#${v.visit}'),
                      borderRadius: BorderRadius.circular(t.radiusControl),
                      onTap: () => onOpen!((nodeId: v.nodeId, visit: v.visit)),
                      child: Padding(
                        padding: EdgeInsets.symmetric(horizontal: t.gap(4)),
                        child: row,
                      ),
                    ),
                  );
          }(),
      ],
    );
  }
}

// ── the sheet ──────────────────────────────────────────────────────────────

/// A version on the timeline (`.awr-graph__chip`): a pill with its number, who made it and why;
/// filled when it is the one shown. An edit refused or waiting is one too, not to be picked.
class _GraphChip extends StatelessWidget {
  const _GraphChip({
    super.key,
    required this.title,
    required this.detail,
    required this.minHeight,
    this.selected = false,
    this.onPressed,
    this.tooltip,
    this.borderColor,
  });
  final String title;
  final String detail;
  final double minHeight;
  final bool selected;
  final VoidCallback? onPressed;
  final String? tooltip;
  final Color? borderColor;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final small = t.text(size: 12, color: selected ? t.accentFg : t.fg);
    final round = BorderRadius.circular(999);
    Widget chip = Container(
      constraints: BoxConstraints(minHeight: minHeight),
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(
        borderRadius: round,
        color: selected ? t.accentFill : null,
        border: Border.all(color: selected ? t.accentFill : (borderColor ?? t.border)),
      ),
      child: Center(
        widthFactor: 1,
        heightFactor: 1,
        child: Text.rich(
          TextSpan(
            children: [
              TextSpan(
                text: title,
                style: small.copyWith(fontWeight: FontWeight.w700),
              ),
              TextSpan(
                text: '  $detail',
                style: selected ? small : small.copyWith(color: t.muted),
              ),
            ],
          ),
          maxLines: 1,
        ),
      ),
    );
    if (onPressed != null) {
      chip = Semantics(
        button: true,
        selected: selected,
        child: InkWell(borderRadius: round, onTap: onPressed, child: chip),
      );
    }
    return tooltip == null || tooltip!.isEmpty ? chip : Tooltip(message: tooltip!, child: chip);
  }
}

/// The run's state in the sheet's head: a pill with its dot.
class _RunState extends StatelessWidget {
  const _RunState({required this.label, required this.color});
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Semantics(
      liveRegion: true,
      child: Container(
        key: const ValueKey('graph-run-state'),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: t.border),
        ),
        child: GraphStatusTag(label: label, color: color),
      ),
    );
  }
}

/// The graph of agents a run in the Orchestrator mode laid out, as the web's `GraphSheet` lays it
/// out: a header, the canvas (the cards with their live status, the edges that fired) with a
/// summary of the graph beside it - a node's visits once one is picked (or [focus]) - and the
/// timeline of the graph's versions under them (when there is more than one to choose from, or an
/// edit refused or waiting). Over [narrowWidth] it is a panel over a scrim (at
/// most 1200 × 860); under it, it fills the screen, the summary folded under the canvas.
class GraphSheet extends StatefulWidget {
  const GraphSheet({
    super.key,
    required this.graph,
    required this.onClose,
    this.focus,
    this.showTimeline = true,
    this.narrowWidth = 760,
    this.onOpenLink,
  });
  final GraphView graph;
  final VoidCallback onClose;
  final GraphFocus? focus;
  final bool showTimeline;
  final double narrowWidth;
  final void Function(String href)? onOpenLink;

  @override
  State<GraphSheet> createState() => _GraphSheetState();
}

class _GraphSheetState extends State<GraphSheet> {
  late GraphFocus? _shown = widget.focus;
  int? _picked;
  bool _summaryOpen = false;
  // Kept while the sheet goes between its narrow and wide frames: the canvas's view and the open
  // node's scroll survive a turned screen.
  final _panel = GlobalKey();
  final _visits = GlobalKey();
  // The strip of versions: the one shown is scrolled into view, at once on the first look.
  final _strip = ScrollController();
  final _chips = <int, GlobalKey>{};
  int? _inView;

  void _showChip(int version, Duration move) {
    if (_inView == version) return;
    final first = _inView == null;
    _inView = version;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final chip = _chips[version]?.currentContext?.findRenderObject();
      if (!mounted || chip == null || !_strip.hasClients) return;
      unawaited(
        _strip.position.ensureVisible(chip, alignment: 0.5, duration: first ? Duration.zero : move),
      );
    });
  }

  @override
  void dispose() {
    _strip.dispose();
    super.dispose();
  }

  @override
  void didUpdateWidget(GraphSheet old) {
    super.didUpdateWidget(old);
    if (widget.focus != null && widget.focus != old.focus) _shown = widget.focus;
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final graph = widget.graph;
    final versions = graph.versions;
    if (versions.isEmpty) return const SizedBox.shrink();
    final latest = versions.last.version;
    final selected = _picked ?? latest;
    final index = math.max(0, versions.indexWhere((v) => v.version == selected));
    final version = versions[index];
    final before = index > 0 ? versions[index - 1] : null;
    final canvas = graphVersionCanvas(before?.definition, version.definition);
    final run = graph.run;
    final runStatus = run.status == 'idle' ? null : run.status;
    // One version and no edit on the side: nothing to choose, and no strip of one card.
    final hasChoice = versions.length > 1 || graph.edits.isNotEmpty;
    if (hasChoice && widget.showTimeline) _showChip(selected, ChatMotion.of(context).move);
    Widget timeline(double chipHeight) => Container(
      key: const ValueKey('graph-timeline'),
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: t.border)),
      ),
      child: SingleChildScrollView(
        controller: _strip,
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: Row(
          children: [
            for (var i = 0; i < versions.length; i++) ...[
              if (i > 0) const SizedBox(width: 6),
              KeyedSubtree(
                key: _chips.putIfAbsent(versions[i].version, GlobalKey.new),
                child: _GraphChip(
                  key: ValueKey('graph-version-${versions[i].version}'),
                  minHeight: chipHeight,
                  selected: versions[i].version == selected,
                  onPressed: () => setState(() => _picked = versions[i].version),
                  tooltip: [versions[i].reason, ...versions[i].diff].whereType<String>().join('\n'),
                  title: l.t('graphVersion', {'count': versions[i].version}),
                  detail: [
                    versions[i].by == 'planner' ? l.t('graphByPlanner') : l.t('graphByEditor'),
                    if (versions[i].trigger != null) l.t('graphTriggers.${versions[i].trigger}'),
                  ].join(' · '),
                ),
              ),
            ],
            for (final e in graph.edits) ...[
              const SizedBox(width: 6),
              _GraphChip(
                minHeight: chipHeight,
                tooltip: [e.reason, ...e.issues, ...e.widens].join('\n'),
                title: e.status == 'refused' ? l.t('graphEditRefused') : l.t('graphEditPending'),
                detail: l.t('graphTriggers.${e.trigger}'),
                borderColor: e.status == 'refused' ? t.danger : t.warn,
              ),
            ],
          ],
        ),
      ),
    );
    final limits = version.limits;
    final editsUsed = versions.where((v) => v.by == 'editor').length;
    final visitsUsed = run.visits.length;
    final note = version.reason ?? str(version.graph, 'thought');
    final rows = <(String, String)>[
      (l.t('graphNodes'), '${version.nodes.length}'),
      (l.t('graphConnections'), '${version.edges.length}'),
      if (limits?['maxNodeVisits'] != null)
        (l.t('graphVisitsPerNode'), '${limits!['maxNodeVisits']}'),
      if (limits?['maxRuns'] != null) (l.t('graphTotalRuns'), '${limits!['maxRuns']}'),
      (
        l.t('graphMaxEdits'),
        graph.maxEdits != null ? '$editsUsed / ${graph.maxEdits}' : '$editsUsed',
      ),
      (
        l.t('graphVisitsUsed'),
        limits?['maxRuns'] != null ? '$visitsUsed / ${limits!['maxRuns']}' : '$visitsUsed',
      ),
    ];
    final small = t.text(size: 13);
    final summaryBody = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        for (final (i, (term, value)) in rows.indexed)
          Padding(
            padding: EdgeInsets.only(top: i == 0 ? 0 : 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Text(term, style: small.copyWith(color: t.muted)),
                ),
                const SizedBox(width: 12),
                Text(
                  value,
                  style: small.copyWith(
                    fontWeight: FontWeight.w600,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
          ),
        if (note != null && note.isNotEmpty)
          Container(
            margin: const EdgeInsets.only(top: 14),
            padding: const EdgeInsets.only(top: 12),
            decoration: BoxDecoration(
              border: Border(top: BorderSide(color: t.border)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Semantics(
                  header: true,
                  child: Text(
                    l.t('graphNote'),
                    style: t.text(size: 12, weight: FontWeight.w500, color: t.muted),
                  ),
                ),
                const SizedBox(height: 4),
                Text(note, style: small.copyWith(height: 1.45)),
              ],
            ),
          ),
        const SizedBox(height: 14),
        Text(l.t('graphPickNode'), style: small.copyWith(color: t.muted)),
      ],
    );
    final shown = _shown;
    final visitsPanel = shown != null && version.nodes.any((n) => n['id'] == shown.nodeId)
        ? GraphVisitsPanel(
            key: ValueKey('graph-visits-${shown.nodeId}#${shown.visit ?? ''}'),
            nodeId: shown.nodeId,
            visit: shown.visit,
            definition: version.definition,
            run: run,
            onClose: () => setState(() => _shown = null),
            onOpenLink: widget.onOpenLink,
          )
        : null;
    final summaryTitle = l.t('graphSummary');
    final header = Container(
      constraints: const BoxConstraints(minHeight: 52),
      padding: const EdgeInsetsDirectional.fromSTEB(16, 4, 8, 4),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: t.border)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Row(
              children: [
                Flexible(
                  child: Semantics(
                    header: true,
                    child: Text(
                      versions.length > 1
                          ? '${l.t('graphOpen')} · '
                                '${l.t('graphVersion', {'count': version.version})}'
                          : l.t('graphOpen'),
                      style: t.text(size: 15, weight: FontWeight.w600),
                      overflow: TextOverflow.ellipsis,
                      maxLines: 1,
                    ),
                  ),
                ),
                // The run's state: never "planned" after it ended.
                if (runStatus != null) ...[
                  const SizedBox(width: 10),
                  _RunState(label: _statusLabel(l, runStatus), color: _statusColor(t, runStatus)),
                ],
              ],
            ),
          ),
          ChatIconButton(icon: Icons.close, tooltip: l.t('close'), onPressed: widget.onClose),
        ],
      ),
    );
    return LayoutBuilder(
      builder: (context, box) {
        final narrow = box.maxWidth < widget.narrowWidth;
        final drawn = GraphCanvas(
          definition: canvas.definition,
          run: run,
          diff: canvas.diff,
          selected: shown?.nodeId,
          narrow: narrow,
          fitKey: version.version,
          onSelect: (id) => setState(() => _shown = (nodeId: id, visit: null)),
        );
        final Widget side;
        if (visitsPanel != null) {
          final panel = SingleChildScrollView(
            key: _visits,
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 16),
            child: visitsPanel,
          );
          side = narrow
              ? ConstrainedBox(
                  constraints: BoxConstraints(maxHeight: box.maxHeight * 0.6),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      border: Border(top: BorderSide(color: t.border)),
                    ),
                    child: panel,
                  ),
                )
              : SizedBox(
                  width: math.min(420, box.maxWidth * 0.45),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      border: BorderDirectional(start: BorderSide(color: t.border)),
                    ),
                    child: panel,
                  ),
                );
        } else if (narrow) {
          // Folded under the canvas (`<details>`): a 44 px header that opens it.
          side = DecoratedBox(
            decoration: BoxDecoration(
              border: Border(top: BorderSide(color: t.border)),
            ),
            child: ConstrainedBox(
              constraints: BoxConstraints(maxHeight: box.maxHeight * 0.4),
              child: SingleChildScrollView(
                padding: EdgeInsets.fromLTRB(16, 0, 16, _summaryOpen ? 12 : 0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Semantics(
                      button: true,
                      expanded: _summaryOpen,
                      child: InkWell(
                        key: const ValueKey('graph-summary'),
                        onTap: () => setState(() => _summaryOpen = !_summaryOpen),
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(minHeight: minTarget),
                          child: Row(
                            children: [
                              Icon(
                                _summaryOpen ? Icons.expand_more : Icons.chevron_right,
                                size: 18,
                                color: t.icon,
                              ),
                              const SizedBox(width: 4),
                              Expanded(
                                child: Text(
                                  summaryTitle,
                                  style: small.copyWith(fontWeight: FontWeight.w600),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                    if (_summaryOpen) summaryBody,
                  ],
                ),
              ),
            ),
          );
        } else {
          side = Container(
            width: 240,
            decoration: BoxDecoration(
              border: BorderDirectional(start: BorderSide(color: t.border)),
            ),
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Semantics(
                    header: true,
                    child: Text(summaryTitle, style: small.copyWith(fontWeight: FontWeight.w600)),
                  ),
                  const SizedBox(height: 10),
                  summaryBody,
                ],
              ),
            ),
          );
        }
        final body = Flex(
          direction: narrow ? Axis.vertical : Axis.horizontal,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(child: drawn),
            side,
          ],
        );
        final panel = Material(
          key: _panel,
          color: t.bg,
          // The chat's text style over Material's: text without a style of its own reads right in
          // every scheme.
          child: DefaultTextStyle(
            style: t.text(),
            // Full screen on a phone: keep the header (and its close button) out from under the
            // status bar and the notch, and the timeline above the home indicator. The panel over a
            // scrim is inset by the same padding further down.
            child: SafeArea(
              top: narrow,
              bottom: narrow,
              left: narrow,
              right: narrow,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  header,
                  Expanded(child: body),
                  if (widget.showTimeline && hasChoice)
                    timeline(narrow || ChatPointerScope.coarseOf(context) ? minTarget : 34),
                ],
              ),
            ),
          ),
        );
        if (narrow) return panel;
        // A panel over the page (`.awr-graph` / `.awr-graph__panel`).
        return ColoredBox(
          color: const Color(0x660F1115),
          child: Padding(
            padding: const EdgeInsets.all(24) + MediaQuery.viewPaddingOf(context),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 1200, maxHeight: 860),
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: t.border),
                    boxShadow: const [
                      BoxShadow(color: Color(0x40000000), offset: Offset(0, 20), blurRadius: 60),
                    ],
                  ),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(13),
                    child: SizedBox.expand(child: panel),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

/// Opens a graph sheet over the chat, following [listenable]: [graphOf] is read again on every
/// change, so the sheet shows the run as it goes. The chat's theme and labels are carried over.
///
/// With [within] (the chat's own context) the sheet takes exactly the chat's box, so it is no
/// bigger than the agent itself; without it, or before that box is laid out, the whole screen.
/// Either way it keeps clear of the status bar, the notch and the home indicator.
Future<void> showGraphSheet(
  BuildContext context, {
  BuildContext? within,
  required GraphView? Function() graphOf,
  Listenable? listenable,
  GraphFocus? focus,
  void Function(String href)? onOpenLink,
}) {
  final theme = AgentChatTheme.of(context);
  final labels = AgentLabels.of(context);
  return Navigator.of(context).push(
    PageRouteBuilder<void>(
      // A narrow box: the sheet fills it. Wider: a panel over a scrim, the chat behind it. Not
      // opaque either way: around the chat's box the page under it still shows.
      opaque: false,
      pageBuilder: (routeContext, _, _) => _GraphArea(
        within: within,
        child: AgentChatThemeScope(
          theme: theme,
          child: AgentLabelsScope(
            labels: labels,
            child: DefaultTextStyle(
              style: theme.text(),
              child: ListenableBuilder(
                listenable: listenable ?? const _Never(),
                builder: (context, _) {
                  final graph = graphOf();
                  if (graph == null) return const SizedBox.shrink();
                  return GraphSheet(
                    graph: graph,
                    focus: focus,
                    onOpenLink: onOpenLink,
                    onClose: () => Navigator.of(routeContext).pop(),
                  );
                },
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/// Places the sheet over [within]'s box (the chat), with the safe-area padding that still falls
/// inside that box: a chat already below the status bar adds none.
class _GraphArea extends StatefulWidget {
  const _GraphArea({required this.within, required this.child});

  final BuildContext? within;
  final Widget child;

  @override
  State<_GraphArea> createState() => _GraphAreaState();
}

class _GraphAreaState extends State<_GraphArea> {
  Rect? _box;

  @override
  void initState() {
    super.initState();
    // Before the first frame the chat is as it was laid out: no jump as the sheet opens.
    _box = _read();
    _watch();
  }

  // While a screen turns or a window is resized, this builds before the chat has its new size:
  // the box is read again after each frame drawn (no frame is asked for by looking).
  void _watch() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final next = _read();
      if (next != _box) setState(() => _box = next);
      _watch();
    });
  }

  Rect? _read() {
    final at = widget.within;
    final box = at != null && at.mounted ? at.findRenderObject() : null;
    if (box is! RenderBox || !box.attached || !box.hasSize) return null;
    return box.localToGlobal(Offset.zero) & box.size;
  }

  @override
  Widget build(BuildContext context) {
    final mq = MediaQuery.of(context);
    final child = widget.child;
    final screen = Offset.zero & mq.size;
    final rect = _box?.intersect(screen);
    if (rect == null || rect.isEmpty) return child;
    EdgeInsets inside(EdgeInsets p) => EdgeInsets.fromLTRB(
      math.max(0, p.left - rect.left),
      math.max(0, p.top - rect.top),
      math.max(0, p.right - (screen.right - rect.right)),
      math.max(0, p.bottom - (screen.bottom - rect.bottom)),
    );
    return Stack(
      children: [
        Positioned.fromRect(
          rect: rect,
          child: MediaQuery(
            data: mq.copyWith(
              size: rect.size,
              padding: inside(mq.padding),
              viewPadding: inside(mq.viewPadding),
            ),
            child: child,
          ),
        ),
      ],
    );
  }
}

class _Never implements Listenable {
  const _Never();
  @override
  void addListener(VoidCallback listener) {}
  @override
  void removeListener(VoidCallback listener) {}
}
