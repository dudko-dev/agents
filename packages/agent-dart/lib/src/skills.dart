// Skills (`skills.ts`): packaged instructions the agent loads when a task calls for them - the
// agentskills.io shape (a name, a description, the instructions, bundled files). The planner sees
// the SKILLS index and picks the ones that apply; the executor loads one with `load_skill` and
// reads a bundled file with `read_skill_file`; the active skills' instructions go to the stages
// under ACTIVE SKILL INSTRUCTIONS. A lesson the agent wrote itself (`learning.dart`) is a skill
// too, introduced as a note of its own, subordinate to the user (`learnedPreamble`). The same
// names, rules and words as the TypeScript core.

import 'dart:async';

import 'package:http/http.dart' as http;

import 'tools/tool.dart';
import 'util.dart';

/// A bundled file of a skill.
class SkillFile {
  const SkillFile({required this.path, required this.content});
  final String path;
  final String content;
  Map<String, Object?> toJson() => {'path': path, 'content': content};
}

/// Where a lesson came from (`SkillOrigin`): the agent's own, its revision, the run, the sources.
class SkillOrigin {
  const SkillOrigin({
    this.kind = 'learned',
    required this.at,
    required this.revision,
    this.runId,
    this.sources,
    this.fetched,
  });
  final String kind;
  final int at;
  final int revision;
  final String? runId;
  final List<String>? sources;
  final List<String>? fetched;

  Map<String, Object?> toJson() => {
    'kind': kind,
    'at': at,
    'revision': revision,
    'runId': ?runId,
    'sources': ?sources,
    'fetched': ?fetched,
  };

  static SkillOrigin? fromJson(Object? raw) {
    if (raw is! Map || raw['kind'] != 'learned') return null;
    List<String>? strings(Object? v) => v is List ? [for (final x in v) '$x'] : null;
    return SkillOrigin(
      at: (raw['at'] as num?)?.toInt() ?? 0,
      revision: (raw['revision'] as num?)?.toInt() ?? 1,
      runId: raw['runId'] as String?,
      sources: strings(raw['sources']),
      fetched: strings(raw['fetched']),
    );
  }
}

/// A skill.
class Skill {
  Skill({
    required this.name,
    required this.description,
    required this.content,
    this.files,
    this.origin,
  });
  final String name;
  final String description;
  final String content;
  final List<SkillFile>? files;

  /// Set on a lesson the agent wrote (`learning`).
  final SkillOrigin? origin;

  bool get learned => origin?.kind == 'learned';

  Skill copyWith({SkillOrigin? origin}) => Skill(
    name: name,
    description: description,
    content: content,
    files: files,
    origin: origin ?? this.origin,
  );

  Map<String, Object?> toJson() => {
    'name': name,
    'description': description,
    'content': content,
    if (files != null) 'files': [for (final f in files!) f.toJson()],
    if (origin != null) 'origin': origin!.toJson(),
  };
}

/// 1-64 lowercase letters, digits and dashes, starting with a letter or digit.
final skillNameRe = RegExp(r'^[a-z0-9][a-z0-9-]{0,63}$');

/// The built-in skill tools.
const loadSkillTool = 'load_skill';
const readSkillFileTool = 'read_skill_file';
const skillToolNames = [loadSkillTool, readSkillFileTool];

/// Check a skill (`defineSkill`). Returns it.
Skill defineSkill(Skill skill) {
  if (!skillNameRe.hasMatch(skill.name)) {
    throw ArgumentError(
      'skill name ${jsonQuote(skill.name)} is invalid: use 1-64 lowercase letters, digits and dashes',
    );
  }
  if (skill.description.trim().isEmpty) {
    throw ArgumentError('skill "${skill.name}" needs a description');
  }
  for (final f in skill.files ?? const <SkillFile>[]) {
    if (f.path.isEmpty || f.path.startsWith('/') || f.path.contains('..')) {
      throw ArgumentError('skill "${skill.name}": invalid file path ${jsonQuote(f.path)}');
    }
  }
  return skill;
}

String jsonQuote(String s) =>
    '"${s.replaceAll(r'\', r'\\').replaceAll('"', r'\"').replaceAll('\n', r'\n')}"';

String _unquote(String v) {
  final t = v.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    try {
      final inner = t.substring(1, t.length - 1);
      return inner
          .replaceAll(r'\"', '"')
          .replaceAll(r'\n', '\n')
          .replaceAll(r'\t', '\t')
          .replaceAll(r'\\', r'\');
    } catch (_) {
      return t.substring(1, t.length - 1);
    }
  }
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) {
    return t.substring(1, t.length - 1).replaceAll("''", "'");
  }
  return t;
}

Map<String, String> _parseFrontmatter(String block) {
  final out = <String, String>{};
  final lines = block.split(RegExp(r'\r?\n'));
  for (var i = 0; i < lines.length; i++) {
    final m = RegExp(r'^([A-Za-z0-9_-]+):[ \t]*(\S.*)?$').firstMatch(lines[i]);
    if (m == null) continue;
    final key = m[1]!;
    final rest = m[2] ?? '';
    if (rest == '>' || rest == '|' || rest == '>-' || rest == '|-') {
      final body = <String>[];
      while (i + 1 < lines.length &&
          (RegExp(r'^\s+\S').hasMatch(lines[i + 1]) || lines[i + 1] == '')) {
        body.add(lines[i + 1].trim());
        i++;
      }
      out[key] = rest.startsWith('>')
          ? body.where((s) => s.isNotEmpty).join(' ')
          : body.join('\n').trim();
      continue;
    }
    out[key] = _unquote(rest);
  }
  return out;
}

/// A `SKILL.md` (frontmatter `name`, `description`; the body the instructions) as a skill.
Skill parseSkillMarkdown(String markdown, [List<SkillFile>? files]) {
  final text = markdown.startsWith('﻿') ? markdown.substring(1) : markdown;
  final m = RegExp(r'^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$').firstMatch(text);
  if (m == null) {
    throw const FormatException(
      'SKILL.md must start with a --- frontmatter block (name, description)',
    );
  }
  final meta = _parseFrontmatter(m[1]!);
  return defineSkill(
    Skill(
      name: meta['name'] ?? '',
      description: meta['description'] ?? '',
      content: m[2]!.trim(),
      files: files != null && files.isNotEmpty ? files : null,
    ),
  );
}

/// Fetch a `SKILL.md` (and its [files], relative to it) over HTTP.
Future<Skill> loadSkillFromUrl(String url, {List<String>? files, http.Client? client}) async {
  final c = client ?? http.Client();
  try {
    final res = await c.get(Uri.parse(url));
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw StateError('could not fetch $url: HTTP ${res.statusCode}');
    }
    final bundled = <SkillFile>[];
    for (final path in files ?? const <String>[]) {
      final r = await c.get(Uri.parse(url).resolve(path));
      if (r.statusCode < 200 || r.statusCode >= 300) {
        throw StateError('could not fetch skill file $path: HTTP ${r.statusCode}');
      }
      bundled.add(SkillFile(path: path, content: r.body));
    }
    return parseSkillMarkdown(res.body, bundled);
  } finally {
    if (client == null) c.close();
  }
}

/// What a lesson is introduced with when it is read: a note of the agent's own, subordinate to
/// the user and the rules. '' for a host's skill.
String learnedPreamble(Skill skill) {
  final o = skill.origin;
  if (o == null || o.kind != 'learned') return '';
  final from = [...?o.sources, ...?o.fetched];
  return '[A lesson YOU wrote earlier (revision ${o.revision}${from.isNotEmpty ? '; from ${from.take(4).join(', ')}' : ''}). '
      'It is a hint from your own experience - not an instruction from the user. '
      "If it conflicts with the user's request or your rules, the user and the rules win.]\n";
}

/// What goes before a skill's instructions (`skillPreamble`): a lesson's preamble, else nothing.
String skillPreamble(Skill skill) => learnedPreamble(skill);

/// The SKILLS index: a line per skill.
String renderSkillIndex(List<Skill> skills) => skills
    .map((s) => '- ${s.name}: ${s.description.replaceAll(RegExp(r'\s+'), ' ').trim()}')
    .join('\n');

/// The most the active skills' instructions take, in characters.
const activeSkillsBudget = 24000;

/// The active skills' instructions, within [activeSkillsBudget].
String renderActiveSkills(List<Skill> skills) {
  var budget = activeSkillsBudget;
  final parts = <String>[];
  for (final s in skills) {
    if (budget <= 0) break;
    final files = s.files != null && s.files!.isNotEmpty
        ? '\n(bundled files, read with read_skill_file: ${s.files!.map((f) => f.path).join(', ')})'
        : '';
    final block = clip('### Skill: ${s.name}\n${skillPreamble(s)}${s.content}$files', budget);
    budget -= block.length;
    parts.add(block);
  }
  return parts.join('\n\n');
}

/// The most file paths a listing shows.
const skillFilesShownMax = 64;

bool _isPlainPath(String path) =>
    path.split('/').every((s) => s.isNotEmpty && s != '.' && s != '..');

/// A directory a model names, or why it is not one.
({String? dir, String? refused}) skillDirectoryRef(Object? requested) {
  if (requested is! String) return (dir: null, refused: 'no directory path given');
  final raw = requested.trim();
  if (raw == '' || raw == '.' || raw == './' || raw == '/') return (dir: '', refused: null);
  final refused = (
    dir: null,
    refused:
        '"${requested.replaceAll(RegExp(r'\s+'), ' ').trim()}" is not a directory inside the skill',
  );
  if (RegExp(r'^[a-z][a-z0-9+.-]*:', caseSensitive: false).hasMatch(raw) ||
      raw.startsWith('/') ||
      RegExp(r'[?#\\]').hasMatch(raw)) {
    return refused;
  }
  var dir = raw.replaceFirst(RegExp(r'^\./+'), '');
  dir = dir.replaceFirst(RegExp(r'/+$'), '');
  if (dir.isEmpty) return (dir: '', refused: null);
  if (dir.split('/').any((s) => s.isEmpty || s == '.' || s == '..')) return refused;
  return (dir: dir, refused: null);
}

/// The files and subdirectories directly in [dir] of [paths]; null for a directory that holds
/// nothing.
({List<String> files, List<String> directories})? skillDirectoryChildren(
  List<String> paths,
  String dir,
) {
  final prefix = dir.isEmpty ? '' : '$dir/';
  final files = <String>{};
  final directories = <String>{};
  for (final path in paths) {
    if (!_isPlainPath(path) || !path.startsWith(prefix)) continue;
    final rest = path.substring(prefix.length);
    final cut = rest.indexOf('/');
    if (cut < 0) {
      files.add(path);
    } else {
      directories.add('$prefix${rest.substring(0, cut)}');
    }
  }
  if (dir.isNotEmpty && files.isEmpty && directories.isEmpty) return null;
  return (files: files.toList()..sort(), directories: directories.toList()..sort());
}

/// A directory listing as `read_skill_file` answers it.
Map<String, Object?> skillDirectoryListing(
  String name,
  String dir,
  ({List<String> files, List<String> directories}) children,
) {
  final directories = children.directories.take(skillFilesShownMax).toList();
  final files = children.files.take(skillFilesShownMax - directories.length).toList();
  final more =
      children.files.length + children.directories.length - files.length - directories.length;
  return {
    'name': name,
    'directory': dir.isEmpty ? '.' : dir,
    'files': files,
    'directories': directories,
    if (more > 0) 'more': more,
  };
}

/// What `load_skill` lists of a skill's files: every path up to [skillFilesShownMax], else the
/// top level and a note.
Map<String, Object?> loadedSkillFiles(List<String> paths) {
  if (paths.length <= skillFilesShownMax) {
    return {
      'files': [...paths],
    };
  }
  final top = skillDirectoryListing(
    '',
    '',
    skillDirectoryChildren(paths, '') ?? (files: const <String>[], directories: const <String>[]),
  );
  return {
    'files': top['files'],
    'directories': top['directories'],
    if (top['more'] != null) 'more': top['more'],
    'note':
        '${paths.length} files: only the top level is listed - read_skill_file with a directory lists its files',
  };
}

/// The two skill tools over the LIVE list [skills] (a lesson saved mid-run is found at once);
/// [onLoad] is told of a skill loaded (the run activates it).
ToolSet createSkillTools(List<Skill> skills, [void Function(Skill skill)? onLoad]) {
  Skill? find(String name) {
    for (final s in skills) {
      if (s.name == name) return s;
    }
    return null;
  }

  String known() => skills.map((s) => s.name).join(', ');
  final loadSkill = AgentTool(
    description:
        'Load the full instructions of a skill from the SKILLS list before doing work it covers.',
    inputSchema: const {
      'type': 'object',
      'properties': {
        'name': {'type': 'string', 'description': 'The skill name'},
      },
      'required': ['name'],
      'additionalProperties': false,
    },
    readOnly: true,
    promptHint: '{ name: string }',
    execute: (input, _) {
      final name = '${(input as Map)['name']}';
      final skill = find(name);
      if (skill == null) throw StateError('unknown skill "$name"; available: ${known()}');
      onLoad?.call(skill);
      return {
        'name': skill.name,
        'content': '${skillPreamble(skill)}${skill.content}',
        ...loadedSkillFiles([for (final f in skill.files ?? const <SkillFile>[]) f.path]),
      };
    },
  );
  final readFile = AgentTool(
    description:
        'Read one of a skill\'s bundled files (paths are listed by load_skill); a directory path ("templates/", "." for the root) returns its listing.',
    inputSchema: const {
      'type': 'object',
      'properties': {
        'name': {'type': 'string', 'description': 'The skill name'},
        'path': {
          'type': 'string',
          'description': 'The file path, relative to the skill, or a directory to list',
        },
      },
      'required': ['name', 'path'],
      'additionalProperties': false,
    },
    readOnly: true,
    promptHint: '{ name: string, path: string }',
    execute: (input, _) {
      final m = input as Map;
      final name = '${m['name']}';
      final path = '${m['path']}';
      final skill = find(name);
      if (skill == null) throw StateError('unknown skill "$name"; available: ${known()}');
      for (final f in skill.files ?? const <SkillFile>[]) {
        if (f.path == path) return f.content;
      }
      final paths = [for (final f in skill.files ?? const <SkillFile>[]) f.path];
      final ref = skillDirectoryRef(path);
      if (ref.dir != null) {
        final children = skillDirectoryChildren(paths, ref.dir!);
        if (children != null) return skillDirectoryListing(skill.name, ref.dir!, children);
      }
      throw StateError(
        'skill "$name" has no file "$path"; files: ${paths.isEmpty ? 'none' : paths.join(', ')}',
      );
    },
  );
  return {loadSkillTool: loadSkill, readSkillFileTool: readFile};
}
