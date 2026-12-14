// The chat's small parts: the usage badge, the context meter, the plan, the status dot, and the
// building blocks the others share (a card, a button of at least 44 px). Every string through
// `AgentLabels`, every colour from `AgentChatTheme`.

import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../state/json.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';

/// The smallest a target is drawn (WCAG 2.5.5 / Apple HIG: 44 px).
const double minTarget = 44;

/// A card of the chat (an approval, a question, a notice).
class ChatCard extends StatelessWidget {
  const ChatCard({super.key, required this.child, this.accent, this.padding});
  final Widget child;
  final Color? accent;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Container(
      padding: padding ?? EdgeInsets.all(t.gap(12)),
      decoration: BoxDecoration(
        color: t.cardBg,
        borderRadius: BorderRadius.circular(t.radiusCard),
        border: Border.all(color: accent ?? t.cardBorder),
        boxShadow: t.shadow,
      ),
      child: child,
    );
  }
}

/// A button of the chat: filled (the action) or outlined, never smaller than [minTarget].
class ChatButton extends StatelessWidget {
  const ChatButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.filled = false,
    this.danger = false,
    this.icon,
    this.tooltip,
    this.selected,
  });
  final String label;
  final VoidCallback? onPressed;
  final bool filled;
  final bool danger;
  final IconData? icon;
  final String? tooltip;

  /// A toggle's state (announced as such).
  final bool? selected;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final on = filled || selected == true;
    final bg = on
        ? (danger ? AgentChatTheme.readableFill(t.danger, t.dangerFg) : t.accentFill)
        : Colors.transparent;
    final fg = on ? (danger ? t.dangerFg : t.accentFg) : (danger ? t.danger : t.fg);
    final button = TextButton(
      onPressed: onPressed,
      style: TextButton.styleFrom(
        minimumSize: const Size(minTarget, minTarget),
        tapTargetSize: MaterialTapTargetSize.padded,
        padding: EdgeInsets.symmetric(horizontal: t.gap(14), vertical: t.gap(8)),
        backgroundColor: bg,
        foregroundColor: fg,
        disabledForegroundColor: t.muted,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(t.radiusControl),
          side: on ? BorderSide.none : BorderSide(color: danger ? t.danger : t.border),
        ),
        textStyle: t.text(weight: FontWeight.w600),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 18), SizedBox(width: t.gap(6))],
          Flexible(child: Text(label, overflow: TextOverflow.ellipsis)),
        ],
      ),
    );
    final withState = selected == null ? button : Semantics(toggled: selected, child: button);
    return tooltip == null ? withState : Tooltip(message: tooltip!, child: withState);
  }
}

/// An icon button with a tooltip (its accessible name), at least [minTarget].
class ChatIconButton extends StatelessWidget {
  const ChatIconButton({
    super.key,
    required this.icon,
    required this.tooltip,
    required this.onPressed,
    this.color,
  });
  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return IconButton(
      icon: Icon(icon),
      tooltip: tooltip,
      color: color ?? t.icon,
      disabledColor: t.muted.withValues(alpha: 0.5),
      constraints: const BoxConstraints(minWidth: minTarget, minHeight: minTarget),
      onPressed: onPressed,
    );
  }
}

/// A progress bar for a model's download / start on the device, 0..1 (`ModelLoadBar`): the
/// runtime's own words beside the percent. Give it `LocalModelController.progress` / `.text`, or
/// the state's `modelLoad`. The web says "Loading model…" when the runtime says nothing; that
/// sentence is in no catalog, so here the percent stands alone ([text] is the host's to give).
class ModelLoadBar extends StatelessWidget {
  const ModelLoadBar({super.key, required this.progress, this.text = ''});
  final double progress;
  final String text;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final value = progress.isNaN ? 0.0 : progress.clamp(0.0, 1.0);
    final pct = (value * 100).round();
    return Semantics(
      container: true,
      label: text.isEmpty ? null : text,
      value: '$pct%',
      liveRegion: false,
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    text,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: t.text(size: t.fontSize * 0.86, color: t.muted),
                  ),
                ),
                SizedBox(width: t.gap(8)),
                Text(
                  '$pct%',
                  style: t.text(size: t.fontSize * 0.86, color: t.muted),
                ),
              ],
            ),
            SizedBox(height: t.gap(4)),
            ClipRRect(
              borderRadius: BorderRadius.circular(999),
              child: LinearProgressIndicator(
                value: value.toDouble(),
                minHeight: 6,
                color: t.accent,
                backgroundColor: t.border,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Tokens by kind: ↑ in ↓ out, thinking, cached (`UsageBadge`). The whole record in its tooltip.
class UsageBadge extends StatelessWidget {
  const UsageBadge({super.key, required this.usage, this.compact = false, this.title});
  final UsageView usage;

  /// Only in ↑ out ↓ (a tight header).
  final bool compact;

  /// The tooltip's first line (`usageTitle` / `totalUsage`).
  final String? title;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final parts = <String>[
      '↑ ${formatTokens(usage.inputTokens)}',
      '↓ ${formatTokens(usage.outputTokens)}',
      if (!compact && usage.reasoningTokens > 0)
        '${formatTokens(usage.reasoningTokens)} ${l.t('tokensThink')}',
      if (!compact && usage.cachedInputTokens > 0)
        '${formatTokens(usage.cachedInputTokens)} ${l.t('tokensCached')}',
    ];
    final detail = [
      ?title,
      '${l.formatNumber(usage.inputTokens)} ${l.t('tokensIn')} + ${l.formatNumber(usage.outputTokens)} ${l.t('tokensOut')} = ${l.formatNumber(usage.totalTokens)}',
      if (usage.reasoningTokens > 0)
        '${l.formatNumber(usage.reasoningTokens)} ${l.t('tokensThink')}',
      if (usage.cachedInputTokens > 0)
        '${l.formatNumber(usage.cachedInputTokens)} ${l.t('tokensCached')}',
    ].join('\n');
    return Tooltip(
      message: detail,
      child: Semantics(
        label: detail,
        excludeSemantics: true,
        child: Text(
          parts.join(' · '),
          style: t.text(size: t.fontSize * 0.86, color: t.muted),
          overflow: TextOverflow.ellipsis,
        ),
      ),
    );
  }
}

/// Where the run's tokens went (`ContextMeter`, the web's): input, output, thinking, prompt-cache
/// hits with their rate; a bar against a budget; the limit that stopped the run; the last
/// compaction; a Compact button. Nothing spent, nothing compacted and no budget: nothing drawn.
class ContextMeter extends StatelessWidget {
  const ContextMeter({
    super.key,
    this.usage,
    this.usedTokens,
    this.budgetTokens,
    this.budget,
    this.compactions = const [],
    this.onCompact,
    this.compacting = false,
  });

  /// The run's tokens by kind (the breakdown row).
  final UsageView? usage;

  /// The tokens the bar counts (default: the usage's total).
  final int? usedTokens;

  /// A budget to draw the bar against (`limits.maxTotalTokens`, a context window).
  final int? budgetTokens;

  /// The limit that stopped the run (the state's `budget`).
  final Json? budget;
  final List<CompactionView> compactions;
  final VoidCallback? onCompact;
  final bool compacting;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final u = usage;
    final used = usedTokens ?? u?.totalTokens ?? 0;
    final budgetTokens = this.budgetTokens;
    if (used == 0 && budget == null && compactions.isEmpty && budgetTokens == null) {
      return const SizedBox.shrink();
    }
    final small = t.text(size: t.fontSize * 0.82, color: t.muted);
    final cached = u?.cachedInputTokens ?? 0;
    final hitRate = (u?.inputTokens ?? 0) > 0 ? ((cached / u!.inputTokens) * 100).round() : 0;
    final share = budgetTokens == null || budgetTokens <= 0
        ? null
        : (used / budgetTokens).clamp(0.0, 1.0);
    final last = compactions.isEmpty ? null : compactions.last;
    final b = budget;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          children: [
            if (u != null)
              Expanded(
                child: Text(
                  [
                    '${l.t('tokensIn')} ${formatTokens(u.inputTokens)}',
                    '${l.t('tokensOut')} ${formatTokens(u.outputTokens)}',
                    if (u.reasoningTokens > 0)
                      '${l.t('tokensThink')} ${formatTokens(u.reasoningTokens)}',
                    '${l.t('tokensCached')} ${formatTokens(cached)}${hitRate > 0 ? ' ($hitRate%)' : ''}',
                  ].join(' · '),
                  key: const ValueKey('context-breakdown'),
                  style: small,
                  overflow: TextOverflow.ellipsis,
                ),
              )
            else
              const Spacer(),
            if (onCompact != null)
              ChatIconButton(
                key: const ValueKey('context-compact'),
                icon: compacting ? Icons.hourglass_top : Icons.compress,
                tooltip: l.t('cmd.compact'),
                onPressed: compacting ? null : onCompact,
              ),
          ],
        ),
        if (share != null)
          Row(
            children: [
              Expanded(
                child: Semantics(
                  label: l.t('contextMeter', {
                    'used': formatTokens(used),
                    'budget': formatTokens(budgetTokens!),
                  }),
                  value: '${(share * 100).round()}%',
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(4),
                    child: LinearProgressIndicator(
                      value: share,
                      minHeight: 6,
                      backgroundColor: t.subtle,
                      color: share >= 1 ? t.danger : (share > 0.85 ? t.warn : t.accent),
                    ),
                  ),
                ),
              ),
              SizedBox(width: t.gap(8)),
              Flexible(
                child: Text(
                  l.t('contextMeter', {
                    'used': formatTokens(used),
                    'budget': formatTokens(budgetTokens),
                  }),
                  style: small,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        if (b != null)
          Padding(
            padding: EdgeInsets.only(top: t.gap(4)),
            child: Text(
              l.t(b['kind'] == 'tool-calls' ? 'contextToolCallLimit' : 'contextTokenLimit', {
                'kind': '${b['kind'] ?? ''}',
                'used': '${b['tokens'] ?? ''}',
                'cap': '${b['cap'] ?? ''}',
              }),
              key: const ValueKey('context-budget'),
              style: small.copyWith(color: t.warn),
            ),
          ),
        if (last != null)
          Padding(
            padding: EdgeInsets.only(top: t.gap(4)),
            child: Text(
              l.t('compacted', {
                'before': formatTokens(last.beforeTokens),
                'after': formatTokens(last.afterTokens),
              }),
              key: const ValueKey('context-compacted'),
              style: small,
            ),
          ),
      ],
    );
  }
}

/// The plan: its thought and its steps in order (`PlanView`).
class PlanStepsView extends StatelessWidget {
  const PlanStepsView({super.key, required this.plan, this.thought, this.replan});
  final PlanView plan;
  final String? thought;
  final ReplanStateView? replan;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final small = t.text(size: t.fontSize * 0.9, color: t.muted);
    final steps = plan.steps;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          header: true,
          child: Text(l.t('planned'), style: t.text(weight: FontWeight.w600)),
        ),
        if ((thought ?? '').trim().isNotEmpty) Text(thought!.trim(), style: small),
        for (var i = 0; i < steps.length; i++)
          Padding(
            padding: EdgeInsets.only(top: t.gap(2)),
            child: Text(
              '${i + 1}. ${steps[i].description}',
              style: t.text(size: t.fontSize * 0.92),
            ),
          ),
        if (replan != null && replan!.mode == 'revise' && replan!.reason.isNotEmpty)
          Padding(
            padding: EdgeInsets.only(top: t.gap(4)),
            child: Text(l.t('replanned', {'reason': replan!.reason}), style: small),
          ),
      ],
    );
  }
}

/// The agent's status as a dot and its word (`status.*`).
class StatusDot extends StatelessWidget {
  const StatusDot({super.key, required this.status, this.showText = true});
  final String status;
  final bool showText;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final color = switch (status) {
      'ready' => t.ok,
      'running' || 'initializing' => t.warn,
      'error' => t.danger,
      _ => t.muted,
    };
    final word = l.t('status.$status');
    return Semantics(
      liveRegion: true,
      label: word,
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(color: color, shape: BoxShape.circle),
          ),
          if (showText) ...[
            SizedBox(width: t.gap(6)),
            Flexible(
              child: Text(
                word,
                style: t.text(size: t.fontSize * 0.86, color: t.muted),
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ],
      ),
    );
  }
}
