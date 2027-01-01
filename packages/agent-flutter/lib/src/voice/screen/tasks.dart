// The background tasks of a conversation by voice (agent-web-react's `voice/VoiceTasks.tsx`,
// `.awr-voicetasklist` of the stylesheet): a row for each with its state in words, how far it is
// and Stop; what waits for the person first, ended ones folded after a few. The voice screen, the
// place above the message box and the column beside a wide chat draw it.

import 'dart:async';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../../l10n/labels.dart';
import '../../state/types.dart';
import '../../theme/theme.dart';
import '../../widgets/direction.dart';
import '../../widgets/format.dart';
import '../../widgets/giving_column.dart';
import '../../widgets/icons.dart';
import '../../widgets/parts.dart';
import '../../widgets/steps.dart' show ChatDisclosure;
import '../session/approvals.dart';
import '../session/tasks.dart';
import '../session/tasks_view.dart';
import '../session/view.dart';
import 'approval.dart';
import 'parts.dart';

class VoiceTaskList extends StatefulWidget {
  const VoiceTaskList({
    super.key,
    required this.tasks,
    this.onStop,
    this.stopping = const {},
    this.compact = false,
    this.ended = false,
    this.titled = true,
    this.onAnswer,
    this.asking,
    this.onNoRoom,
    this.onDismiss,
  });

  /// `VoiceChatSnapshot.tasks`. With none of them nothing is drawn.
  final List<VoiceChatTask> tasks;

  /// Stop a task, at once. Without it there is no Stop.
  final void Function(String id)? onStop;

  /// The tasks the person has stopped.
  final Set<String> stopping;

  /// One line that opens the list, in place of the list.
  final bool compact;

  /// The conversation is over: tasks that still work say that they go on.
  final bool ended;

  /// The list's name over it (not on the voice screen).
  final bool titled;

  /// Draw the card of a task's request in its row: for a place where nothing else shows it.
  final void Function(String id, VoiceApprovalDecision decision)? onAnswer;

  /// The request shown elsewhere already: its row gets no card.
  final String? asking;

  /// A request whose card is higher than what the list scrolls in, so that Allow would be seen
  /// without what it allows: show it elsewhere.
  final void Function(String id)? onNoRoom;

  /// A button that puts the list away, once every task is over.
  final VoidCallback? onDismiss;

  @override
  State<VoiceTaskList> createState() => _VoiceTaskListState();
}

class _VoiceTaskListState extends State<VoiceTaskList> {
  var _open = false;
  var _all = false;
  final _whole = <String>{};
  // The height the list has to scroll in, and the cards in rows that must fit in it.
  double _room = double.infinity;
  final _cards = <String, GlobalKey>{};

  ApprovalView? _requestOf(VoiceChatTask task) {
    if (widget.onAnswer == null) return null;
    if (voiceTaskPhaseOf(task, widget.stopping) != VoiceTaskPhase.approval) return null;
    final request = voiceTaskRequestOf(task, widget.asking);
    return request != null && isPlainRequest(request) ? request : null;
  }

  /// After the frame: a card higher than the room is shown in the chat instead.
  void _measure() {
    if (widget.onNoRoom == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_room.isFinite) return;
      for (final MapEntry(key: id, value: key) in _cards.entries.toList()) {
        final box = key.currentContext?.findRenderObject();
        if (box is RenderBox && box.hasSize && box.size.height > _room) widget.onNoRoom?.call(id);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    if (widget.tasks.isEmpty) return const SizedBox.shrink();
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final em = emOf(context);
    final (:shown, :folded) = voiceTasksViewOf(widget.tasks);
    final summary = voiceTasksSummary(widget.tasks, l);
    final over = widget.tasks.every((task) => task.isOver);
    final first = voiceTaskPhaseOf(shown.first, widget.stopping);
    final small = t.fontSize * 0.93;
    final close = over && widget.onDismiss != null
        ? ChatIconButton(
            key: const ValueKey('voice-tasks-close'),
            icon: AwrIcons.x,
            tooltip: l.t('close'),
            size: ChatPointerScope.coarseOf(context) ? 44 : 32,
            onPressed: widget.onDismiss,
          )
        : null;

    final Widget head;
    if (widget.compact) {
      head = Row(
        spacing: 8,
        children: [
          Expanded(
            child: ChatPressable(
              key: const ValueKey('voice-tasks-line'),
              onPressed: () => setState(() => _open = !_open),
              expanded: _open,
              // What it opens, then how it goes.
              semanticLabel: '${l.t('voice.speakerLine', {'name': l.t('voice.tasks')})} $summary',
              excludeSemantics: true,
              builder: (context, state) => Container(
                constraints: const BoxConstraints(minHeight: 44),
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                foregroundDecoration: chatFocusRing(t, state.focused, 14),
                decoration: BoxDecoration(
                  color: t.composerBg,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: t.border),
                ),
                child: Row(
                  spacing: 10,
                  children: [
                    _PhaseIcon(first),
                    Expanded(
                      child: Text(summary, style: t.text(size: small)),
                    ),
                    AwrIcon(
                      _open ? AwrIcons.chevronUp : AwrIcons.chevron,
                      size: 16,
                      color: t.muted,
                    ),
                  ],
                ),
              ),
            ),
          ),
          ?close,
        ],
      );
    } else {
      head = Row(
        spacing: 8,
        children: [
          Expanded(
            child: Wrap(
              spacing: 0.6 * em,
              crossAxisAlignment: WrapCrossAlignment.end,
              children: [
                if (widget.titled)
                  Semantics(
                    header: true,
                    child: Text(l.t('voice.tasks'), style: t.text(weight: FontWeight.w600)),
                  ),
                Text(
                  summary,
                  style: t.text(size: small, color: widget.titled ? t.muted : null),
                ),
              ],
            ),
          ),
          ?close,
        ],
      );
    }

    final gap = widget.titled ? 8.0 : 6.0;
    final top = [
      head,
      if (widget.ended && !over)
        Text(
          l.t('voice.tasksGoOn'),
          style: t.text(size: small, color: t.muted),
        ),
    ];
    final body = !widget.compact || _open;
    final rows = [
      if (body) ...[
        for (final task in shown) _row(context, task),
        if (_all)
          for (final task in folded) _row(context, task),
        if (folded.isNotEmpty)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: ChatPressable(
              key: const ValueKey('voice-tasks-more'),
              onPressed: () => setState(() => _all = !_all),
              expanded: _all,
              builder: (context, state) => Container(
                constraints: BoxConstraints(
                  minHeight: ChatPointerScope.coarseOf(context) ? 44 : 32,
                  minWidth: ChatPointerScope.coarseOf(context) ? 44 : 0,
                ),
                padding: const EdgeInsets.symmetric(horizontal: 10),
                foregroundDecoration: chatFocusRing(t, state.focused, t.radiusControl),
                child: Center(
                  widthFactor: 1,
                  heightFactor: 1,
                  child: Text(
                    _all ? l.t('fileShowLess') : l.n('voice.tasksMore', folded.length),
                    style: t.text(size: small, color: state.hovered ? t.fg : t.muted),
                  ),
                ),
              ),
            ),
          ),
      ],
    ];
    _cards.removeWhere((id, _) => !shown.any((task) => _requestOf(task)?.id == id));
    _measure();

    Widget column(List<Widget> children) => Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: gap,
      children: children,
    );
    final screen = MediaQuery.sizeOf(context).height;
    final list = Semantics(
      container: true,
      explicitChildNodes: true,
      label: l.t('voice.tasks'),
      child: LayoutBuilder(
        builder: (context, box) {
          final height = box.maxHeight;
          // Where there is room for a few rows the head stays; else all of it scrolls. In a place
          // that scrolls already it is as tall as its rows.
          if (!height.isFinite) {
            _room = double.infinity;
            return column([...top, ...rows]);
          }
          if (height < 9 * em || rows.isEmpty) {
            _room = height;
            return ReachableScroll(child: column([...top, ...rows]));
          }
          _room = height - 3 * em;
          // The rows take what the head leaves; a head of many lines leaves them some.
          return GivingColumn(
            gives: 1,
            gap: gap,
            least: math.min(3 * em, height / 2),
            children: [
              ReachableScroll(child: column(top)),
              ReachableScroll(child: column(rows)),
            ],
          );
        },
      ),
    );
    if (!widget.compact) return list;
    // Over a chat it leaves the room to what is under it: more once it is opened.
    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: _open ? math.min(24 * em, 0.46 * screen) : math.min(11 * em, 0.28 * screen),
      ),
      child: list,
    );
  }

  Widget _row(BuildContext context, VoiceChatTask task) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final phase = voiceTaskPhaseOf(task, widget.stopping);
    final title = voiceTaskTitle(task);
    final live = !task.isOver;
    final progress = live ? voiceTaskProgressText(task, l) : '';
    final request = _requestOf(task);
    final small = t.fontSize * 0.93;
    final quiet = switch (phase) {
      VoiceTaskPhase.queued ||
      VoiceTaskPhase.done ||
      VoiceTaskPhase.stopped ||
      VoiceTaskPhase.stopping => true,
      _ => false,
    };
    final waits = phase == VoiceTaskPhase.approval || phase == VoiceTaskPhase.answer;
    final stop = widget.onStop;
    return Semantics(
      key: ValueKey('voice-task-${task.id}'),
      container: true,
      explicitChildNodes: true,
      child: Container(
        constraints: const BoxConstraints(minHeight: 52),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: t.bg,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: waits ? Color.lerp(t.border, t.warn, 0.55)! : t.border),
        ),
        child: LayoutBuilder(
          builder: (context, box) {
            // A narrow list keeps its width for the titles: the sign alone, as on the bar.
            final narrow = box.maxWidth + 22 <= 23 * emOf(context);
            return Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: 8,
              children: [
                Row(
                  spacing: 10,
                  children: [
                    _PhaseIcon(phase),
                    Expanded(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _title(t, task.id, title),
                          Wrap(
                            spacing: 0.6 * emOf(context),
                            children: [
                              Text(
                                voiceTaskStateText(phase, l),
                                style: t
                                    .text(size: small, color: quiet ? t.muted : null)
                                    .copyWith(height: 1.35),
                              ),
                              if (progress.isNotEmpty)
                                Text(
                                  progress,
                                  style: t.text(size: small, color: t.muted).copyWith(height: 1.35),
                                ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    if (live && stop != null)
                      _StopButton(
                        key: ValueKey('voice-task-stop-${task.id}'),
                        title: title,
                        narrow: narrow,
                        stopping: phase == VoiceTaskPhase.stopping,
                        onPressed: () => stop(task.id),
                      ),
                  ],
                ),
                if (task.result case final result? when !live) _result(context, task.id, result),
                if (request != null) _card(context, request),
              ],
            );
          },
        ),
      ),
    );
  }

  /// A finished task's whole answer, folded away until it is asked for.
  Widget _result(BuildContext context, String id, String result) {
    final t = AgentChatTheme.of(context);
    return ChatDisclosure(
      key: ValueKey('voice-task-result-$id'),
      summary: Text(AgentLabels.of(context).t('graphVisitAnswer')),
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: 14 * emOf(context)),
        child: SingleChildScrollView(
          padding: const EdgeInsets.only(top: 4),
          child: Text(
            result,
            textDirection: directionOf(result),
            style: t.text(size: t.fontSize * 0.93),
          ),
        ),
      ),
    );
  }

  Widget _card(BuildContext context, ApprovalView request) {
    final l = AgentLabels.of(context);
    final helper = request.subagent;
    final role = helper == null ? '' : previewValue(helper['role'] ?? '', 60);
    final input = request.summary ?? previewValue(request.input, 300);
    return KeyedSubtree(
      key: _cards.putIfAbsent(request.id, GlobalKey.new),
      child: VoiceApprovalCard(
        // A press begun on one request never answers the next (the card's key is its request).
        approval: VoiceViewApproval(
          id: request.id,
          question: request.name,
          title: helper == null
              ? null
              : [l.t('subagentHelper'), if (role.isNotEmpty) '“$role”'].join(' '),
          detail: [request.name, input].where((part) => part.isNotEmpty).join('\n'),
          attempt: 0,
          waiting: false,
        ),
        spoken: false,
        onAnswer: widget.onAnswer!,
      ),
    );
  }

  /// One line; when it does not fit, a button that shows the whole of it.
  Widget _title(AgentChatTheme t, String id, String title) {
    final style = t.text(weight: FontWeight.w600).copyWith(height: 1.35);
    final open = _whole.contains(id);
    final direction = directionOf(title);
    return LayoutBuilder(
      builder: (context, box) {
        final painter = TextPainter(
          text: TextSpan(text: title, style: DefaultTextStyle.of(context).style.merge(style)),
          textDirection: direction ?? Directionality.of(context),
          textScaler: MediaQuery.textScalerOf(context),
          maxLines: 1,
        )..layout(maxWidth: box.maxWidth);
        final cut = painter.didExceedMaxLines;
        painter.dispose();
        final words = Text(
          title,
          textDirection: direction,
          maxLines: open ? null : 1,
          overflow: open ? null : TextOverflow.ellipsis,
          style: style,
        );
        if (!cut && !open) return words;
        return ChatPressable(
          onPressed: () => setState(() => open ? _whole.remove(id) : _whole.add(id)),
          expanded: open,
          builder: (context, state) =>
              Container(foregroundDecoration: chatFocusRing(t, state.focused, 4), child: words),
        );
      },
    );
  }
}

/// The sign of a task's state, in its colour.
class _PhaseIcon extends StatelessWidget {
  const _PhaseIcon(this.phase);
  final VoiceTaskPhase phase;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final color = switch (phase) {
      VoiceTaskPhase.working => t.accent,
      VoiceTaskPhase.approval ||
      VoiceTaskPhase.answer ||
      VoiceTaskPhase.trouble ||
      VoiceTaskPhase.unfinished => t.warn,
      VoiceTaskPhase.done => t.ok,
      VoiceTaskPhase.failed => t.danger,
      _ => t.muted,
    };
    return switch (phase) {
      VoiceTaskPhase.working || VoiceTaskPhase.stopping => AwrSpinner(size: 18, color: color),
      _ => AwrIcon(
        switch (phase) {
          VoiceTaskPhase.approval => AwrIcons.shield,
          VoiceTaskPhase.answer => AwrIcons.question,
          VoiceTaskPhase.queued => AwrIcons.clock,
          VoiceTaskPhase.done => AwrIcons.check,
          VoiceTaskPhase.trouble || VoiceTaskPhase.unfinished => AwrIcons.alert,
          VoiceTaskPhase.failed => AwrIcons.x,
          _ => AwrIcons.stop,
        },
        size: 18,
        color: color,
      ),
    };
  }
}

/// Stop of one task: said once; after it the button stays where it is, and does nothing.
class _StopButton extends StatelessWidget {
  const _StopButton({
    super.key,
    required this.title,
    required this.narrow,
    required this.stopping,
    required this.onPressed,
  });
  final String title;
  final bool narrow;
  final bool stopping;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final coarse = ChatPointerScope.coarseOf(context);
    final side = coarse ? 44.0 : (narrow ? 36.0 : 32.0);
    return ChatPressable(
      // Not switched off: the focus stays on it.
      onPressed: () {
        if (!stopping) onPressed();
      },
      tooltip: l.t('stop'),
      semanticLabel: '${l.t('voice.speakerLine', {'name': l.t('stop')})} $title',
      excludeSemantics: true,
      builder: (context, state) => Opacity(
        opacity: stopping ? 0.5 : 1,
        child: Container(
          constraints: BoxConstraints(minWidth: side, minHeight: coarse ? 44 : 32),
          padding: EdgeInsets.symmetric(horizontal: narrow ? 0 : 14, vertical: 4),
          foregroundDecoration: chatFocusRing(t, state.focused, t.radiusControl),
          decoration: BoxDecoration(
            color: t.bg,
            borderRadius: BorderRadius.circular(t.radiusControl),
            border: Border.all(color: t.border),
          ),
          child: Center(
            widthFactor: 1,
            heightFactor: 1,
            child: narrow
                ? AwrIcon(AwrIcons.stop, size: 16, color: t.fg)
                : Text(l.t('stop'), style: t.text(size: t.fontSize * 0.93)),
          ),
        ),
      ),
    );
  }
}

/// What a screen reader is told of the tasks: a change of state, never a step.
class VoiceTasksAnnouncer extends StatefulWidget {
  const VoiceTasksAnnouncer({super.key, required this.tasks, this.stopping = const {}});
  final List<VoiceChatTask> tasks;
  final Set<String> stopping;

  @override
  State<VoiceTasksAnnouncer> createState() => _VoiceTasksAnnouncerState();
}

/// Changes that come together are told together, and one that passes at once not at all.
const _newsMs = 600;

class _VoiceTasksAnnouncerState extends State<VoiceTasksAnnouncer> {
  // What has been told: at first all there is, so that only what changes later is news.
  var _told = const <String, String>{};
  Timer? _timer;
  var _news = '';

  @override
  void initState() {
    super.initState();
    _told = voiceTaskPhases(widget.tasks, widget.stopping);
  }

  @override
  void didUpdateWidget(VoiceTasksAnnouncer old) {
    super.didUpdateWidget(old);
    final before = voiceTaskPhases(old.tasks, old.stopping);
    final now = voiceTaskPhases(widget.tasks, widget.stopping);
    if (_same(before, now)) return;
    _timer?.cancel();
    _timer = Timer(const Duration(milliseconds: _newsMs), _tell);
  }

  static bool _same(Map<String, String> a, Map<String, String> b) =>
      a.length == b.length && a.entries.every((e) => b[e.key] == e.value);

  void _tell() {
    if (!mounted) return;
    final l = AgentLabels.of(context);
    final text = voiceTasksNews(_told, widget.tasks, l, widget.stopping);
    _told = voiceTaskPhases(widget.tasks, widget.stopping);
    // The same words again are told only when the text is another one.
    if (text.isNotEmpty) setState(() => _news = _news == text ? '$text ' : text);
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Semantics(
    key: const ValueKey('voice-tasks-news'),
    container: true,
    liveRegion: true,
    label: _news,
    child: const SizedBox(width: 1, height: 1),
  );
}
