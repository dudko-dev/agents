// The graph of agents of a run in the Orchestrator mode (the React package's `GraphSheet`,
// `GraphVisits` and the activity's visit rows), read-only: the nodes in layers from the entry with
// their live status, the edges with the ones that fired, the versions of the graph (the planner's,
// then each edit; picking one draws it with what changed - added nodes marked, removed ones as
// ghosts), the edits refused or waiting, a summary of the graph, and each node's visits - what it
// was handed (a reviewer's notes among them), its steps and tool calls, its answer (Markdown), the
// route it took and why, its tokens and time, the error in full. No editor: nothing here changes
// the graph.

import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../state/json.dart';
import '../state/pipeline_state.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'markdown_view.dart';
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

// ── the canvas ─────────────────────────────────────────────────────────────

const double _cardW = 176;
const double _cardH = 88;
const double _gapX = 28;
const double _gapY = 56;
const double _pad = 20;

/// Where each node of [definition] is drawn: layers by distance from the entry (top to bottom), a
/// layer's nodes side by side in the definition's order, centred. A node no edge reaches (a ghost
/// of a removed one) goes in a layer of its own at the end. Pure.
({Map<String, Offset> positions, Size size}) graphLayout(Json definition) {
  final nodes = [for (final n in objs(definition, 'nodes')) '${n['id']}'];
  if (nodes.isEmpty) return (positions: const {}, size: Size.zero);
  final out = <String, List<String>>{};
  for (final e in objs(definition, 'edges')) {
    (out['${e['from']}'] ??= []).add('${e['to']}');
  }
  final entry = definition['entry'] is String ? definition['entry'] as String : nodes.first;
  final depth = <String, int>{entry: 0};
  final queue = [entry];
  while (queue.isNotEmpty) {
    final id = queue.removeAt(0);
    for (final to in out[id] ?? const <String>[]) {
      if (depth.containsKey(to) || !nodes.contains(to)) continue;
      depth[to] = depth[id]! + 1;
      queue.add(to);
    }
  }
  final deepest = depth.values.fold<int>(0, math.max);
  final layers = <int, List<String>>{};
  for (final id in nodes) {
    (layers[depth[id] ?? deepest + 1] ??= []).add(id);
  }
  final keys = layers.keys.toList()..sort();
  final widest = layers.values.map((l) => l.length).fold<int>(1, math.max);
  final width = _pad * 2 + widest * _cardW + (widest - 1) * _gapX;
  final positions = <String, Offset>{};
  for (var row = 0; row < keys.length; row++) {
    final layer = layers[keys[row]]!;
    final span = layer.length * _cardW + (layer.length - 1) * _gapX;
    final left = (width - span) / 2;
    for (var i = 0; i < layer.length; i++) {
      positions[layer[i]] = Offset(left + i * (_cardW + _gapX), _pad + row * (_cardH + _gapY));
    }
  }
  return (
    positions: positions,
    size: Size(width, _pad * 2 + keys.length * _cardH + (keys.length - 1) * _gapY),
  );
}

/// The graph drawn read-only: node cards with their status and visits, edges with those that
/// fired. A tap on a node selects it ([onSelect]).
class GraphCanvas extends StatelessWidget {
  const GraphCanvas({
    super.key,
    required this.definition,
    required this.run,
    this.diff,
    this.selected,
    this.onSelect,
  });
  final Json definition;
  final PipelineRunView run;
  final GraphVersionDiff? diff;
  final String? selected;
  final void Function(String nodeId)? onSelect;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final layout = graphLayout(definition);
    final ended = run.status != 'running' && run.status != 'idle';
    final visited = {for (final v in run.visits) v.nodeId};
    // The run's decisions are by edge id; a version's edges are matched by what they join.
    final fired = <String, int>{};
    final live = <String>{};
    run.edges.forEach((_, e) {
      final edge = asJsonObject(e)!;
      final key = '${edge['from']}→${edge['to']}';
      fired[key] = (fired[key] ?? 0) + ((edge['count'] as num?)?.toInt() ?? 0);
      if (edge['live'] == true) live.add(key);
    });
    final cards = <Widget>[];
    for (final n in objs(definition, 'nodes')) {
      final id = '${n['id']}';
      final at = layout.positions[id]!;
      final removed = diff?.removedNodes.contains(id) ?? false;
      final added = diff?.addedNodes.contains(id) ?? false;
      final changed = diff?.changedNodes.contains(id) ?? false;
      final status = run.nodeStatus(id);
      final visits = run.nodeVisits(id);
      final notRun = ended && !visited.contains(id) && !removed;
      final review = pipelineKindOf(n) == 'review';
      final shown = notRun
          ? l.t('graphNotRun')
          : switch (status) {
              'running' || 'done' || 'failed' => _statusLabel(l, status),
              _ => '',
            };
      final color = removed ? t.muted : _statusColor(t, status);
      final name = _nameOf(definition, id);
      final mark = removed
          ? '− '
          : added
          ? '+ '
          : changed
          ? '~ '
          : '';
      cards.add(
        Positioned(
          left: at.dx,
          top: at.dy,
          width: _cardW,
          height: _cardH,
          child: Semantics(
            button: onSelect != null,
            selected: selected == id,
            label: [
              '$mark$name',
              if (shown.isNotEmpty) shown,
              if (visits > 0) l.n('graphVisits', visits),
            ].join(', '),
            excludeSemantics: true,
            child: Opacity(
              opacity: removed || notRun ? 0.6 : 1,
              child: Material(
                color: t.cardBg,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(t.radiusCard),
                  side: BorderSide(
                    color: selected == id
                        ? t.focus
                        : added
                        ? t.accent
                        : (status == 'idle' || status == 'waiting' ? t.cardBorder : color),
                    width: selected == id || status == 'running' ? 2 : 1,
                  ),
                ),
                child: InkWell(
                  key: ValueKey('graph-node-$id'),
                  borderRadius: BorderRadius.circular(t.radiusCard),
                  onTap: onSelect == null || removed ? null : () => onSelect!(id),
                  child: Padding(
                    padding: EdgeInsets.all(t.gap(8)),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(
                              review ? Icons.rate_review_outlined : Icons.smart_toy_outlined,
                              size: 14,
                              color: t.icon,
                            ),
                            SizedBox(width: t.gap(4)),
                            Expanded(
                              child: Text(
                                '$mark$name',
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: t
                                    .text(
                                      size: t.fontSize * 0.9,
                                      weight: FontWeight.w600,
                                      color: t.fg,
                                    )
                                    .copyWith(
                                      decoration: removed ? TextDecoration.lineThrough : null,
                                    ),
                              ),
                            ),
                          ],
                        ),
                        const Spacer(),
                        Row(
                          children: [
                            if (shown.isNotEmpty)
                              Flexible(
                                child: GraphStatusTag(
                                  label: shown,
                                  color: notRun ? t.muted : color,
                                ),
                              ),
                            if (shown.isNotEmpty && visits > 0) SizedBox(width: t.gap(6)),
                            if (visits > 0)
                              Flexible(
                                child: Text(
                                  l.n('graphVisits', visits),
                                  overflow: TextOverflow.ellipsis,
                                  style: t.text(size: t.fontSize * 0.8, color: t.fg),
                                ),
                              ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    }
    final edges = [
      for (final e in objs(definition, 'edges'))
        (
          from: '${e['from']}',
          to: '${e['to']}',
          label: _edgeLabel(e),
          fired: (fired['${e['from']}→${e['to']}'] ?? 0) > 0,
          live: live.contains('${e['from']}→${e['to']}'),
        ),
    ];
    return SizedBox(
      width: layout.size.width,
      height: layout.size.height,
      child: Stack(
        children: [
          Positioned.fill(
            child: CustomPaint(
              painter: _EdgePainter(
                edges: edges,
                positions: layout.positions,
                idle: t.border,
                fired: t.accent,
                labelStyle: t.text(size: t.fontSize * 0.74, color: t.muted),
                textDirection: Directionality.of(context),
              ),
            ),
          ),
          ...cards,
        ],
      ),
    );
  }
}

/// A node's kind in a definition the Orchestrator made (`pipelineNodeKind`).
String pipelineKindOf(Json node) {
  final o = obj(obj(node, 'settings'), 'orchestrator');
  final kind = o?['kind'];
  return kind == 'review' || kind == 'human' ? kind as String : 'agent';
}

String? _edgeLabel(Json edge) {
  final when = obj(edge, 'when');
  return switch (when?['kind']) {
    'route' => '${when!['label']}',
    'contains' => '"${when!['text']}"',
    'otherwise' => 'otherwise',
    _ => null,
  };
}

class _EdgePainter extends CustomPainter {
  _EdgePainter({
    required this.edges,
    required this.positions,
    required this.idle,
    required this.fired,
    required this.labelStyle,
    required this.textDirection,
  });
  final List<({String from, String to, String? label, bool fired, bool live})> edges;
  final Map<String, Offset> positions;
  final Color idle;
  final Color fired;
  final TextStyle labelStyle;
  final TextDirection textDirection;

  @override
  void paint(Canvas canvas, Size size) {
    var loops = 0;
    for (final e in edges) {
      final a = positions[e.from];
      final b = positions[e.to];
      if (a == null || b == null) continue;
      final paint = Paint()
        ..color = e.fired ? fired : idle
        ..strokeWidth = e.live ? 2.5 : (e.fired ? 1.8 : 1.2)
        ..style = PaintingStyle.stroke;
      final path = Path();
      Offset end;
      Offset mid;
      Offset dir;
      if (b.dy > a.dy) {
        // Down a layer (or more): from the bottom of the source to the top of the target.
        final start = Offset(a.dx + _cardW / 2, a.dy + _cardH);
        end = Offset(b.dx + _cardW / 2, b.dy);
        final bend = (end.dy - start.dy) / 2;
        path
          ..moveTo(start.dx, start.dy)
          ..cubicTo(start.dx, start.dy + bend, end.dx, end.dy - bend, end.dx, end.dy);
        mid = Offset((start.dx + end.dx) / 2, (start.dy + end.dy) / 2);
        dir = const Offset(0, 1);
      } else {
        // Back up (a loop) or across: out of the source's right side, round, into the target's.
        loops += 1;
        final out = 18.0 + 10 * loops;
        final start = Offset(a.dx + _cardW, a.dy + _cardH * 0.65);
        end = Offset(b.dx + _cardW, b.dy + _cardH * 0.35);
        final x = math.max(start.dx, end.dx) + out;
        path
          ..moveTo(start.dx, start.dy)
          ..cubicTo(x, start.dy, x, end.dy, end.dx, end.dy);
        mid = Offset(x - out * 0.25, (start.dy + end.dy) / 2);
        dir = const Offset(-1, 0);
      }
      canvas.drawPath(path, paint);
      // The arrowhead.
      final head = Path()
        ..moveTo(end.dx, end.dy)
        ..lineTo(end.dx - dir.dx * 7 - dir.dy * 4, end.dy - dir.dy * 7 + dir.dx * 4)
        ..lineTo(end.dx - dir.dx * 7 + dir.dy * 4, end.dy - dir.dy * 7 - dir.dx * 4)
        ..close();
      canvas.drawPath(head, Paint()..color = paint.color);
      final label = e.label;
      if (label != null && label.isNotEmpty) {
        final tp = TextPainter(
          text: TextSpan(text: label, style: labelStyle),
          textDirection: textDirection,
          maxLines: 1,
          ellipsis: '…',
        )..layout(maxWidth: 120);
        tp.paint(canvas, Offset(mid.dx + 4, mid.dy - tp.height / 2));
      }
    }
  }

  @override
  bool shouldRepaint(_EdgePainter old) =>
      !listEquals(old.edges, edges) ||
      !mapEquals(old.positions, positions) ||
      old.idle != idle ||
      old.fired != fired;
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
                          s.description,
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

/// The graph of agents a run in the Orchestrator mode laid out (`GraphSheet`): the canvas, the
/// version timeline, the edits refused or waiting, a summary, and a node's visits once one is
/// picked (or [focus]). Under [narrowWidth] everything is in one column.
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
    final timeline = Wrap(
      spacing: t.gap(6),
      runSpacing: t.gap(6),
      children: [
        for (var i = 0; i < versions.length; i++)
          ChatButton(
            key: ValueKey('graph-version-${versions[i].version}'),
            selected: versions[i].version == selected,
            onPressed: () => setState(() => _picked = versions[i].version),
            tooltip: [versions[i].reason, ...versions[i].diff].whereType<String>().join('\n'),
            label: [
              l.t('graphVersion', {'count': versions[i].version}),
              versions[i].by == 'planner' ? l.t('graphByPlanner') : l.t('graphByEditor'),
              if (versions[i].trigger != null) l.t('graphTriggers.${versions[i].trigger}'),
              // The run, beside the newest version: never "planned" after it ended.
              if (i == versions.length - 1 && runStatus != null) _statusLabel(l, runStatus),
            ].join(' · '),
          ),
        for (final e in graph.edits)
          Tooltip(
            message: [e.reason, ...e.issues, ...e.widens].join('\n'),
            child: Container(
              constraints: const BoxConstraints(minHeight: minTarget),
              padding: EdgeInsets.symmetric(horizontal: t.gap(10), vertical: t.gap(6)),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(t.radiusControl),
                border: Border.all(color: e.status == 'refused' ? t.danger : t.warn),
              ),
              child: Text(
                '${e.status == 'refused' ? l.t('graphEditRefused') : l.t('graphEditPending')} · ${l.t('graphTriggers.${e.trigger}')}',
                style: t.text(
                  size: t.fontSize * 0.86,
                  color: e.status == 'refused' ? t.danger : t.warn,
                ),
              ),
            ),
          ),
      ],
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
    final summary = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Semantics(
          header: true,
          child: Text(l.t('graphSummary'), style: t.text(weight: FontWeight.w700)),
        ),
        SizedBox(height: t.gap(6)),
        for (final (term, value) in rows)
          Padding(
            padding: EdgeInsets.symmetric(vertical: t.gap(2)),
            child: Row(
              children: [
                Expanded(
                  child: Text(term, style: t.text(color: t.muted)),
                ),
                Text(value, style: t.text(weight: FontWeight.w600)),
              ],
            ),
          ),
        if (note != null && note.isNotEmpty) ...[
          SizedBox(height: t.gap(8)),
          Semantics(
            header: true,
            child: Text(l.t('graphNote'), style: t.text(weight: FontWeight.w600)),
          ),
          Text(note, style: t.text(size: t.fontSize * 0.9)),
        ],
        SizedBox(height: t.gap(8)),
        Text(
          l.t('graphPickNode'),
          style: t.text(size: t.fontSize * 0.86, color: t.muted),
        ),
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
    final drawn = GraphCanvas(
      definition: canvas.definition,
      run: run,
      diff: canvas.diff,
      selected: shown?.nodeId,
      onSelect: (id) => setState(() => _shown = (nodeId: id, visit: null)),
    );
    final header = Container(
      constraints: const BoxConstraints(minHeight: 52),
      padding: EdgeInsets.symmetric(horizontal: t.gap(12)),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: t.border)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Semantics(
              header: true,
              child: Text(
                '${l.t('graphOpen')} · ${l.t('graphVersion', {'count': version.version})}',
                style: t.text(weight: FontWeight.w700),
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ),
          ChatIconButton(icon: Icons.close, tooltip: l.t('close'), onPressed: widget.onClose),
        ],
      ),
    );
    Widget canvasBox(double? height) => Container(
      height: height,
      decoration: BoxDecoration(
        color: t.subtle,
        borderRadius: BorderRadius.circular(t.radiusCard),
        border: Border.all(color: t.border),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(t.radiusCard),
        // Centred in its box; scrolled both ways when it is larger.
        child: LayoutBuilder(
          builder: (context, box) => SingleChildScrollView(
            scrollDirection: Axis.vertical,
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: ConstrainedBox(
                constraints: BoxConstraints(
                  minWidth: box.maxWidth.isFinite ? box.maxWidth : 0,
                  minHeight: box.maxHeight.isFinite ? box.maxHeight : 0,
                ),
                child: Align(alignment: Alignment.topCenter, child: drawn),
              ),
            ),
          ),
        ),
      ),
    );
    return LayoutBuilder(
      builder: (context, box) {
        final narrow = box.maxWidth < widget.narrowWidth;
        final side = Padding(
          padding: EdgeInsets.all(t.gap(12)),
          child:
              visitsPanel ??
              (narrow ? GraphFold(title: Text(l.t('graphSummary')), child: summary) : summary),
        );
        final body = narrow
            ? ListView(
                padding: EdgeInsets.all(t.gap(12)),
                children: [
                  canvasBox(math.min(graphLayout(canvas.definition).size.height + 2, 420)),
                  if (widget.showTimeline) ...[SizedBox(height: t.gap(10)), timeline],
                  side,
                ],
              )
            : Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(
                    child: Padding(
                      padding: EdgeInsets.all(t.gap(12)),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Expanded(child: canvasBox(null)),
                          if (widget.showTimeline) ...[SizedBox(height: t.gap(10)), timeline],
                        ],
                      ),
                    ),
                  ),
                  SizedBox(
                    width: 380,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        border: Border(left: BorderSide(color: t.border)),
                      ),
                      child: SingleChildScrollView(child: side),
                    ),
                  ),
                ],
              );
        return Material(
          color: t.bg,
          // The chat's text style over Material's: text without a style of its own reads right in
          // every scheme.
          child: DefaultTextStyle(
            style: t.text(),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                header,
                Expanded(child: body),
              ],
            ),
          ),
        );
      },
    );
  }
}

/// Opens a graph sheet over the chat (a full-screen route), following [listenable]: [graphOf] is
/// read again on every change, so the sheet shows the run as it goes. The chat's theme and labels
/// are carried over.
Future<void> showGraphSheet(
  BuildContext context, {
  required GraphView? Function() graphOf,
  Listenable? listenable,
  GraphFocus? focus,
  void Function(String href)? onOpenLink,
}) {
  final theme = AgentChatTheme.of(context);
  final labels = AgentLabels.of(context);
  return Navigator.of(context).push(
    PageRouteBuilder<void>(
      opaque: true,
      pageBuilder: (routeContext, _, _) => AgentChatThemeScope(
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
  );
}

class _Never implements Listenable {
  const _Never();
  @override
  void addListener(VoidCallback listener) {}
  @override
  void removeListener(VoidCallback listener) {}
}
