// Files dropped onto the composer's drop zone and pasted into it (the React composer's drag & drop
// and Ctrl+V): what the platform hands over, read as `PickedFile`s for the composer's `addFiles` -
// the same path, checks and notices as the "+" picker. Dropping is `desktop_drop` (macOS, Windows,
// Linux, the web, Android); the clipboard's files and pictures are `pasteboard` (macOS, Windows,
// Linux, iOS, Android); on the web a paste is the page's own `paste` event (`paste_platform.dart`).

import 'package:desktop_drop/desktop_drop.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:pasteboard/pasteboard.dart';

import 'pick_files.dart';

/// A picture's media type by its first bytes (null: not a picture this knows): what a clipboard
/// hands over has no name to go by.
String? imageMediaTypeOf(Uint8List b) {
  bool at(int i, List<int> sig) {
    if (b.length < i + sig.length) return false;
    for (var k = 0; k < sig.length; k++) {
      if (b[i + k] != sig[k]) return false;
    }
    return true;
  }

  if (at(0, const [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (at(0, const [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at(0, const [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (at(0, const [0x52, 0x49, 0x46, 0x46]) && at(8, const [0x57, 0x45, 0x42, 0x50])) {
    return 'image/webp';
  }
  if (at(0, const [0x42, 0x4d])) return 'image/bmp';
  if (at(0, const [0x49, 0x49, 0x2a, 0x00]) || at(0, const [0x4d, 0x4d, 0x00, 0x2a])) {
    return 'image/tiff';
  }
  return null;
}

String _two(int n) => n.toString().padLeft(2, '0');

/// The name of a file that came without one (a picture from the clipboard):
/// `pasted-2026-11-29-105200.png`, `-2`, `-3` … when taken.
String pastedFileName(DateTime at, String mediaType, [List<String> taken = const []]) {
  final sub = mediaType.split('/').last.split('+').first;
  final ext = switch (sub) {
    'jpeg' => 'jpg',
    '' || 'octet-stream' => 'bin',
    _ => sub,
  };
  final stem =
      'pasted-${at.year}-${_two(at.month)}-${_two(at.day)}-${_two(at.hour)}${_two(at.minute)}${_two(at.second)}';
  var name = '$stem.$ext';
  for (var n = 2; taken.contains(name); n += 1) {
    name = '$stem-$n.$ext';
  }
  return name;
}

/// The largest file worth reading: anything over it is refused whatever it is (the original's
/// bound of a file the composer downscales or converts, else the sent one), so it is handed on
/// unread (`PickedFile.unread`) and refused in words without its bytes in memory.
int readCapOf({required int maxBytes, required int maxSourceBytes}) =>
    maxSourceBytes > maxBytes ? maxSourceBytes : maxBytes;

/// Read files by their paths / [DropItem]s: a folder is skipped, one that cannot be read too.
Future<List<PickedFile>> _readAll(List<DropItem> items, {required int readCap}) async {
  final out = <PickedFile>[];
  for (final f in items) {
    if (f is DropItemDirectory) continue;
    final bookmark = f.extraAppleBookmark;
    var scoped = false;
    try {
      // macOS: a file dropped from outside a sandboxed app is read under its bookmark.
      if (bookmark != null && bookmark.isNotEmpty) {
        scoped = await DesktopDrop.instance.startAccessingSecurityScopedResource(
          bookmark: bookmark,
        );
      }
      final name = f.name.isNotEmpty ? f.name : pastedFileName(DateTime.now(), f.mimeType ?? '');
      final type = (f.mimeType != null && f.mimeType!.isNotEmpty && f.mimeType != 'directory')
          ? f.mimeType!
          : mediaTypeFromName(name);
      final length = await f.length();
      if (length > readCap) {
        out.add(PickedFile.unread(name: name, mediaType: type, size: length));
        continue;
      }
      out.add(PickedFile(name: name, mediaType: type, bytes: await f.readAsBytes()));
    } catch (_) {
      // Gone, a folder the platform did not mark, no permission: nothing to attach.
    } finally {
      if (scoped) {
        try {
          await DesktopDrop.instance.stopAccessingSecurityScopedResource(bookmark: bookmark!);
        } catch (_) {}
      }
    }
  }
  return out;
}

/// The files of a drop (`desktop_drop`'s items), read for the composer.
Future<List<PickedFile>> droppedComposerFiles(List<DropItem> items, {required int readCap}) =>
    _readAll(items, readCap: readCap);

/// What a paste (Ctrl+V / Cmd+V) attaches, from the platform's clipboard: files copied in the
/// file manager (macOS, Windows, Linux), else a picture - only when the clipboard holds no text,
/// so text copied from an app that also puts a picture of it there (a word processor) is pasted
/// as text. Empty: the paste is the text field's.
Future<List<PickedFile>> clipboardComposerFiles({required int readCap}) async {
  if (!kIsWeb) {
    try {
      final paths = await Pasteboard.files();
      if (paths.isNotEmpty) {
        return await _readAll([for (final p in paths) DropItemFile(p)], readCap: readCap);
      }
    } catch (_) {}
  }
  try {
    if (await Clipboard.hasStrings()) return const [];
  } catch (_) {}
  try {
    final image = await Pasteboard.image;
    if (image == null || image.isEmpty) return const [];
    final type = imageMediaTypeOf(image) ?? 'image/png';
    return [PickedFile(name: pastedFileName(DateTime.now(), type), mediaType: type, bytes: image)];
  } catch (_) {
    return const [];
  }
}
