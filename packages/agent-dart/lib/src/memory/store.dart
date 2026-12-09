/// One stored message of a session's transcript (`StoredMessage`).
class StoredMessage {
  const StoredMessage({required this.role, required this.content, this.ts});

  /// 'system' | 'user' | 'assistant'
  final String role;
  final String content;
  final int? ts;

  Map<String, Object?> toJson() => {'role': role, 'content': content, if (ts != null) 'ts': ts};
}

/// Persists an agent session's transcript (`ContextStore`). Swap in any backend: the Flutter
/// package adds one on the device's database.
abstract interface class ContextStore {
  Future<List<StoredMessage>> load(String sessionId);
  Future<void> append(String sessionId, StoredMessage message);
  Future<void> replace(String sessionId, List<StoredMessage> messages);
  Future<void> clear(String sessionId);
}

/// Non-persistent store (tests, a host that keeps nothing).
class MemoryStore implements ContextStore {
  final Map<String, List<StoredMessage>> _data = {};

  @override
  Future<List<StoredMessage>> load(String sessionId) async => List.of(_data[sessionId] ?? const []);

  @override
  Future<void> append(String sessionId, StoredMessage message) async {
    (_data[sessionId] ??= []).add(message);
  }

  @override
  Future<void> replace(String sessionId, List<StoredMessage> messages) async {
    _data[sessionId] = List.of(messages);
  }

  @override
  Future<void> clear(String sessionId) async {
    _data.remove(sessionId);
  }
}
