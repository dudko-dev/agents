// The built-in search of the saved chats (`ChatHistoryList`, `AgentChat`): the titles from the
// listing, then the messages, a chat at a time - read, matched and let go (a bounded cache of what
// was read, so typing on does not read every chat again). Searched is what a person reads: their
// words and the answers as drawn; never reasoning, tool calls or their arguments, or a run's
// error.

import 'dart:ui' show TextRange;

import 'package:flutter/foundation.dart' show immutable, listEquals;

import '../markdown/parse.dart';
import '../state/json.dart';
import '../store/chat_history.dart';
import 'match.dart';
import 'progressive.dart';

/// A saved chat found: in its title, or in its messages.
@immutable
class ChatSearchHit {
  const ChatSearchHit({
    required this.chatId,
    required this.title,
    required this.updatedAt,
    this.messageCount,
    this.titleMatches = const [],
    this.snippet,
    this.matches = 0,
    this.messageId,
  });
  final String chatId;
  final String title;
  final int updatedAt;

  /// Its messages, when the listing read them.
  final int? messageCount;

  /// Where the words are in [title] (a hit by its title).
  final List<TextRange> titleMatches;

  /// The line around the first match (a hit in its messages).
  final SearchSnippet? snippet;

  /// How many places of its messages match.
  final int matches;

  /// The message [snippet] is from: opening the result brings it into view.
  final String? messageId;

  @override
  bool operator ==(Object other) =>
      other is ChatSearchHit &&
      other.chatId == chatId &&
      other.title == title &&
      other.updatedAt == updatedAt &&
      other.messageCount == messageCount &&
      listEquals(other.titleMatches, titleMatches) &&
      other.snippet == snippet &&
      other.matches == matches &&
      other.messageId == messageId;

  @override
  int get hashCode => Object.hash(chatId, title, updatedAt, snippet, matches, messageId);
}

/// The chats a query found: by title, and in their messages.
class ChatSearchResults extends SearchResults {
  const ChatSearchResults({this.inTitle = const [], this.inMessages = const [], this.done = true});
  final List<ChatSearchHit> inTitle;
  final List<ChatSearchHit> inMessages;

  @override
  final bool done;

  @override
  int get count => inTitle.length + inMessages.length;
}

/// A search of the saved chats: a host's own (`AgentChat.chatSearch`), or the built-in
/// [SavedChatSearch]. Its stream gives the results as they are now (the last event `done`); it is
/// cancelled when the query changes; an error says the chats could not be read.
typedef ChatSearch = Stream<ChatSearchResults> Function(String query);

/// What a person reads of a chat's messages, by message: their words (and those said into a
/// running answer), and the answers as drawn (Markdown as words). Not the reasoning, the tool
/// calls, or a run's error.
List<({String messageId, String text})> visibleMessageTexts(List<Json> messages) {
  final out = <({String messageId, String text})>[];
  for (final m in messages) {
    final id = str(m, 'id');
    if (id == null) continue;
    final content = str(m, 'content') ?? '';
    switch (m['role']) {
      case 'user':
        if (content.isNotEmpty) out.add((messageId: id, text: content));
      case 'assistant':
        for (final note in objs(m, 'notes')) {
          final said = str(note, 'text') ?? '';
          if (said.isNotEmpty) out.add((messageId: id, text: said));
        }
        if (content.isNotEmpty && m['error'] != true) {
          out.add((messageId: id, text: markdownPlainText(parseMarkdown(content))));
        }
    }
  }
  return out;
}

typedef _Text = ({String messageId, String text, String folded});

/// The built-in search over saved chats: [chats] as their list shows them (newest first), [read]
/// for one the list did not read the messages of (`ChatRecord.loaded` false). [read] must not
/// change what the store holds of the chat (`ChatPeek`).
class SavedChatSearch {
  SavedChatSearch({
    required this.chats,
    this.read,
    this.listError,
    int cacheChars = 2 * 1000 * 1000,
  }) : _cache = SearchCache<List<_Text>>(cacheChars);

  final List<ChatRecord> Function() chats;
  final Future<ChatRecord?> Function(String id)? read;

  /// Why the list could not be read, when it could not.
  final Object? Function()? listError;
  final SearchCache<List<_Text>> _cache;
  ChatSearchResults _last = const ChatSearchResults();
  String _lastQuery = '';

  /// Forget what was read and found (the search is over).
  void forget() {
    _cache.clear();
    _last = const ChatSearchResults();
    _lastQuery = '';
  }

  Stream<ChatSearchResults> call(String query) {
    final words = searchWords(query);
    final folded = foldForSearch(query);
    // What the query before found stands in until the chat is looked at again.
    final before = refinesSearch(_lastQuery, folded) ? _last.inMessages : const <ChatSearchHit>[];
    final inTitle = <ChatSearchHit>[];
    final found = <ChatSearchHit>[];
    final pending = <String, ChatSearchHit>{};
    ChatSearchResults snapshot(bool done) {
      _lastQuery = folded;
      return _last = ChatSearchResults(
        inTitle: List.unmodifiable(inTitle),
        inMessages: List.unmodifiable([...found, ...pending.values]),
        done: done,
      );
    }

    return searchStream<ChatSearchResults>((run) async {
      if (words.isEmpty) return;
      final failed = listError?.call();
      if (failed != null) throw failed;
      final list = [...chats()];
      final titled = <String>{};
      for (final c in list) {
        final ranges = findAll(c.title, words);
        if (ranges == null) continue;
        titled.add(c.id);
        inTitle.add(
          ChatSearchHit(
            chatId: c.id,
            title: c.title,
            updatedAt: c.updatedAt,
            messageCount: c.loaded ? c.messages.length : null,
            titleMatches: ranges,
          ),
        );
      }
      final listed = {for (final c in list) c.id};
      for (final hit in before) {
        if (listed.contains(hit.chatId) && !titled.contains(hit.chatId)) pending[hit.chatId] = hit;
      }
      if (inTitle.isNotEmpty || pending.isNotEmpty) run.changed();
      Object? error;
      StackTrace? stack;
      for (final c in list) {
        if (titled.contains(c.id)) continue;
        if (!await run.step()) return;
        ChatSearchHit? hit;
        try {
          final texts = await _textsOf(c);
          if (run.cancelled) return;
          if (texts != null) hit = _match(c, texts, words);
        } catch (e, st) {
          // One chat that cannot be read: the others are still searched.
          error ??= e;
          stack ??= st;
        }
        final was = pending.remove(c.id);
        if (hit != null) found.add(hit);
        if (hit != was) run.changed();
      }
      pending.clear();
      if (error != null) Error.throwWithStackTrace(error, stack!);
    }, snapshot);
  }

  Future<List<_Text>?> _textsOf(ChatRecord chat) async {
    final stamp = '${chat.updatedAt} ${chat.loaded ? chat.messages.length : -1}';
    final cached = _cache.get(chat.id, stamp);
    if (cached != null) return cached;
    final List<Json> messages;
    if (chat.loaded) {
      messages = chat.messages;
    } else {
      final full = await read?.call(chat.id);
      if (full == null) return null;
      messages = full.messages;
    }
    var size = 0;
    final texts = <_Text>[
      for (final t in visibleMessageTexts(messages))
        (messageId: t.messageId, text: t.text, folded: foldForSearch(t.text)),
    ];
    for (final t in texts) {
      size += t.text.length + t.folded.length;
    }
    _cache.put(chat.id, stamp, texts, size);
    return texts;
  }

  /// The chat as a hit: every word in its messages or title, one at least in a message.
  ChatSearchHit? _match(ChatRecord chat, List<_Text> texts, List<String> words) {
    final inTitle = wordsIn(foldForSearch(chat.title), words);
    final present = [...inTitle];
    _Text? best;
    var bestRank = 0;
    final holding = <_Text>[];
    for (final t in texts) {
      final has = wordsIn(t.folded, words);
      if (!has.contains(true)) continue;
      holding.add(t);
      var all = true;
      var withTitle = true;
      for (var i = 0; i < words.length; i++) {
        if (has[i]) {
          present[i] = true;
        } else {
          all = false;
          if (!inTitle[i]) withTitle = false;
        }
      }
      // The message to show: the first that holds every word, else the first that holds all the
      // title does not, else the first with any (as the web chat picks it).
      final rank = all
          ? 3
          : withTitle
          ? 2
          : 1;
      if (rank > bestRank) {
        best = t;
        bestRank = rank;
      }
    }
    if (best == null || present.contains(false)) return null;
    var matches = 0;
    for (final t in holding) {
      matches += matchRanges(t.text, words).length;
    }
    return ChatSearchHit(
      chatId: chat.id,
      title: chat.title,
      updatedAt: chat.updatedAt,
      messageCount: chat.loaded ? chat.messages.length : null,
      snippet: snippetOf(best.text, matchRanges(best.text, words)),
      matches: matches,
      messageId: best.messageId,
    );
  }
}
