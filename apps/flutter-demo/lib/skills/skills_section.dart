// Settings → Skills as the app draws it (`ui/settings/SkillsSection.tsx`): what a skill is, that
// everything in it is text, the person's own skills (each a card: its name, a switch, when to use
// it, its files, View and Delete), "Add a skill" from a `.md`, a `.zip` or a `.skill` - read into
// drafts the person reviews first (the name and when to use it, editable; what is in it; Replace
// when the name is taken) - then the built-in skills, each a switch.

import 'dart:async';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show Skill;
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../app/unsaved.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'import.dart';
import 'store.dart';

/// A file the person chose: its name, its size when the platform says it, and its bytes.
class PickedSkillFile {
  const PickedSkillFile({required this.name, required this.read, this.length});
  final String name;
  final int? length;
  final Future<Uint8List> Function() read;
}

/// Opens the platform's file picker for a `.md`, `.markdown`, `.zip` or `.skill`; null: none.
typedef PickSkillFile = Future<PickedSkillFile?> Function();

/// A problem in the app's words (`sk.err.*`).
String skillProblemText(SkillProblem p) => switch (p) {
  SkillProblem.type => 'Choose a .md, .zip or .skill file.',
  SkillProblem.archive => 'This file is not a ZIP archive, or it is damaged.',
  SkillProblem.big =>
    'The archive is too large: too many files, too many bytes, or it unpacks to far more than '
        'its size.',
  SkillProblem.entryName || SkillProblem.link || SkillProblem.twice =>
    'The archive has an entry that cannot be used: a path outside the archive, a link, or the '
        'same name twice.',
  SkillProblem.encrypted =>
    'The archive is protected with a password. Remove the password and try again.',
  SkillProblem.method =>
    'The archive uses a compression this app cannot read. Save it as a standard ZIP.',
  SkillProblem.noSkill => 'No SKILL.md was found in the archive.',
  SkillProblem.frontmatter || SkillProblem.notText =>
    'SKILL.md must be text that starts with a name and a description between --- lines.',
  SkillProblem.name =>
    'A name is lowercase Latin letters, digits and single hyphens, up to 64 characters.',
  SkillProblem.description => 'A description is needed, up to 1024 characters.',
  SkillProblem.size => 'The skill is too large.',
};

String? _refusalText(SaveRefusal? r) => switch (r?.kind) {
  null || SaveProblem.exists => null,
  SaveProblem.draft => skillProblemText(r!.draft!),
  SaveProblem.builtin => 'A built-in skill has this name. Choose another name.',
  SaveProblem.limit => 'That is the most skills the app keeps. Delete one first.',
};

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
  const _Small(this.text, {this.mono = false});
  final String text;
  final bool mono;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Text(
      text,
      style: mono
          ? look.text(size: 14, color: look.muted, mono: true)
          : _body(look, size: 14, color: look.muted),
    );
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

String _filesLine(SkillDraft d) => [
  if (d.files.isNotEmpty) 'Files: ${d.files.length}',
  if (d.skipped.isNotEmpty) 'Left out (not text): ${d.skipped.length}',
].join(' · ');

class SkillsSection extends StatefulWidget {
  const SkillsSection({
    super.key,
    required this.store,
    required this.builtin,
    required this.enabled,
    required this.onToggle,
    required this.onAdded,
    required this.onRemoved,
    this.pickFile,
  });

  final UserSkillsStore store;

  /// The built-in skills (read-only; each can be switched off).
  final List<Skill> builtin;

  /// The skills switched on, by name.
  final List<String> enabled;
  final void Function(String name, bool on) onToggle;

  /// Skills kept from a review: switched on.
  final ValueChanged<List<String>> onAdded;
  final ValueChanged<String> onRemoved;

  /// The platform's file picker; null: no way to add a skill here.
  final PickSkillFile? pickFile;

  @override
  State<SkillsSection> createState() => _SkillsSectionState();
}

class _SkillsSectionState extends State<SkillsSection> {
  List<SkillDraft>? _drafts;
  bool _reading = false;
  ({SkillProblem code, String? subject})? _problem;
  String? _open;

  UnsavedInput? _unsaved;

  @override
  void initState() {
    super.initState();
    unawaited(widget.store.load().catchError((Object _) {}));
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // A review open is a form with typed text: closing Settings asks first (`hasUnsavedInput`).
    _unsaved?.watch(this, null);
    _unsaved = UnsavedInput.maybeOf(context)?..watch(this, () => _drafts != null);
  }

  @override
  void dispose() {
    _unsaved?.watch(this, null);
    super.dispose();
  }

  Future<void> _choose() async {
    final pick = widget.pickFile;
    if (pick == null) return;
    setState(() {
      _problem = null;
      _reading = true;
    });
    ({SkillProblem code, String? subject})? problem;
    List<SkillDraft>? drafts;
    try {
      final file = await pick();
      if (file != null) {
        // Not read at all past what it could be: an archive's cap, a Markdown file's.
        final length = file.length;
        final kind = skillFileKind(file.name);
        if (kind == null) throw SkillImportError(SkillProblem.type);
        if (length != null && length > skillFileCap(file.name)) {
          throw SkillImportError(
            kind == SkillFileKind.archive ? SkillProblem.big : SkillProblem.size,
          );
        }
        drafts = readSkillFile(file.name, await file.read());
      }
    } on SkillImportError catch (err) {
      problem = (code: err.code, subject: err.subject);
    } catch (_) {
      problem = (code: SkillProblem.archive, subject: null);
    }
    if (!mounted) return;
    setState(() {
      _reading = false;
      _problem = problem;
      if (drafts != null) _drafts = drafts;
    });
  }

  Future<void> _delete(Skill s) async {
    final go = await confirmDialog(
      context,
      title: 'Delete',
      text: 'Delete the skill ${s.name} from this device?',
      confirm: 'Delete',
      danger: true,
    );
    if (!go) return;
    await widget.store.remove(s.name);
    widget.onRemoved(s.name);
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return ListenableBuilder(
      listenable: widget.store,
      builder: (context, _) {
        final own = widget.store.skills;
        return Gapped(
          key: const ValueKey('skills'),
          gap: 12,
          children: [
            const SectionTitle('Skills'),
            const Lead(
              "A skill is a set of instructions for a kind of task. The assistant sees each skill's "
              'description and reads the rest only when a task needs it.',
              size: 16,
            ),
            const AppNote(
              'Everything in a skill is text. The app runs nothing from it: the assistant can read '
              'its files, and runs code only in its own sandbox, after asking you. A skill you add '
              'is your responsibility.',
            ),
            const _Subsection('Your skills'),
            if (widget.store.loaded && own.isEmpty && _drafts == null)
              Text(
                'You have not added any skills yet.',
                key: const ValueKey('skills-none'),
                style: _body(look, color: look.muted),
              ),
            if (own.isNotEmpty)
              Gapped(
                key: const ValueKey('skills-own'),
                gap: 10,
                children: [for (final s in own) _row(look, s, own: true)],
              ),
            if (_drafts case final drafts?)
              _Review(
                key: ValueKey(drafts),
                drafts: drafts,
                store: widget.store,
                onDone: (kept) {
                  setState(() => _drafts = null);
                  if (kept.isNotEmpty) widget.onAdded(kept);
                },
              )
            else
              Gapped(
                gap: 12,
                children: [
                  _actions([
                    AppButton(
                      key: const ValueKey('skill-add'),
                      label: _reading ? 'Checking…' : 'Add a skill',
                      onPressed: _reading || widget.pickFile == null
                          ? null
                          : () => unawaited(_choose()),
                    ),
                  ]),
                  const _Small(
                    'A Markdown file (.md), or a .zip or .skill archive with one or more skill '
                    'folders (each with a SKILL.md).',
                  ),
                  if (_problem case final p?)
                    _Error(
                      '${skillProblemText(p.code)}${p.subject == null ? '' : ' (${p.subject})'}',
                      key: const ValueKey('skill-error'),
                    ),
                ],
              ),
            const _Subsection('Built in'),
            Gapped(gap: 10, children: [for (final s in widget.builtin) _row(look, s, own: false)]),
          ],
        );
      },
    );
  }

  Widget _row(DemoLook look, Skill s, {required bool own}) {
    final files = s.files ?? const [];
    final open = _open == s.name;
    return AppCard(
      key: ValueKey('skill-row-${s.name}'),
      child: Gapped(
        gap: 8,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  s.name,
                  style: look.text(size: 16, weight: const FontWeight(650), mono: true),
                ),
              ),
              const SizedBox(width: 8),
              AppSwitch(
                key: ValueKey('skill-${s.name}'),
                value: widget.enabled.contains(s.name),
                onChanged: (on) => widget.onToggle(s.name, on),
                semanticLabel: 'Use the skill ${s.name}',
              ),
            ],
          ),
          // What the skill's author wrote: text, never markup.
          _Small(s.description),
          if (own && files.isNotEmpty) _Small('Files: ${files.length}'),
          if (own)
            _actions([
              AppButton(
                key: ValueKey('skill-view-${s.name}'),
                label: open ? 'Hide' : 'View',
                small: true,
                onPressed: () => setState(() => _open = open ? null : s.name),
              ),
              AppButton(
                key: ValueKey('skill-delete-${s.name}'),
                label: 'Delete',
                small: true,
                danger: true,
                onPressed: () => unawaited(_delete(s)),
              ),
            ]),
          if (own && open)
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // Text, as text: nothing of a skill is drawn as markup or run.
                Container(
                  key: ValueKey('skill-text-${s.name}'),
                  constraints: const BoxConstraints(maxHeight: 320),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: look.chat.codeBg,
                    borderRadius: BorderRadius.circular(look.radiusSm),
                  ),
                  child: SingleChildScrollView(
                    child: Text(s.content, style: look.text(size: 13, mono: true)),
                  ),
                ),
                if (files.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Gapped(
                      gap: 0,
                      children: [for (final f in files) _Small(f.path, mono: true)],
                    ),
                  ),
              ],
            ),
        ],
      ),
    );
  }
}

/// What is to be added, shown first (`Review`): a name and a description to confirm, and what is
/// in it; a name already taken is replaced only when that is ticked.
class _Review extends StatefulWidget {
  const _Review({super.key, required this.drafts, required this.store, required this.onDone});
  final List<SkillDraft> drafts;
  final UserSkillsStore store;

  /// The names kept (none: cancelled).
  final ValueChanged<List<String>> onDone;
  @override
  State<_Review> createState() => _ReviewState();
}

class _ReviewState extends State<_Review> {
  late List<({SkillDraft draft, bool replace})> _items = [
    for (final d in widget.drafts) (draft: d, replace: false),
  ];
  bool _busy = false;
  Map<int, SaveRefusal> _failed = const {};
  final List<String> _kept = [];

  void _edit(int i, SkillDraft d) => setState(() {
    _failed = const {};
    _items = [for (final (n, it) in _items.indexed) n == i ? (draft: d, replace: it.replace) : it];
  });

  Future<void> _save() async {
    setState(() => _busy = true);
    final next = <int, SaveRefusal>{};
    final left = <({SkillDraft draft, bool replace})>[];
    for (final it in _items) {
      final refused = await widget.store.save(it.draft, replace: it.replace);
      if (refused != null) {
        next[left.length] = refused;
        left.add(it);
      } else {
        _kept.add(it.draft.name);
      }
    }
    if (!mounted) return;
    if (left.isEmpty) return widget.onDone([..._kept]);
    setState(() {
      _busy = false;
      _items = left;
      _failed = next;
    });
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final store = widget.store;
    // A name the person already has (or the same name twice among what is being added).
    final taken = [
      for (final (i, it) in _items.indexed)
        _items.indexWhere((o) => o.draft.name == it.draft.name) != i ||
            store.problemOf(it.draft)?.kind == SaveProblem.exists,
    ];
    final problems = [
      for (final (i, it) in _items.indexed)
        taken[i] && !it.replace
            ? const SaveRefusal(SaveProblem.exists)
            : (_failed[i] ?? store.problemOf(it.draft, replace: true)),
    ];
    final blocked = problems.any((p) => p != null);
    return AppCard(
      key: const ValueKey('skill-review'),
      child: Gapped(
        gap: 14,
        children: [
          Padding(
            // An h3's own margins (1em of its 18.72 px) inside the card's flex column.
            padding: const EdgeInsets.symmetric(vertical: 18.72),
            child: Semantics(
              header: true,
              child: Text(
                'Add to your skills',
                style: bodyText(look, size: 18.72, weight: FontWeight.w700),
              ),
            ),
          ),
          for (final (i, it) in _items.indexed)
            _item(look, i, it.draft, it.replace, taken[i], problems[i]),
          _actions([
            AppButton(
              key: const ValueKey('skill-review-save'),
              label: 'Add',
              primary: true,
              onPressed: _busy || blocked ? null : () => unawaited(_save()),
            ),
            AppButton(
              key: const ValueKey('skill-review-cancel'),
              label: 'Cancel',
              onPressed: _busy ? null : () => widget.onDone([..._kept]),
            ),
          ]),
        ],
      ),
    );
  }

  Widget _item(DemoLook look, int i, SkillDraft d, bool replace, bool taken, SaveRefusal? problem) {
    final line = _filesLine(d);
    final error = _refusalText(problem);
    return Container(
      key: ValueKey('skill-draft-$i'),
      padding: const EdgeInsets.only(bottom: 14),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: look.border)),
      ),
      child: Gapped(
        gap: 10,
        children: [
          Gapped(
            gap: 6,
            children: [
              Text('Name', style: _body(look, weight: const FontWeight(550))),
              TextBox(
                key: ValueKey('skill-draft-name-$i'),
                value: d.name,
                app: true,
                mono: true,
                invalid:
                    problem?.kind == SaveProblem.builtin ||
                    (problem?.kind == SaveProblem.draft && problem?.draft == SkillProblem.name),
                semanticLabel: 'Name',
                onChanged: (v) => _edit(i, d.copyWith(name: v.trim())),
              ),
            ],
          ),
          Gapped(
            gap: 6,
            children: [
              Text('When to use it', style: _body(look, weight: const FontWeight(550))),
              TextBox(
                key: ValueKey('skill-draft-description-$i'),
                value: d.description,
                app: true,
                lines: 2,
                invalid:
                    problem?.kind == SaveProblem.draft &&
                    problem?.draft == SkillProblem.description,
                semanticLabel: 'When to use it',
                onChanged: (v) => _edit(i, d.copyWith(description: v)),
              ),
            ],
          ),
          if (line.isNotEmpty) _Small(line),
          if (taken)
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Align(
                alignment: AlignmentDirectional.centerStart,
                child: _Check(
                  key: ValueKey('skill-draft-replace-$i'),
                  checked: replace,
                  label: 'Replace the skill you already have with this name',
                  onChanged: (v) => setState(() {
                    _items = [
                      for (final (n, it) in _items.indexed)
                        n == i ? (draft: it.draft, replace: v) : it,
                    ];
                  }),
                ),
              ),
            ),
          if (error != null) _Error(error, key: ValueKey('skill-draft-error-$i')),
        ],
      ),
    );
  }
}

/// `.check`: a 20 px box in the accent and its label, 10 px apart, the row 44 px tall.
class _Check extends StatelessWidget {
  const _Check({super.key, required this.checked, required this.label, required this.onChanged});
  final bool checked;
  final String label;
  final ValueChanged<bool> onChanged;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Semantics(
      checked: checked,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => onChanged(!checked),
        child: MouseRegion(
          cursor: SystemMouseCursors.click,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 20,
                height: 20,
                decoration: BoxDecoration(
                  color: checked ? look.accent : look.bg,
                  border: Border.all(color: checked ? look.accent : look.borderStrong),
                  borderRadius: BorderRadius.circular(4),
                ),
                child: checked ? CustomPaint(painter: _Tick(look.bg)) : null,
              ),
              const SizedBox(width: 10),
              Flexible(child: Text(label, style: _body(look))),
            ],
          ),
        ),
      ),
    );
  }
}

class _Tick extends CustomPainter {
  _Tick(this.color);
  final Color color;
  @override
  void paint(Canvas canvas, Size size) => canvas.drawPath(
    Path()
      ..moveTo(size.width * 0.22, size.height * 0.52)
      ..lineTo(size.width * 0.42, size.height * 0.72)
      ..lineTo(size.width * 0.78, size.height * 0.28),
    Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2,
  );
  @override
  bool shouldRepaint(_Tick old) => old.color != color;
}
