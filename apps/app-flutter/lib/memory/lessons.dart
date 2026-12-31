// The cards of the lessons the assistant writes down, with Undo (the web app's `memory/cards.ts`),
// and the notebook that keeps each lesson's version before its last change or removal
// (`memory/lesson-store.ts`).

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show MemoryKind, ToolCallView;

import '../storage/records.dart' show Records;
import 'cards.dart' show UndoState;
import 'facts.dart' show maxLessons;

/// What a call of the core's `save_skill` / `forget_skill` did.
typedef LessonEvent = ({MemoryKind kind, String name, String text, String content});

/// The event of a finished, successful call of one of the two tools; null for anything else. The
/// result and the input are somebody's bytes by then (a saved chat, a backup): field by field.
LessonEvent? lessonEventOf(ToolCallView call) {
  if (call.calling || call.ok == false) return null;
  if (call.name != saveSkillToolName && call.name != forgetSkillToolName) return null;
  final out = call.output;
  if (out is! Map) return null;
  final name = out['name'];
  if (name is! String || normalizeSkillName(name) != name) return null;
  if (call.name == forgetSkillToolName) {
    return out['forgotten'] == true
        ? (kind: MemoryKind.forgotten, name: name, text: '', content: '')
        : null;
  }
  final update = out['update'];
  final input = call.input;
  if (out['saved'] != true || update is! bool || input is! Map) return null;
  final text = input['description'];
  final content = input['instructions'];
  if (text is! String || content is! String) return null;
  final words = text.replaceAll(RegExp(r'\s+'), ' ').trim();
  final steps = content.trim();
  if (words.isEmpty || words.length > maxSkillDescriptionChars) return null;
  if (steps.isEmpty || steps.length > defaultMaxSkillChars) return null;
  return (
    kind: update ? MemoryKind.updated : MemoryKind.saved,
    name: name,
    text: words,
    content: steps,
  );
}

/// What an Undo did.
enum LessonUndo { done, gone, full }

/// [notebook] with what each lesson was before its last change or removal kept in [records], and
/// both as they are now, for the chat's cards.
class UndoSkillStore implements SkillStore {
  UndoSkillStore(this.notebook, this.records, {required this.onChanged});
  final SkillStore notebook;
  final Records records;

  /// What [lessons] and [before] hold has been read again.
  final void Function() onChanged;

  static const _key = 'lessonsBefore';

  /// By name; null until [read].
  Map<String, Skill>? lessons;
  var before = <String, Skill>{};
  Future<void>? _reading;

  /// Read once, for the first card that asks.
  void read() {
    if (lessons == null) _reading ??= refresh().whenComplete(() => _reading = null);
  }

  Future<void> refresh() async {
    final now = {for (final s in await notebook.list()) s.name: s};
    before = await _readBefore();
    lessons = now;
    onChanged();
  }

  Future<Map<String, Skill>> _readBefore() async {
    final stored = await records.get(_key);
    final out = <String, Skill>{};
    if (stored is! Map) return out;
    for (final v in stored.values) {
      if (v is! Map) continue;
      try {
        final skill = defineSkill(
          Skill(
            name: '${v['name']}',
            description: '${v['description']}',
            content: '${v['content'] ?? ''}',
            origin: SkillOrigin.fromJson(v['origin']),
          ),
        );
        out[skill.name] = skill;
      } catch (_) {
        // A record that is not a skill is not ours to judge.
      }
    }
    return out;
  }

  /// [was] as what [name] held before (null: nothing to bring back). The newest are kept.
  Future<void> _keep(String name, Skill? was) async {
    final kept = await _readBefore()
      ..remove(name);
    if (was != null) kept[name] = was;
    while (kept.length > maxLessons) {
      kept.remove(kept.keys.first);
    }
    await records.put(_key, {
      for (final s in kept.values)
        s.name: {
          'name': s.name,
          'description': s.description,
          'content': s.content,
          if (s.origin != null) 'origin': s.origin!.toJson(),
        },
    });
  }

  Future<Skill?> _lesson(String name) async =>
      (await notebook.list()).where((s) => s.name == name).firstOrNull;

  @override
  Future<List<Skill>> list() async => notebook.list();

  @override
  Future<void> save(Skill skill) async {
    await _keep(skill.name, await _lesson(skill.name));
    await notebook.save(skill);
    await refresh();
  }

  @override
  Future<bool> remove(String name) async {
    final current = await _lesson(name);
    if (current != null) await _keep(name, current);
    final had = await notebook.remove(name);
    await refresh();
    return had;
  }

  /// Where a card stands by the lessons as they are now; null until read.
  UndoState? stateOf(LessonEvent event) {
    final now = lessons;
    if (now == null) return null;
    final lesson = now[event.name];
    final was = before[event.name];
    return switch (event.kind) {
      MemoryKind.saved =>
        lesson == null
            ? UndoState.undone
            : (lesson.content.trim() == event.content ? UndoState.can : UndoState.gone),
      MemoryKind.updated =>
        lesson?.content.trim() == event.content
            ? (was != null ? UndoState.can : UndoState.gone)
            : (lesson != null && was?.content.trim() == event.content
                  ? UndoState.undone
                  : UndoState.gone),
      MemoryKind.forgotten =>
        lesson != null ? UndoState.undone : (was != null ? UndoState.can : UndoState.gone),
    };
  }

  /// What a card says of its lesson: its "when" - for a forgotten one, as it was.
  String textOf(LessonEvent event) => event.kind == MemoryKind.forgotten
      ? ((lessons?[event.name] ?? before[event.name])?.description ?? event.name)
      : event.text;

  /// Take [event] back - only while the store still has the lesson as the card left it.
  Future<LessonUndo> undo(LessonEvent event) async {
    final lesson = await _lesson(event.name);
    if (event.kind == MemoryKind.saved) {
      if (lesson != null && lesson.content.trim() != event.content) return LessonUndo.gone;
      if (lesson != null) await remove(event.name);
      return LessonUndo.done;
    }
    final unchanged = event.kind == MemoryKind.updated
        ? lesson?.content.trim() == event.content
        : lesson == null;
    final was = (await _readBefore())[event.name];
    if (!unchanged || was == null) return LessonUndo.gone;
    if (lesson == null && (await notebook.list()).length >= maxLessons) return LessonUndo.full;
    await save(was);
    return LessonUndo.done;
  }
}
