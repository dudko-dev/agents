// The chats panel's search: "In the title · N" and "In messages · N", each result the chat's
// title, its date, and the line around the first match with how many there are.

import 'package:flutter/widgets.dart';

import '../l10n/labels.dart';
import '../search/chat_search.dart';
import '../store/chat_history.dart';
import '../theme/theme.dart';
import 'parts.dart';
import 'search_body.dart';
import 'search_rows.dart';

class ChatSearchBody extends StatefulWidget {
  const ChatSearchBody({
    super.key,
    required this.chats,
    required this.activeId,
    required this.disabled,
    required this.onOpen,
    required this.formatTime,
    required this.child,
    this.search,
    this.read,
    this.listError,
  });
  final List<ChatRecord> chats;
  final String? activeId;

  /// A run is going: only the chat in view can be opened.
  final bool disabled;
  final ValueChanged<ChatSearchHit> onOpen;
  final String Function(int ms) formatTime;

  /// The list itself, shown while there is no query.
  final Widget child;

  /// The host's own search (default: [SavedChatSearch] over [chats]).
  final ChatSearch? search;

  /// Reads a chat the list did not ([ChatRecord.loaded] false).
  final Future<ChatRecord?> Function(String id)? read;
  final Object? listError;

  @override
  State<ChatSearchBody> createState() => _ChatSearchBodyState();
}

class _ChatSearchBodyState extends State<ChatSearchBody> {
  late final SavedChatSearch _saved = SavedChatSearch(
    chats: () => widget.chats,
    read: (id) async => widget.read?.call(id),
    listError: () => widget.listError,
  );
  var _revision = 0;

  static bool _same(List<ChatRecord> a, List<ChatRecord> b) {
    if (identical(a, b)) return true;
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i].id != b[i].id ||
          a[i].updatedAt != b[i].updatedAt ||
          a[i].title != b[i].title ||
          a[i].messages.length != b[i].messages.length) {
        return false;
      }
    }
    return true;
  }

  @override
  void didUpdateWidget(ChatSearchBody oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_same(oldWidget.chats, widget.chats) || oldWidget.listError != widget.listError) {
      _revision++;
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AgentLabels.of(context);
    return PanelSearchBody<ChatSearchResults>(
      name: 'chat-search',
      label: l.t('searchChats'),
      search: widget.search ?? _saved.call,
      stamp: _revision,
      onIdle: _saved.forget,
      sections: (context, results, query) {
        // A chat deleted while its result shows leaves at once (a host's own search may know
        // chats this list does not).
        final ids = widget.search == null ? {for (final c in widget.chats) c.id} : null;
        List<SearchRow> rows(List<ChatSearchHit> hits) => [
          for (final hit in hits)
            if (ids?.contains(hit.chatId) ?? true) _row(hit, l),
        ];
        return [
          SearchSection(
            id: 'title',
            title: (n) => l.n('searchInTitle', n),
            rows: rows(results.inTitle),
          ),
          SearchSection(
            id: 'messages',
            title: (n) => l.n('searchInMessages', n),
            rows: rows(results.inMessages),
          ),
        ];
      },
      child: (_) => widget.child,
    );
  }

  SearchRow _row(ChatSearchHit hit, AgentLabels l) {
    final active = hit.chatId == widget.activeId;
    final open = widget.disabled && !active ? null : () => widget.onOpen(hit);
    final date = widget.formatTime(hit.updatedAt);
    final snippet = hit.snippet;
    final count = hit.messageCount;
    final meta = snippet != null
        ? '$date · ${l.n('searchMatches', hit.matches)}'
        : count != null
        ? '$date · ${l.n('messagesCount', count)}'
        : date;
    return SearchRow(
      id: hit.chatId,
      onOpen: open,
      build: (context, focus, _, _) =>
          _ChatResult(hit: hit, meta: meta, active: active, onOpen: open, focusNode: focus),
    );
  }
}

class _ChatResult extends StatelessWidget {
  const _ChatResult({
    required this.hit,
    required this.meta,
    required this.active,
    required this.onOpen,
    required this.focusNode,
  });
  final ChatSearchHit hit;
  final String meta;
  final bool active;
  final VoidCallback? onOpen;
  final FocusNode focusNode;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final bar = ChatPanelScope.barOf(context);
    final title = titleSnippet(hit.title, hit.titleMatches);
    final snippet = hit.snippet;
    return SearchRowBox(
      active: active,
      child: ChatPressable(
        key: ValueKey('chat-result-${hit.chatId}'),
        onPressed: onOpen,
        focusNode: focusNode,
        selected: active,
        builder: (context, state) => Container(
          constraints: BoxConstraints(minHeight: bar ? 52 : minTarget - 4),
          foregroundDecoration: chatFocusRing(t, state.focused, 8),
          alignment: AlignmentDirectional.centerStart,
          padding: bar
              ? const EdgeInsets.symmetric(horizontal: 10, vertical: 8)
              : const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              MarkedText(
                title.text,
                ranges: title.ranges,
                style: t.text(size: bar ? null : 13, weight: active ? FontWeight.w600 : null),
              ),
              if (snippet != null) ...[
                const SizedBox(height: 2),
                MarkedText(
                  snippet.text,
                  ranges: snippet.ranges,
                  maxLines: 2,
                  style: t.text(size: 12, color: t.muted),
                ),
              ],
              const SizedBox(height: 2),
              Text(
                meta,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: t.text(size: bar ? 12 : 11, color: t.muted),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
