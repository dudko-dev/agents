// Where the search reads the files and the chats from, as the app keeps them: on the storage
// ports (`portSearchSources`) or on the old database (`listedSearchSources`). Listing is what runs
// at every search, so on the ports it reads headers only - never a file's content or a chat's
// messages - and signs each with the store's own counter of its last write.

import 'package:dudko_agent/dudko_agent.dart' show VirtualFileSystem;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show ChatHistory, ChatRecord, StorageBackend, keyBack, keyOf;

import 'index.dart';

SearchChatRecord _record(ChatRecord c) =>
    (id: c.id, title: c.title, updatedAt: c.updatedAt, messages: c.messages);

Future<SearchFileRecord?> _file(VirtualFileSystem files, String path) async {
  final f = await files.read(path);
  return f == null
      ? null
      : (size: f.size, updatedAt: f.updatedAt, content: f.content, encoding: f.encoding);
}

Future<SearchChatRecord?> _chat(ChatHistory chats, String id) async {
  final c = await chats.get(id);
  return c == null ? null : _record(c);
}

/// Every item of a listing of the ports, a page at a time.
Future<void> _pages(
  StorageBackend backend,
  String op,
  Map<String, Object?> args,
  void Function(Map<Object?, Object?> item) take,
) async {
  String? cursor;
  do {
    final page = await backend.call(op, {...args, 'limit': 500, 'cursor': ?cursor});
    if (page is! Map) break;
    for (final x in (page['items'] as List<Object?>? ?? const [])) {
      if (x is Map) take(x);
    }
    final next = page['next'];
    cursor = next is String ? next : null;
  } while (cursor != null);
}

int _int(Object? v) => v is num ? v.toInt() : 0;

/// The files of [files] and the chats of [chats], both over [backend]'s ports.
SearchSources portSearchSources({
  required StorageBackend backend,
  required ChatHistory chats,
  required VirtualFileSystem files,
}) => SearchSources(
  listFiles: () async {
    final out = <SearchFileInfo>[];
    await _pages(backend, 'files.list', {'ns': files.namespace}, (h) {
      out.add((
        path: keyBack(h['path']! as String, h['legacyKey']),
        size: _int(h['size']),
        updatedAt: _int(h['updatedAt']),
        sig: '${_int(h['changeSeq'])}',
      ));
    });
    return out;
  },
  readFile: (path) => _file(files, path),
  listChats: () async {
    final out = <SearchChatHead>[];
    await _pages(backend, 'chats.list', const {}, (h) {
      out.add((
        id: keyBack(h['id']! as String, h['legacyKey']),
        title: (h['title'] as String?) ?? 'New chat',
        updatedAt: _int(h['contentAt']),
        sig: '${_int(h['changeSeq'])}',
      ));
    });
    return out;
  },
  chat: (id) => _chat(chats, id),
  sigNow: (kind, name) async {
    if (kind == 'chat') {
      final head = await backend.call('chats.get', {'id': keyOf(name).id});
      return head is Map ? '${_int(head['changeSeq'])}' : null;
    }
    final id = keyOf(name).id;
    String? sig;
    await _pages(backend, 'files.list', {'ns': files.namespace, 'prefix': id}, (h) {
      if (h['path'] == id) sig = '${_int(h['changeSeq'])}';
    });
    return sig;
  },
);

/// The files of [files] and the chats of [chats], whose listing holds the chats' messages (the
/// old database): signed by size and time, and by time and length.
SearchSources listedSearchSources({required ChatHistory chats, required VirtualFileSystem files}) =>
    SearchSources(
      listFiles: () async => [
        for (final f in await files.list())
          (path: f.path, size: f.size, updatedAt: f.updatedAt, sig: '${f.size}:${f.updatedAt}'),
      ],
      readFile: (path) => _file(files, path),
      listChats: () async => [
        for (final head in await chats.list())
          if (head.loaded ? head : await chats.get(head.id) case final c?)
            (
              id: c.id,
              title: c.title,
              updatedAt: c.updatedAt,
              sig: '${c.updatedAt}:${c.messages.length}:${c.title}',
            ),
      ],
      chat: (id) => _chat(chats, id),
    );
