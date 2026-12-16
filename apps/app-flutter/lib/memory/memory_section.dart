// Settings → Memory as the app draws it (`ui/settings/MemorySection.tsx`): what the memory is,
// "Remember between chats", what the assistant remembers (the count, each note a card with who
// wrote it and when, Edit in place and Delete), what it has learned (the count, each lesson a
// card: its name, when it applies, its version and date, where it came from, View and Delete),
// then - behind a quiet button - a note of the person's own, "Forget everything" and what a
// backup and "Delete everything" do with them. Every change goes through the stores' checks.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'facts.dart';
import 'store.dart';
import '../app/i18n.dart';

/// A refused note in the app's words (`mem.err.*`).
String factProblemText(FactProblem p) => switch (p) {
  FactProblem.empty => tr('mem.err.empty'),
  FactProblem.long => tr('mem.err.long', {'max': memoryLimits.maxChars}),
  FactProblem.secret => tr('mem.err.secret'),
  FactProblem.card => tr('mem.err.card'),
  FactProblem.duplicate => tr('mem.err.duplicate'),
  FactProblem.full || FactProblem.tokens => tr('mem.err.full'),
  FactProblem.missing => tr('mem.err.missing'),
};

/// How many lessons the notebook keeps (the core's default, the app's `LESSON_LIMITS`).
const maxLessons = defaultMaxLearnedSkills;

/// `formatDateTime`: "Dec 15, 2026, 3:04 PM" in English (Intl's medium date, short time), the
/// language's own way in another.
String memoryDate(int ms) => trDateTime(DateTime.fromMillisecondsSinceEpoch(ms));

TextStyle _body(DemoLook look, {double size = 16, FontWeight? weight, Color? color}) =>
    bodyText(look, size: size, weight: weight, color: color).copyWith(height: 1.55);

/// `.subsection-title`: an h3 of 16 px, 650 - 8 px more above it, its 1em margin below.
class _Subsection extends StatelessWidget {
  const _Subsection(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 8, bottom: 16),
    child: Semantics(
      header: true,
      child: Text(text, style: _body(DemoLook.read(context), weight: const FontWeight(650))),
    ),
  );
}

/// `.muted.small` / `.hint`: 14 px, muted.
class _Small extends StatelessWidget {
  const _Small(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Text(text, style: _body(look, size: 14, color: look.muted));
  }
}

/// `.error`: 15 px, the danger colour, announced.
class _Error extends StatelessWidget {
  const _Error(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Semantics(
      liveRegion: true,
      child: Text(text, style: _body(look, size: 15, color: look.danger)),
    );
  }
}

/// `.prow__actions`: the buttons in a row that wraps, 8 px apart.
Widget _actions(List<Widget> buttons) => Wrap(spacing: 8, runSpacing: 8, children: buttons);

class MemorySection extends StatefulWidget {
  const MemorySection({
    super.key,
    required this.enabled,
    required this.onEnabled,
    required this.facts,
    required this.lessons,
    this.lessonDetails,
    this.onForget,
    required this.onForgetAll,
  });

  final bool enabled;
  final ValueChanged<bool> onEnabled;
  final FactsStore facts;

  /// The notebook as the agent has it (`AgentSnapshot.learned`).
  final List<LessonView> lessons;

  /// The lessons as kept (their date and steps); null: not shown.
  final Future<List<Skill>> Function()? lessonDetails;
  final Future<Object?> Function(String name)? onForget;
  final VoidCallback onForgetAll;

  @override
  State<MemorySection> createState() => _MemorySectionState();
}

class _MemorySectionState extends State<MemorySection> {
  Map<String, Skill> _details = const {};
  String _read = '';

  @override
  void initState() {
    super.initState();
    unawaited(widget.facts.load());
    _readDetails();
  }

  @override
  void didUpdateWidget(MemorySection old) {
    super.didUpdateWidget(old);
    _readDetails();
  }

  /// The lessons' dates and steps, read again whenever the notebook changed.
  void _readDetails() {
    final read = widget.lessonDetails;
    final key = [for (final l in widget.lessons) '${l.name}:${l.revision}'].join(',');
    if (read == null || key == _read) return;
    _read = key;
    unawaited(
      read()
          .then((skills) {
            if (mounted) setState(() => _details = {for (final s in skills) s.name: s});
          })
          .catchError((Object _) {}),
    );
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final facts = widget.facts.newest;
    final full = facts.length >= memoryLimits.maxFacts;
    final lessons = widget.lessons;
    return Gapped(
      key: const ValueKey('memory'),
      gap: 12,
      children: [
        SectionTitle(tr('mem.title')),
        Lead(tr('mem.lead'), size: 16),
        Gapped(
          gap: 12,
          children: [
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Row(
                children: [
                  Expanded(
                    child: Text(tr('mem.on'), style: _body(look, weight: const FontWeight(650))),
                  ),
                  const SizedBox(width: 12),
                  AppSwitch(
                    key: const ValueKey('check-learning'),
                    value: widget.enabled,
                    onChanged: widget.onEnabled,
                    semanticLabel: tr('mem.on'),
                  ),
                ],
              ),
            ),
            if (!widget.enabled) AppNote(tr('mem.off')),
          ],
        ),
        _Subsection(tr('mem.notesTitle')),
        _Small(tr('mem.notesLead')),
        _Small(
          tr('mem.count', {'count': facts.length, 'max': memoryLimits.maxFacts}),
          key: const ValueKey('memory-count'),
        ),
        if (full) AppNote(tr('mem.err.full')),
        if (widget.facts.loaded && facts.isEmpty)
          Text(tr('mem.none'), style: _body(look, color: look.muted)),
        if (facts.isNotEmpty)
          Gapped(
            key: const ValueKey('memory-notes'),
            gap: 10,
            children: [
              for (final f in facts)
                _FactRow(
                  key: ValueKey('memory-note-${f.id}:${f.text}'),
                  fact: f,
                  store: widget.facts,
                ),
            ],
          ),
        _Subsection(tr('mem.lessonsTitle')),
        _Small(tr('mem.lessonsLead')),
        _Small(
          tr('mem.lessonsCount', {'count': lessons.length, 'max': maxLessons}),
          key: const ValueKey('lessons-count'),
        ),
        if (lessons.isEmpty) Text(tr('mem.lessonsNone'), style: _body(look, color: look.muted)),
        if (lessons.isNotEmpty)
          Gapped(
            key: const ValueKey('memory-lessons'),
            gap: 10,
            children: [
              for (final l in lessons)
                _LessonRow(
                  key: ValueKey('memory-lesson-${l.name}:${l.revision}'),
                  lesson: l,
                  kept: _details[l.name],
                  onForget: widget.onForget,
                ),
            ],
          ),
        // Keyed: the form stays open (and its draft kept) while the lists above it change.
        _AddNote(key: const ValueKey('memory-tell'), store: widget.facts, full: full),
        if (facts.isNotEmpty || lessons.isNotEmpty)
          _actions([
            AppButton(
              key: const ValueKey('memory-forget-all'),
              label: tr('mem.forgetAll'),
              danger: true,
              onPressed: widget.onForgetAll,
            ),
          ]),
        _Small(tr('mem.data')),
      ],
    );
  }
}

/// One note (`FactRow`): its text, who wrote it and when, Edit (in place) and Delete.
class _FactRow extends StatefulWidget {
  const _FactRow({super.key, required this.fact, required this.store});
  final Fact fact;
  final FactsStore store;
  @override
  State<_FactRow> createState() => _FactRowState();
}

class _FactRowState extends State<_FactRow> {
  bool _editing = false;
  bool _busy = false;
  String _draft = '';
  String? _problem;

  Future<void> _save() async {
    setState(() => _busy = true);
    String? problem;
    try {
      final r = await widget.store.update(widget.fact.id, _draft);
      if (!r.ok) problem = factProblemText(r.problem!);
    } catch (_) {
      problem = tr('mem.err.failed');
    }
    if (!mounted) return;
    setState(() {
      _busy = false;
      _problem = problem;
      if (problem == null) _editing = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final f = widget.fact;
    final id = f.id;
    return AppCard(
      child: _editing
          ? Gapped(
              gap: 12,
              children: [
                Text(tr('mem.editLabel'), style: _body(look, weight: const FontWeight(550))),
                TextBox(
                  key: ValueKey('memory-edit-input-$id'),
                  value: _draft,
                  app: true,
                  invalid: _problem != null,
                  semanticLabel: tr('mem.editLabel'),
                  onChanged: (v) => setState(() => _draft = v),
                  onSubmitted: _busy ? null : () => unawaited(_save()),
                ),
                if (_problem case final p?) _Error(p, key: ValueKey('memory-edit-error-$id')),
                _actions([
                  AppButton(
                    key: ValueKey('memory-edit-save-$id'),
                    label: tr('tune.save'),
                    small: true,
                    primary: true,
                    onPressed: _busy ? null : () => unawaited(_save()),
                  ),
                  AppButton(
                    key: ValueKey('memory-edit-cancel-$id'),
                    label: tr('common.cancel'),
                    small: true,
                    onPressed: _busy
                        ? null
                        : () => setState(() {
                            _problem = null;
                            _editing = false;
                          }),
                  ),
                ]),
              ],
            )
          : Gapped(
              gap: 8,
              children: [
                // What the assistant or the person wrote: text, never markup.
                Text(f.text, style: _body(look)),
                _Small(
                  tr(f.by == FactBy.person ? 'mem.byYou' : 'mem.byAssistant', {
                    'date': memoryDate(f.edited ?? f.at),
                  }),
                ),
                _actions([
                  Semantics(
                    label: tr('fl.a11y.edit', {'what': f.text}),
                    child: AppButton(
                      key: ValueKey('memory-edit-$id'),
                      label: tr('srv.edit'),
                      small: true,
                      onPressed: () => setState(() {
                        _draft = f.text;
                        _problem = null;
                        _editing = true;
                      }),
                    ),
                  ),
                  Semantics(
                    label: tr('fl.a11y.delete', {'what': f.text}),
                    child: AppButton(
                      key: ValueKey('memory-delete-$id'),
                      label: tr('common.delete'),
                      small: true,
                      danger: true,
                      onPressed: () => unawaited(widget.store.remove(id)),
                    ),
                  ),
                ]),
              ],
            ),
    );
  }
}

/// One lesson (`LessonRow`): its name, when it applies, its version and date, where it came
/// from; View shows its steps (as text: nothing of a lesson is drawn as markup or run), Delete
/// forgets it.
class _LessonRow extends StatefulWidget {
  const _LessonRow({super.key, required this.lesson, this.kept, this.onForget});
  final LessonView lesson;
  final Skill? kept;
  final Future<Object?> Function(String name)? onForget;
  @override
  State<_LessonRow> createState() => _LessonRowState();
}

class _LessonRowState extends State<_LessonRow> {
  bool _open = false;
  String? _problem;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final l = widget.lesson;
    final origin = widget.kept?.origin;
    final revision = origin?.revision ?? l.revision;
    final at = origin?.at ?? 0;
    final when = at > 0 ? memoryDate(at) : '';
    final sources = [...?origin?.sources, ...?origin?.fetched];
    final shown = sources.isEmpty ? l.sources : sources;
    final content = widget.kept?.content;
    final forget = widget.onForget;
    return AppCard(
      child: Gapped(
        gap: 8,
        children: [
          Text(l.name, style: look.text(size: 16, weight: const FontWeight(650), mono: true)),
          // What the assistant wrote: text, never markup.
          Text(l.description, style: _body(look)),
          _Small(
            revision > 1
                ? tr('mem.lessonRevised', {'revision': revision, 'date': when})
                : tr('mem.lessonBy', {'date': when}),
          ),
          if (shown.isNotEmpty) _Small(tr('mem.lessonFrom', {'sources': shown.join(', ')})),
          _actions([
            if (content != null)
              Semantics(
                label: tr(_open ? 'fl.a11y.hide' : 'fl.a11y.view', {'what': l.name}),
                child: AppButton(
                  key: ValueKey('memory-lesson-view-${l.name}'),
                  label: _open ? tr('key.hide') : tr('sk.view'),
                  small: true,
                  onPressed: () => setState(() => _open = !_open),
                ),
              ),
            if (forget != null)
              Semantics(
                label: tr('fl.a11y.delete', {'what': l.name}),
                child: AppButton(
                  key: ValueKey('memory-lesson-delete-${l.name}'),
                  label: tr('common.delete'),
                  small: true,
                  danger: true,
                  onPressed: () {
                    setState(() => _problem = null);
                    unawaited(
                      forget(l.name).then<void>((_) {}).catchError((Object _) {
                        if (mounted) {
                          setState(() => _problem = tr('mem.err.failed'));
                        }
                      }),
                    );
                  },
                ),
              ),
          ]),
          if (_problem case final p?) _Error(p),
          if (_open && content != null)
            Container(
              key: ValueKey('memory-lesson-text-${l.name}'),
              constraints: const BoxConstraints(maxHeight: 320),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: look.chat.codeBg,
                borderRadius: BorderRadius.circular(look.radiusSm),
              ),
              child: SingleChildScrollView(
                child: Text(content, style: look.text(size: 13, mono: true)),
              ),
            ),
        ],
      ),
    );
  }
}

/// "Tell the assistant something to remember" (`AddNote`): a quiet button at the bottom that
/// opens the form - the memory is the assistant's to write, this is the exception.
class _AddNote extends StatefulWidget {
  const _AddNote({super.key, required this.store, required this.full});
  final FactsStore store;
  final bool full;
  @override
  State<_AddNote> createState() => _AddNoteState();
}

class _AddNoteState extends State<_AddNote> {
  bool _open = false;
  bool _busy = false;
  String _draft = '';
  String? _problem;

  Future<void> _add() async {
    if (_busy) return;
    final text = _draft;
    setState(() => _busy = true);
    String? problem;
    try {
      final r = await widget.store.add(text, FactBy.person);
      if (!r.ok) problem = factProblemText(r.problem!);
    } catch (_) {
      problem = tr('mem.err.failed');
    }
    if (!mounted) return;
    setState(() {
      _busy = false;
      _problem = problem;
      // What was typed while this one was saved is the next note: cleared only if it is this one.
      if (problem == null && _draft == text) _draft = '';
    });
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final full = widget.full;
    return Gapped(
      gap: 12,
      children: [
        _actions([
          AppButton(
            key: const ValueKey('memory-add'),
            label: tr('mem.addOpen'),
            small: true,
            ghost: true,
            muted: true,
            onPressed: () => setState(() {
              _problem = null;
              _open = !_open;
            }),
          ),
        ]),
        if (_open)
          Gapped(
            gap: 12,
            children: [
              Text(tr('mem.addLabel'), style: _body(look, weight: const FontWeight(550))),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: TextBox(
                      key: const ValueKey('memory-add-input'),
                      value: _draft,
                      app: true,
                      enabled: !full,
                      invalid: _problem != null,
                      semanticLabel: tr('mem.addLabel'),
                      onChanged: (v) => setState(() {
                        _draft = v;
                        _problem = null;
                      }),
                      onSubmitted: () => unawaited(_add()),
                    ),
                  ),
                  const SizedBox(width: 8),
                  AppButton(
                    key: const ValueKey('memory-add-save'),
                    label: tr('mem.add'),
                    primary: true,
                    onPressed: _busy || full ? null : () => unawaited(_add()),
                  ),
                ],
              ),
              _Small(tr('mem.addHint', {'max': memoryLimits.maxChars})),
              if (_problem case final p?) _Error(p, key: const ValueKey('memory-add-error')),
            ],
          ),
      ],
    );
  }
}
