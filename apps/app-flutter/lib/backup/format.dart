// The backup file (the app's `backup/format.ts` and the part checks of `backup/read.ts`): ONE ZIP
// archive (`agent-backup-2026-12-15.zip`) made by the library's writer (`writeZip`) and read
// back by its reader (`skills/unzip.dart`, every one of its guards). Its entries, and nothing else:
//
// - `manifest.json` - the format and its version, when it was made, what is in it (counts), a
//   random id (the keys are bound to it);
// - `chats/<n>.json` - one saved chat each, as the chat store holds it;
// - `settings.json` - the settings as stored (versioned: `migrateSettings` reads them);
// - `models.json` - the model choice (the menu's model, typed ids, your server, regions);
// - `skills.json` - the person's own skills (never the built-in ones);
// - `mcp.json` - the MCP servers: records and the NAMES of their headers, never a value;
// - `memory.json` / `lessons.json` - the assistant's notes and lessons, as data (no credential is
//   ever kept in either: each is checked again here, and again when it is put back);
// - `files.json` + `files/<n>` - the workspace, when the person asked for it: an index and each
//   file's bytes under a number, so no name of the workspace is ever a name in the archive;
// - `keys.enc.json` - ONLY with a passphrase: the provider keys and the MCP header values,
//   encrypted (`keys.dart`). Without one, the file holds no key material at all.
//
// Its own format (not the app's): a backup of the app is not one of the demo's, and the other way
// round - the stores are not the same.
//
// Reading one is reading somebody else's bytes: every part is checked whole by the demo's own
// rules before anything is written; a part that fails is left out WHOLE. Chats, built-in-named
// skills and files under a path a restore cannot take are the exception: one alone is left out,
// counted ([Part.left]) and said.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

import '../app/listings.dart' show listedProviders;
import '../app/providers.g.dart';
import '../app/tuning.dart' show parseTunings;
import '../memory/facts.dart';
import '../memory/store.dart';
import '../servers/gateway.dart';
import '../servers/server_secrets.dart' show serverRefPattern, serverSecretType;
import '../settings/demo_settings.dart';
import '../settings/site_keys.dart';
import '../skills/import.dart';
import '../skills/store.dart';
import '../skills/unzip.dart';

// The id of the format, written into every backup and checked on restore: it keeps the app's old
// name so that backups made before the rename still restore. Never change it.
const backupFormat = 'agent.dudko.dev/flutter-demo-backup';

/// The version this demo writes, and the newest it reads (a newer one is refused in words).
const backupVersion = 1;

class Entry {
  const Entry._();
  static const manifest = 'manifest.json';
  static const settings = 'settings.json';
  static const models = 'models.json';
  static const skills = 'skills.json';
  static const mcp = 'mcp.json';
  static const facts = 'memory.json';
  static const lessons = 'lessons.json';
  static const files = 'files.json';
  static const keys = 'keys.enc.json';
  static const all = [manifest, settings, models, skills, mcp, facts, lessons, files, keys];
}

String chatEntry(int n) => 'chats/$n.json';
String fileEntry(int n) => 'files/$n';
final _chatEntry = RegExp(r'^chats/([1-9]\d{0,5})\.json$');
final _fileEntry = RegExp(r'^files/([1-9]\d{0,5})$');

/// What an entry of an archive is in a backup: a fixed name, a chat or a file by its number; null:
/// it is not one of a backup's.
({String kind, int n})? entryKind(String name) {
  if (Entry.all.contains(name)) return (kind: name, n: 0);
  final chat = _chatEntry.firstMatch(name);
  if (chat != null) return (kind: 'chat', n: int.parse(chat[1]!));
  final file = _fileEntry.firstMatch(name);
  if (file != null) return (kind: 'file', n: int.parse(file[1]!));
  return null;
}

class BackupLimits {
  const BackupLimits._();

  /// One entry that is not a workspace file (a chat with its pictures, a list).
  static const maxEntryBytes = 64 * 1024 * 1024;

  /// A workspace file (the demo's workspace cap).
  static const maxFileBytes = 10 * 1024 * 1024;

  /// The longest name the writer gives an entry (`chats/123456.json`).
  static const maxNameBytes = 32;

  /// A file's path in the workspace.
  static const maxPathChars = 240;
  static const maxNameChars = 80;

  /// MCP servers in one backup.
  static const maxServers = 50;
}

/// The reader's caps for a backup: everything the writer can make, and nothing more.
const backupUnzipLimits = UnzipLimits(
  maxArchiveBytes:
      ZipLimits.maxTotalBytes +
      ZipLimits.maxEntries * (30 + 46 + 2 * BackupLimits.maxNameBytes) +
      22,
  maxEntries: ZipLimits.maxEntries,
  maxFileBytes: BackupLimits.maxEntryBytes,
  maxTotalBytes: ZipLimits.maxTotalBytes,
);

/// `agent-backup-2026-12-15.zip`: the day it was made, in the device's own calendar.
String backupName([DateTime? now]) {
  final d = now ?? DateTime.now();
  String two(int n) => '$n'.padLeft(2, '0');
  return 'agent-backup-${d.year}-${two(d.month)}-${two(d.day)}.zip';
}

/// Why a backup was not made or not read (each said in the app's words).
class BackupError implements Exception {
  const BackupError(this.code, this.message);

  /// `files-too-large` | `too-large` | `not-backup` | `damaged` | `newer` | `failed`.
  final String code;
  final String message;
  @override
  String toString() => 'BackupError($code): $message';
}

/// A part of a backup: checked (`value`, with [left] records of it not taken), or left out whole
/// (`ok` false).
class Part<T> {
  const Part.ok(T this.value, {this.left = 0}) : ok = true;
  const Part.fail() : ok = false, value = null, left = 0;
  final bool ok;
  final T? value;
  final int left;
}

// ── small checks ──────────────────────────────────────────────────────────────────────────────

// C0 controls (but tab, line feed and carriage return), DEL: never in a name or an id.
final _control = RegExp(r'[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]');
final _uuid = RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');

bool _exactly(Map<Object?, Object?> m, Set<String> required, [Set<String> optional = const {}]) =>
    required.every(m.containsKey) &&
    m.keys.every((k) => required.contains(k) || optional.contains(k));

bool _label(Object? v, int max) => v is String && v.length <= max && !_control.hasMatch(v);

/// A chat's title as a backup takes it: pasted terminal or PDF text leaves control characters in
/// it. Written so, and read so (a backup made before this has them in).
String cleanTitle(String title) {
  final clean = title.replaceAll(_control, '');
  return clean.length > 1000 ? clean.substring(0, 1000) : clean;
}

/// A time as ms since the epoch: what `DateTime` can hold, never negative.
bool _time(Object? v) => v is int && v >= 0 && v <= 8640000000000000;

bool _count(Object? v) => v is int && v >= 0 && v <= ZipLimits.maxEntries;

// ── the manifest ──────────────────────────────────────────────────────────────────────────────

class Manifest {
  const Manifest({required this.id, required this.created, required this.contents});
  final String id;
  final String created;

  /// chats, models, skills, mcp, facts, lessons, files: counts; settings, keys: 0 or 1.
  final Map<String, int> contents;

  int operator [](String part) => contents[part] ?? 0;

  Map<String, Object?> toJson() => {
    'format': backupFormat,
    'version': backupVersion,
    'id': id,
    'created': created,
    'contents': {
      for (final e in contents.entries)
        e.key: e.key == 'settings' || e.key == 'keys' ? e.value == 1 : e.value,
    },
  };
}

const _counted = {'chats', 'models', 'skills', 'mcp', 'facts', 'lessons', 'files'};
const _flags = {'settings', 'keys'};

/// The manifest, checked: exactly its fields, each of its kind - or null.
Manifest? checkManifest(Object? value) {
  if (value is! Map || !_exactly(value, const {'format', 'version', 'id', 'created', 'contents'})) {
    return null;
  }
  final id = value['id'];
  final created = value['created'];
  final contents = value['contents'];
  if (value['format'] != backupFormat || value['version'] != backupVersion) return null;
  if (id is! String || !_uuid.hasMatch(id)) return null;
  if (created is! String || created.length > 40 || DateTime.tryParse(created) == null) return null;
  if (contents is! Map || !_exactly(contents, {..._counted, ..._flags})) return null;
  final out = <String, int>{};
  for (final k in _counted) {
    if (!_count(contents[k])) return null;
    out[k] = contents[k] as int;
  }
  for (final k in _flags) {
    if (contents[k] is! bool) return null;
    out[k] = contents[k] == true ? 1 : 0;
  }
  if (out['models']! > 1) return null;
  return Manifest(id: id, created: created, contents: out);
}

// ── the parts ─────────────────────────────────────────────────────────────────────────────────

/// A chat's id is also the agent's memory session: letters, digits and `._:-` only.
final chatIdRule = RegExp(r'^[A-Za-z0-9._:-]{1,128}$');

/// An image's data URL: a picture, base64 - nothing else is ever drawn from one.
final _imageDataUrl = RegExp(
  r'^data:image/[a-z0-9.+-]{1,40};base64,[A-Za-z0-9+/]*={0,2}$',
  caseSensitive: false,
);

bool _message(Object? m) {
  if (m is! Map) return false;
  final role = m['role'];
  if (role != 'user' && role != 'assistant') return false;
  if (m['content'] is! String) return false;
  if (m.containsKey('id') && !_label(m['id'], 200)) return false;
  final attachments = m['attachments'];
  if (attachments != null) {
    if (attachments is! List) return false;
    for (final a in attachments) {
      if (a is! Map || a['name'] is! String || (a['name'] as String).length > 1000) return false;
      if (!_label(a['mediaType'], 200)) return false;
      final url = a['dataUrl'];
      if (url != null && (url is! String || !_imageDataUrl.hasMatch(url))) return false;
    }
  }
  for (final list in const ['steps', 'approvals', 'subagents', 'notes', 'media']) {
    if (m.containsKey(list) && m[list] is! List) return false;
  }
  return true;
}

/// One saved chat of the chat store's shape, or null.
ChatRecord? _chat(Object? v) {
  if (v is! Map) return null;
  final id = v['id'];
  final title = v['title'];
  final messages = v['messages'];
  if (id is! String || !chatIdRule.hasMatch(id)) return null;
  if (title is! String || !_time(v['createdAt']) || !_time(v['updatedAt'])) return null;
  if (messages is! List || !messages.every(_message)) return null;
  if (v.containsKey('totalUsage') && v['totalUsage'] is! Map) return null;
  if (v.containsKey('source') && !_label(v['source'], 2000)) return null;
  return ChatRecord.fromJson({...v, 'title': cleanTitle(title)});
}

/// The saved chats: each of the chat store's shape, each id once. One that is not is left out
/// and counted; the others come back.
Part<List<ChatRecord>> checkChats(List<Object?> values) {
  final out = <ChatRecord>[];
  final ids = <String>{};
  for (final v in values) {
    final record = _chat(v);
    if (record != null && ids.add(record.id)) out.add(record);
  }
  return Part.ok(out, left: values.length - out.length);
}

/// The settings as stored, through `migrateSettings` and `storableSettings`: only the known
/// settings, each of its own kind (an unknown field is dropped, as the store drops it).
Part<Map<String, Object?>> checkSettings(Object? value) {
  final set = migrateSettings(value);
  if (set == null) return const Part.fail();
  final kept = storableSettings(set)..remove('customSkills');
  return Part.ok(kept);
}

/// Where the role choices and the models' fine settings are in the settings' `set`. Not an entry of
/// their own, nor in the model choice: a version before them reads its settings past a field it
/// does not know, and refuses anything else that is new.
const _roleField = 'modelRoles';
const _tuningField = 'modelTunings';

/// [settings] (`{ v, set }`) with the role choices and the fine settings in them.
Object? withRoleSettings(
  Object? settings,
  Map<String, Object?>? roles,
  Map<String, Object?> tunings,
) {
  if (settings is! Map || settings['set'] is! Map) return settings;
  return {
    ...settings,
    'set': {
      ...settings['set'] as Map,
      _roleField: ?roles,
      if (tunings.isNotEmpty) _tuningField: tunings,
    },
  };
}

/// The role choices in a backup's settings, each a provider and a model's id; null: none in it (a
/// backup of an earlier version). One that is not a choice is left out.
Map<String, Object?>? roleSettingsOf(Object? settings) {
  final set = settings is Map ? settings['set'] : null;
  final raw = set is Map ? set[_roleField] : null;
  if (raw is! Map) return null;
  Map<String, Object?>? choice(Object? v) {
    if (v is! Map) return null;
    final provider = v['provider'];
    final id = v['id'];
    if (provider is! String ||
        !(listedProviders.contains(provider) || isServerProvider(provider))) {
      return null;
    }
    return id is String && id.isNotEmpty && id.length <= 200
        ? {'provider': provider, 'id': id}
        : null;
  }

  final roles = raw['roles'];
  return {
    'roles': {
      if (roles is Map)
        for (final tier in tiers) tier: ?choice(roles[tier]),
    },
    if (raw['across'] case final bool across) 'across': across,
    'chat': ?choice(raw['chat']),
  };
}

/// The models' fine settings in a backup's settings, each read as the app reads its own.
Map<String, Object?> tuningSettingsOf(Object? settings) {
  final set = settings is Map ? settings['set'] : null;
  return {
    for (final e in parseTunings(set is Map ? set[_tuningField] : null).entries)
      e.key: e.value.toJson(),
  };
}

/// The model choice: what `ModelChoice` reads back exactly as written.
Part<List<Map<String, Object?>>> checkModels(Object? value) {
  if (value is! List || value.length > 1) return const Part.fail();
  final out = <Map<String, Object?>>[];
  for (final v in value) {
    if (v is! Map) return const Part.fail();
    final stored = ModelChoice.fromStored(v).toStored();
    if (jsonEncode(stored) != jsonEncode(v)) return const Part.fail();
    out.add(stored);
  }
  return Part.ok(out);
}

/// A skill's own file: a relative path inside its folder, as the workspace's rules take it.
bool skillFilePath(String path) {
  if (path.isEmpty || path.startsWith('/') || path.contains(r'\')) return false;
  final segments = path.split('/');
  if (segments.any(
    (s) => s.isEmpty || s == '.' || s == '..' || s.length > BackupLimits.maxNameChars,
  )) {
    return false;
  }
  if (_control.hasMatch(path) || path.length > BackupLimits.maxPathChars) return false;
  return path != 'SKILL.md';
}

/// The person's skills: each as the skills store would keep it, none a built-in's, each once.
Part<List<SkillDraft>> checkSkills(Object? value, Iterable<String> builtin) {
  if (value is! List || value.length > SkillLimits.maxSkills) return const Part.fail();
  final out = <SkillDraft>[];
  final names = <String>{};
  final builtins = builtin.toSet();
  for (final v in value) {
    if (v is! Map || !_exactly(v, const {'name', 'description', 'content', 'files'})) {
      return const Part.fail();
    }
    final files = v['files'];
    if (files is! List) return const Part.fail();
    final paths = <String>{};
    for (final f in files) {
      if (f is! Map || !_exactly(f, const {'path', 'content'})) return const Part.fail();
      final path = f['path'];
      if (path is! String || !skillFilePath(path) || !paths.add(path)) return const Part.fail();
    }
    final skill = userSkillOf(v);
    if (skill == null || builtins.contains(skill.name) || !names.add(skill.name)) {
      return const Part.fail();
    }
    // The description as the store writes it: one line.
    if (v['description'] != (v['description'] as String).replaceAll(RegExp(r'\s+'), ' ').trim()) {
      return const Part.fail();
    }
    out.add(
      SkillDraft(
        name: v['name'] as String,
        description: v['description'] as String,
        content: v['content'] as String,
        files: [
          for (final f in files.cast<Map<Object?, Object?>>())
            SkillFile(path: f['path']! as String, content: f['content']! as String),
        ],
      ),
    );
  }
  return Part.ok(out);
}

/// A header's name (a token) and value (no line break, no NUL), as every request holds them.
final headerNameRule = RegExp(r"^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$");
bool headerValueOk(String v) => v.length <= 8192 && !RegExp(r'[\r\n\u0000]').hasMatch(v);

/// An MCP server in a backup: its record and the names of its headers.
class BackupServer {
  const BackupServer(this.spec, this.headerNames);
  final McpServerSpec spec;
  final List<String> headerNames;

  Map<String, Object?> toJson() => {...spec.toJson(), 'headerNames': headerNames};
}

final _serverName = RegExp(r'^[A-Za-z0-9_-]{1,40}$');

/// The MCP servers: every record exactly as the server list reads it back, every address one the
/// list takes for its kind of sign-in, header names only for a server that sends headers.
Part<List<BackupServer>> checkMcp(Object? value) {
  if (value is! List || value.length > BackupLimits.maxServers) return const Part.fail();
  final out = <BackupServer>[];
  final names = <String>{};
  for (final v in value) {
    if (v is! Map) return const Part.fail();
    final rawNames = v['headerNames'];
    if (rawNames is! List || rawNames.length > 20) return const Part.fail();
    final headerNames = <String>[];
    for (final n in rawNames) {
      if (n is! String || !headerNameRule.hasMatch(n) || headerNames.contains(n)) {
        return const Part.fail();
      }
      headerNames.add(n);
    }
    final record = {...v}..remove('headerNames');
    final spec = McpServerSpec.fromJson(record);
    if (spec == null || jsonEncode(spec.toJson()) != jsonEncode(record)) return const Part.fail();
    if (!_serverName.hasMatch(spec.name) || !names.add(spec.name)) return const Part.fail();
    if (mcpServerUrlProblem(spec.url, spec.auth) != null) return const Part.fail();
    if (spec.auth != McpAuthKind.headers && headerNames.isNotEmpty) return const Part.fail();
    out.add(BackupServer(spec, headerNames));
  }
  return Part.ok(out);
}

/// The assistant's notes: each as the memory store keeps it (`checkFact`: one line, no
/// credential, no card number, within the caps, not the same note twice), each id once.
Part<List<Fact>> checkFacts(Object? value) {
  if (value is! List || value.length > 1000) return const Part.fail();
  final out = <Fact>[];
  for (final v in value) {
    if (v is! Map || !_exactly(v, const {'id', 'text', 'at', 'by'}, const {'edited'})) {
      return const Part.fail();
    }
    if (v['by'] != 'assistant' && v['by'] != 'person') return const Part.fail();
    final fact = factOf(v);
    if (fact == null || out.any((f) => f.id == fact.id)) return const Part.fail();
    final checked = checkFact(v['text'] as String, out);
    if (!checked.ok || checked.text != v['text']) return const Part.fail();
    out.add(fact);
  }
  return Part.ok(out);
}

/// A lesson's origin; null when a field of it is of another kind (the core's reader casts, and
/// one such lesson must not make the whole backup unreadable).
SkillOrigin? lessonOrigin(Object? v) {
  try {
    return SkillOrigin.fromJson(v);
  } on TypeError {
    return null;
  }
}

/// The assistant's lessons: each a skill the core takes, of the notebook's origin, with no
/// credential anywhere, each name once, at most the notebook's cap.
Part<List<Skill>> checkLessons(Object? value) {
  if (value is! List || value.length > maxLessons) return const Part.fail();
  final out = <Skill>[];
  final names = <String>{};
  for (final v in value) {
    if (v is! Map || !_exactly(v, const {'name', 'description', 'content', 'origin'})) {
      return const Part.fail();
    }
    final origin = lessonOrigin(v['origin']);
    if (origin == null || origin.kind != 'learned') return const Part.fail();
    if (v['name'] is! String || v['description'] is! String || v['content'] is! String) {
      return const Part.fail();
    }
    final Skill skill;
    try {
      skill = defineSkill(
        Skill(
          name: v['name'] as String,
          description: v['description'] as String,
          content: v['content'] as String,
          origin: origin,
        ),
      );
    } catch (_) {
      return const Part.fail();
    }
    if ((skill.description.length > 2000) || skill.content.length > defaultMaxSkillChars) {
      return const Part.fail();
    }
    if (findSecret('${skill.name}\n${skill.description}\n${skill.content}') != null) {
      return const Part.fail();
    }
    if (jsonEncode(origin.toJson()) != jsonEncode(v['origin']) || !names.add(skill.name)) {
      return const Part.fail();
    }
    out.add(skill);
  }
  return Part.ok(out);
}

/// A workspace file as a backup lists it.
class BackupFileInfo {
  const BackupFileInfo({
    required this.n,
    required this.path,
    required this.mimeType,
    required this.text,
    required this.size,
    required this.updatedAt,
  });
  final int n;
  final String path;
  final String mimeType;
  final bool text;
  final int size;
  final int updatedAt;

  Map<String, Object?> toJson() => {
    'n': n,
    'path': path,
    'mimeType': mimeType,
    'text': text,
    'size': size,
    'updatedAt': updatedAt,
  };
}

final _mime = RegExp(
  r'^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}/[a-z0-9!#$&^_.+-]{1,63}$',
  caseSensitive: false,
);
// Text-direction and zero-width characters: never in a path.
final _invisible = RegExp(r'[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]');

/// A path as the workspace holds it: written another way, it is not one of its paths.
bool _storedPath(String path) {
  try {
    return normalizePath(path) == path;
  } on ArgumentError {
    return false;
  }
}

/// A path a restore takes, EXACTLY as given (refused, not repaired): a file of the workspace
/// under any other is left out, of the writer and of the reader, and said.
bool workspacePathOk(String path) =>
    _storedPath(path) &&
    path.length <= BackupLimits.maxPathChars &&
    !_control.hasMatch(path) &&
    !_invisible.hasMatch(path);

/// A file's media type as a backup takes it: without parameters, and by its name when it is no
/// media type at all (the model names them as it likes).
String fitMime(String mimeType, String path) {
  final bare = mimeType.split(';').first.trim();
  if (_mime.hasMatch(bare)) return bare;
  final byName = mimeFromPath(path);
  return _mime.hasMatch(byName) ? byName : 'application/octet-stream';
}

/// The workspace's index: each path as the workspace holds it, each file under one number, the
/// numbers the archive's `files/<n>` entries, the sizes in the caps. A file under a path a restore
/// cannot take is left out and counted.
Part<List<BackupFileInfo>> checkFiles(Object? value, Set<int> entries) {
  if (value is! List) return const Part.fail();
  final out = <BackupFileInfo>[];
  final paths = <String>{};
  final numbers = <int>{};
  var total = 0;
  var left = 0;
  for (final v in value) {
    if (v is! Map || !_exactly(v, const {'n', 'path', 'mimeType', 'text', 'size', 'updatedAt'})) {
      return const Part.fail();
    }
    final n = v['n'];
    final path = v['path'];
    final mime = v['mimeType'];
    final size = v['size'];
    if (n is! int || n < 1 || n > ZipLimits.maxEntries) return const Part.fail();
    if (path is! String || !_storedPath(path)) return const Part.fail();
    if (mime is! String || v['text'] is! bool) return const Part.fail();
    if (size is! int || size < 0 || size > BackupLimits.maxFileBytes) return const Part.fail();
    if (!_time(v['updatedAt'])) return const Part.fail();
    if (!paths.add(path) || !numbers.add(n) || !entries.contains(n)) return const Part.fail();
    total += size;
    if (!workspacePathOk(path)) {
      left++;
      continue;
    }
    out.add(
      BackupFileInfo(
        n: n,
        path: path,
        mimeType: fitMime(mime, path),
        text: v['text'] as bool,
        size: size,
        updatedAt: v['updatedAt'] as int,
      ),
    );
  }
  if (numbers.length != entries.length || total > ZipLimits.maxTotalBytes) {
    return const Part.fail();
  }
  return Part.ok(out, left: left);
}

/// A provider key as a backup holds it (under the passphrase).
class BackupKey {
  const BackupKey(this.ref, this.provider, this.origin, this.key);
  final String ref;
  final String provider;
  final String origin;
  final String key;
}

/// What the passphrase opened, checked: keys of providers the demo knows, each bound to an
/// address the vault takes for it; header values only for servers of the backup's list that
/// send headers, under exactly the names the record has. Anything else: `damaged`.
({List<BackupKey> keys, Map<String, Map<String, String>> headers}) checkKeys(
  Map<String, Map<String, String>> providers,
  Map<String, Map<String, String>> mcpHeaders,
  List<BackupServer> servers,
) {
  final damaged = BackupError('damaged', 'the keys do not fit this backup');
  final keys = <BackupKey>[];
  for (final e in providers.entries) {
    final f = e.value;
    final provider = f['provider'];
    final origin = f['origin'];
    final key = f['key'];
    if (!RegExp(r'^[A-Za-z0-9._-]{1,64}$').hasMatch(e.key)) throw damaged;
    if (f.length != 3 || provider == null || origin == null || key == null) throw damaged;
    final ofServer = serverRefPattern.hasMatch(e.key) && provider == serverSecretType;
    // The gateway's token and Access service token: under their own two names, and no other.
    final ofGateway = e.key == gatewayTokenRef || e.key == gatewayAccessRef;
    if (ofGateway != (provider == gatewaySecretType)) throw damaged;
    if (!_knownBinding(provider, origin, plainHttp: ofServer)) throw damaged;
    // A server's extra headers are one JSON text, longer than one value may be: its names and
    // values are held to the rules a request is.
    final headerSet = serverRefPattern.firstMatch(e.key)?[2] != null;
    if (key.trim().isEmpty || key.trim() != key) throw damaged;
    if (headerSet ? !_headerSetOk(key) : !headerValueOk(key)) throw damaged;
    if (ofGateway && !_gatewaySecretOk(e.key, key)) throw damaged;
    keys.add(BackupKey(e.key, provider, origin, key));
  }
  final headers = <String, Map<String, String>>{};
  for (final e in mcpHeaders.entries) {
    final server = servers.where((s) => s.spec.name == e.key).firstOrNull;
    if (server == null || server.spec.auth != McpAuthKind.headers) throw damaged;
    final names = e.value.keys.toSet();
    if (names.length != server.headerNames.length || !server.headerNames.every(names.contains)) {
      throw damaged;
    }
    if (!e.value.values.every(headerValueOk)) throw damaged;
    headers[e.key] = {...e.value};
  }
  return (keys: keys, headers: headers);
}

/// The header values of the sites with keys as the passphrase opened them: each for a site of
/// the backup's settings ([sites]), under exactly its record's names, each a value the core
/// sends. Anything else: `damaged`.
Map<String, Map<String, String>> checkSiteValues(
  Map<String, Map<String, String>> siteHeaders,
  List<SiteKeyRecord> sites,
) {
  final out = <String, Map<String, String>>{};
  for (final e in siteHeaders.entries) {
    final record = sites.where((s) => s.host == e.key).firstOrNull;
    if (record == null || !fitsRecord(record, e.value)) {
      throw BackupError('damaged', 'the keys do not fit this backup');
    }
    out[e.key] = {...e.value};
  }
  return out;
}

/// A gateway secret a request takes: the token, or the Access service token's two parts.
bool _gatewaySecretOk(String ref, String key) {
  final access = ref == gatewayAccessRef ? accessTokenOf(key) : null;
  if (access != null && (access.id.isEmpty || access.secret.isEmpty)) return false;
  try {
    gatewayHeaders(
      token: access == null ? key : null,
      accessId: access?.id,
      accessSecret: access?.secret,
    );
    return true;
  } on ProviderError {
    return false;
  }
}

bool _headerSetOk(String text) {
  try {
    return parseServerHeaders(text).isNotEmpty;
  } on ProviderError {
    return false;
  }
}

/// A key's binding this app makes: your server's, your gateway's or the agent server's (any
/// address the vault takes), a provider's own address, or for a provider with regions (Qwen,
/// Kimi) one of its regions' addresses. [plainHttp]: one of your servers', which a native app may keep for a
/// plain-http address of another computer (a browser restores the rest and leaves that key out).
bool _knownBinding(String provider, String origin, {required bool plainHttp}) {
  if (credentialOriginOf(provider, origin, plainHttp: plainHttp) != origin) return false;
  if (provider == 'openai-compatible' ||
      provider == serverCredentialType ||
      provider == gatewaySecretType) {
    return true;
  }
  if (providerOrigins.containsKey(provider)) return true;
  if (!regionProviders.contains(provider)) return false;
  return appProviders
      .where((p) => p.id == provider)
      .expand((p) => p.regions)
      .any((r) => credentialOriginOf(provider, r.baseUrl) == origin);
}

/// UTF-8 text, or null.
String? utf8Text(Uint8List bytes) {
  try {
    return utf8.decode(bytes);
  } on FormatException {
    return null;
  }
}
