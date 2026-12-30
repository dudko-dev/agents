// A run's steps and their tool calls (`StepList`, `ToolCallRow`), drawn as the web chat draws
// them (`.awr-step`, `.awr-tool`): every step with its marker, its place in the plan as it is
// now and its description; the model tier it ran on and its escalations; its thoughts and
// streamed text; every tool call on one row - the tool's name in a code box, its arguments, a
// spinner or "failed", ≈tokens and its duration (the whole input and output on a tap); the
// consent decisions, helpers and the person's notes of the step; what the decision model chose.

import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../state/json.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'icons.dart';
import 'parts.dart';
import 'site_write.dart';
import 'subagents.dart';

const _tabular = [FontFeature.tabularFigures()];

/// A part that opens under its summary (the web's `<details>`): the browser's own triangle
/// before the summary unless [marker] is false (an `inline-flex` summary has none).
class ChatDisclosure extends StatefulWidget {
  const ChatDisclosure({
    super.key,
    required this.summary,
    required this.child,
    this.open,
    this.initiallyOpen = false,
    this.onToggle,
    this.marker = true,
    this.style,
  });
  final Widget summary;
  final Widget child;

  /// Controlled: the owner keeps the state ([onToggle] changes it).
  final bool? open;
  final bool initiallyOpen;
  final ValueChanged<bool>? onToggle;
  final bool marker;
  final TextStyle? style;

  @override
  State<ChatDisclosure> createState() => _ChatDisclosureState();
}

class _ChatDisclosureState extends State<ChatDisclosure> {
  late bool _open = widget.initiallyOpen;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final open = widget.open ?? _open;
    final style = widget.style ?? t.text(size: 12, color: t.muted);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        ChatPressable(
          expanded: open,
          onPressed: () {
            widget.onToggle?.call(!open);
            if (widget.open == null) setState(() => _open = !open);
          },
          builder: (context, state) => Container(
            foregroundDecoration: chatFocusRing(t, state.focused, 4),
            child: DefaultTextStyle.merge(
              style: style,
              child: IconTheme.merge(
                data: IconThemeData(color: style.color),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (widget.marker) ...[
                      CustomPaint(
                        size: Size.square((style.fontSize ?? 12) * 0.66),
                        painter: _Triangle(style.color ?? t.muted, open),
                      ),
                      SizedBox(width: (style.fontSize ?? 12) * 0.5),
                    ],
                    Flexible(child: widget.summary),
                  ],
                ),
              ),
            ),
          ),
        ),
        if (open) widget.child,
      ],
    );
  }
}

class _Triangle extends CustomPainter {
  _Triangle(this.color, this.open);
  final Color color;
  final bool open;

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height;
    final path = Path();
    if (open) {
      path
        ..moveTo(0, h * 0.1)
        ..lineTo(w, h * 0.1)
        ..lineTo(w / 2, h * 0.95);
    } else {
      path
        ..moveTo(w * 0.1, 0)
        ..lineTo(w * 0.95, h / 2)
        ..lineTo(w * 0.1, h);
    }
    canvas.drawPath(path..close(), Paint()..color = color);
  }

  @override
  bool shouldRepaint(_Triangle old) => old.color != color || old.open != open;
}

/// A small pill (`.awr-tool__tag`, `.awr-step__tier`).
class ChatTag extends StatelessWidget {
  const ChatTag(this.text, {super.key, this.color, this.tooltip});
  final String text;
  final Color? color;
  final String? tooltip;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final tag = Container(
      padding: const EdgeInsets.symmetric(horizontal: 6),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color ?? t.border),
      ),
      child: Text(
        text,
        maxLines: 1,
        style: t.text(size: 11, color: color ?? t.muted).copyWith(height: 16 / 11),
      ),
    );
    return tooltip == null ? tag : Tooltip(message: tooltip!, child: tag);
  }
}

/// One tool call.
class ToolCallRow extends StatefulWidget {
  const ToolCallRow({
    super.key,
    required this.call,
    this.showUsage = true,
    this.showTiers = true,
    this.live = true,
  });
  final ToolCallView call;

  /// False: the run is gone (an interrupted answer) - a call that had not answered does not spin.
  final bool live;
  final bool showUsage;

  /// The "attempt 1" and "not run again" tags of a step that was handed to a stronger model.
  final bool showTiers;

  @override
  State<ToolCallRow> createState() => _ToolCallRowState();
}

class _ToolCallRowState extends State<ToolCallRow> {
  bool _open = false;

  // The details' text, made once per value: the row is rebuilt with every piece of the answer, and
  // a value (never changed in place: the state copies what changes) may be a whole file.
  final _details = <String, ({Object? value, String text})>{};

  String _detailsOf(String slot, Object? value) {
    final had = _details[slot];
    if (had != null && identical(had.value, value)) return had.text;
    final text = prettyValue(value);
    _details[slot] = (value: value, text: text);
    return text;
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final c = widget.call;
    // A call of a turn read again that had no result is not one that failed.
    final unfinished = c.unfinished;
    final failed = !unfinished && !c.calling && c.ok == false;
    final costStyle = t.text(size: 11, color: t.muted).copyWith(fontFeatures: _tabular);
    final cost = !widget.showUsage
        ? ''
        : [
            if ((c.inputTokens ?? 0) > 0) '≈${formatTokens(c.inputTokens!)} ${l.t('tokensIn')}',
            if ((c.outputTokens ?? 0) > 0) '≈${formatTokens(c.outputTokens!)} ${l.t('tokensOut')}',
            if (c.durationMs != null) formatDuration(c.durationMs!),
          ].join(' · ');
    final args = toolInputPreview(c.name, c.input);
    final earlier = widget.showTiers && c.attempt != null;
    final marks = <Widget>[
      if (c.calling && widget.live) AwrSpinner(size: 12, color: t.accent),
      if (failed) Text(l.t('failed'), style: t.text(size: 11, color: t.danger)),
      if (unfinished) Text(l.t('toolUnfinished'), style: t.text(size: 11, color: t.muted)),
      if (widget.showTiers && c.replayed) ChatTag(l.t('replayed'), tooltip: l.t('replayedTitle')),
      if (earlier) ChatTag(l.t('attemptTag', {'n': c.attempt})),
      if (c.json['app'] != null) ChatTag(l.t('appTag')),
    ];
    final costText = cost.isEmpty
        ? null
        : Tooltip(
            message: l.t('toolCostTitle'),
            child: Text(cost, maxLines: 1, style: costStyle),
          );
    final label = [
      c.name,
      if (earlier) l.t('attemptTag', {'n': c.attempt}),
      if (c.replayed) l.t('replayed'),
      if (failed) l.t('failed'),
      if (unfinished) l.t('toolUnfinished'),
    ].join(' · ');
    // `.awr-tool__row`: the arguments take the room left on the line (from nothing), and the
    // cost goes to the next line when the name and it do not fit.
    final row = _ToolRowLayout(
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            AwrIcon(AwrIcons.tool, size: 13, color: t.muted),
            const SizedBox(width: 6),
            Flexible(child: ChatToolName(c.name, failed: failed)),
          ],
        ),
        Text(
          args,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: t.text(size: 13, color: t.muted),
        ),
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (var i = 0; i < marks.length; i++) ...[
              if (i > 0) const SizedBox(width: 6),
              marks[i],
            ],
          ],
        ),
        costText ?? const SizedBox.shrink(),
      ],
    );
    return Opacity(
      opacity: earlier ? 0.7 : 1,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          ChatPressable(
            expanded: _open,
            semanticLabel: label,
            onPressed: () => setState(() => _open = !_open),
            builder: (context, state) =>
                Container(foregroundDecoration: chatFocusRing(t, state.focused, 6), child: row),
          ),
          if (_open)
            Padding(
              padding: const EdgeInsets.only(left: 19, top: 4, bottom: 2),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _value(t, _detailsOf('input', c.input)),
                  if (c.hasOutput) ...[
                    const SizedBox(height: 4),
                    _value(t, _detailsOf('output', c.output)),
                  ],
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _value(AgentChatTheme t, String text) => Container(
    constraints: const BoxConstraints(maxHeight: 240),
    decoration: BoxDecoration(color: t.subtle, borderRadius: BorderRadius.circular(6)),
    child: SingleChildScrollView(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      child: SelectableText(text, style: t.text(size: 12, mono: true)),
    ),
  );
}

/// A message the person sent while the run went, where it reached the agent (`.awr-note`).
class UserNoteRow extends StatelessWidget {
  const UserNoteRow({super.key, required this.note});
  final UserNoteView note;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final where = l.t(switch (note.at) {
      'round' => 'noteRound',
      'final' => 'noteFinal',
      _ => 'noteStep',
    });
    return Container(
      margin: const EdgeInsets.only(top: 4),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: t.subtle,
        borderRadius: const BorderRadius.horizontal(right: Radius.circular(6)),
        border: Border(left: BorderSide(color: t.accent, width: 3)),
      ),
      child: Row(
        children: [
          AwrIcon(AwrIcons.send, size: 12, color: t.accent),
          const SizedBox(width: 6),
          Expanded(
            child: Text.rich(
              TextSpan(
                children: [
                  TextSpan(
                    text: '$where ',
                    style: TextStyle(color: t.muted),
                  ),
                  TextSpan(text: note.text),
                ],
              ),
              style: t.text(size: 12.5),
            ),
          ),
        ],
      ),
    );
  }
}

/// "decision model: continue (0.93)" / "decision model fell back: low confidence (0.41 < 0.8)"
/// (`decisionNote`).
String decisionNote(Json d, AgentLabels l) {
  String p(Object? v) => v is num ? v.toStringAsFixed(2) : '';
  if (d['accepted'] == true) {
    return l.t('decisionAccepted', {
      'choice': '${d['choice'] ?? ''}',
      'confidence': p(d['confidence']),
    });
  }
  final reason = switch (d['reason']) {
    'low-confidence' => l.t('decision.lowConfidence'),
    'invalid-choice' => l.t('decision.invalidChoice'),
    'invalid-confidence' => l.t('decision.invalidConfidence'),
    'error' => l.t('decision.error'),
    'timeout' => l.t('decision.timeout'),
    'needs-model' => l.t('decision.needsModel'),
    _ => '',
  };
  final detail = d['reason'] == 'low-confidence' && d['confidence'] is num
      ? ' (${p(d['confidence'])} < ${p(d['threshold'])})'
      : '';
  return l.t('decisionFellBack', {'reason': '$reason$detail'});
}

String _tierName(AgentLabels l, Object? tier) => switch (tier) {
  'light' || 'standard' || 'strong' => l.t('tier.$tier'),
  _ => '${tier ?? ''}',
};

String _escalationReason(AgentLabels l, Object? reason) => switch (reason) {
  'blocked' => l.t('escalation.blocked'),
  'empty-result' => l.t('escalation.emptyResult'),
  'tool-arguments' => l.t('escalation.toolArguments'),
  'output-cut' => l.t('escalation.outputCut'),
  'error' => l.t('escalation.error'),
  _ => '${reason ?? ''}',
};

/// A run's steps (`StepList`).
class StepList extends StatelessWidget {
  const StepList({
    super.key,
    required this.steps,
    this.showToolCalls = true,
    this.showThoughts = true,
    this.showUsage = true,
    this.showTiers = true,
    this.showDecisions = true,
    this.showReplanFailed = true,
    this.showSubagents = true,
    this.showNotes = true,
    this.live = true,
    this.notes = const [],
    this.approvals = const [],
    this.subagents = const [],
    this.onStopSubagent,
    this.toolCallBuilder,
    this.blockedText,
  });
  final List<StepView> steps;
  final bool showToolCalls;
  final bool showThoughts;
  final bool showUsage;

  /// The tier a step ran on, its model, its escalations and the attempt tags of its calls.
  final bool showTiers;

  /// What the decision model chose under the step it decided after.
  final bool showDecisions;

  /// The warning under a step after which the replanner failed.
  final bool showReplanFailed;

  /// The helpers a step started, as a tree under it.
  final bool showSubagents;

  /// What the person said while the run went, under the step it reached.
  final bool showNotes;

  /// False: the answer was interrupted ([ChatMessageView.interrupted]).
  final bool live;
  final List<UserNoteView> notes;
  final List<ApprovalView> approvals;
  final List<SubagentView> subagents;
  final void Function(String id)? onStopSubagent;

  /// Draw a tool call yourself (`renderToolCall`): the default row is [fallback].
  final Widget Function(BuildContext context, ToolCallView call, Widget fallback)? toolCallBuilder;

  /// What a blocked step says of itself, in the host's words (its summary may be the raw error of
  /// the model's call). Null: the summary as it is.
  final String Function(String summary)? blockedText;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final ids = {for (final s in steps) s.id};
    // What belongs to no step drawn here goes after the steps (the web's loose rows).
    final looseAgents = [
      for (final x in subagents)
        if (x.stepId == null || !ids.contains(x.stepId)) x,
    ];
    final looseNotes = [
      for (final n in notes)
        if (n.stepId == null || !ids.contains(n.stepId)) n,
    ];
    final rows = <Widget>[
      for (final s in steps) _step(context, s),
      if (showSubagents && looseAgents.isNotEmpty)
        SubagentTree(subagents: looseAgents, onStop: onStopSubagent, showUsage: showUsage),
      if (showNotes)
        for (final n in looseNotes) UserNoteRow(note: n),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 0; i < rows.length; i++) ...[if (i > 0) SizedBox(height: t.gap(8)), rows[i]],
      ],
    );
  }

  Widget _step(BuildContext context, StepView s) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final place = _place(s);
    final marker = s.running
        ? AwrSpinner(size: 14, color: t.muted)
        : s.blocked
        ? AwrIcon(AwrIcons.alert, size: 14, color: t.danger)
        : AwrIcon(AwrIcons.check, size: 14, color: t.ok);
    final escalations = objs(s.json, 'escalations');
    final decisions = objs(s.json, 'decisions');
    final own = [
      for (final a in approvals)
        if (a.stepId == s.id && !a.pending) a,
    ];
    final helpers = [
      for (final x in subagents)
        if (x.stepId == s.id) x,
    ];
    final said = [
      for (final n in notes)
        if (n.stepId == s.id) n,
    ];
    Widget inset(Widget child) => Padding(padding: const EdgeInsets.only(left: 24), child: child);
    final parts = <Widget>[
      Row(
        children: [
          marker,
          const SizedBox(width: 8),
          if (place != null) ...[
            Text(
              place,
              maxLines: 1,
              softWrap: false,
              style: t.text(size: 12, color: t.muted).copyWith(fontFeatures: _tabular),
            ),
            const SizedBox(width: 8),
          ],
          Expanded(
            child: Text(plainText(s.step.description), style: t.text(weight: FontWeight.w500)),
          ),
        ],
      ),
      if (showTiers && s.tier != null)
        inset(
          Row(
            children: [
              ChatTag(
                _tierName(l, s.tier),
                color: s.tier == 'strong' ? t.accent : null,
                tooltip: switch (s.json['tierReason']) {
                  'planned' => l.t('tierReason.planned'),
                  'default' => l.t('tierReason.default'),
                  'fallback' => l.t('tierReason.fallback'),
                  _ => null,
                },
              ),
              if (s.model != null) ...[
                const SizedBox(width: 6),
                Flexible(
                  child: Text(
                    s.model!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: t.text(size: 11, color: t.muted, mono: true),
                  ),
                ),
              ],
            ],
          ),
        ),
      if (showTiers)
        for (final e in escalations)
          inset(
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(top: 3),
                      child: AwrIcon(AwrIcons.arrowUp, size: 12, color: t.warn),
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        l.t('escalated', {
                          'from': _tierName(l, e['from']),
                          'to': _tierName(l, e['to']),
                          'reason': _escalationReason(l, e['reason']),
                        }),
                        style: t.text(size: 13, color: t.warn),
                      ),
                    ),
                  ],
                ),
                if ('${e['text'] ?? ''}'.trim().isNotEmpty)
                  ChatDisclosure(
                    summary: Text(l.t('escalatedAttemptText')),
                    child: Padding(
                      padding: const EdgeInsets.only(left: 12, top: 2),
                      child: Text('${e['text']}'.trim(), style: t.text(size: 12, color: t.muted)),
                    ),
                  ),
              ],
            ),
          ),
      if (showThoughts && s.reasoning.trim().isNotEmpty)
        inset(
          ChatThought(
            label: l.t('stepThoughts'),
            text: s.reasoning.trim(),
            initiallyOpen: s.running && s.text.isEmpty,
          ),
        ),
      if (s.text.trim().isNotEmpty && !s.asAnswer)
        inset(Text(s.text.trim(), style: t.text(color: t.muted))),
      if (showToolCalls && s.toolCalls.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(left: 24, top: 2),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              for (var i = 0; i < s.toolCalls.length; i++) ...[
                if (i > 0) const SizedBox(height: 4),
                () {
                  final c = s.toolCalls[i];
                  final row = ToolCallRow(
                    call: c,
                    showUsage: showUsage,
                    showTiers: showTiers,
                    live: live,
                  );
                  return toolCallBuilder?.call(context, c, row) ?? row;
                }(),
              ],
            ],
          ),
        ),
      if (own.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(left: 24, top: 2),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              for (var i = 0; i < own.length; i++) ...[
                if (i > 0) const SizedBox(height: 4),
                _approval(context, own[i]),
              ],
            ],
          ),
        ),
      if (showSubagents && helpers.isNotEmpty)
        // `.awr-subagents`: margin 2px 0 0 24px.
        Padding(
          padding: const EdgeInsets.only(left: 24, top: 2),
          child: SubagentTree(subagents: helpers, onStop: onStopSubagent, showUsage: showUsage),
        ),
      if (showNotes && said.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 2),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [for (final n in said) UserNoteRow(note: n)],
          ),
        ),
      if (s.blocked && (s.summary ?? '').isNotEmpty)
        inset(Text(blockedText?.call(s.summary!) ?? s.summary!, style: t.text(color: t.danger))),
      if (showReplanFailed && s.replanFailed != null)
        inset(
          Tooltip(
            message: s.replanFailed!,
            child: Row(
              children: [
                AwrIcon(AwrIcons.alert, size: 12, color: t.warn),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(l.t('replanFailed'), style: t.text(size: 13, color: t.warn)),
                ),
              ],
            ),
          ),
        ),
      if (showDecisions)
        for (final d in decisions)
          inset(
            Text(
              decisionNote(d, l),
              style: t.text(size: 11, color: d['accepted'] == true ? t.muted : t.warn),
            ),
          ),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 0; i < parts.length; i++) ...[if (i > 0) SizedBox(height: t.gap(4)), parts[i]],
      ],
    );
  }

  /// A consent decision of the step (`.awr-tool--approval-*`).
  Widget _approval(BuildContext context, ApprovalView a) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final allowed = a.status == 'approved';
    final words = a.unanswered
        ? l.t('consentUnanswered')
        : allowed
        ? l.t('consentAllowed')
        : (a.reason?.isNotEmpty ?? false)
        ? l.t('consentDeniedReason', {'reason': a.reason})
        : l.t('consentDenied');
    // A site's row names the site, whole, on as many lines as it takes; a change to one, the
    // method too.
    final write = a.siteWrite;
    final host = a.site?.host ?? (write == null ? null : '${write.host} · ${write.method}');
    return Semantics(
      label: host == null ? '${a.name}: $words' : '${a.name} $host: $words',
      excludeSemantics: true,
      child: Row(
        children: [
          AwrIcon(
            AwrIcons.shield,
            size: 13,
            color: a.unanswered
                ? t.muted
                : allowed
                ? t.ok
                : t.danger,
          ),
          const SizedBox(width: 6),
          Flexible(flex: 0, child: ChatToolName(a.name)),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              host == null ? words : '$host · $words',
              maxLines: host == null ? 1 : null,
              overflow: host == null ? TextOverflow.ellipsis : null,
              style: t.text(size: 13, color: allowed ? t.muted : t.danger),
            ),
          ),
        ],
      ),
    );
  }

  /// "2/3" against the plan as it is now; "2" when the server's core gives no total
  /// (`stepPosition`).
  static String? _place(StepView s) {
    final i = s.index;
    final n = s.total;
    if (i != null && n != null && i >= 1 && n >= i) return '$i/$n';
    if (i != null && i >= 0 && n == null) return '${i + 1}';
    if (i != null && i >= 1) return '$i';
    return null;
  }
}

/// Thoughts under their word (`.awr-thought`): the brain, the label, and - opened - the text in
/// italics beside a rule.
class ChatThought extends StatelessWidget {
  const ChatThought({
    super.key,
    required this.label,
    required this.text,
    this.initiallyOpen = false,
  });
  final String label;
  final String text;
  final bool initiallyOpen;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return ChatDisclosure(
      marker: false,
      initiallyOpen: initiallyOpen,
      style: t.text(size: 13, color: t.muted),
      summary: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          const AwrIcon(AwrIcons.brain, size: 13),
          const SizedBox(width: 4),
          Flexible(child: Text(label)),
        ],
      ),
      child: Container(
        margin: const EdgeInsets.only(top: 4),
        padding: const EdgeInsets.only(left: 8),
        decoration: BoxDecoration(
          border: Border(left: BorderSide(color: t.border, width: 2)),
        ),
        child: Text(
          text,
          style: t.text(size: 13, color: t.muted).copyWith(fontStyle: FontStyle.italic),
        ),
      ),
    );
  }
}

/// The layout of a tool call's row (`.awr-tool__row`: a wrapping flex row, 6 px apart): the icon
/// and name, the arguments (`flex: 1 1 0` - they take what is left and shrink to nothing first),
/// the marks, the cost at the end - on a line of its own, at the end, when the rest leaves it no
/// room. It answers intrinsic sizes, so a card around it can be as wide as its widest row.
class _ToolRowLayout extends MultiChildRenderObjectWidget {
  const _ToolRowLayout({required super.children});

  @override
  RenderObject createRenderObject(BuildContext context) => _RenderToolRow();
}

class _ToolRowParentData extends ContainerBoxParentData<RenderBox> {}

class _RenderToolRow extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, _ToolRowParentData>,
        RenderBoxContainerDefaultsMixin<RenderBox, _ToolRowParentData> {
  static const double _gap = 6;

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! _ToolRowParentData) child.parentData = _ToolRowParentData();
  }

  List<RenderBox> get _parts => getChildrenAsList();

  @override
  double computeMinIntrinsicWidth(double height) => _parts.first.getMinIntrinsicWidth(height);

  @override
  double computeMaxIntrinsicWidth(double height) {
    var width = 0.0;
    for (final c in _parts) {
      final w = c.getMaxIntrinsicWidth(height);
      if (w > 0) width += (width > 0 ? _gap : 0) + w;
    }
    return width;
  }

  @override
  double computeMinIntrinsicHeight(double width) => computeMaxIntrinsicHeight(width);

  @override
  double computeMaxIntrinsicHeight(double width) => _layout(BoxConstraints(maxWidth: width)).height;

  @override
  Size computeDryLayout(BoxConstraints constraints) => _layout(constraints);

  Size _layout(BoxConstraints constraints, {bool place = false}) {
    final [lead, args, marks, cost] = _parts;
    Size measure(RenderBox c, BoxConstraints k) {
      if (place) {
        c.layout(k, parentUsesSize: true);
        return c.size;
      }
      return c.getDryLayout(k);
    }

    final max = constraints.maxWidth;
    final loose = BoxConstraints(maxWidth: max);
    final marksSize = measure(marks, loose);
    final costSize = measure(cost, loose);
    final marksRoom = marksSize.width > 0 ? marksSize.width + _gap : 0.0;
    final costRoom = costSize.width > 0 ? costSize.width + _gap : 0.0;
    final leadSize = measure(lead, BoxConstraints(maxWidth: math.max(0, max - marksRoom)));
    final wraps = costRoom > 0 && leadSize.width + marksRoom + costRoom > max;
    final left = max - leadSize.width - _gap - marksRoom - (wraps ? 0 : costRoom);
    final argsSize = measure(
      args,
      max.isFinite ? BoxConstraints.tightFor(width: math.max(0, left)) : const BoxConstraints(),
    );
    final width = max.isFinite
        ? max
        : leadSize.width + _gap + argsSize.width + marksRoom + costRoom;
    final line = [
      leadSize.height,
      argsSize.height,
      marksSize.height,
      if (!wraps) costSize.height,
    ].reduce(math.max);
    final height = line + (wraps ? _gap + costSize.height : 0);
    if (place) {
      void at(RenderBox c, double x, double y) =>
          (c.parentData! as _ToolRowParentData).offset = Offset(x, y);
      at(lead, 0, (line - leadSize.height) / 2);
      final argsLeft = leadSize.width + _gap;
      at(args, argsLeft, (line - argsSize.height) / 2);
      final afterArgs = argsLeft + argsSize.width;
      at(marks, afterArgs + (marksSize.width > 0 ? _gap : 0), (line - marksSize.height) / 2);
      at(cost, width - costSize.width, wraps ? line + _gap : (line - costSize.height) / 2);
    }
    return constraints.constrain(Size(width, height));
  }

  @override
  void performLayout() => size = _layout(constraints, place: true);

  @override
  void paint(PaintingContext context, Offset offset) => defaultPaint(context, offset);

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      defaultHitTestChildren(result, position: position);
}
