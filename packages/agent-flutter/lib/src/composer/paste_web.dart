// Files pasted into the page (Flutter web): the document's `paste` event, as the React composer
// listens. Only a paste that carries files and that the composer wants (its box has the focus) is
// taken - its default prevented, so the text field gets nothing; a paste of text is never touched.

import 'dart:js_interop';

import 'package:web/web.dart' as web;

import 'drop_paste.dart' show pastedFileName;
import 'pick_files.dart';

/// Listen for files pasted into the page; the function returned stops listening. [target] is the
/// document unless a test gives its own.
void Function() listenForPastedFiles({
  required bool Function() wants,
  required void Function(List<PickedFile> files) onFiles,
  required int readCap,
  web.EventTarget? target,
}) {
  final on = target ?? web.document;
  final listener = ((web.ClipboardEvent e) {
    if (e.defaultPrevented) return;
    final list = e.clipboardData?.files;
    if (list == null || list.length == 0 || !wants()) return;
    e.preventDefault();
    final files = [for (var i = 0; i < list.length; i++) list.item(i)!];
    _read(files, readCap).then(onFiles);
  }).toJS;
  on.addEventListener('paste', listener);
  return () => on.removeEventListener('paste', listener);
}

Future<List<PickedFile>> _read(List<web.File> files, int readCap) async {
  final out = <PickedFile>[];
  final taken = <String>[];
  for (final f in files) {
    final type = f.type.isNotEmpty ? f.type : null;
    final name = f.name.isNotEmpty
        ? f.name
        : pastedFileName(DateTime.now(), type ?? 'application/octet-stream', taken);
    taken.add(name);
    final mediaType = type ?? mediaTypeFromName(name);
    if (f.size > readCap) {
      out.add(PickedFile.unread(name: name, mediaType: mediaType, size: f.size));
      continue;
    }
    try {
      final buffer = await f.arrayBuffer().toDart;
      out.add(PickedFile(name: name, mediaType: mediaType, bytes: buffer.toDart.asUint8List()));
    } catch (_) {
      // Unreadable: nothing to attach.
    }
  }
  return out;
}
