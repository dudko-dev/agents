// The files panel's tree: a listing grouped by its folders (pure). A file's name and its folders'
// are untrusted text: keys of a map and words on screen, nothing else - `__proto__`, a very long
// name or one name both a file and a folder are plain names.

import 'package:dudko_agent/dudko_agent.dart' show VirtualFileInfo, comparePaths;

/// One folder of [fileTreeOf]: what is directly in it, and what everything under it adds up to.
class FileFolder {
  FileFolder._(this.name, this.path);

  /// Its segment (`''` for the root).
  final String name;

  /// Its path (`/reports/2026`; `''` for the root).
  final String path;

  /// The folders directly in it, by name.
  final List<FileFolder> folders = [];

  /// The files directly in it, in the listing's order.
  final List<VirtualFileInfo> files = [];

  /// Every file under it, at any depth.
  int count = 0;

  /// Their bytes.
  int size = 0;

  /// The newest change under it.
  int updatedAt = 0;
}

/// The root of the folders of a listing: its own [FileFolder.files] are the files at the top.
FileFolder fileTreeOf(List<VirtualFileInfo> files) {
  final root = FileFolder._('', '');
  final known = <String, FileFolder>{'': root};
  for (final file in files) {
    final parts = file.path.split('/').where((s) => s.isNotEmpty).toList();
    var folder = root;
    void add(FileFolder f) {
      f.count++;
      f.size += file.size;
      if (file.updatedAt > f.updatedAt) f.updatedAt = file.updatedAt;
    }

    add(root);
    for (var i = 0; i < parts.length - 1; i++) {
      final path = '${folder.path}/${parts[i]}';
      var next = known[path];
      if (next == null) {
        next = known[path] = FileFolder._(parts[i], path);
        folder.folders.add(next);
      }
      add(next);
      folder = next;
    }
    folder.files.add(file);
  }
  for (final folder in known.values) {
    folder.folders.sort((a, b) => comparePaths(a.name, b.name));
  }
  return root;
}

/// The folders a path is in, the outermost first: `/a/b/c.txt` → `/a`, `/a/b`.
List<String> foldersOfPath(String path) {
  final parts = path.split('/').where((s) => s.isNotEmpty).toList();
  return [for (var i = 1; i < parts.length; i++) '/${parts.sublist(0, i).join('/')}'];
}

/// Up to this many files, every folder starts open.
const fewFiles = 12;

/// The folders open on a first look: all of them when there are at most [few] files, else the one
/// with the newest file in it and the folders above it.
Set<String> initialOpenFolders(FileFolder root, {int few = fewFiles}) {
  final open = <String>{};
  if (root.count <= few) {
    void all(FileFolder folder) {
      for (final f in folder.folders) {
        open.add(f.path);
        all(f);
      }
    }

    all(root);
    return open;
  }
  var newest = 0;
  String? path;
  void find(FileFolder folder) {
    if (folder != root) {
      for (final file in folder.files) {
        if (path == null || file.updatedAt > newest) {
          newest = file.updatedAt;
          path = file.path;
        }
      }
    }
    folder.folders.forEach(find);
  }

  find(root);
  if (path != null) open.addAll(foldersOfPath(path!));
  return open;
}
