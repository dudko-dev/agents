// A run's steps and their tool calls (`StepList`, `ToolCallRow`): every step numbered against
// the plan as it is now, its streamed text and thoughts, every tool call with its status, its
// arguments and result (a one-line preview, the whole on demand), ≈tokens and its duration.

import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'parts.dart';

/// One tool call.
class ToolCallRow extends StatefulWidget {
  const ToolCallRow({super.key, required this.call, this.showUsage = true});
  final ToolCallView call;
  final bool showUsage;

  @override
  State<ToolCallRow> createState() => _ToolCallRowState();
}

class _ToolCallRowState extends State<ToolCallRow> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final c = widget.call;
    final small = t.text(size: t.fontSize * 0.86, color: t.muted);
    final state = c.calling
        ? SizedBox(
            width: 14,
            height: 14,
            child: CircularProgressIndicator(strokeWidth: 2, color: t.accent),
          )
        : Icon(
            c.ok == false ? Icons.error_outline : Icons.check_circle_outline,
            size: 16,
            color: c.ok == false ? t.danger : t.ok,
          );
    final cost = [
      if (c.inputTokens != null) '≈${formatTokens(c.inputTokens!)}',
      if (c.outputTokens != null) '→ ≈${formatTokens(c.outputTokens!)}',
      if (c.durationMs != null) formatDuration(c.durationMs!),
    ].join(' ');
    final title = [
      c.name,
      if (c.attempt != null) l.t('attemptTag', {'n': c.attempt}),
      if (c.replayed) l.t('replayed'),
      if (c.ok == false) l.t('failed'),
    ].join(' · ');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          button: true,
          expanded: _open,
          child: InkWell(
            onTap: () => setState(() => _open = !_open),
            borderRadius: BorderRadius.circular(t.radiusControl),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: minTarget),
              child: Padding(
                padding: EdgeInsets.symmetric(vertical: t.gap(4)),
                child: Row(
                  children: [
                    state,
                    SizedBox(width: t.gap(8)),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            title,
                            style: t.text(
                              size: t.fontSize * 0.92,
                              weight: FontWeight.w600,
                              mono: true,
                            ),
                            overflow: TextOverflow.ellipsis,
                          ),
                          if (c.input != null)
                            Text(
                              previewValue(c.input),
                              style: small,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                        ],
                      ),
                    ),
                    if (widget.showUsage && cost.isNotEmpty)
                      Padding(
                        padding: EdgeInsets.only(left: t.gap(6)),
                        child: Tooltip(
                          message: l.t('toolCostTitle'),
                          child: Text(cost, style: small),
                        ),
                      ),
                    Icon(_open ? Icons.expand_less : Icons.expand_more, size: 18, color: t.icon),
                  ],
                ),
              ),
            ),
          ),
        ),
        if (_open)
          Padding(
            padding: EdgeInsets.only(left: t.gap(22), bottom: t.gap(6)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _value(t, prettyValue(c.input)),
                if (c.hasOutput) ...[SizedBox(height: t.gap(4)), _value(t, prettyValue(c.output))],
              ],
            ),
          ),
      ],
    );
  }

  Widget _value(AgentChatTheme t, String text) => Container(
    constraints: const BoxConstraints(maxHeight: 240),
    decoration: BoxDecoration(
      color: t.codeBg,
      borderRadius: BorderRadius.circular(t.radiusControl),
    ),
    child: SingleChildScrollView(
      padding: EdgeInsets.all(t.gap(8)),
      child: SelectableText(text, style: t.text(size: t.fontSize * 0.82, mono: true)),
    ),
  );
}

/// A run's steps (`StepList`).
class StepList extends StatelessWidget {
  const StepList({
    super.key,
    required this.steps,
    this.showToolCalls = true,
    this.showThoughts = true,
    this.showUsage = true,
    this.notes = const [],
    this.approvals = const [],
    this.subagents = const [],
    this.toolCallBuilder,
  });
  final List<StepView> steps;
  final bool showToolCalls;
  final bool showThoughts;
  final bool showUsage;
  final List<UserNoteView> notes;
  final List<ApprovalView> approvals;
  final List<SubagentView> subagents;

  /// Draw a tool call yourself (`renderToolCall`): the default row is [fallback].
  final Widget Function(BuildContext context, ToolCallView call, Widget fallback)? toolCallBuilder;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final small = t.text(size: t.fontSize * 0.88, color: t.muted);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final s in steps)
          Padding(
            padding: EdgeInsets.only(top: t.gap(6)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(_place(s), style: small.copyWith(fontWeight: FontWeight.w600)),
                    SizedBox(width: t.gap(6)),
                    Expanded(
                      child: Text(
                        s.step.description,
                        style: t.text(size: t.fontSize * 0.92, weight: FontWeight.w500),
                      ),
                    ),
                    if (s.running)
                      SizedBox(
                        width: 12,
                        height: 12,
                        child: CircularProgressIndicator(strokeWidth: 2, color: t.accent),
                      ),
                    if (s.tier != null)
                      Padding(
                        padding: EdgeInsets.only(left: t.gap(6)),
                        child: Text(l.t('tier.${s.tier}'), style: small),
                      ),
                  ],
                ),
                if (showThoughts && s.reasoning.trim().isNotEmpty)
                  _Thoughts(text: s.reasoning, label: l.t('stepThoughts')),
                if (s.text.trim().isNotEmpty && !s.asAnswer)
                  Padding(
                    padding: EdgeInsets.only(top: t.gap(2)),
                    child: Text(s.text.trim(), style: t.text(size: t.fontSize * 0.9)),
                  ),
                if (showToolCalls)
                  for (final c in s.toolCalls)
                    toolCallBuilder?.call(context, c, ToolCallRow(call: c, showUsage: showUsage)) ??
                        ToolCallRow(call: c, showUsage: showUsage),
                for (final a in approvals.where((a) => a.stepId == s.id && !a.pending))
                  Text(
                    '${a.name}: ${a.status == 'approved'
                        ? l.t('consentAllowed')
                        : (a.reason?.isNotEmpty ?? false)
                        ? l.t('consentDeniedReason', {'reason': a.reason})
                        : l.t('consentDenied')}',
                    style: small.copyWith(color: a.status == 'approved' ? t.ok : t.danger),
                  ),
                for (final sub in subagents.where((x) => x.stepId == s.id))
                  Padding(
                    padding: EdgeInsets.only(left: t.gap(8.0 * sub.depth), top: t.gap(2)),
                    child: Text(
                      '${sub.name}${sub.role != null ? ' (${sub.role})' : ''} · ${l.t('subagentStatus.${sub.status}')} · ${sub.activity}',
                      style: small,
                      overflow: TextOverflow.ellipsis,
                      maxLines: 2,
                    ),
                  ),
                for (final n in notes.where((n) => n.stepId == s.id))
                  Text(
                    '${l.t(n.at == 'round' ? 'noteRound' : 'noteStep')}: ${n.text}',
                    style: small.copyWith(fontStyle: FontStyle.italic),
                  ),
                if (s.replanFailed != null)
                  Text(l.t('replanFailed'), style: small.copyWith(color: t.warn)),
              ],
            ),
          ),
      ],
    );
  }

  /// "2/3" against the plan as it is now; "2" when the server's core gives no total.
  static String _place(StepView s) {
    final i = s.index;
    final n = s.total;
    if (i != null && n != null && i >= 1 && n >= i) return '$i/$n';
    if (i != null && i >= 1) return '$i';
    return '•';
  }
}

class _Thoughts extends StatefulWidget {
  const _Thoughts({required this.text, required this.label});
  final String text;
  final String label;
  @override
  State<_Thoughts> createState() => _ThoughtsState();
}

class _ThoughtsState extends State<_Thoughts> {
  bool _open = false;
  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          button: true,
          expanded: _open,
          child: InkWell(
            onTap: () => setState(() => _open = !_open),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: minTarget),
              child: Row(
                children: [
                  Icon(Icons.psychology_outlined, size: 16, color: t.icon),
                  SizedBox(width: t.gap(6)),
                  Text(
                    widget.label,
                    style: t.text(size: t.fontSize * 0.86, color: t.muted),
                  ),
                  Icon(_open ? Icons.expand_less : Icons.expand_more, size: 16, color: t.icon),
                ],
              ),
            ),
          ),
        ),
        if (_open)
          Text(
            widget.text.trim(),
            style: t.text(size: t.fontSize * 0.86, color: t.muted),
          ),
      ],
    );
  }
}
