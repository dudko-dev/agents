// Saving a message's attachments into the workspace before it is sent - a port of agent-web-ui's
// `saveAttachments` (the composer's `files`): each as a NEW file under `/attachments/` (never over
// another: `freeAttachmentPath`), its `path` set; all or nothing - when one write fails (no room,
// over the workspace's file size, any error) the files this message created are deleted again, no
// path is set, and the names of the ones that failed come back: the message must not go.

import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show VirtualFileSystem;

import 'composer_logic.dart';

/// What [saveAttachments] did: nothing failed, or the names that could not be written.
typedef SavedAttachments = ({List<String> failed});

Future<SavedAttachments> saveAttachments(
  VirtualFileSystem vfs,
  List<ComposerAttachment> items,
) async {
  final created = <String>[];
  final paths = <ComposerAttachment, String>{};
  final texts = <ComposerAttachment, String>{};
  final mine = <String>{};
  Future<bool> taken(String path) async => mine.contains(path) || await vfs.read(path) != null;
  for (final a in items) {
    if (a.data == null && a.text == null) continue;
    try {
      final path = await freeAttachmentPath(a.name, taken);
      mine.add(path);
      // What the host keeps with it (a PDF's original, a long document's whole text): written
      // with it, or the whole message's attachments are taken back. Each at a free path; where
      // that is not the one the attachment's text names, the text names the free one.
      var text = a.text;
      for (final c in a.companions) {
        final at = await freeAttachmentPath(c.name, taken);
        mine.add(at);
        final content = c.content;
        await vfs.write(at, content is Uint8List ? content : '$content', mimeType: c.mediaType);
        created.add(at);
        final asked = '/attachments/${attachmentFileName(c.name)}';
        if (text != null && at != asked) text = text.replaceAll(asked, at);
      }
      if (a.data != null) {
        await vfs.write(path, a.data!, mimeType: a.mediaType);
      } else {
        await vfs.write(path, text!, mimeType: a.mediaType);
      }
      created.add(path);
      paths[a] = path;
      if (text != a.text) texts[a] = text!;
    } catch (_) {
      for (final path in created) {
        try {
          await vfs.delete(path);
        } catch (_) {
          // best effort: the failure is what is said
        }
      }
      return (failed: [a.name]);
    }
  }
  // Only once everything is written: a message that does not go keeps its attachments as they were.
  for (final e in paths.entries) {
    e.key.path = e.value;
  }
  for (final e in texts.entries) {
    e.key.text = e.value;
  }
  return (failed: const <String>[]);
}
