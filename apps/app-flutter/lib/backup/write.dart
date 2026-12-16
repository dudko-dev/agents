// Making a backup (the app's `backup/write.ts`): every part read from the demo's stores, written
// into one archive with a manifest that says what is in it. The keys go in ONLY with a passphrase,
// encrypted at once (`keys.dart`); without one the file holds no key material at all - nor does
// any other part (the MCP list carries the names of its headers, never a value; the OAuth tokens
// of a sign-in are never in a backup).

import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

import '../memory/facts.dart';
import 'format.dart';
import 'keys.dart';
import 'zip_write.dart';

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
  Future<List<Map<String, Object?>>> skills();
  Future<List<BackupServer>> mcp();
  Future<List<Fact>> facts();
  Future<List<Skill>> lessons();
  Future<List<SourceFile>> files();

  /// A file's bytes (text as UTF-8) and whether the workspace keeps it as text.
  Future<({Uint8List bytes, bool text})?> readFile(String path);
  Future<KeysPlain> keys();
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

/// One backup: its file name and bytes. [passphrase]: the keys go in, encrypted.
Future<({String name, Uint8List bytes})> makeBackup(
  BackupSource source, {
  required bool includeFiles,
  String? passphrase,
  DateTime? now,
  DeriveKey derive = pbkdf2Sha256,
  Future<void> Function()? pause,
  // Fixtures made by this writer for the web app's tests: a seeded id, salt and IV.
  Random? random,
}) async {
  final at = now ?? DateTime.now();
  final id = _uuid(random);
  final entries = <(String, Uint8List)>[];
  final chats = await source.chats();
  for (final (i, chat) in chats.indexed) {
    entries.add((chatEntry(i + 1), _jsonBytes(chat.toJson())));
  }
  final settings = await source.settings();
  if (settings != null) entries.add((Entry.settings, _jsonBytes(settings)));
  final model = await source.models();
  if (model != null) {
    entries.add((Entry.models, _jsonBytes([model])));
  }
  final skills = await source.skills();
  if (skills.isNotEmpty) entries.add((Entry.skills, _jsonBytes(skills)));
  final servers = await source.mcp();
  if (servers.isNotEmpty) {
    entries.add((Entry.mcp, _jsonBytes([for (final s in servers) s.toJson()])));
  }
  final facts = await source.facts();
  if (facts.isNotEmpty) {
    entries.add((Entry.facts, _jsonBytes([for (final f in facts) f.toJson()])));
  }
  final lessons = await source.lessons();
  if (lessons.isNotEmpty) {
    entries.add((
      Entry.lessons,
      _jsonBytes([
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
      final read = await source.readFile(f.path);
      if (read == null) continue;
      final n = index.length + 1;
      index.add(
        BackupFileInfo(
          n: n,
          path: f.path,
          mimeType: f.mimeType,
          text: read.text,
          size: read.bytes.length,
          updatedAt: f.updatedAt,
        ),
      );
      entries.add((fileEntry(n), read.bytes));
      if (pause != null) await pause();
    }
    if (index.isNotEmpty) {
      entries.add((Entry.files, _jsonBytes([for (final f in index) f.toJson()])));
    }
  }
  var keys = false;
  if (passphrase != null && passphrase.isNotEmpty) {
    final envelope = encryptKeys(
      await source.keys(),
      passphrase,
      id,
      backupFormat: backupFormat,
      derive: derive,
      random: random,
    );
    entries.add((Entry.keys, _jsonBytes(envelope)));
    keys = true;
  }
  final manifest = Manifest(
    id: id,
    created: at.toUtc().toIso8601String(),
    contents: {
      'chats': chats.length,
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
  return (name: backupName(at), bytes: bytes);
}
