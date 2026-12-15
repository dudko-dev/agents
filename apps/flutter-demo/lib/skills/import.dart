// A skill a person brings, read into a draft they confirm - the port of the app's
// `skills/import.ts`: a single Markdown file (a `SKILL.md` with `name` / `description`
// frontmatter, or plain Markdown - then the name comes from the file's name and the description
// from its first heading or paragraph, both shown for editing), or an archive - `.zip`, or
// Anthropic's `.skill`, which is a ZIP of the skill's folder (`<name>/SKILL.md`,
// `<name>/scripts/…`) - with one or several skill folders. The format is agentskills.io's.
//
// Everything of a skill is TEXT here. A script in it is a file the model may read; the demo runs
// nothing from a skill. What is not text (a picture, a nested archive) is left out and counted.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show Skill, SkillFile, parseSkillMarkdown;

import 'unzip.dart';

/// The app's `SKILL_LIMITS`.
abstract final class SkillLimits {
  /// agentskills.io: 1-64 characters.
  static const maxNameChars = 64;

  /// agentskills.io: 1-1024 characters.
  static const maxDescriptionChars = 1024;

  /// SKILL.md's body.
  static const maxContentChars = 100000;

  /// The bundled files of one skill.
  static const maxFiles = 64;

  /// One bundled file.
  static const maxFileChars = 200000;

  /// One skill, everything together.
  static const maxSkillChars = 1000000;

  /// Skills in one archive.
  static const maxPerArchive = 20;

  /// The person's skills in all.
  static const maxSkills = 50;

  /// A single Markdown file brought as a skill, in bytes.
  static const maxMarkdownBytes = 400000;
}

/// Why a skill (or the file it came in) was not taken: a code the UI says in words.
enum SkillProblem {
  type,
  archive,
  big,
  entryName,
  link,
  twice,
  encrypted,
  method,
  noSkill,
  frontmatter,
  name,
  description,
  size,
  notText,
}

class SkillImportError implements Exception {
  SkillImportError(this.code, [this.subject]);
  final SkillProblem code;

  /// A name to show with it (an archive's entry, a skill).
  final String? subject;

  @override
  String toString() => subject == null ? code.name : '${code.name}: $subject';
}

class SkillDraft {
  const SkillDraft({
    required this.name,
    required this.description,
    required this.content,
    this.files = const [],
    this.skipped = const [],
    this.guessed = false,
  });

  final String name;
  final String description;

  /// SKILL.md's body (plain Markdown: the whole file).
  final String content;
  final List<SkillFile> files;

  /// Files of the skill that were left out: not text.
  final List<String> skipped;

  /// The name and description were guessed (no frontmatter): the person confirms them.
  final bool guessed;

  SkillDraft copyWith({String? name, String? description}) => SkillDraft(
    name: name ?? this.name,
    description: description ?? this.description,
    content: content,
    files: files,
    skipped: skipped,
    guessed: guessed,
  );
}

/// Lowercase letters, digits and single hyphens, not at either end (agentskills.io).
final skillNameRule = RegExp(r'^[a-z0-9]+(-[a-z0-9]+)*$');

/// A draft's problem, or null when it can be kept.
SkillProblem? checkSkill(SkillDraft draft) {
  if (draft.name.length > SkillLimits.maxNameChars || !skillNameRule.hasMatch(draft.name)) {
    return SkillProblem.name;
  }
  final description = draft.description.trim();
  if (description.isEmpty || description.length > SkillLimits.maxDescriptionChars) {
    return SkillProblem.description;
  }
  if (draft.content.length > SkillLimits.maxContentChars) return SkillProblem.size;
  if (draft.files.length > SkillLimits.maxFiles) return SkillProblem.size;
  var total = draft.content.length;
  for (final file in draft.files) {
    if (file.content.length > SkillLimits.maxFileChars) return SkillProblem.size;
    total += file.content.length;
  }
  if (total > SkillLimits.maxSkillChars) return SkillProblem.size;
  return null;
}

// The accented Latin letters a name may carry, by their base letter (`NFKD` then marks
// dropped, as the app does; Dart has no Unicode normalisation of its own).
const _accented = <String, String>{
  'a': 'àáâãäåāăą',
  'c': 'çćĉċč',
  'd': 'ďđ',
  'e': 'èéêëēĕėęě',
  'g': 'ĝğġģ',
  'h': 'ĥħ',
  'i': 'ìíîïĩīĭįı',
  'j': 'ĵ',
  'k': 'ķ',
  'l': 'ĺļľŀł',
  'n': 'ñńņňŉ',
  'o': 'òóôõöōŏőø',
  'r': 'ŕŗř',
  's': 'śŝşš',
  't': 'ţťŧ',
  'u': 'ùúûüũūŭůűų',
  'w': 'ŵ',
  'y': 'ýÿŷ',
  'z': 'źżž',
};
final _fold = {
  for (final e in _accented.entries)
    for (final c in e.value.split('')) c: e.key,
};

String _foldAccents(String s) => s
    .replaceAll(RegExp('[̀-ͯ]'), '')
    .split('')
    .map((c) => _fold[c] ?? _fold[c.toLowerCase()] ?? c)
    .join();

/// A file's name as a skill's name: `My Notes (v2).md` → `my-notes-v2`.
String skillNameOf(String fileName) {
  final base = fileName.split(RegExp(r'[\\/]')).last.replaceFirst(RegExp(r'\.[^.]*$'), '');
  var name = _foldAccents(
    base.toLowerCase(),
  ).replaceAll(RegExp('[^a-z0-9]+'), '-').replaceAll(RegExp(r'^-+|(?<!-)-+$'), '');
  if (name.length > SkillLimits.maxNameChars) {
    name = name.substring(0, SkillLimits.maxNameChars);
  }
  name = name.replaceFirst(RegExp(r'-+$'), '');
  return name.isEmpty ? 'skill' : name;
}

String _oneLine(String text) => text.replaceAll(RegExp(r'\s+'), ' ').trim();

String _cut(String s, int n) => s.length > n ? s.substring(0, n) : s;

/// What a plain Markdown file is about: its first heading, else the start of its first paragraph.
String describeMarkdown(String markdown) {
  final lines = markdown.split(RegExp(r'\r?\n'));
  final heading = lines.where((l) => RegExp(r'^#{1,6}\s+\S').hasMatch(l)).firstOrNull;
  if (heading != null) {
    return _cut(
      _oneLine(heading.replaceFirst(RegExp(r'^#+\s+'), '').replaceFirst(RegExp(r'\s+#+\s*$'), '')),
      200,
    );
  }
  final first = lines
      .where((l) => l.trim().isNotEmpty && !RegExp(r'^(```|---|===)').hasMatch(l.trim()))
      .firstOrNull;
  return _cut(_oneLine(first ?? ''), 200);
}

bool _hasFrontmatter(String markdown) => RegExp('^﻿?---\r?\n').hasMatch(markdown);

/// Bytes as text, or null when they are not text (not UTF-8, or with a NUL byte).
String? textOf(Uint8List bytes) {
  if (bytes.contains(0)) return null;
  try {
    return utf8.decode(bytes);
  } on FormatException {
    return null;
  }
}

/// An archive is never opened from inside a skill, and never kept as one of its files.
final _archive = RegExp(
  r'\.(zip|skill|tar|tgz|gz|bz2|xz|7z|rar|jar|war|apk|dmg|iso)$',
  caseSensitive: false,
);

/// What a packer leaves behind (macOS's resource forks, editors' folders).
final _junk = RegExp(
  r'(^|/)(__MACOSX/|\.DS_Store$|\._|Thumbs\.db$|__pycache__/|node_modules/|\.git/)',
);

/// One Markdown file as a draft: with frontmatter it is a SKILL.md; without, it is guessed.
SkillDraft skillFromMarkdown(String fileName, String markdown) {
  if (_hasFrontmatter(markdown)) return _fromSkillMd(markdown, const [], const []);
  final text = markdown.startsWith('﻿') ? markdown.substring(1) : markdown;
  if (text.trim().isEmpty) throw SkillImportError(SkillProblem.frontmatter);
  return SkillDraft(
    name: skillNameOf(fileName),
    description: describeMarkdown(text),
    content: text.trim(),
    guessed: true,
  );
}

SkillDraft _fromSkillMd(String markdown, List<SkillFile> files, List<String> skipped) {
  final Skill parsed;
  try {
    parsed = parseSkillMarkdown(markdown);
  } on FormatException {
    throw SkillImportError(SkillProblem.frontmatter);
  } on ArgumentError catch (err) {
    // The core says which: a name it refuses, or no description.
    final said = '${err.message}';
    throw SkillImportError(
      said.startsWith('skill name') || !said.contains('needs a description')
          ? SkillProblem.name
          : SkillProblem.description,
    );
  }
  return SkillDraft(
    name: parsed.name,
    description: _oneLine(parsed.description),
    content: parsed.content,
    files: files,
    skipped: skipped,
  );
}

const _unzipProblem = <UnzipCode, SkillProblem>{
  UnzipCode.notZip: SkillProblem.archive,
  UnzipCode.corrupt: SkillProblem.archive,
  UnzipCode.tooMany: SkillProblem.big,
  UnzipCode.tooLarge: SkillProblem.big,
  UnzipCode.ratio: SkillProblem.big,
  UnzipCode.badName: SkillProblem.entryName,
  UnzipCode.link: SkillProblem.link,
  UnzipCode.encrypted: SkillProblem.encrypted,
  UnzipCode.method: SkillProblem.method,
  UnzipCode.duplicate: SkillProblem.twice,
};

/// The skills of an archive: every folder that has a `SKILL.md` directly in it is a skill (the
/// archive's root too), and a folder inside a skill belongs to that skill. Files outside any
/// skill are ignored. The archive is read by `unzip.dart` - its guards are the ones that hold.
List<SkillDraft> skillsFromArchive(Uint8List archive, {UnzipLimits limits = unzipLimits}) {
  final List<UnzippedFile> entries;
  try {
    // Nested archives' contents and a packer's leftovers are not even unpacked.
    entries = readZip(archive, limits: limits, accept: (name) => !_junk.hasMatch(name));
  } on UnzipError catch (err) {
    throw SkillImportError(_unzipProblem[err.code]!, err.entry);
  }
  // The skills' folders ('' is the archive's root), in the archive's order; a folder inside
  // another skill's is that skill's.
  final folders = [
    for (final e in entries)
      if (e.name == 'SKILL.md' || e.name.endsWith('/SKILL.md'))
        e.name.substring(0, e.name.length - 'SKILL.md'.length),
  ];
  final roots = [
    for (final root in folders)
      if (!folders.any((outer) => outer != root && root.startsWith(outer))) root,
  ];
  if (roots.isEmpty) throw SkillImportError(SkillProblem.noSkill);
  if (roots.length > SkillLimits.maxPerArchive) throw SkillImportError(SkillProblem.big);

  final drafts = [for (final root in roots) _draftAt(root, entries)];
  // Two skills of one archive under one name: neither is taken (which would the second replace?).
  final names = <String>{};
  for (final draft in drafts) {
    if (!names.add(draft.name)) throw SkillImportError(SkillProblem.twice, draft.name);
  }
  return drafts;
}

SkillDraft _draftAt(String root, List<UnzippedFile> entries) {
  final files = <SkillFile>[];
  final skipped = <String>[];
  String? markdown;
  for (final entry in entries) {
    if (!entry.name.startsWith(root)) continue;
    final path = entry.name.substring(root.length);
    final text = _archive.hasMatch(path) ? null : textOf(entry.bytes);
    if (path == 'SKILL.md') {
      if (text == null) throw SkillImportError(SkillProblem.notText, entry.name);
      markdown = text;
    } else if (text == null || path.contains('..')) {
      skipped.add(path);
    } else {
      files.add(SkillFile(path: path, content: text));
    }
  }
  return _fromSkillMd(markdown ?? '', files, skipped);
}

enum SkillFileKind { markdown, archive }

/// What kind of file a person chose, by its name.
SkillFileKind? skillFileKind(String fileName) {
  if (RegExp(r'\.(md|markdown)$', caseSensitive: false).hasMatch(fileName)) {
    return SkillFileKind.markdown;
  }
  if (RegExp(r'\.(zip|skill)$', caseSensitive: false).hasMatch(fileName)) {
    return SkillFileKind.archive;
  }
  return null;
}

/// The most bytes of a chosen file that are read at all: an archive's cap, else a Markdown's.
int skillFileCap(String fileName) => skillFileKind(fileName) == SkillFileKind.archive
    ? unzipLimits.maxArchiveBytes
    : SkillLimits.maxMarkdownBytes;

/// The drafts of a chosen file. Throws [SkillImportError].
List<SkillDraft> readSkillFile(String fileName, Uint8List bytes) {
  final kind = skillFileKind(fileName);
  if (kind == null) throw SkillImportError(SkillProblem.type);
  if (kind == SkillFileKind.archive) return skillsFromArchive(bytes);
  if (bytes.length > SkillLimits.maxMarkdownBytes) throw SkillImportError(SkillProblem.size);
  final text = textOf(bytes);
  if (text == null) throw SkillImportError(SkillProblem.notText, fileName);
  return [skillFromMarkdown(fileName, text)];
}

/// A draft as the SKILL.md the store keeps: the frontmatter written by the demo, then the body.
String skillMarkdownOf(SkillDraft draft) =>
    '---\nname: ${draft.name}\ndescription: ${jsonEncode(_oneLine(draft.description))}\n---\n\n'
    '${draft.content}\n';
