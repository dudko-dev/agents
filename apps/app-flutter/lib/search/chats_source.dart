// The saved chats as the search reads them: with their messages. A history over the storage ports
// lists no message (`ChatHistory.list` never reads every message of every chat to draw a list), so
// the search reads a chat once - and again only when its content or its title changed (what the
// listing carries). A history that lists whole chats (sembast) is read as it is.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ChatHistory, ChatRecord;

import 'index.dart';

class SearchableChats {
  SearchableChats(this.history);

  final ChatHistory history;
  final Map<String, SearchChatRecord> _kept = {};

  static SearchChatRecord _record(ChatRecord c) =>
      (id: c.id, title: c.title, updatedAt: c.updatedAt, messages: c.messages);

  /// `SearchSources.listChats`.
  Future<List<SearchChatRecord>> list() async {
    final out = <SearchChatRecord>[];
    final seen = <String>{};
    for (final head in await history.list()) {
      seen.add(head.id);
      final kept = _kept[head.id];
      if (kept != null && kept.updatedAt == head.updatedAt && kept.title == head.title) {
        out.add(kept);
        continue;
      }
      final chat = head.loaded ? head : await history.get(head.id);
      if (chat == null) continue;
      out.add(_kept[head.id] = _record(chat));
    }
    _kept.removeWhere((id, _) => !seen.contains(id));
    return out;
  }

  /// `SearchSources.chat`.
  Future<SearchChatRecord?> one(String id) async {
    final c = await history.get(id);
    return c == null ? null : _record(c);
  }
}
