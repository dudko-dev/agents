// The saved chats as the chat widget sees them: a record, the title and id rules, and the one
// interface `AgentChat.history` takes - the storage ports' `PortChatStore` (`port_chat_store.dart`)
// and the deprecated sembast `ChatStore` (`chat_store.dart`) both are one.

import 'dart:math';

import '../state/json.dart';

/// A saved conversation (`ChatRecord`).
class ChatRecord {
  const ChatRecord({
    required this.id,
    required this.title,
    required this.createdAt,
    required this.updatedAt,
    required this.messages,
    this.totalUsage,
    this.source,
    this.loaded = true,
    this.merged = false,
  });

  /// A chat as a listing gives it: no messages (a history over the storage ports never reads
  /// every message of every chat to draw a list - `ChatHistory.get` reads one chat's).
  const ChatRecord.header({
    required this.id,
    required this.title,
    required this.createdAt,
    required this.updatedAt,
    this.totalUsage,
    this.source,
  }) : messages = const [],
       loaded = false,
       merged = false;

  /// Also the agent's memory session id (or the gateway's session id).
  final String id;
  final String title;
  final int createdAt;

  /// When the chat's content last changed (a rename does not move it).
  final int updatedAt;
  final List<Json> messages;
  final Json? totalUsage;

  /// Where it runs: null for this device, or a gateway's base URL.
  final String? source;

  /// False for a listing's record ([ChatRecord.header]): [messages] is empty because it was not
  /// read, not because the chat is.
  final bool loaded;

  /// Set on what a save answers: another window saved this chat since this one read it, and this
  /// record is the chat as the store holds it now - that window's turns and this one's own
  /// together (the storage contract's merge), which the view that was saved does not show yet.
  /// Never saved, never in [toJson].
  final bool merged;

  Json toJson() => {
    'id': id,
    'title': title,
    'createdAt': createdAt,
    'updatedAt': updatedAt,
    'messages': messages,
    'totalUsage': ?totalUsage,
    'source': ?source,
  };

  static ChatRecord? fromJson(Object? v) {
    final m = asJsonObject(v);
    if (m == null || m['id'] is! String) return null;
    return ChatRecord(
      id: m['id'] as String,
      title: str(m, 'title') ?? 'New chat',
      createdAt: numOf(m, 'createdAt')?.toInt() ?? 0,
      updatedAt: numOf(m, 'updatedAt')?.toInt() ?? 0,
      messages: [for (final x in objs(m, 'messages')) jsonClone(x) as Json],
      totalUsage: obj(m, 'totalUsage'),
      source: str(m, 'source'),
    );
  }
}

/// Where `AgentChat` keeps its saved chats (`ChatHistoryStore` of the web UI): listed in the
/// sidebar, each run's conversation saved there, a saved chat read back.
///
/// Two implementations: [PortChatStore] on the storage ports (`dudko_agent_store`), and the
/// deprecated sembast [ChatStore]. A host's own can implement it too.
///
/// Two stores over the same database are the same history: a host that writes
/// `history: PortChatStore(backend)` in its build hands a new instance each frame, and the chat
/// must not read its list and bind its chat again for that - so an implementation compares by what
/// it is over (`==` and `hashCode`).
abstract interface class ChatHistory {
  /// Every chat, the most recently changed first. A listing may carry no messages
  /// ([ChatRecord.loaded] false): [get] reads them.
  Future<List<ChatRecord>> list();

  /// One chat with its messages, or null.
  Future<ChatRecord?> get(String id);

  /// Save a conversation as the view has it: its title from its first message, the creation time
  /// kept, the update time now. Messages still streaming are saved as they are (a reopened chat
  /// shows them finished: the reducer's `load`). Answers the chat as it is saved
  /// ([ChatRecord.merged] says when it holds what another window saved).
  Future<ChatRecord> save(
    String id,
    List<Json> messages, {
    Json? totalUsage,
    String? source,
    int Function()? now,
  });

  Future<void> rename(String id, String title);

  Future<void> delete(String id);

  Future<void> clear();

  /// The list, again whenever it changes (this view or another saved, renamed or deleted a chat).
  Stream<List<ChatRecord>> watch();
}

/// A history that can read a chat for looking only, as the search of the chats does: without
/// what [ChatHistory.get] does for a chat that is then shown and saved. A history that is not one
/// is read with [ChatHistory.get].
abstract interface class ChatPeek {
  /// The chat with its messages as it is stored, or null; nothing about it changes.
  Future<ChatRecord?> peek(String id);
}

// Control characters that are not white space: pasted terminal or PDF text brings them.
final _controls = RegExp(r'[\u0000-\u0008\u000e-\u001f\u007f]');

String _oneLine(Object? text) =>
    text is String ? text.replaceAll(_controls, '').replaceAll(RegExp(r'\s+'), ' ').trim() : '';

/// A conversation's title: its first user message on one line, without control characters, at
/// most 60 characters (`chatTitle`); `fallback` when there is none.
String chatTitle(List<Json> messages, {String fallback = 'New chat'}) {
  final user = messages.where((m) => m['role'] == 'user').firstOrNull;
  var first = _oneLine(user?['content']);
  if (first.isEmpty && user != null) {
    first = _oneLine([for (final a in objs(user, 'attachments')) a['name']].join(', '));
  }
  if (first.isEmpty) return fallback;
  return first.length > 60 ? '${first.substring(0, 59)}…' : first;
}

final _rand = Random.secure();

/// A fresh conversation id (also a valid memory session id): a UUID (version 4) in lower case,
/// from the platform's secure random source - `@dudko.dev/agent-web-ui`'s `newChatId()`
/// (`crypto.randomUUID()`). Ids made by earlier versions (`chat-<time36>-<random36>`, time and
/// random part in base 36) stay valid as they are: an id is only a key - nothing reads a time out
/// of it or orders by it (the list orders by the record's own times).
String newChatId() {
  final b = List<int>.generate(16, (_) => _rand.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-'
      '${h.substring(16, 20)}-${h.substring(20)}';
}
