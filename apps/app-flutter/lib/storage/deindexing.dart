// What is deleted or written over takes its part of the search index (`search_docs`) with it, in
// the same step: the kept index holds the text of the files and chats, so it must not hold the
// text of what the person removed until some later search notices.
//
// The index rows of a document are removed BEFORE the call that removes its source (an app closed
// between the two leaves no copy) and AFTER it (a pass of the index running meanwhile may have
// written them again; one still running checks its source after it writes, `index.dart`). The
// index is derived: a removal the store refuses never stops the delete itself, and the next search
// takes out what stands for no source.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show StorageBackend, StorageNotice;

import '../search/index_store.dart';

class DeindexingBackend implements StorageBackend {
  DeindexingBackend(this.inner);

  /// The backend under it.
  final StorageBackend inner;

  /// The index document of what a call removes or writes over, or null. A restore writes a chat's
  /// header first (`chats.put`), so its messages are dropped from the index once, there.
  static String? _document(String op, Map<String, Object?> args) => switch ((op, args)) {
    ('chats.delete' || 'chats.put', {'id': final String id}) => indexKey('chat', id),
    ('messages.delete', {'chatId': final String id}) => indexKey('chat', id),
    ('files.delete' || 'files.put', {'path': final String path}) => indexKey('file', path),
    _ => null,
  };

  Future<void> _forget(String key) async {
    try {
      await inner.call('search.deleteDoc', {'key': key});
    } catch (_) {
      // The next pass of the index takes it out.
    }
  }

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    final key = _document(op, args);
    if (key == null) return inner.call(op, args);
    await _forget(key);
    try {
      return await inner.call(op, args);
    } finally {
      await _forget(key);
    }
  }

  @override
  Stream<StorageNotice> get notices => inner.notices;

  @override
  Future<void> close() => inner.close();
}
