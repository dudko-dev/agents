// The agent's notebook (`learning.ts` - the Node and the browser cores carry the same guards): when
// the agent hits a problem and finds the way around it, it writes the lesson down as a SKILL
// (`save_skill`), and from then on the lesson is in the SKILLS index, loadable with `load_skill`,
// for the rest of the session (and across sessions with a store that persists).
//
// What it may change is knowledge, never policy. A lesson is text the model reads later: it
// cannot alter the approval mode, the tool set or any limit, and every tool it advises still goes
// through the same gates. A security boundary, with a test per guard:
//
//  - saving goes through the approval gate like any write (`save_skill` is not read-only);
//  - nothing that looks like a credential is stored; the name, size and count are capped;
//  - a host's skill is never overwritten, never forgotten; a stored lesson never shadows one;
//  - each lesson records where it came from (the run, the sources the model named, a URL kept
//    without its query);
//  - when loaded, a lesson is introduced as a note of the agent's own (`learnedPreamble`).

import 'dart:async';

import 'dart:convert';

import 'agent/task_undo_shared.dart';
import 'events.dart' show AgentEvent, JsonAgentEvent;
import 'files/vfs.dart';
import 'skills.dart';
import 'tools/tool.dart';
import 'tools/wrap.dart' show toolRunContextOf, toolUndoOf;

const saveSkillToolName = 'save_skill';
const forgetSkillToolName = 'forget_skill';
const defaultMaxLearnedSkills = 50;
const defaultMaxSkillChars = 6000;
const maxSkillDescriptionChars = 300;
const minSkillInstructionsChars = 20;

/// Where lessons are kept. [MemorySkillStore] here; the Flutter package keeps them on the device.
abstract class SkillStore {
  FutureOr<List<Skill>> list();
  FutureOr<void> save(Skill skill);

  /// False when there was nothing to remove.
  FutureOr<bool> remove(String name);
}

/// Lives as long as the agent: the open session.
class MemorySkillStore implements SkillStore {
  final _skills = <String, Skill>{};
  @override
  List<Skill> list() => [..._skills.values];
  @override
  void save(Skill skill) => _skills[skill.name] = skill;
  @override
  bool remove(String name) => _skills.remove(name) != null;
}

/// `<dir>/<name>/SKILL.md` in a workspace (`VfsSkillStore`): the user can see and edit lessons
/// like any file. A sidecar `.origin.json` says where each came from. Default dir `/skills`.
/// (The browser core also tells the origin's other tabs; this port has no tabs.)
class VfsSkillStore implements SkillStore {
  VfsSkillStore(this.vfs, [String dir = '/skills']) : dir = _dirOf(dir);

  final VirtualFileSystem vfs;
  final String dir;

  static const _originFile = '.origin.json';

  static String _dirOf(String dir) {
    var d = dir;
    while (d.length > 1 && d.endsWith('/')) {
      d = d.substring(0, d.length - 1);
    }
    return d.isEmpty || d == '/' ? '/skills' : d;
  }

  @override
  Future<List<Skill>> list() async {
    final out = <Skill>[];
    final file = RegExp(r'^(.+)/([^/]+)/SKILL\.md$');
    for (final info in await vfs.list(dir)) {
      final m = file.firstMatch(info.path);
      if (m == null || m[1] != dir) continue;
      final found = await vfs.read(info.path);
      if (found == null) continue;
      try {
        final skill = parseSkillMarkdown(found.content);
        final side = await vfs.read('$dir/${m[2]}/$_originFile');
        final origin = side != null ? SkillOrigin.fromJson(jsonDecode(side.content)) : null;
        out.add(origin != null ? skill.copyWith(origin: origin) : skill);
      } catch (_) {
        // A file that is not a skill is not ours to judge.
      }
    }
    return out;
  }

  @override
  Future<void> save(Skill skill) async {
    if (!skillNameRe.hasMatch(skill.name)) {
      throw ArgumentError('invalid skill name "${skill.name}"');
    }
    final folder = '$dir/${skill.name}';
    final markdown =
        '---\nname: ${skill.name}\ndescription: ${jsonEncode(skill.description)}\n---\n\n${skill.content.trim()}\n';
    await vfs.write('$folder/SKILL.md', markdown, mimeType: 'text/markdown');
    final origin = skill.origin;
    if (origin != null) {
      await vfs.write(
        '$folder/$_originFile',
        const JsonEncoder.withIndent('  ').convert(origin.toJson()),
        mimeType: 'application/json',
      );
    }
  }

  @override
  Future<bool> remove(String name) async {
    if (!skillNameRe.hasMatch(name)) return false;
    final folder = '$dir/$name';
    final had = await vfs.delete('$folder/SKILL.md');
    await vfs.delete('$folder/$_originFile');
    return had;
  }
}

/// `config.learning`.
class LearningConfig {
  const LearningConfig({this.store, this.maxSkills, this.maxSkillChars, this.nudge = true});

  /// Where lessons are kept. Default: in memory, for the life of the agent.
  final SkillStore? store;

  /// At most this many lessons (default 50).
  final int? maxSkills;

  /// At most this many characters of instructions per lesson (default 6000).
  final int? maxSkillChars;

  /// False keeps the tools but drops the executor's guidance to write lessons down.
  final bool nudge;
}

final _secretPatterns = <(String, RegExp)>[
  ('an API key (sk-...)', RegExp(r'\bsk-[A-Za-z0-9_-]{16,}')),
  ('a Google API key', RegExp(r'\bAIza[0-9A-Za-z_-]{30,}')),
  ('a GitHub token', RegExp(r'\bgh[pousr]_[A-Za-z0-9]{30,}')),
  ('an AWS access key', RegExp(r'\b(?:AKIA|ASIA)[0-9A-Z]{16}\b')),
  ('a Slack token', RegExp(r'\bxox[abprs]-[A-Za-z0-9-]{10,}')),
  ('a private key', RegExp(r'-----BEGIN [A-Z ]*PRIVATE KEY-----')),
  ('a bearer token', RegExp(r'\bBearer\s+[A-Za-z0-9._~+/=-]{24,}')),
  (
    'a JSON web token',
    RegExp(r'\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'),
  ),
  (
    'a password or secret assignment',
    RegExp(
      r'''\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*["']?[^\s"']{8,}''',
      caseSensitive: false,
    ),
  ),
];

/// What a credential in [text] looks like, or null.
String? findSecret(String text) {
  for (final (what, re) in _secretPatterns) {
    if (re.hasMatch(text)) return what;
  }
  return null;
}

/// "My Trick_1" -> "my-trick-1"; null when nothing usable is left.
String? normalizeSkillName(String raw) {
  var name = raw
      .trim()
      .toLowerCase()
      .replaceAll(RegExp(r'[\s_.]+'), '-')
      .replaceAll(RegExp(r'[^a-z0-9-]'), '')
      .replaceAll(RegExp(r'-+'), '-')
      .replaceAll(RegExp(r'^-|-$'), '');
  if (name.length > 64) name = name.substring(0, 64);
  name = name.replaceFirst(RegExp(r'-$'), '');
  return skillNameRe.hasMatch(name) ? name : null;
}

/// A URL kept as origin + path: a query string can carry a secret.
String plainUrl(String raw) {
  final u = Uri.tryParse(raw);
  if (u == null || !u.hasScheme || !u.hasAuthority || u.host.isEmpty) {
    return raw.length > 120 ? raw.substring(0, 120) : raw;
  }
  return '${u.origin}${u.path}';
}

/// The notebook wired to the agent's LIVE skill list.
class Learning {
  Learning._(this.tools, this._learned, this._forget, this._reload);

  /// The tools the model learns with (normal tools: gated, counted).
  final ToolSet tools;
  final List<Skill> Function() _learned;
  final Future<bool> Function(String name, void Function(AgentEvent event)? emit) _forget;
  final Future<List<Skill>> Function() _reload;

  /// The agent's own lessons (not the host's).
  List<Skill> learned() => _learned();

  /// Forget one of them. False when there is no such lesson.
  Future<bool> forget(String name, [void Function(AgentEvent event)? emit]) => _forget(name, emit);

  /// Read the store again: the lessons are added, replaced or dropped to match it; a host's
  /// skill is never touched.
  Future<List<Skill>> reload() => _reload();
}

/// Wire learning to [skills] (mutated in place, so every prompt that renders the index sees a new
/// lesson at once). [now] is the clock of a lesson's `at`.
Future<Learning> createLearning(
  LearningConfig cfg,
  List<Skill> skills,
  void Function(String message) warn, {
  int Function()? now,
}) async {
  final clock = now ?? () => DateTime.now().millisecondsSinceEpoch;
  final store = cfg.store ?? MemorySkillStore();
  final maxSkills = (cfg.maxSkills ?? defaultMaxLearnedSkills) < 1
      ? 1
      : (cfg.maxSkills ?? defaultMaxLearnedSkills);
  final maxChars = (cfg.maxSkillChars ?? defaultMaxSkillChars) < minSkillInstructionsChars
      ? minSkillInstructionsChars
      : (cfg.maxSkillChars ?? defaultMaxSkillChars);

  // A stored lesson as the agent holds it (one without a record of its origin is a lesson).
  Skill lessonOf(Skill stored) => defineSkill(
    stored.origin != null ? stored : stored.copyWith(origin: const SkillOrigin(at: 0, revision: 1)),
  );

  // What an earlier session wrote. The host's own skills win a name clash.
  for (final stored in await store.list()) {
    try {
      final skill = lessonOf(stored);
      if (skills.any((s) => s.name == skill.name)) {
        warn(
          '[learning] a stored lesson named "${skill.name}" clashes with a configured skill; skipped',
        );
        continue;
      }
      skills.add(skill);
    } catch (err) {
      warn('[learning] a stored lesson was skipped: $err');
    }
  }

  List<Skill> learned() => skills.where((s) => s.learned).toList();

  Future<List<Skill>> reload() async {
    final fresh = <String, Skill>{};
    for (final stored in await store.list()) {
      try {
        final skill = lessonOf(stored);
        if (skills.any((s) => s.name == skill.name && !s.learned)) continue;
        fresh[skill.name] = skill;
      } catch (_) {
        // skipped, as at load
      }
    }
    skills.removeWhere((s) => s.learned && !fresh.containsKey(s.name));
    for (final e in fresh.entries) {
      final at = skills.indexWhere((s) => s.name == e.key);
      if (at >= 0) {
        skills[at] = e.value;
      } else {
        skills.add(e.value);
      }
    }
    return learned();
  }

  Future<Skill?> storedLesson(String name) async {
    for (final s in await store.list()) {
      if (s.name == name) return lessonOf(s);
    }
    return null;
  }

  // The way back of a lesson about to be written ([after]) or forgotten.
  UndoableChange wayBack(Skill? before, Skill? after) {
    bool same(Skill? a, Skill? b) =>
        identical(a, b) ||
        (a != null &&
            b != null &&
            a.description == b.description &&
            a.content.trim() == b.content.trim() &&
            a.origin?.at == b.origin?.at &&
            a.origin?.revision == b.origin?.revision &&
            a.origin?.runId == b.origin?.runId);
    final skill = (after ?? before)!;
    final name = skill.name;
    return UndoableChange(
      kind: 'lesson',
      name: name,
      size: skill.content.length + (after != null && before != null ? before.content.length : 0),
      undo: () async {
        final now = await storedLesson(name);
        if (!same(now, after)) return same(now, before) ? UndoOutcome.already : UndoOutcome.changed;
        if (before != null) {
          await store.save(before);
        } else {
          await store.remove(name);
        }
        // Looked up after the write: the list may have changed while the store worked.
        final at = skills.indexWhere((s) => s.name == name && s.learned);
        if (at >= 0) {
          if (before != null) {
            skills[at] = before;
          } else {
            skills.removeAt(at);
          }
        } else if (before != null) {
          skills.add(before);
        }
        return UndoOutcome.undone;
      },
    );
  }

  // Tell the undo journal of a lesson about to be written ([after]) or forgotten. The version
  // before is read from the store now: another tab or agent may have written it since this one
  // last read.
  Future<void> tellUndo(ToolUndo? undo, String name, Skill? after) async {
    if (undo == null) return;
    final Skill? before;
    try {
      before = await storedLesson(name);
    } catch (_) {
      // No version to go back to.
      undo.record(TaskUndoItem(kind: 'lesson', name: name));
      return;
    }
    if (before != null || after != null) undo.record(wayBack(before, after));
  }

  Future<Map<String, Object?>> save(Map<String, Object?> input, ToolCallOptions options) async {
    final rawName = '${input['name'] ?? ''}';
    final name = normalizeSkillName(rawName);
    if (name == null) {
      throw StateError(
        '"$rawName" is not a usable skill name - use a few lower-case words with dashes, like "retry-on-429"',
      );
    }
    final description = '${input['description'] ?? ''}'.replaceAll(RegExp(r'\s+'), ' ').trim();
    if (description.isEmpty) {
      throw StateError(
        'say in `description` WHEN this lesson applies - it is what you will search by later',
      );
    }
    if (description.length > maxSkillDescriptionChars) {
      throw StateError('keep `description` under $maxSkillDescriptionChars characters');
    }
    final content = '${input['instructions'] ?? ''}'.trim();
    if (content.length < minSkillInstructionsChars) {
      throw StateError('write the steps that worked in `instructions` - a line is not a lesson');
    }
    if (content.length > maxChars) {
      throw StateError(
        '`instructions` is ${content.length} characters; keep it under $maxChars - distil it',
      );
    }
    final given = [for (final s in (input['sources'] as List?) ?? const []) '$s'];
    final sources = [for (final s in given.take(5)) plainUrl(s)];
    // Scanned as given, before the query strings are cut off: a key in one is worth refusing.
    final secret = findSecret([name, description, content, ...given].join('\n'));
    if (secret != null) {
      throw StateError(
        'refused: this looks like it contains $secret. Save the procedure, never the secret - describe where to find it instead',
      );
    }
    Skill? existing;
    for (final s in skills) {
      if (s.name == name) existing = s;
    }
    if (existing != null && !existing.learned) {
      throw StateError(
        '"$name" is a skill the host configured and cannot be changed - pick another name',
      );
    }
    if (existing == null && learned().length >= maxSkills) {
      throw StateError(
        'the notebook is full ($maxSkills lessons) - update one of your own or forget_skill an outdated one first',
      );
    }
    final run = toolRunContextOf(options);
    final fetched = <String>{...?run?.fetched}.take(10).toList();
    final skill = defineSkill(
      Skill(
        name: name,
        description: description,
        content: content,
        origin: SkillOrigin(
          at: clock(),
          revision: (existing?.origin?.revision ?? 0) + 1,
          runId: run?.runId,
          sources: sources.isEmpty ? null : sources,
          fetched: fetched.isEmpty ? null : fetched,
        ),
      ),
    );
    await tellUndo(toolUndoOf(options), name, skill);
    await store.save(skill);
    final at = skills.indexWhere((s) => s.name == name);
    if (at >= 0) {
      skills[at] = skill;
    } else {
      skills.add(skill);
    }
    run?.emit(
      JsonAgentEvent({
        'type': 'skill.learned',
        'name': name,
        'description': description,
        'update': existing != null,
        'chars': content.length,
        'sources': [...sources, ...fetched],
      }),
    );
    return {'saved': true, 'name': name, 'update': existing != null};
  }

  Future<bool> forget(String name, void Function(AgentEvent event)? emit, [ToolUndo? undo]) async {
    if (!skills.any((s) => s.name == name && s.learned)) return false;
    await tellUndo(undo, name, null);
    await store.remove(name);
    // Looked up again: the list may have changed while the store worked.
    final at = skills.indexWhere((s) => s.name == name && s.learned);
    if (at >= 0) skills.removeAt(at);
    emit?.call(JsonAgentEvent({'type': 'skill.forgotten', 'name': name}));
    return true;
  }

  final tools = <String, AgentTool>{
    saveSkillToolName: AgentTool(
      description:
          'Write down a lesson so you can reuse it later in this session: what you did when you got stuck and what worked. '
          'Call it once you have SOLVED a problem that was not obvious - a tool error you worked around, an assumption you had wrong, a procedure you had to look up. '
          'Write it for your future self at the START of the same kind of task: begin with what to do from the very first call so the problem never happens, and mention the approach that failed only as what to avoid. Do not retell what happened. '
          'It becomes a skill in the SKILLS list; load_skill reads it back. Never put secrets, keys or personal data in it. '
          'Saving the same name again updates your earlier lesson.',
      inputSchema: const {
        'type': 'object',
        'properties': {
          'name': {
            'type': 'string',
            'description': 'A few lower-case words with dashes, e.g. "retry-on-429"',
          },
          'description': {
            'type': 'string',
            'description':
                'WHEN to use this lesson, in one sentence (under $maxSkillDescriptionChars characters)',
          },
          'instructions': {
            'type': 'string',
            'description':
                'What to do NEXT TIME, in order, starting from the approach that works (e.g. `Pass format "jpg"`). The approach that failed goes last, as what to avoid. Short markdown, not a story of what happened.',
          },
          'sources': {
            'type': 'array',
            'items': {'type': 'string'},
            'maxItems': 5,
            'description': 'Where the solution came from (URLs, doc names), if you looked it up',
          },
        },
        'required': ['name', 'description', 'instructions'],
        'additionalProperties': false,
      },
      promptHint: '{ name: string, description: string, instructions: string, sources?: string[] }',
      execute: (input, options) => save((input as Map).cast<String, Object?>(), options),
    ),
    forgetSkillToolName: AgentTool(
      description:
          'Delete a lesson YOU wrote earlier that turned out wrong or outdated. Skills the host configured cannot be deleted.',
      inputSchema: const {
        'type': 'object',
        'properties': {
          'name': {'type': 'string', 'description': 'The name of your own skill'},
        },
        'required': ['name'],
        'additionalProperties': false,
      },
      promptHint: '{ name: string }',
      execute: (input, options) async {
        final name = '${(input as Map)['name']}';
        if (!await forget(name, toolRunContextOf(options)?.emit, toolUndoOf(options))) {
          final yours = learned().map((s) => s.name).join(', ');
          throw StateError(
            'there is no lesson of yours named "$name" (yours: ${yours.isEmpty ? 'none' : yours})',
          );
        }
        return {'forgotten': true, 'name': name};
      },
    ),
  };
  // A lesson is capped (`maxSkillChars`): room for two of them is room for the change.
  for (final name in [saveSkillToolName, forgetSkillToolName]) {
    withUndo(tools[name]!, (_, room) => room.fits(2 * maxChars));
  }
  return Learning._(tools, learned, forget, reload);
}
