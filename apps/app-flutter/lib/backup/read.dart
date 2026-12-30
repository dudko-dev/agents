// Reading a backup a person picked (the app's `backup/read.ts`): the file is somebody else's
// bytes. It goes through the demo's ZIP reader (`unzip.dart`: its caps, its refusals) with the
// backup's caps, every entry must be one a backup has, the manifest must say exactly what the
// archive holds, and each part is checked (`format.dart`) before anything is written. A part that
// fails is left out WHOLE (chats and files: one by one, counted); what makes the file itself
// unreadable is a [BackupError].

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

import '../memory/facts.dart';
import '../skills/import.dart';
import '../skills/unzip.dart';
import 'format.dart';
import 'keys.dart';
import 'web.dart';

class OpenedBackup {
  OpenedBackup(this.manifest, this.archive);
  final Manifest manifest;

  /// The archive itself: the files are unpacked from it again when they are written.
  final Uint8List archive;
  Part<List<ChatRecord>>? chats;
  Part<Map<String, Object?>>? settings;
  Part<List<Map<String, Object?>>>? models;

  /// This app's role choices (null: a backup of before they were in it) and fine settings.
  Map<String, Object?>? roles;
  Map<String, Object?> tunings = const {};
  Part<List<SkillDraft>>? skills;
  Part<List<BackupServer>>? mcp;
  Part<List<Fact>>? facts;
  Part<List<Skill>>? lessons;
  Part<List<BackupFileInfo>>? files;

  /// The envelope, checked; the keys are opened only with the passphrase.
  Part<Object?>? keys;

  /// A backup of the WEB app (`web.dart`): what of it does not come back here, and what its
  /// mapping needs later. Null: a backup of this app.
  WebNotes? web;
}

({bool ok, Object? value}) _json(Uint8List? bytes) {
  if (bytes == null) return (ok: false, value: null);
  final text = utf8Text(bytes);
  if (text == null) return (ok: false, value: null);
  try {
    return (ok: true, value: jsonDecode(text));
  } on FormatException {
    return (ok: false, value: null);
  }
}

BackupError _unzipProblem(Object err) {
  if (err is UnzipError) {
    if (err.code == UnzipCode.notZip) return BackupError('not-backup', err.message);
    if (err.code == UnzipCode.tooLarge || err.code == UnzipCode.tooMany) {
      return BackupError('too-large', err.message);
    }
    return BackupError('damaged', err.message);
  }
  return BackupError('damaged', '$err');
}

/// Whether the archive names `manifest.json` in a header of its own, looked for in the bytes: the
/// directory is refused as a whole, so it cannot say. A ZIP without one (the app's own download,
/// say, with symbolic links in it) is not a damaged backup, it is no backup.
bool _namesManifest(Uint8List a) {
  final name = ascii.encode(Entry.manifest);
  // A local header (30 bytes, the name's length at 26) and a directory record (46, at 28).
  for (final (size, lengthAt, sig) in const [(30, 26, 0x04034b50), (46, 28, 0x02014b50)]) {
    final view = ByteData.sublistView(a);
    next:
    for (var i = 0; i + size + name.length <= a.length; i++) {
      if (a[i] != 0x50 || view.getUint32(i, Endian.little) != sig) continue;
      if (view.getUint16(i + lengthAt, Endian.little) != name.length) continue;
      for (var k = 0; k < name.length; k++) {
        if (a[i + size + k] != name[k]) continue next;
      }
      return true;
    }
  }
  return false;
}

/// Before a byte is read: a file larger than any backup can be is refused by its size.
void checkBackupSize(int size) {
  if (size > backupUnzipLimits.maxArchiveBytes) {
    throw BackupError('too-large', 'more than ${backupUnzipLimits.maxArchiveBytes} bytes');
  }
}

Map<String, Uint8List> _unzip(Uint8List archive, bool Function(String name) accept) {
  try {
    return {
      for (final f in unzipEach(archive, limits: backupUnzipLimits, accept: accept))
        f.name: f.bytes,
    };
  } on Object catch (err) {
    throw _unzipProblem(err);
  }
}

Part<List<T>>? _counted<T>(Part<List<T>> part, int count) =>
    part.ok && part.value!.length + part.left != count ? Part<List<T>>.fail() : part;

/// This app's skills: one that a built-in skill has since taken the name of stays out, counted;
/// the others are checked as the store would keep them.
Part<List<SkillDraft>> _ownSkills(Object? value, Iterable<String> builtin) {
  if (value is! List) return const Part.fail();
  final own = [
    for (final v in value)
      if (!(v is Map && builtin.contains(v['name']))) v,
  ];
  final part = checkSkills(own, builtin);
  return part.ok ? Part.ok(part.value!, left: value.length - own.length) : part;
}

/// Read a backup: the directory, the manifest (another format, or a newer version, refused in
/// words), the parts. Every file of the workspace is unpacked once here and checked (its size,
/// its CRC-32, text that is text) and dropped: it is unpacked again when it is written.
OpenedBackup openBackup(Uint8List archive, {required Iterable<String> builtinSkills}) {
  checkBackupSize(archive.length);
  final List<String> names;
  try {
    names = [
      for (final e in listZip(archive, backupUnzipLimits)) e.directory ? '${e.name}/' : e.name,
    ];
  } on Object catch (err) {
    final problem = _unzipProblem(err);
    if (problem.code == 'damaged' && !_namesManifest(archive)) {
      throw BackupError('not-backup', problem.message);
    }
    throw problem;
  }
  if (!names.contains(Entry.manifest)) throw const BackupError('not-backup', 'no manifest');
  // The manifest first: a newer version is said to be one before anything else of it is read.
  final head = _json(_unzip(archive, (n) => n == Entry.manifest)[Entry.manifest]);
  final headValue = head.value;
  // This app's own format, or the web app's (`web.dart`): anything else is not a backup here.
  final web = headValue is Map && headValue['format'] == webBackupFormat;
  if (!head.ok || headValue is! Map || (headValue['format'] != backupFormat && !web)) {
    throw const BackupError('not-backup', 'no manifest of a backup');
  }
  final version = headValue['version'];
  if (version is! int || version < 1) throw const BackupError('not-backup', 'no version');
  if (version > (web ? webBackupVersion : backupVersion)) {
    throw BackupError('newer', 'version $version');
  }
  // Every entry is one a backup has: anything else, and this is not a backup of this demo.
  final kinds = names.map(entryKind).toList();
  if (kinds.any((k) => k == null)) throw const BackupError('not-backup', 'not a backup');
  final Manifest manifest;
  WebNotes? notes;
  if (web) {
    final checked = checkWebManifest(headValue);
    if (checked == null) throw const BackupError('damaged', 'the manifest does not fit');
    manifest = checked.manifest;
    notes = WebNotes(checked.version);
  } else {
    final checked = checkManifest(headValue);
    if (checked == null) throw const BackupError('damaged', 'the manifest does not fit');
    manifest = checked;
  }
  final json = _unzip(archive, (n) => entryKind(n)?.kind != 'file' && n != Entry.manifest);

  // What the manifest says is what the archive has.
  final chatNumbers = [
    for (final k in kinds)
      if (k!.kind == 'chat') k.n,
  ];
  final fileNumbers = {
    for (final k in kinds)
      if (k!.kind == 'file') k.n,
  };
  bool hasAll(int count, String Function(int) entry) =>
      [for (var i = 1; i <= count; i++) entry(i)].every(names.contains);
  bool has(String entry) => names.contains(entry);
  if (notes != null) {
    if (!webManifestFits(manifest, notes.version, names, chatNumbers, fileNumbers)) {
      throw const BackupError('damaged', 'the manifest does not say what is in the archive');
    }
  } else if (chatNumbers.length != manifest['chats'] ||
      !hasAll(manifest['chats'], chatEntry) ||
      fileNumbers.length != manifest['files'] ||
      !hasAll(manifest['files'], fileEntry) ||
      has(Entry.settings) != (manifest['settings'] == 1) ||
      has(Entry.keys) != (manifest['keys'] == 1) ||
      (manifest['files'] > 0) != has(Entry.files) ||
      (manifest['models'] > 0) != has(Entry.models) ||
      (manifest['skills'] > 0) != has(Entry.skills) ||
      (manifest['mcp'] > 0) != has(Entry.mcp) ||
      (manifest['facts'] > 0) != has(Entry.facts) ||
      (manifest['lessons'] > 0) != has(Entry.lessons)) {
    throw const BackupError('damaged', 'the manifest does not say what is in the archive');
  }

  final opened = OpenedBackup(manifest, archive)..web = notes;
  if (manifest['chats'] > 0) {
    // One that cannot be read is one left out ([checkChats] counts it), not all of them.
    opened.chats = checkChats([
      for (var n = 1; n <= manifest['chats']; n++)
        if (_json(json[chatEntry(n)]) case (ok: true, :final value))
          notes != null ? webChat(value, notes) : value
        else
          null,
    ]);
  }
  Object? partOf(String entry) {
    final read = _json(json[entry]);
    return read.ok ? read.value : const _Bad();
  }

  if (notes != null) {
    _openWeb(opened, notes, partOf, builtinSkills);
  } else {
    if (has(Entry.settings)) {
      final v = partOf(Entry.settings);
      opened.settings = v is _Bad ? const Part.fail() : checkSettings(v);
      if (opened.settings!.ok) {
        opened
          ..roles = roleSettingsOf(v)
          ..tunings = tuningSettingsOf(v);
      }
    }
    if (has(Entry.models)) {
      final v = partOf(Entry.models);
      opened.models = _counted(v is _Bad ? const Part.fail() : checkModels(v), manifest['models']);
    }
    if (has(Entry.skills)) {
      final v = partOf(Entry.skills);
      opened.skills = _counted(
        v is _Bad ? const Part.fail() : _ownSkills(v, builtinSkills),
        manifest['skills'],
      );
    }
    if (has(Entry.mcp)) {
      final v = partOf(Entry.mcp);
      opened.mcp = _counted(v is _Bad ? const Part.fail() : checkMcp(v), manifest['mcp']);
    }
  }
  if (has(Entry.facts)) {
    final v = partOf(Entry.facts);
    opened.facts = _counted(v is _Bad ? const Part.fail() : checkFacts(v), manifest['facts']);
  }
  if (has(Entry.lessons)) {
    final v = partOf(Entry.lessons);
    opened.lessons = _counted(
      v is _Bad ? const Part.fail() : (notes != null ? webLessons(v) : checkLessons(v)),
      manifest['lessons'],
    );
  }
  if (has(Entry.files)) {
    final v = partOf(Entry.files);
    var files = _counted(
      v is _Bad ? const Part<List<BackupFileInfo>>.fail() : checkFiles(v, fileNumbers),
      manifest['files'],
    )!;
    if (files.ok && files.value!.isNotEmpty) {
      // Each file unpacked once (the reader's caps, its CRC), its size and its text checked.
      final byEntry = {for (final f in files.value!) fileEntry(f.n): f};
      try {
        for (final file in unzipEach(
          archive,
          limits: backupUnzipLimits,
          accept: byEntry.containsKey,
        )) {
          final info = byEntry[file.name];
          if (info == null ||
              file.bytes.length != info.size ||
              file.bytes.length > BackupLimits.maxFileBytes ||
              (info.text && utf8Text(file.bytes) == null)) {
            files = const Part.fail();
            break;
          }
        }
      } on Object catch (err) {
        throw _unzipProblem(err);
      }
    }
    opened.files = files;
  }
  if (has(Entry.keys)) {
    final v = partOf(Entry.keys);
    try {
      if (v is _Bad) throw const KeysError('damaged', 'not JSON');
      parseKeysEnvelope(v, backupFormat: keysFormatFor(notes != null));
      opened.keys = Part.ok(v);
    } on KeysError {
      opened.keys = const Part.fail();
    }
  }
  return opened;
}

class _Bad {
  const _Bad();
}

/// The parts of a web backup that differ from this app's (`web.dart`): each mapped, then checked
/// by this app's rules; a count the manifest says is held to the web's list as it is in the file.
void _openWeb(
  OpenedBackup opened,
  WebNotes notes,
  Object? Function(String entry) partOf,
  Iterable<String> builtinSkills,
) {
  final manifest = opened.manifest;
  bool counted(Object? v, String part) => v is List && v.length == manifest[part];
  Object? read(String entry, String? part) {
    final v = partOf(entry);
    if (v is _Bad || (part != null && !counted(v, part))) return const _Bad();
    return v;
  }

  final hasSkills = manifest['skills'] > 0;
  final skillsRaw = hasSkills ? read(Entry.skills, 'skills') : null;
  if (hasSkills) {
    opened.skills = skillsRaw is _Bad
        ? const Part.fail()
        : webSkills(skillsRaw, builtinSkills, notes);
  }
  final models = manifest['models'] > 0 ? read(Entry.models, 'models') : const <Object?>[];
  if (manifest['settings'] == 1) {
    final v = read(Entry.settings, null);
    final skillNames = [for (final s in opened.skills?.value ?? const <SkillDraft>[]) s.name];
    if (v is _Bad || models is _Bad) {
      opened.settings = const Part.fail();
      opened.models = const Part.fail();
    } else {
      opened.settings = webSettings(v, models, skillNames, notes);
      opened.models = opened.settings!.ok ? webModelChoice(v) : const Part.fail();
      // The web keeps the models' fine settings in its settings; here they come with the models.
      opened.tunings = notes.tunings;
    }
  }
  if (manifest['mcp'] > 0) {
    final v = read(Entry.mcp, 'mcp');
    opened.mcp = v is _Bad ? const Part.fail() : webMcp(v, notes);
  }
}

/// The files of a checked backup, unpacked again one by one as they are written.
Iterable<(BackupFileInfo, Uint8List)> backupFiles(OpenedBackup opened) sync* {
  final files = opened.files;
  if (files == null || !files.ok) return;
  final byEntry = {for (final f in files.value!) fileEntry(f.n): f};
  for (final file in unzipEach(
    opened.archive,
    limits: backupUnzipLimits,
    accept: (n) => byEntry.containsKey(n),
  )) {
    yield (byEntry[file.name]!, file.bytes);
  }
}
