// Settings → Memory's notes (the app's `MemorySection`, "What the assistant remembers"): the
// count, every note newest first with who wrote it and when, Delete, and "Tell the assistant
// something to remember" - the person's own note, checked by the same guards as the assistant's.

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'facts.dart';
import 'store.dart';

/// A refused note in the app's words (`mem.err.*`).
String factProblemText(FactProblem p) => switch (p) {
  FactProblem.empty => 'Write the note first.',
  FactProblem.long =>
    'A note can be up to ${memoryLimits.maxChars} characters. Split it into shorter ones.',
  FactProblem.secret => 'This looks like a password or a key. Memory never keeps one.',
  FactProblem.card => 'This looks like a card number. Memory never keeps one.',
  FactProblem.duplicate => 'This is remembered already.',
  FactProblem.full || FactProblem.tokens => 'The notes are full. Delete one to make room.',
  FactProblem.missing => 'This note is no longer in memory.',
};

const _months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

String _date(int ms) {
  final d = DateTime.fromMillisecondsSinceEpoch(ms);
  return '${_months[d.month - 1]} ${d.day}, ${d.year}';
}

class MemoryNotesCard extends StatefulWidget {
  const MemoryNotesCard({super.key, required this.store});
  final FactsStore store;

  @override
  State<MemoryNotesCard> createState() => _MemoryNotesCardState();
}

class _MemoryNotesCardState extends State<MemoryNotesCard> {
  bool _adding = false;
  String _draft = '';
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    unawaited(widget.store.load());
  }

  Future<void> _add() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final r = await widget.store.add(_draft, FactBy.person);
      if (!mounted) return;
      setState(() {
        if (r.ok) {
          _draft = '';
          _error = null;
          _adding = false;
        } else {
          _error = factProblemText(r.problem!);
        }
      });
    } catch (_) {
      if (mounted) setState(() => _error = 'This could not be saved. Try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final facts = widget.store.newest;
    final full = facts.length >= memoryLimits.maxFacts;
    return AppCard(
      key: const ValueKey('memory-notes'),
      child: Gapped(
        gap: 10,
        children: [
          Row(
            children: [
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text(
                    'What the assistant remembers',
                    style: bodyText(look, weight: FontWeight.w600),
                  ),
                ),
              ),
              AppBadge('Notes: ${facts.length} of ${memoryLimits.maxFacts}'),
            ],
          ),
          const Lead(
            'Notes it took in your chats: your projects, decisions, preferences. They go to the '
            'model with each request.',
          ),
          if (widget.store.loaded && facts.isEmpty)
            const Lead(
              'No notes yet. The assistant writes one when something will help in a later chat.',
            ),
          for (final f in facts)
            Container(
              key: ValueKey('memory-note-${f.id}'),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: look.card,
                border: Border.all(color: look.border),
                borderRadius: BorderRadius.circular(look.radius),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(f.text, style: bodyText(look)),
                        const SizedBox(height: 4),
                        Text(
                          f.by == FactBy.person
                              ? 'Told by you · ${_date(f.edited ?? f.at)}'
                              : 'Noted by the assistant · ${_date(f.edited ?? f.at)}',
                          style: look.text(size: 13, color: look.muted),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  AppButton(
                    key: ValueKey('memory-delete-${f.id}'),
                    label: 'Delete',
                    small: true,
                    ghost: true,
                    onPressed: () => unawaited(widget.store.remove(f.id)),
                  ),
                ],
              ),
            ),
          if (full)
            const Lead('The notes are full. Delete one to make room.')
          else
            DetailsCard(
              key: const ValueKey('memory-add'),
              open: _adding,
              onToggle: (v) => setState(() => _adding = v),
              summary: Text(
                'Tell the assistant something to remember',
                style: bodyText(look, weight: FontWeight.w600),
              ),
              children: [
                Field(
                  label: 'What should it remember?',
                  child: TextBox(
                    key: const ValueKey('memory-add-input'),
                    value: _draft,
                    app: true,
                    semanticLabel: 'What should it remember?',
                    onChanged: (v) => setState(() {
                      _draft = v;
                      _error = null;
                    }),
                    onSubmitted: () => unawaited(_add()),
                  ),
                ),
                Lead(
                  'One short note, for example "I use metric units" or "The garden project is '
                  'due in May". Up to ${memoryLimits.maxChars} characters.',
                ),
                if (_error case final e?)
                  Text(
                    e,
                    key: const ValueKey('memory-add-error'),
                    style: look.text(color: look.danger),
                  ),
                Align(
                  alignment: Alignment.centerLeft,
                  child: AppButton(
                    key: const ValueKey('memory-add-save'),
                    label: 'Add',
                    primary: true,
                    onPressed: _busy || _draft.trim().isEmpty ? null : () => unawaited(_add()),
                  ),
                ),
              ],
            ),
        ],
      ),
    );
  }
}
