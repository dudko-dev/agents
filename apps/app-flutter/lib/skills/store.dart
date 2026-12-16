// The person's own skills on this device - the port of the app's `skills/store.ts`: one sembast
// store of the demo's database (`user_skills`), one record per skill - its name, description,
// SKILL.md body and its text files. A skill is never written over silently: a name a built-in has
// is refused, and a name the person already has needs `replace`. What is read back is checked
// again: a record that is not a skill the demo wrote (a bad name, sizes over the caps, a
// built-in's name, files the core refuses) is not offered.

import 'package:dudko_agent/dudko_agent.dart' show Skill, SkillFile, parseSkillMarkdown;
import 'package:flutter/foundation.dart';
import 'package:sembast/sembast.dart';

import 'import.dart';

/// Why a draft was not kept: a problem of the draft, or of where it would go.
enum SaveProblem { draft, builtin, exists, limit }

/// The outcome of [UserSkillsStore.save]: null when kept.
class SaveRefusal {
  const SaveRefusal(this.kind, [this.draft]);
  final SaveProblem kind;

  /// The draft's own problem, for [SaveProblem.draft].
  final SkillProblem? draft;
}

/// A stored record as a skill - or nothing.
Skill? userSkillOf(Object? value) {
  if (value is! Map) return null;
  final name = value['name'];
  final description = value['description'];
  final content = value['content'];
  final rawFiles = value['files'];
  if (name is! String || description is! String || content is! String) return null;
  final files = <SkillFile>[];
  if (rawFiles is List) {
    for (final f in rawFiles) {
      if (f is! Map || f['path'] is! String || f['content'] is! String) return null;
      files.add(SkillFile(path: f['path'] as String, content: f['content'] as String));
    }
  } else if (rawFiles != null) {
    return null;
  }
  final draft = SkillDraft(name: name, description: description, content: content, files: files);
  if (checkSkill(draft) != null) return null;
  try {
    // Read as the core reads it: what the core refuses is not offered.
    final skill = parseSkillMarkdown(skillMarkdownOf(draft), files);
    if (skill.name != name) return null;
    return skill;
  } catch (_) {
    return null;
  }
}

class UserSkillsStore extends ChangeNotifier {
  UserSkillsStore(this._db, Iterable<String> builtin) : _builtin = {...builtin};

  final Database _db;
  final Set<String> _builtin;
  static final _store = StoreRef<String, Object?>('user_skills');

  List<Skill> _skills = const [];
  bool _loaded = false;
  Future<void>? _loading;

  /// Bumped with every change after the first read (what the agent is built again on).
  int rev = 0;

  bool get loaded => _loaded;

  /// The person's skills, by name.
  List<Skill> get skills => _skills;

  /// Read the stored skills (once; [reload] reads them again).
  Future<void> load() => _loading ??= reload();

  Future<void> reload() async {
    final records = await _store.find(_db);
    final skills = <Skill>[];
    for (final r in records) {
      final skill = userSkillOf(r.value);
      // What is stored is what the demo wrote; anything else in the store is not a skill.
      if (skill == null || skill.name != r.key || _builtin.contains(skill.name)) continue;
      skills.add(skill);
    }
    skills.sort((a, b) => a.name.compareTo(b.name));
    _skills = skills;
    if (_loaded) rev++;
    _loaded = true;
    notifyListeners();
  }

  /// Why this draft cannot be kept as it is, or null. `exists` is lifted by [replace].
  SaveRefusal? problemOf(SkillDraft draft, {bool replace = false}) {
    final problem = checkSkill(draft);
    if (problem != null) return SaveRefusal(SaveProblem.draft, problem);
    if (_builtin.contains(draft.name)) return const SaveRefusal(SaveProblem.builtin);
    final exists = _skills.any((s) => s.name == draft.name);
    if (exists && !replace) return const SaveRefusal(SaveProblem.exists);
    if (!exists && _skills.length >= SkillLimits.maxSkills) {
      return const SaveRefusal(SaveProblem.limit);
    }
    return null;
  }

  /// Keep a draft. Returns its problem instead when it has one (nothing is written then).
  Future<SaveRefusal?> save(SkillDraft draft, {bool replace = false}) async {
    await load();
    final refused = await _db.transaction((txn) async {
      // Counted and checked again inside the write: two saves cannot both take the last place.
      final names = {for (final k in await _store.findKeys(txn)) k};
      final exists = names.contains(draft.name);
      final problem = problemOf(draft, replace: replace);
      if (problem != null) return problem;
      if (exists && !replace) return const SaveRefusal(SaveProblem.exists);
      if (!exists && names.length >= SkillLimits.maxSkills) {
        return const SaveRefusal(SaveProblem.limit);
      }
      // The files are validated as the core will read them, before anything is written.
      try {
        parseSkillMarkdown(skillMarkdownOf(draft), draft.files);
      } catch (_) {
        return const SaveRefusal(SaveProblem.draft, SkillProblem.name);
      }
      await _store.record(draft.name).put(txn, {
        'name': draft.name,
        'description': draft.description.replaceAll(RegExp(r'\s+'), ' ').trim(),
        'content': draft.content,
        'files': [
          for (final f in draft.files) {'path': f.path, 'content': f.content},
        ],
      });
      return null;
    });
    if (refused == null) await reload();
    return refused;
  }

  Future<void> remove(String name) async {
    await _store.record(name).delete(_db);
    await reload();
  }
}
