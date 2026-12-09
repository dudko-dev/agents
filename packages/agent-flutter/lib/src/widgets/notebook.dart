// The agent's notebook and the memory's cards (ports of the React package's `LearnedSkills` and
// `MemoryCard`). A lesson is listed by its name, when it applies, its revision and where it came
// from - never its instructions - with Forget (the agent's own lessons only: the core refuses a
// host's skill). A memory card is one fact the host's app remembered, changed or forgot, as a card
// in the answer, with Undo; the package keeps no memory of its own - the host decides which tool
// calls are memory (`AgentChat.toolCardBuilder`), what Undo does and when it is undone. Every text
// is drawn as text.

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'parts.dart';

/// The notebook: the agent's own lessons, each with Forget.
class LearnedSkills extends StatelessWidget {
  const LearnedSkills({
    super.key,
    required this.lessons,
    this.onForget,
    this.showSources = true,
    this.showTitle = true,
    this.empty,
  });

  /// `AgentSnapshot.learned`.
  final List<LessonView> lessons;

  /// Forget one (`controller.forgetSkill`); null: no button.
  final Future<Object?> Function(String name)? onForget;
  final bool showSources;
  final bool showTitle;
  final Widget? empty;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (showTitle)
          Semantics(
            header: true,
            child: Row(
              children: [
                Icon(Icons.menu_book_outlined, size: 16, color: t.icon),
                SizedBox(width: t.gap(6)),
                Text(l.t('notebookTitle'), style: t.text(weight: FontWeight.w700)),
                if (lessons.isNotEmpty) ...[
                  SizedBox(width: t.gap(6)),
                  Text('${lessons.length}', style: t.text(color: t.muted)),
                ],
              ],
            ),
          ),
        if (lessons.isEmpty)
          empty ??
              Padding(
                padding: EdgeInsets.only(top: t.gap(6)),
                child: Text(l.t('notebookEmpty'), style: t.text(color: t.muted)),
              ),
        for (final lesson in lessons)
          Padding(
            key: ValueKey('lesson-${lesson.name}'),
            padding: EdgeInsets.only(top: t.gap(8)),
            child: ChatCard(
              padding: EdgeInsets.fromLTRB(t.gap(12), t.gap(6), t.gap(4), t.gap(8)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Wrap(
                          spacing: t.gap(6),
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            Text(lesson.name, style: t.text(mono: true, weight: FontWeight.w600)),
                            if (lesson.revision > 1)
                              Text(
                                l.t('notebookRevision', {'n': lesson.revision}),
                                style: t.text(size: t.fontSize * 0.82, color: t.muted),
                              ),
                          ],
                        ),
                      ),
                      if (onForget != null)
                        ChatIconButton(
                          icon: Icons.close,
                          tooltip: '${l.t('notebookForget')}: ${lesson.name}',
                          onPressed: () => unawaited(onForget!(lesson.name)),
                        ),
                    ],
                  ),
                  Text(lesson.description, style: t.text()),
                  if (showSources && lesson.sources.isNotEmpty)
                    Padding(
                      padding: EdgeInsets.only(top: t.gap(2)),
                      child: Text(
                        '${l.t('notebookFrom')} ${lesson.sources.join(', ')}',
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

/// What a memory card says happened.
enum MemoryKind { saved, updated, forgotten }

/// One fact the host remembered, changed or forgot, with Undo.
class MemoryCard extends StatefulWidget {
  const MemoryCard({
    super.key,
    required this.kind,
    required this.text,
    this.onUndo,
    this.undone = false,
    this.problem,
  });
  final MemoryKind kind;

  /// The fact: as saved or changed to, or as it was when forgotten. Drawn as text.
  final String text;

  /// Take it back - the host does the work. Null: no button.
  final Future<Object?> Function()? onUndo;

  /// It has been taken back (the host knows): "Undone" in place of the button.
  final bool undone;

  /// Why the last Undo did not go through, in the host's words.
  final String? problem;

  @override
  State<MemoryCard> createState() => _MemoryCardState();
}

class _MemoryCardState extends State<MemoryCard> {
  bool _busy = false;

  Future<void> _undo() async {
    final undo = widget.onUndo;
    if (undo == null || _busy) return;
    setState(() => _busy = true);
    try {
      await undo();
    } catch (_) {
      // The host says why through `problem`.
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final label = switch (widget.kind) {
      MemoryKind.saved => l.t('memorySaved'),
      MemoryKind.updated => l.t('memoryUpdated'),
      MemoryKind.forgotten => l.t('memoryForgotten'),
    };
    return ChatCard(
      padding: EdgeInsets.fromLTRB(t.gap(12), t.gap(6), t.gap(6), t.gap(6)),
      child: Row(
        children: [
          Icon(Icons.bookmark_border, size: 16, color: t.icon),
          SizedBox(width: t.gap(8)),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: t.text(size: t.fontSize * 0.82, color: t.muted),
                ),
                Text(
                  widget.text,
                  style: t.text().copyWith(
                    decoration: widget.undone ? TextDecoration.lineThrough : null,
                  ),
                ),
                if (widget.problem != null)
                  Semantics(
                    liveRegion: true,
                    child: Text(
                      widget.problem!,
                      style: t.text(size: t.fontSize * 0.82, color: t.danger),
                    ),
                  ),
              ],
            ),
          ),
          if (widget.undone)
            Text(l.t('memoryUndone'), style: t.text(color: t.muted))
          else if (widget.onUndo != null)
            Semantics(
              label: '${l.t('memoryUndo')}: ${widget.text}',
              button: true,
              excludeSemantics: true,
              child: ChatButton(label: l.t('memoryUndo'), onPressed: _busy ? null : _undo),
            ),
        ],
      ),
    );
  }
}
