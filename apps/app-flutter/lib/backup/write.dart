// Making a backup (the app's `backup/write.ts`): every part read from the demo's stores, written
// into one archive with a manifest that says what is in it. The keys go in ONLY with a passphrase,
// encrypted at once (`keys.dart`); without one the file holds no key material at all - nor does
// any other part (the MCP list carries the names of its headers, never a value; the OAuth tokens
// of a sign-in are never in a backup).
//
// What is written is what the reader takes: each record is held to the reader's own checks, and
// one that would not pass is left out and named ([LeftOut]) rather than making a file - or a
// whole part of it - that cannot be restored.

import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

import '../memory/facts.dart';
import '../settings/site_keys.dart';
import 'format.dart';
import 'keys.dart';

/// A workspace file as the backup lists it, before it is read.
class SourceFile {
  const SourceFile(this.path, this.size, this.mimeType, this.updatedAt);
  final String path;
  final int size;
  final String mimeType;
  final int updatedAt;
}

/// Where a backup's parts come from (the demo's stores: `io.dart`; plain values in the tests).
/// [keys] is called ONLY when the person typed a passphrase.
abstract class BackupSource {
  Future<List<ChatRecord>> chats();
  Future<Object?> settings();
  Future<Map<String, Object?>?> models();

  /// The role choices as stored (the roles' models, Auto across providers, the chat's one model),
  /// or null: none made.
  Future<Map<String, Object?>?> roleChoices();

  /// The models' fine settings as stored, by `provider|id`.
  Future<Map<String, Object?>> tunings();
  Future<List<Map<String, Object?>>> skills();
  Future<List<BackupServer>> mcp();
  Future<List<Fact>> facts();
  Future<List<Skill>> lessons();
  Future<List<SourceFile>> files();

  /// A file's bytes (text as UTF-8) and whether the workspace keeps it as text.
  Future<({Uint8List bytes, bool text})?> readFile(String path);
  Future<KeysPlain> keys();
}

/// What of the stores is not in the file: its kind (`chat`, `file`, `server`, `key`) and name.
class LeftOut {
  const LeftOut(this.kind, this.name);
  final String kind;
  final String name;
}

final _random = Random.secure();

String _uuid([Random? random]) {
  final b = [for (var i = 0; i < 16; i++) (random ?? _random).nextInt(256)];
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-'
      '${h.substring(16, 20)}-${h.substring(20)}';
}

Uint8List _jsonBytes(Object? value) => Uint8List.fromList(utf8.encode(jsonEncode(value)));

/// An entry that holds a whole list: over the reader's cap, no backup is made.
Uint8List _listBytes(Object? value) {
  final bytes = _jsonBytes(value);
  if (bytes.length > BackupLimits.maxEntryBytes) {
    throw const BackupError('too-large', 'an entry is larger than a backup takes');
  }
  return bytes;
}

/// A chat as the file holds it, its title clean; null: a restore would not take it.
Uint8List? _chatBytes(ChatRecord chat) {
  final json = {...chat.toJson(), 'title': cleanTitle(chat.title)};
  if (checkChats([json]).value!.isEmpty) return null;
  final Uint8List bytes;
  try {
    bytes = _jsonBytes(json);
  } on JsonUnsupportedObjectError {
    return null;
  }
  return bytes.length > BackupLimits.maxEntryBytes ? null : bytes;
}

String _chatName(ChatRecord chat) {
  final title = cleanTitle(chat.title).trim();
  if (title.isEmpty) return chat.id;
  return title.length > 60 ? '${title.substring(0, 59)}…' : title;
}

/// The keys a restore takes: each credential and each server's headers by the reader's own rules.
/// Those of a server that is not in the file go with it.
KeysPlain _fitKeys(
  KeysPlain plain,
  List<BackupServer> servers,
  List<SiteKeyRecord> sites,
  List<LeftOut> leftOut,
) {
  bool takes(Map<String, Map<String, String>> providers, Map<String, Map<String, String>> headers) {
    try {
      checkKeys(providers, headers, servers);
      return true;
    } on BackupError {
      return false;
    }
  }

  final providers = <String, Map<String, String>>{};
  for (final e in plain.providers.entries) {
    if (takes({e.key: e.value}, const {})) {
      providers[e.key] = e.value;
    } else {
      leftOut.add(LeftOut('key', e.key));
    }
  }
  final headers = <String, Map<String, String>>{};
  for (final e in plain.mcpHeaders.entries) {
    if (takes(const {}, {e.key: e.value})) {
      headers[e.key] = e.value;
    } else if (servers.any((s) => s.spec.name == e.key)) {
      leftOut.add(LeftOut('key', e.key));
    }
  }
  // A site's values go with its record in the settings.
  final siteHeaders = <String, Map<String, String>>{};
  for (final e in plain.siteHeaders.entries) {
    final record = sites.where((s) => s.host == e.key).firstOrNull;
    if (record == null) continue;
    if (fitsRecord(record, e.value)) {
      siteHeaders[e.key] = e.value;
    } else {
      leftOut.add(LeftOut('key', e.key));
    }
  }
  return KeysPlain(providers: providers, mcpHeaders: headers, siteHeaders: siteHeaders);
}

/// One backup: its file name, its bytes, and what is not in it. [passphrase]: the keys go in,
/// encrypted.
Future<({String name, Uint8List bytes, List<LeftOut> leftOut})> makeBackup(
  BackupSource source, {
  required bool includeFiles,
  String? passphrase,
  DateTime? now,
  DeriveKey derive = deriveBackupKey,
  Future<void> Function()? pause,
  // Fixtures made by this writer for the web app's tests: a seeded id, salt and IV.
  Random? random,
}) async {
  final at = now ?? DateTime.now();
  final id = _uuid(random);
  final entries = <(String, Uint8List)>[];
  final leftOut = <LeftOut>[];
  var chats = 0;
  for (final chat in await source.chats()) {
    final bytes = _chatBytes(chat);
    if (bytes == null) {
      leftOut.add(LeftOut('chat', _chatName(chat)));
      continue;
    }
    entries.add((chatEntry(++chats), bytes));
  }
  final settings = withRoleSettings(
    await source.settings(),
    await source.roleChoices(),
    await source.tunings(),
  );
  if (settings != null) entries.add((Entry.settings, _listBytes(settings)));
  final model = await source.models();
  if (model != null) {
    entries.add((Entry.models, _listBytes([model])));
  }
  final skills = await source.skills();
  if (skills.isNotEmpty) entries.add((Entry.skills, _listBytes(skills)));
  final servers = <BackupServer>[];
  for (final s in await source.mcp()) {
    if (servers.length < BackupLimits.maxServers && checkMcp([s.toJson()]).ok) {
      servers.add(s);
    } else {
      leftOut.add(LeftOut('server', s.spec.name));
    }
  }
  if (servers.isNotEmpty) {
    entries.add((Entry.mcp, _listBytes([for (final s in servers) s.toJson()])));
  }
  final facts = await source.facts();
  if (facts.isNotEmpty) {
    entries.add((Entry.facts, _listBytes([for (final f in facts) f.toJson()])));
  }
  final lessons = await source.lessons();
  if (lessons.isNotEmpty) {
    entries.add((
      Entry.lessons,
      _listBytes([
        for (final l in lessons)
          {
            'name': l.name,
            'description': l.description,
            'content': l.content,
            'origin': l.origin?.toJson(),
          },
      ]),
    ));
  }
  final index = <BackupFileInfo>[];
  if (includeFiles) {
    final listed = await source.files();
    final total = listed.fold<int>(0, (n, f) => n + f.size);
    if (total > ZipLimits.maxTotalBytes) {
      throw const BackupError('files-too-large', 'the files are too large for one backup');
    }
    for (final f in listed) {
      if (!workspacePathOk(f.path) || f.size > BackupLimits.maxFileBytes) {
        leftOut.add(LeftOut('file', f.path));
        continue;
      }
      final read = await source.readFile(f.path);
      if (read == null) continue;
      if (read.bytes.length > BackupLimits.maxFileBytes) {
        leftOut.add(LeftOut('file', f.path));
        continue;
      }
      final n = index.length + 1;
      index.add(
        BackupFileInfo(
          n: n,
          path: f.path,
          mimeType: fitMime(f.mimeType, f.path),
          text: read.text,
          size: read.bytes.length,
          updatedAt: f.updatedAt,
        ),
      );
      entries.add((fileEntry(n), read.bytes));
      if (pause != null) await pause();
    }
    if (index.isNotEmpty) {
      entries.add((Entry.files, _listBytes([for (final f in index) f.toJson()])));
    }
  }
  var keys = false;
  if (passphrase != null && passphrase.isNotEmpty) {
    final envelope = encryptKeys(
      _fitKeys(
        await source.keys(),
        servers,
        parseSiteKeys(((settings as Map?)?['set'] as Map?)?['siteKeys']) ?? const [],
        leftOut,
      ),
      passphrase,
      id,
      backupFormat: backupFormat,
      derive: derive,
      random: random,
    );
    entries.add((Entry.keys, _jsonBytes(await envelope)));
    keys = true;
  }
  final manifest = Manifest(
    id: id,
    created: at.toUtc().toIso8601String(),
    contents: {
      'chats': chats,
      'settings': settings != null ? 1 : 0,
      'models': model != null ? 1 : 0,
      'skills': skills.length,
      'mcp': servers.length,
      'facts': facts.length,
      'lessons': lessons.length,
      'files': index.length,
      'keys': keys ? 1 : 0,
    },
  );
  final Uint8List bytes;
  try {
    bytes = writeZip([(Entry.manifest, _jsonBytes(manifest.toJson())), ...entries], at: at);
  } on ZipWriteError catch (err) {
    throw BackupError(err.code == 'too-large' ? 'files-too-large' : 'failed', err.message);
  }
  return (name: backupName(at), bytes: bytes, leftOut: leftOut);
}
