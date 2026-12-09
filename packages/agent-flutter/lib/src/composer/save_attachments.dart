// Saving a message's attachments into the workspace before it is sent - a port of agent-web-ui's
// `saveAttachments` (the composer's `files`): each as a NEW file under `/attachments/` (never over
// another: `freeAttachmentPath`), its `path` set; all or nothing - when one write fails (no room,
// over the workspace's file size, any error) the files this message created are deleted again, no
// path is set, and the names of the ones that failed come back: the message must not go.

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
  final mine = <String>{};
  Future<bool> taken(String path) async => mine.contains(path) || await vfs.read(path) != null;
  for (final a in items) {
    if (a.data == null && a.text == null) continue;
    try {
      final path = await freeAttachmentPath(a.name, taken);
      mine.add(path);
      if (a.data != null) {
        await vfs.write(path, a.data!, mimeType: a.mediaType);
      } else {
        await vfs.write(path, a.text!, mimeType: a.mediaType);
      }
      created.add(path);
      paths[a] = path;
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
  for (final e in paths.entries) {
    e.key.path = e.value;
  }
  return (failed: const <String>[]);
}
