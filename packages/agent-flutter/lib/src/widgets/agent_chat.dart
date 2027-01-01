// The whole chat (`AgentChat`): a header (title, status, the conversation's tokens, the saved
// chats, the consent mode), the transcript, what waits for the person (consent cards, the model's
// question) and the message box - on any `AgentController` (an agent on the device or on a
// server). Every part can be hidden (`show*`), relabelled (`labels`) or drawn by the host
// (`*Builder`); the look is the web chat's tokens (`preset`, `theme`, `skin`). On a narrow screen
// (under [AgentChat.narrowWidth]) the saved chats open over the chat; 320 px wide is the floor it
// is drawn for.

import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui show Gradient;
import 'dart:ui' show ImageFilter;

import 'package:dudko_agent/dudko_agent.dart' show VirtualFileSystem;
import 'package:dudko_agent/host_settings.dart' show HostSettings;
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../controller/controller.dart';
import '../controller/hidden_chats.dart';
import '../controller/remote_controller.dart';
import '../l10n/labels.dart';
import '../mcp/elicitation_form.dart';
import '../mcp/mcp_app_host.dart';
import '../mcp/mcp_servers.dart';
import '../page_context/page_context.dart';
import '../page_context/page_env.dart';
import '../search/chat_search.dart';
import '../search/file_search.dart';
import '../search/match.dart';
import '../state/json.dart';
import '../state/types.dart';
import '../store/chat_binding.dart';
import '../store/chat_saver.dart';
import '../store/chat_history.dart';
import '../theme/theme.dart';
import '../composer/save_attachments.dart';
import 'chat_search_body.dart';
import 'composer.dart';
import 'device_models.dart';
import 'file_list.dart';
import 'files.dart';
import '../files/sandboxed_surface.dart';
import 'giving_column.dart';
import 'graph.dart';
import 'header_row.dart';
import 'host_settings.dart';
import 'icons.dart';
import 'mcp.dart';
import 'mcp_app.dart';
import 'media.dart';
import 'messages.dart';
import 'motion.dart';
import 'page_context_chip.dart';
import 'panels.dart';
import 'parts.dart';
import 'prompts.dart';
import 'reveal.dart';
import 'room.dart';
import 'search_body.dart';
import 'voice_slot.dart';

/// The time of a saved chat as its row says it: the hour today, else the date (the web's
/// `defaultTime`, written out: `HH:MM` / `YYYY-MM-DD`).
String chatTimeOf(int ms, {DateTime? now}) {
  final d = DateTime.fromMillisecondsSinceEpoch(ms);
  final n = now ?? DateTime.now();
  String two(int v) => v.toString().padLeft(2, '0');
  return d.year == n.year && d.month == n.month && d.day == n.day
      ? '${two(d.hour)}:${two(d.minute)}'
      : '${d.year}-${two(d.month)}-${two(d.day)}';
}

/// The saved chats (`ChatHistoryList`): a heading and New chat, then one row per chat (newest
/// first) - its title, when it was last changed and its messages - the one in view marked,
/// delete; [disabled] (in `AgentChat`: while a run goes that leaving would stop), and the
/// [marks] of the chats that answer meanwhile.
class ChatHistoryList extends StatelessWidget {
  const ChatHistoryList({
    super.key,
    required this.chats,
    required this.activeId,
    required this.onSelect,
    required this.onNew,
    this.onDelete,
    this.title,
    this.disabled = false,
    this.chatBuilder,
    this.formatTime,
    this.headerEnd,
    this.showChatSearch = true,
    this.chatSearch,
    this.readChat,
    this.listError,
    this.onOpenResult,
    this.marks,
    this.showChatActivity = true,
  });
  final List<ChatRecord> chats;
  final String? activeId;
  final ValueChanged<ChatRecord> onSelect;
  final VoidCallback onNew;
  final ValueChanged<ChatRecord>? onDelete;

  /// The heading (default `history`: "Chats").
  final String? title;

  /// No switching, new chat or delete (a run is going).
  final bool disabled;

  /// A row of your own; [fallback] is the default.
  final Widget Function(BuildContext context, ChatRecord chat, bool active, Widget fallback)?
  chatBuilder;

  /// A row's time (default [chatTimeOf]).
  final String Function(int ms)? formatTime;

  /// At the end of the heading's row (`AgentChat` puts its close button there when narrow).
  final Widget? headerEnd;

  /// The "Search chats" field at the top, and its results in place of the list while something is
  /// typed: chats by title, then by what their messages say. Off: no field, nothing read.
  final bool showChatSearch;

  /// A search of your own instead of the built-in one over [chats] ([SavedChatSearch]).
  final ChatSearch? chatSearch;

  /// Reads a chat listed without its messages ([ChatRecord.loaded] false), for the built-in
  /// search: without it such a chat is found by its title only. Reading must change nothing
  /// ([ChatPeek.peek]).
  final Future<ChatRecord?> Function(String id)? readChat;

  /// Why [chats] could not be listed, when they could not: the search says so.
  final Object? listError;

  /// A result was picked (default: [onSelect] with its chat; a result of the chat in view does
  /// nothing). [ChatSearchHit.messageId] names the message the result shows.
  final ValueChanged<ChatSearchHit>? onOpenResult;

  /// The chats answering while another is shown, by id (`AgentSnapshot.chats`). With it, also
  /// empty, every row keeps a place for a mark, so nothing moves when one appears.
  final Map<String, ChatActivity>? marks;

  /// Mark each chat by what goes on in it ([marks]): answering, waiting for you, a new answer,
  /// failed (default true). Off: no marks and no place for them.
  final bool showChatActivity;

  void _openResult(ChatSearchHit hit) {
    final open = onOpenResult;
    if (open != null) return open(hit);
    final chat = chats.where((c) => c.id == hit.chatId).firstOrNull;
    if (chat != null && chat.id != activeId) onSelect(chat);
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    // The date as the person's locale writes it (the web's `toLocaleDateString`), where the
    // app has Material's localizations; `YYYY-MM-DD` without them.
    final dates = Localizations.of<MaterialLocalizations>(context, MaterialLocalizations);
    final time =
        formatTime ??
        (int ms) {
          final d = DateTime.fromMillisecondsSinceEpoch(ms);
          final n = DateTime.now();
          final today = d.year == n.year && d.month == n.month && d.day == n.day;
          return today || dates == null ? chatTimeOf(ms) : dates.formatCompactDate(d);
        };
    final bar = ChatPanelScope.barOf(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ChatPanelHead(
          title: title ?? l.t('history'),
          children: [
            ChatButton(
              key: const ValueKey('history-new'),
              label: l.t('newChat'),
              icon: AwrIcons.plus,
              ghost: true,
              minHeight: bar ? minTarget : null,
              padding: bar ? const EdgeInsets.symmetric(horizontal: 12) : null,
              fontSize: bar ? 14 : 13,
              onPressed: disabled ? null : onNew,
            ),
            ?headerEnd,
          ],
        ),
        Expanded(
          child: _searchable(
            time,
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (chats.isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    child: Text(l.t('historyEmpty'), style: t.text(size: 12, color: t.muted)),
                  ),
                Expanded(
                  child: ListView.separated(
                    // `.awr-history__list`: 0 6 8, its rows 2 px apart; under a narrow panel's
                    // bar the bar's own 6 px margin, and 12 px at the end.
                    padding: EdgeInsets.fromLTRB(6, bar ? 6 : 0, 6, bar ? 12 : 8),
                    itemCount: chats.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 2),
                    itemBuilder: (context, i) {
                      final c = chats[i];
                      final active = c.id == activeId;
                      final row = _HistoryRow(
                        key: ValueKey('history-${c.id}'),
                        chat: c,
                        active: active,
                        // A listing that did not read the messages (`ChatRecord.loaded`) has no
                        // count.
                        meta: c.loaded
                            ? '${time(c.updatedAt)} · ${l.n('messagesCount', c.messages.length)}'
                            : time(c.updatedAt),
                        onOpen: disabled || active ? null : () => onSelect(c),
                        onDelete: onDelete == null || disabled ? null : () => onDelete!(c),
                        showDelete: onDelete != null,
                        marked: showChatActivity && marks != null,
                        mark: showChatActivity ? (marks?[c.id]) : null,
                      );
                      return chatBuilder?.call(context, c, active, row) ?? row;
                    },
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _searchable(String Function(int ms) time, Widget list) => !showChatSearch
      ? list
      : ChatSearchBody(
          chats: chats,
          activeId: activeId,
          disabled: disabled,
          search: chatSearch,
          read: readChat,
          listError: listError,
          formatTime: time,
          onOpen: _openResult,
          child: list,
        );
}

/// A saved chat's row (`.awr-history__item`): its title over its time and messages, the chat's
/// own background when hovered or in view, an × to delete it.
class _HistoryRow extends StatefulWidget {
  const _HistoryRow({
    super.key,
    required this.chat,
    required this.active,
    required this.meta,
    required this.onOpen,
    required this.onDelete,
    required this.showDelete,
    this.marked = false,
    this.mark,
  });
  final ChatRecord chat;
  final bool active;
  final String meta;
  final VoidCallback? onOpen;
  final VoidCallback? onDelete;
  final bool showDelete;

  /// The row keeps a place for a mark, and what stands in it.
  final bool marked;
  final ChatActivity? mark;

  @override
  State<_HistoryRow> createState() => _HistoryRowState();
}

class _HistoryRowState extends State<_HistoryRow> {
  var _hovered = false;

  Widget _marked(Widget words) => !widget.marked
      ? words
      : Row(
          children: [
            Expanded(child: words),
            const SizedBox(width: 8),
            _ChatMark(widget.mark),
          ],
        );

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final bar = ChatPanelScope.barOf(context);
    final c = widget.chat;
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: ChatRowFill(
        active: widget.active,
        hovered: _hovered,
        child: ConstrainedBox(
          constraints: BoxConstraints(minHeight: bar ? minTarget : 0),
          child: Row(
            children: [
              Expanded(
                child: ChatPressable(
                  onPressed: widget.onOpen,
                  selected: widget.active,
                  builder: (context, state) => Container(
                    foregroundDecoration: chatFocusRing(t, state.focused, 8),
                    // A narrow panel's row: at least 52 px, 8 10 inside, the title at the chat's
                    // size, its time and count 2 px under it at 12 px.
                    constraints: BoxConstraints(minHeight: bar ? 52 : 0),
                    alignment: AlignmentDirectional.centerStart,
                    padding: bar
                        ? const EdgeInsets.symmetric(horizontal: 10, vertical: 8)
                        : const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                    child: _marked(
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            c.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: t.text(
                              size: bar ? null : 13,
                              weight: widget.active ? FontWeight.w600 : null,
                            ),
                          ),
                          if (bar) const SizedBox(height: 2),
                          Text(
                            widget.meta,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: t.text(size: bar ? 12 : 11, color: t.muted),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
              if (widget.showDelete) ...[
                SizedBox(width: bar ? 8 : 2),
                ChatIconButton(
                  icon: AwrIcons.x,
                  iconSize: 14,
                  size: bar ? minTarget : null,
                  tooltip: '${l.t('deleteChat')}: ${c.title}',
                  onPressed: widget.onDelete,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// A row's mark for a chat that answers unseen, in a place of one size whatever it says.
class _ChatMark extends StatelessWidget {
  const _ChatMark(this.activity);
  final ChatActivity? activity;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final mark = activity;
    Widget child = const SizedBox.shrink();
    if (mark != null) {
      final (words, sign) = switch (mark) {
        ChatActivity.working => (
          l.t('subagentStatus.running'),
          AwrSpinner(size: 14, color: t.accent) as Widget,
        ),
        ChatActivity.waiting => (
          l.t('appWaiting'),
          AwrIcon(AwrIcons.question, size: 14, color: t.warn),
        ),
        ChatActivity.unseen => (
          l.t('chatNewAnswer'),
          DecoratedBox(
            decoration: BoxDecoration(color: t.accent, shape: BoxShape.circle),
            child: const SizedBox.square(dimension: 8),
          ),
        ),
        ChatActivity.failed => (l.t('failed'), AwrIcon(AwrIcons.alert, size: 14, color: t.danger)),
      };
      child = Tooltip(
        key: ValueKey('chat-mark-${mark.name}'),
        message: words,
        excludeFromSemantics: true,
        child: Semantics(
          label: words,
          child: Center(child: sign),
        ),
      );
    }
    return SizedBox.square(
      dimension: 16,
      // Comes and goes by fading, never by moving.
      child: AnimatedSwitcher(duration: ChatMotion.of(context).fade, child: child),
    );
  }
}

/// The list's button while a chat that is not shown waits for the person (`.awr-iconbtn >
/// .awr-chatmark`): the question mark in a dot of the chat's own colour, at its corner.
class _WaitsBehindMark extends StatelessWidget {
  const _WaitsBehindMark(this.waits);
  final bool waits;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return AnimatedSwitcher(
      duration: ChatMotion.of(context).fade,
      child: !waits
          ? const SizedBox.shrink()
          : Container(
              key: const ValueKey('history-waiting'),
              width: 14,
              height: 14,
              alignment: Alignment.center,
              decoration: BoxDecoration(color: t.bg, shape: BoxShape.circle),
              child: AwrIcon(AwrIcons.question, size: 12, color: t.warn),
            ),
    );
  }
}

/// The cards that ask the person, under the name of the chat they are of (`.awr-cards`): with
/// several chats answered at once. The name is there while something is asked.
class _CardsOfChat extends StatelessWidget {
  const _CardsOfChat({
    required this.name,
    required this.asked,
    required this.cards,
    this.listenable,
  });
  final String name;
  final bool Function() asked;

  /// What else changes [asked] (the MCP servers' questions).
  final Listenable? listenable;
  final List<Widget> cards;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    Widget column(BuildContext context, Widget? _) => Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (asked())
          Padding(
            padding: EdgeInsets.only(bottom: t.gap(6)),
            child: Text(
              name,
              key: const ValueKey('cards-chat'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: t.text(size: t.fontSize * 0.85, weight: FontWeight.w600, color: t.muted),
            ),
          ),
        for (var i = 0; i < cards.length; i++) ...[
          if (i > 0) SizedBox(height: t.gap(12)),
          cards[i],
        ],
      ],
    );
    final changes = listenable;
    return changes == null
        ? column(context, null)
        : ListenableBuilder(listenable: changes, builder: column);
  }
}

/// The chat panel.
/// What a host does to the chat from outside it (a menu bar's "New Chat"): give one to
/// [AgentChat.actions].
class AgentChatActions {
  _AgentChatState? _chat;

  /// The list's "New chat"; nothing while no chat is shown with these actions.
  void newChat() => _chat?._newChat();

  /// Writes what is not saved yet, of the chat shown and of every chat answering unseen: for a
  /// host about to quit or to load its page again. False when something is still unsaved.
  Future<bool> save() => _chat?._save() ?? Future.value(true);

  /// Nothing of the chats is written from now on, until the returned function is called: for a
  /// host about to restore or erase what they keep. Stop the runs after it
  /// ([AgentController.stopAll]): what they say on stopping is kept too, and written only if the
  /// function is called. Nothing while no chat is shown with these actions.
  void Function() freeze() => _chat?._saver.freeze() ?? () {};

  /// Something is typed or attached, and not sent, in a chat that is not on screen.
  bool get hiddenDrafts => _chat?._drafts.isNotEmpty ?? false;
}

/// The narrowest column whose header holds, beside its own buttons, a conversation's offer, or
/// ([on]) its indicator: the time and the autopilot's badge, about 300 px in the longest language.
double _voiceRoom(BuildContext context, {required bool on}) =>
    on ? 200 + MediaQuery.textScalerOf(context).scale(300) : 300;

class AgentChat extends StatefulWidget {
  const AgentChat({
    super.key,
    required this.controller,
    this.pageContext,
    this.showPageContext = true,
    this.title,
    this.history,
    this.historySource,
    this.preset,
    this.theme,
    this.skin,
    this.tokens = const {},
    this.labels,
    this.locale,
    this.showHeader = true,
    this.showStatus = true,
    this.showTotalUsage = true,
    this.showHistory = true,
    this.showApprovalMode = true,
    this.showChatActivity = true,
    this.confirmDeleteAnswering,
    this.showCardChat = true,
    this.showStopAll = true,
    this.showRunRefusal = true,
    this.defaultHistoryOpen,
    this.defaultFilesOpen = false,
    this.stoppableSubagents = true,
    this.coarsePointer,
    this.showApprovals = true,
    this.showQuestions = true,
    this.showComposer = true,
    this.showAgents = true,
    this.showContext,
    this.transcript = const TranscriptOptions(),
    this.allowRemember,
    this.showSiteNote = true,
    this.narrowWidth = 760,
    this.columnMaxWidth,
    this.headerBuilder,
    this.headerStart,
    this.headerEnd,
    this.headerStyle,
    this.messageBuilder,
    this.contentBuilder,
    this.readAloud,
    this.toolCallBuilder,
    this.blockedText,
    this.approvalBuilder,
    this.questionBuilder,
    this.composerBuilder,
    this.emptyState,
    this.onOpenLink,
    this.onOpenFile,
    this.attachments = const [],
    this.onAttach,
    this.onRemoveAttachment,
    this.textOnly = false,
    this.showMic = true,
    this.speech,
    this.voiceMessage,
    this.voice,
    this.voiceTurns,
    this.composerToolbar,
    this.model,
    this.thinking,
    this.showThinking = false,
    this.commands = const [],
    this.builtinCommands = true,
    this.skillCommands = true,
    this.showCommands = true,
    this.attachmentOptions = const ComposerAttachmentOptions(),
    this.dropAndPaste = true,
    this.convertFile,
    this.convert = 'when-needed',
    this.longText,
    this.beforeSend,
    this.files,
    bool? showFilesPanel,
    @Deprecated('Use showFilesPanel') bool? showFiles,
    this.showFileChips = true,
    this.keepAttachments = true,
    this.htmlScripts = false,
    this.sandboxedFrameFactory,
    this.actions,
    this.chatId,
    this.onChatChange,
    this.showChatNotHere = true,
    this.mcp,
    bool? showElicitation,
    @Deprecated('Use showElicitation') bool? showElicitations,
    this.elicitationBuilder,
    this.onOpenElicitationLink,
    this.toolCardBuilder,
    this.hostSettings,
    this.showHostChanges = true,
    this.mcpApps,
    this.showApps = true,
    this.mediaBuilder,
    this.audioBuilder,
    this.motion = AgentMotion.auto,
    this.resizableHistory = true,
    this.resizableFiles = true,
    this.historyWidth,
    this.filesWidth,
    this.onHistoryWidthChange,
    this.onFilesWidthChange,
    this.fileFolders = true,
    this.openFolders,
    this.onOpenFoldersChange,
    this.showFilesMenu = true,
    this.showFilesNote = true,
    this.showChatSearch = true,
    this.showFileSearch = true,
    this.chatSearch,
    this.fileSearch,
  }) : showFilesPanel = showFilesPanel ?? showFiles ?? true,
       showElicitation = showElicitation ?? showElicitations ?? true;

  final AgentController controller;
  final String? title;

  /// Saved chats on the device: listed in the sidebar, each run's conversation saved there. A
  /// `PortChatStore` over the storage ports (`dudko_agent_store_sqlite`), or the deprecated
  /// sembast `ChatStore`.
  final ChatHistory? history;

  /// What a saved chat records as where it runs (a gateway's URL; null: this device).
  final String? historySource;

  /// A preset's id (`graphite`, `paper`, `liquid`, `frost`, `terminal`, `contrast`, `orchid`).
  final String? preset;

  /// `auto` (the platform's), `light` or `dark` - over a preset's.
  final String? theme;

  /// `default` or `glass` - over a preset's.
  final String? skin;

  /// The host's own `--awr-*` tokens, over everything.
  final Map<String, String> tokens;

  /// The labels; or [locale] (a BCP 47 tag) picks a language; or the app's locale.
  final AgentLabels? labels;
  final String? locale;

  final bool showHeader;
  final bool showStatus;
  final bool showTotalUsage;
  final bool showHistory;
  final bool showApprovalMode;

  // Chats answered at once ([AgentController.backgroundRuns]).

  /// In the list, what goes on in each chat (answering, waiting for you, a new answer, failed), and
  /// on the list's button while a chat that is not shown waits for you (default true).
  final bool showChatActivity;

  /// Your own question before a chat that is still being answered is deleted: false keeps it. Null:
  /// the chat's own dialog.
  final FutureOr<bool> Function(ChatRecord chat)? confirmDeleteAnswering;

  /// The chat's name over the cards that ask you something (default true).
  final bool showCardChat;

  /// "Stop all" beside Send while more than one chat is answered (default true).
  final bool showStopAll;

  /// Why a run was not started, when a limit of chats answered at once refuses it (default true).
  /// The message stays in the box either way.
  final bool showRunRefusal;

  /// Whether the saved chats' panel starts open (default: open beside a wide chat, closed over
  /// a narrow one - the web's `defaultHistoryOpen`).
  final bool? defaultHistoryOpen;

  /// Whether the files' panel starts open (default false - the web's `defaultFilesOpen`).
  final bool defaultFilesOpen;

  /// A running subagent's row in the transcript has a Stop of its own (default true - the web's
  /// `stoppableSubagents`).
  final bool stoppableSubagents;

  /// The pointer is a finger (38 px icon buttons, 34 px chips, a 16 px message box) or a mouse
  /// (30 / 28 px, 14 px). Default: by the platform - Android and iOS are touch.
  final bool? coarsePointer;
  final bool showApprovals;
  final bool showQuestions;
  final bool showComposer;

  /// What the person is looking at, read when a message is sent and passed with it: the chat's own
  /// collectors over the controller's (`pageContextOptions`). Every collector OFF by default; on
  /// the web the page this app is in (or the host page around its iframe: `frame`), anywhere the
  /// host's `extra`. Null: the controller's.
  final PageContextOptions? pageContext;

  /// The composer's "Sharing: …" chip (default true; `AgentComposer.showPageContext`).
  final bool showPageContext;

  /// A context meter above the composer against this budget (tokens); null: none.
  final int? showContext;
  final TranscriptOptions transcript;

  /// "Always allow" on consent cards (default: not for an agent on a server).
  final bool? allowRemember;

  /// On a consent card for a site the assistant asks to read: the line that says "Always" adds it
  /// to the list in settings (default true; `ToolApprovalPrompt.showSiteNote`). False unless your
  /// `egress.onAllowHost` keeps the host.
  final bool showSiteNote;
  final double narrowWidth;

  /// A readable column on a wide chat (the app's `52rem`, 832): the transcript and the composer
  /// keep to this width, centred, the scroll and the panels still the whole width. Null (the
  /// default): the whole width, as the React package's chat without a host's CSS.
  final double? columnMaxWidth;

  final Widget Function(BuildContext context, AgentSnapshot s, Widget fallback)? headerBuilder;

  /// In the header, before the title (the web's `slots.headerStart`): a brand, a menu.
  final Widget? headerStart;

  /// In the header, after the usage badge and the files button (`slots.headerEnd`): a host's
  /// own buttons - a Settings gear, an install button.
  final Widget? headerEnd;

  /// The header's box, where a host draws it its own way (the web host's CSS on
  /// `.awr-chat__header`, e.g. a pill): null keeps the chat's own (a line under it).
  final ChatHeaderStyle? headerStyle;
  final MessageBuilder? messageBuilder;

  /// An answer's text inside its bubble, the host's way (the React package's `renderContent`):
  /// e.g. a run's error in the host's words instead of the core's text. Null: the Markdown.
  final AnswerContentBuilder? contentBuilder;

  /// Read the answers aloud: a Listen button under each finished answer's text, read by the
  /// engine it names (the React package's `readAloud`). Null: no button.
  final ReadAloudOptions? readAloud;
  final Widget Function(BuildContext, ToolCallView, Widget)? toolCallBuilder;

  /// What a blocked step says of itself, in the host's words (its summary may be the raw error of
  /// the model's call). Null: the summary as it is.
  final String Function(String summary)? blockedText;
  final Widget Function(BuildContext context, List<ApprovalView> approvals, Widget fallback)?
  approvalBuilder;
  final Widget Function(BuildContext context, List<PendingQuestion> questions, Widget fallback)?
  questionBuilder;

  /// The footer's box in your own frame. A frame that stacks more around [fallback] gives it the
  /// room left (`Flexible`), so that a low chat still shows Send. [fallback] keeps its state (a
  /// `GlobalKey`): show one of it at a time, not an old and a new one as an `AnimatedSwitcher` does.
  final Widget Function(BuildContext context, AgentSnapshot s, Widget fallback)? composerBuilder;
  final Widget? emptyState;
  final void Function(String href)? onOpenLink;
  final void Function(String path)? onOpenFile;
  final List<ComposerAttachment> attachments;
  final VoidCallback? onAttach;
  final void Function(ComposerAttachment)? onRemoveAttachment;
  final bool textOnly;

  /// The composer's speech-to-text mic (on by default: drawn only where there is a recognizer -
  /// the browser's on Flutter web, or [speech]'s `createRecognizer`). Never with [textOnly].
  final bool showMic;
  final ComposerSpeechOptions? speech;

  /// The composer's voice-message button (null: none): the host's microphone. Never with
  /// [textOnly].
  final ComposerVoiceMessageOptions? voiceMessage;

  /// A conversation by voice (off without it): its button and indicator in the header, its bar or
  /// screen in the chat. `VoiceScreenController` of `package:dudko_agent_flutter/voice_screen.dart`.
  final AgentChatVoice? voice;

  /// Voice turn by turn (off without it): the waveform button of the message box, whose face the
  /// mode is while it is on, and the answer read aloud after it. Not with [textOnly].
  /// `VoiceTurnsController` of `package:dudko_agent_flutter/voice_screen.dart`.
  final AgentChatTurns? voiceTurns;
  final Widget? composerToolbar;

  /// The composer's model chip (and switcher: a menu, or the picker for a long list) and thinking
  /// chip.
  final ComposerModelChip? model;
  final ComposerThinkingChip? thinking;

  /// The thinking chip in the composer (default false - opt-in, like the model chip and the
  /// context meter: it changes what the agent is asked). On, it is drawn from the controller's own
  /// `thinking` / `thinkingLevels` (the controllers' options of those names) and switches with
  /// `setThinking`, for the NEXT run; it needs two levels or more. Its words are the labels'
  /// `thinking` / `thinking.*` ('auto' reads `thinking.off`, 'off' `thinking.none`). [thinking],
  /// when given, replaces it whatever this says (a host's own chip). `/think` exists only with a
  /// chip.
  final bool showThinking;

  /// The host's "/" commands (after the built-ins and the agent's skills), e.g. `/orchestrate`.
  final List<SlashCommand> commands;

  /// /compact /new /stop, the consent modes and /think (default true).
  final bool builtinCommands;

  /// The agent's skills as "/skill-name …" (default true).
  final bool skillCommands;

  /// The "/" button (default true; never without commands).
  final bool showCommands;

  /// The composer's own attachments through the platform's picker (default on; null: off - the
  /// host's [onAttach] alone). An agent on a server takes text only.
  final ComposerAttachmentOptions? attachmentOptions;

  /// Files dropped anywhere on the chat and pasted into the box become attachments, as "+" makes
  /// them (default true; [AgentComposer.dropAndPaste]). Off with [attachmentOptions] null and for
  /// a text-only chat.
  final bool dropAndPaste;

  /// Turn a file the model cannot read into text (a PDF to Markdown, say). It may throw
  /// [ConvertRefused] with the sentence to say.
  final Future<ConvertedFile?> Function(PickedFile file)? convertFile;

  /// 'when-needed' (default) or 'always': every PDF through [convertFile] ([Composer.convert]).
  final String convert;

  /// The message box's limit: over it a paste is attached whole, never cut.
  final ComposerLongText? longText;

  /// Asked before a message from the box goes (a consent, say): false keeps it in the box with its
  /// attachments, and nothing is sent or saved. Null: every message goes.
  final Future<bool> Function(String text)? beforeSend;

  /// The workspace (the core's `VirtualFileSystem`, on the device: `PortVfsStore`): a Files
  /// button in the header (`FilesPanel`), the files an answer wrote and names as chips under it
  /// (`FileChips`, `NamedFileChips`), a workspace link in an answer opens its preview, and the
  /// composer's attachments are saved there first (under `/attachments/`, named to the model).
  final VirtualFileSystem? files;

  /// The Files panel and its header button (default true, with [files]) - the web's
  /// `showFilesPanel`. Off, [files] is still what the transcript reads (the pictures and files an
  /// answer made, their chips: [showFileChips]), but the panel is not offered and a workspace link
  /// of an answer opens nothing; set [keepAttachments] false too when attachments should not be
  /// saved there.
  final bool showFilesPanel;

  /// The earlier name of [showFilesPanel].
  @Deprecated('Use showFilesPanel')
  bool get showFiles => showFilesPanel;

  /// The "Search chats" field of the chats' panel: titles and what the messages say, matched on
  /// the device; a result opens its chat at the message (default true, with [history]). Off: no
  /// field, nothing read - the web's `showChatSearch`.
  final bool showChatSearch;

  /// The "Search files" field of the files' panel: names and the text of text-like files
  /// (default true, with [files]) - the web's `showFileSearch`.
  final bool showFileSearch;

  /// A search of the chats of your own instead of the built-in one over [history].
  final ChatSearch? chatSearch;

  /// A search of the files of your own instead of the built-in one over [files].
  final FileSearch? fileSearch;

  /// The chips under an answer: the files its run wrote and the workspace files its text names
  /// (default true, with [files]) - the web's `showFileChips`.
  final bool showFileChips;

  /// The composer's attachments saved in [files] before a message goes (default true). Off, an
  /// attachment goes with its message only and is not kept - the web's `composer.files:
  /// undefined`.
  final bool keepAttachments;

  /// Run an `.html` file's own inline scripts in its sandboxed frame (default off).
  final bool htmlScripts;

  /// The sandboxed frame's drawing surface (default: the platform's; tests give a fake).
  final SandboxedFrameSurfaceFactory? sandboxedFrameFactory;

  /// The composer's agents chip (the run's subagents, Stop for a running one). Default true.
  final bool showAgents;

  /// Lets the host act on this chat from outside it.
  final AgentChatActions? actions;

  /// The saved chat to show, named by the APP (its state, a deep link of its own routing): opened
  /// when it is saved in [history], "not on this device" said in words when it is not - nothing
  /// created. Only a chat id is taken ([isChatId]); anything else is ignored. Null after an id: a
  /// new chat. The chat never changes a route by itself.
  final String? chatId;

  /// Told which saved chat is shown whenever that changes, and why ([ChatChangeCause]: `pick`,
  /// `new` - null, not saved yet -, `delete`, `saved`, `latest`, `not-here`, `other`). Not called
  /// back for what [chatId] asked.
  final void Function(String? chatId, String cause)? onChatChange;

  /// The "This chat is not on this device" notice (`chatNotHere`, dismissible). Default true.
  final bool showChatNotHere;

  /// The person's MCP servers: their questions (elicitation) are shown as cards above the
  /// message box, with the run's questions nobody answered.
  final McpServers? mcp;

  /// The cards of those questions (default true, with [mcp]) - the web's `showElicitation`.
  final bool showElicitation;

  /// The earlier name of [showElicitation].
  @Deprecated('Use showElicitation')
  bool get showElicitations => showElicitation;
  final Widget Function(BuildContext context, List<PendingElicitation> pending, Widget fallback)?
  elicitationBuilder;

  /// Opens a server's link (URL mode), on the person's tap only. Without it no link is opened.
  final OpenElicitationLink? onOpenElicitationLink;

  /// A tool call as a card in its answer (a fact remembered: `MemoryCard`); null for the rest.
  final ToolCardBuilder? toolCardBuilder;

  /// The settings the assistant may change (`createHostSettings`, whose `tools` the agent has):
  /// each change it made is a line under its answer with "Undo" ([HostChangeNote]). Asking first
  /// is the core's, with or without this. A card of [toolCardBuilder] for the same call wins.
  final HostSettings? hostSettings;

  /// The lines of [hostSettings] (default true).
  final bool showHostChanges;

  /// A file the run generated, the host's way (the web's `renderMedia`); [fallback] is the
  /// chat's own [GeneratedMedia]. Hidden with `transcript: TranscriptOptions(showMedia: false)`.
  final Widget Function(
    BuildContext context,
    MediaView media,
    ChatMessageView message,
    Widget fallback,
  )?
  mediaBuilder;

  /// A player for generated audio (the package plays nothing itself); without it a generated
  /// audio file is a chip.
  final GeneratedAudioBuilder? audioBuilder;

  /// MCP Apps: drawn in their answers (`McpAppFrame`), on an origin of their own through the
  /// host's sandbox page; what they ask besides a tool call as cards above the message box.
  final McpAppHost? mcpApps;

  /// Draw MCP Apps (default true; needs [mcpApps]).
  final bool showApps;

  /// How panels, folders and previews move (the web's `motion`): [AgentMotion.auto] - softly,
  /// and with no movement when the device asks for less motion.
  final AgentMotion motion;

  /// A handle on the inner edge of the chat list (beside a wide chat only) drags its width;
  /// arrow keys step it, a double click or tap puts the default back. Bounds: the tokens
  /// `--awr-sidebar-min-width` / `-max-width` (200 - 480 px), and the chat's column keeps
  /// `--awr-chat-min-width` (360 px).
  final bool resizableHistory;

  /// The same handle on the files panel (`--awr-files-min-width` / `-max-width`, 240 - 640 px).
  final bool resizableFiles;

  /// The widths a person chose before (a host's own store); null: the skin's.
  final double? historyWidth;
  final double? filesWidth;

  /// A person changed a width: keep it, and pass it back as [historyWidth] / [filesWidth]
  /// (null: back to the default).
  final ValueChanged<double?>? onHistoryWidthChange;
  final ValueChanged<double?>? onFilesWidthChange;

  /// The files panel as a tree of folders (false: one list of paths).
  final bool fileFolders;

  /// The folders a person opened or closed before, by path (a host's own store).
  final Map<String, bool>? openFolders;

  /// A folder was opened or closed: the choices so far, to keep and pass back as [openFolders].
  final ValueChanged<Map<String, bool>>? onOpenFoldersChange;

  /// The files panel's "⋯": download all as a ZIP, delete all.
  final bool showFilesMenu;

  /// The files panel's line saying that the files stay on this device.
  final bool showFilesNote;

  @override
  State<AgentChat> createState() => _AgentChatState();
}

class _AgentChatState extends State<AgentChat> with WidgetsBindingObserver {
  // The whole chat is the composer's drop zone (the React chat passes its root).
  final _panelKey = GlobalKey(debugLabel: 'agent-chat-drop-zone');
  final _composerKey = GlobalKey(debugLabel: 'agent-chat-composer');
  List<ChatRecord> _chats = const [];
  Object? _historyError;

  // What the panels' searches were left at (a panel closed and opened again), and the message a
  // result asks the transcript to show.
  var _chatSearch = SearchMemory();
  var _fileSearch = SearchMemory();
  MessageReveal? _reveal;
  String? _revealChat;
  StreamSubscription<List<ChatRecord>>? _watch;
  // The person's own choice for the chats' panel; none yet: open beside a wide chat.
  late bool? _historyChoice = widget.defaultHistoryOpen;
  late bool _filesOpen = widget.defaultFilesOpen;
  // Over a narrow chat one panel shows: the files', when they were opened last.
  bool _filesOnTop = false;
  // The chats' panel was shown: hidden by a narrow chat it stays built, with its place and search.
  bool _historyBuilt = false;
  bool _historyShown = false;
  final _historyFocus = FocusNode(debugLabel: 'chats panel');
  // The file the files' panel opens at ("Show in Files", a link of an answer), and how many times
  // one was asked for (the same file again).
  String? _filesPath;
  int _openRequest = 0;
  // Which folders of the files' panel are open: kept while the panel is closed.
  late final FilesViewState _filesView = FilesViewState(openFolders: widget.openFolders)
    ..addListener(_foldersChanged);
  bool _foldersTold = false;
  // The panels' widths a person chose: kept here too, for a host that keeps none.
  late double? _historyWidth = widget.historyWidth;
  late double? _filesWidth = widget.filesWidth;
  bool _narrow = false;
  // The chat was drawn once: a panel that opens from now on comes in, one that was there does not.
  bool _drawn = false;
  // The one writer of the chats: the widget tells it what the screen shows.
  late final ChatSaver _saver;
  // The id of a chat another window saved rows into that this view does not show yet (a save
  // merged them in while a run went): the chat is read and shown once the run is over.
  String? _mergedPending;
  // How many chats were shown ([_open]): a read that was asked for before another chat (or the
  // merged one, by a save) was shown does not show its own over it.
  int _opened = 0;
  // How many times a chat that has to be read first was asked for: only the last one is shown.
  int _asked = 0;
  // The last chat [_openRead] was asked for.
  String? _reading;
  // The chat being shown by [_open].
  String? _opening;
  // The list was read at least once (the binding decides nothing before).
  bool _listed = false;
  // The first listing of this history was handled (the latest chat opened, or not).
  bool _started = false;
  // A chat named by the host at mount opens instead of the latest one (the web's `resumeLatest`).
  late final bool _named = widget.chatId != null;
  ChatBinding? _binding;
  WorkspaceFiles? _workspace;
  // The chats being compacted.
  final _compactingIn = <String>{};
  // With chats that answer while another is shown ([AgentController.backgroundRuns]): the saver
  // follows the hidden ones, and what is typed and where each is read is kept per chat.
  void Function()? _unfollow;
  var _drafts = ComposerDrafts();
  final _places = <String, TranscriptPlace>{};
  // The new chat nothing was said in yet: "New chat" goes back to it, and to what was typed.
  String? _blank;
  // The chat [_open] shows is answered: the controller has it further than any history.
  bool _openingLive = false;
  // A delete of an answering chat is being asked about.
  bool _asking = false;
  // The chat the consent cards on screen are of.
  String? _consentChat;
  // The chat's own page-context collector (`AgentChat.pageContext`), else the controller's.
  PageContextCollector? _ownContext;
  final _sharing = ValueNotifier(true);

  /// The approval cards as last drawn, kept while a change's or a site's card folds away.
  Widget? _leaving;
  final _approvalsKey = GlobalKey(debugLabel: 'chat-approvals');

  bool get _several => widget.controller.backgroundRuns != null;

  /// A chat that is not shown is being answered.
  bool _answering(String id) => switch (widget.controller.value.chats[id]) {
    ChatActivity.working || ChatActivity.waiting => true,
    ChatActivity.unseen || ChatActivity.failed || null => false,
  };

  /// A saved chat's title, as the list has it; empty for one it does not list.
  String _titleOf(String id) => _rows.where((c) => c.id == id).firstOrNull?.title ?? '';

  /// When the run of the chat shown began: its own answer says so. One sent or resumed that has
  /// not begun has none yet, and takes no earlier run's.
  static int? _runStartedAt(AgentSnapshot s) =>
      s.messages.where((m) => m.role == 'assistant' && m.pending).lastOrNull?.startedAt;

  /// How long the last answer of the chat shown took.
  static int? _lastRunMs(AgentSnapshot s) =>
      s.messages.where((m) => m.role == 'assistant').lastOrNull?.durationMs;

  /// The host's cards, and under them the line of each change of the app the assistant made.
  ToolCardBuilder? _toolCards() {
    final own = widget.toolCardBuilder;
    final host = widget.hostSettings;
    if (host == null || !widget.showHostChanges) return own;
    return (context, call, message) {
      final card = own?.call(context, call, message);
      if (card != null) return card;
      final change = host.changeOf(call.name, call.output);
      if (change == null) return null;
      return HostChangeNote(change: change, hostSettings: host, animate: message.pending);
    };
  }

  /// [approvals], or - when the last of them was a change of the app or a site, just answered - a
  /// picture of that card folding away.
  Widget? _approvalsSlot(BuildContext context, Widget? approvals, {required bool folds}) {
    final Widget? shown;
    final bool leaving;
    if (approvals != null) {
      _leaving = folds && !stillMotion(context) ? approvals : null;
      shown = approvals;
      leaving = false;
    } else {
      shown = _leaving;
      leaving = true;
    }
    if (shown == null) return null;
    return ChatLeave(
      // Kept as the same part while the transcript grows above it: its place in the list moves.
      key: _approvalsKey,
      leaving: leaving,
      onGone: () {
        if (mounted) setState(() => _leaving = null);
      },
      child: shown,
    );
  }

  PageContextCollector get _contexts =>
      _ownContext ??
      (widget.pageContext == null
          ? widget.controller.pageContextCollector
          : (_ownContext = PageContextCollector(
              () => widget.pageContext,
              platform: defaultPageContextPlatform(),
            )..start()));

  // The context of a message the person sends: none when they turned sharing off for it; the
  // chat's own collector's (read now) when it has one; else null - the controller reads its own.
  FutureOr<Map<String, Object?>?> _contextToSend(bool share) {
    if (!share) return const <String, Object?>{};
    if (widget.pageContext == null) return null;
    return _contexts.collect(ask: true).then((got) => got ?? const <String, Object?>{});
  }

  Map<String, Object?>? _contextToSteer(bool share) {
    if (!share) return const <String, Object?>{};
    if (widget.pageContext == null) return null;
    return _contexts.preview() ?? const <String, Object?>{};
  }

  void _makeWorkspace() {
    _workspace?.dispose();
    _fileSearch = SearchMemory();
    final vfs = widget.files;
    _workspace = vfs == null ? null : WorkspaceFiles(vfs);
  }

  /// A workspace file's preview over the chat (a link of an answer, "Show in Files").
  void _openFile(BuildContext context, String path) {
    final w = _workspace;
    if (w == null) return;
    // The files' panel on that file (beside a wide chat, over a narrow one).
    setState(() {
      _filesPath = path;
      _openRequest++;
      _filesOpen = true;
      _filesOnTop = true;
      if (_narrow && _historyShown) _historyChoice = false;
    });
  }

  @override
  void initState() {
    super.initState();
    widget.actions?._chat = this;
    _makeWorkspace();
    WidgetsBinding.instance.addObserver(this);
    _saver = ChatSaver(
      screen: () => widget.controller.value,
      history: widget.history,
      source: () => widget.historySource,
      merged: _showMerged,
      failed: (e, st) => _reportHistoryError(e, st, 'saving the chat'),
      changed: _unsavedChanged,
    )..start();
    widget.controller.addListener(_onChange);
    _follow();
    widget.mcpApps?.addListener(_bound);
    _watchHistory();
    _bind();
    // After this frame: a controller told during a build would tell its host during it too.
    WidgetsBinding.instance.addPostFrameCallback((_) => _ownSession());
  }

  /// The hidden chats are followed while there is somewhere to save them: a run that ended unseen
  /// is handed to one follower, once.
  void _follow() {
    _unfollow?.call();
    _unfollow = widget.history == null ? null : widget.controller.followHiddenChats(_saver);
  }

  bool get _begun {
    final s = widget.controller.value;
    return s.isRunning || s.messages.isNotEmpty;
  }

  /// A conversation that has not begun gets an id of its own ([newChatId]) before anything is
  /// saved: never the agent's default session ('default'), which an earlier chat may hold - its
  /// first save would write over that chat, and its run would continue that chat's memory (the
  /// web's `useChatHistory`). An agent on a server names its own sessions.
  void _ownSession() {
    final c = widget.controller;
    if (!mounted || widget.history == null || c is RemoteAgentController) return;
    if (_begun || isChatId(c.value.sessionId)) return;
    c.loadChat(newChatId(), messages: const []);
  }

  /// The first listing: the latest saved chat opened, unless something begun is shown or the host
  /// named a chat (the web's `resumeLatest`).
  void _start(List<ChatRecord> chats) {
    if (_started) return;
    _started = true;
    _ownSession();
    if (_named || widget.controller is RemoteAgentController || _begun) return;
    final latest = chats.firstOrNull;
    if (latest == null) return;
    if (latest.loaded) {
      if (latest.messages.isNotEmpty) _open(latest);
    } else {
      unawaited(_openRead(latest, whenEmpty: false));
    }
  }

  /// Whether something was said in the chat on screen between [was] and [now]: a message sent (the
  /// run's message is then another one), or one put into the run that goes.
  static bool _saidSince(AgentSnapshot was, AgentSnapshot now) {
    Object? turn(AgentSnapshot s) =>
        obj(s.json, 'submitted')?['assistantId'] ?? s.json['runMessageId'];
    int into(AgentSnapshot s) => list(s.json, 'queued').length + list(s.json, 'notes').length;
    return turn(now) != turn(was) || into(now) > into(was);
  }

  /// Show a chat from a listing that did not read its messages (`ChatRecord.loaded`): read them
  /// first. A chat that is gone by then, or - with [whenEmpty] false - has none, is not shown;
  /// neither is one when another one was asked for meanwhile ([_asked]);
  /// neither is one when a message was sent while it was read (opening it would stop that run),
  /// nor, with [whenEmpty] false, when the person began another conversation meanwhile.
  Future<void> _openRead(ChatRecord header, {bool whenEmpty = true}) async {
    final store = widget.history;
    if (store == null) return;
    final mine = ++_asked;
    _reading = header.id;
    final from = widget.controller.value;
    final ChatRecord? full;
    try {
      // A write of this chat under way (from a view that was left) ends first.
      await _saver.waited(header.id);
      full = await store.get(header.id);
    } catch (e, st) {
      _reportHistoryError(e, st, 'reading a saved chat');
      return;
    }
    if (full == null || !mounted || widget.history != store) return;
    // Something else was asked for since, or the person went on in the chat on screen.
    final now = widget.controller.value;
    // (A run that goes on unseen is no reason to stay: it is not stopped by leaving.)
    final went = _several && from.isRunning;
    if (mine != _asked || (now.isRunning && !went)) return;
    if (now.sessionId != from.sessionId) return;
    if (now.messages.length != from.messages.length && !went) return;
    if (went && _saidSince(from, now)) return;
    // The first listing opens the latest chat unless it has no messages, or a message was sent
    // while it was read: that conversation is the open one.
    if (!whenEmpty && (full.messages.isEmpty || _begun)) return;
    _open(full);
  }

  /// The saved chat bound to the app (`chatId` / `onChatChange`): a port of the web's binding.
  void _bind() {
    _binding?.removeListener(_bound);
    _binding?.dispose();
    _binding = null;
    final store = widget.history;
    if (store == null) return;
    final binding = ChatBinding(
      open: (id) async {
        // On the screen already, and further than the history: read from there, it would go back.
        if (_saver.aheadOnScreen(id)) return true;
        if (_answering(id)) {
          _open(ChatRecord.header(id: id, title: '', createdAt: 0, updatedAt: 0));
          return true;
        }
        if (_held(id) != null) await _saver.tryAgain(id);
        await _saver.waited(id);
        final rec = _held(id) ?? await store.get(id);
        if (rec == null || !mounted) return false;
        // (It may have gone further while it was read.)
        if (!_saver.aheadOnScreen(id)) _open(rec);
        return true;
      },
      newChat: _startNew,
      onChange: (id, cause) => widget.onChatChange?.call(id, cause),
    );
    binding.addListener(_bound);
    _binding = binding;
    _tellBinding();
    binding.request(widget.chatId);
  }

  void _bound() {
    if (mounted) setState(() {});
  }

  /// The saved chats, and before them those only this app has: their first save failed, so no
  /// history lists them (the web reaches those from its unsaved notice). The open one is on
  /// screen already.
  List<ChatRecord> get _rows {
    final open = widget.controller.value.sessionId;
    final only = [
      for (final id in _saver.unsaved)
        if (id != open && !_chats.any((c) => c.id == id)) ?_saver.held(id),
    ];
    return only.isEmpty ? _chats : [...only, ..._chats];
  }

  void _unsavedChanged() {
    if (!mounted) return;
    setState(() {});
    _tellBinding();
  }

  void _tellBinding() {
    final chats = _rows;
    _binding?.update(
      ChatBindingView(
        loading: !_listed,
        currentId: widget.controller.value.sessionId,
        saved: (id) => chats.any((c) => c.id == id),
      ),
    );
  }

  @override
  void didUpdateWidget(AgentChat old) {
    super.didUpdateWidget(old);
    if (old.actions != widget.actions) {
      if (old.actions?._chat == this) old.actions?._chat = null;
      widget.actions?._chat = this;
    }
    if (old.controller != widget.controller) {
      // Its hidden chats are written whole before they are left: what they still had to tell is
      // heard, and then saved without waiting for the next step of their runs.
      if (old.controller.backgroundRuns != null) {
        old.controller.flushHiddenChats();
        // (Not `saveNow`: the screen is the new controller's by now.)
        unawaited(_saver.saveFollowed());
      }
      _unfollow?.call();
      _unfollow = null;
      // The chat left with its controller: what its run did so far is saved.
      if (old.controller.value.isRunning) unawaited(_saver.leave(old.controller.value));
      old.controller.removeListener(_onChange);
      widget.controller.addListener(_onChange);
      WidgetsBinding.instance.addPostFrameCallback((_) => _ownSession());
    }
    if (old.mcpApps != widget.mcpApps) {
      old.mcpApps?.removeListener(_bound);
      widget.mcpApps?.addListener(_bound);
    }
    if (old.files != widget.files) _makeWorkspace();
    // A host that reads what it kept after the chat is up.
    if (old.openFolders != widget.openFolders) _filesView.restore(widget.openFolders ?? const {});
    if (old.historyWidth != widget.historyWidth) _historyWidth = widget.historyWidth;
    if (old.filesWidth != widget.filesWidth) _filesWidth = widget.filesWidth;
    if ((old.pageContext == null) != (widget.pageContext == null)) {
      _ownContext?.dispose();
      _ownContext = null;
    }
    _saver.use(widget.history);
    // (Once the saver has its history.)
    if (old.controller != widget.controller || (old.history == null) != (widget.history == null)) {
      _follow();
    }
    // Compared by value: a new store over the same database is the same history.
    if (old.history != widget.history) {
      // Other chats: nothing typed for the ones before is kept among them.
      _drafts = ComposerDrafts();
      _listed = false;
      _started = false;
      _chatSearch = SearchMemory();
      _historyError = null;
      _watchHistory();
      _bind();
    } else {
      _binding?.onChange = (id, cause) => widget.onChatChange?.call(id, cause);
      if (old.chatId != widget.chatId) _binding?.request(widget.chatId);
    }
  }

  void _watchHistory() {
    unawaited(_watch?.cancel());
    final store = widget.history;
    if (store == null) return;
    _watch = store.watch().listen(
      (chats) {
        if (!mounted) return;
        _start(chats);
        setState(() {
          _chats = chats;
          _listed = true;
          _historyError = null;
        });
        _tellBinding();
      },
      onError: (Object e, StackTrace st) {
        _reportHistoryError(e, st, 'listing the saved chats');
        if (mounted) setState(() => _historyError = e);
      },
    );
  }

  /// Told after the frame: a folder opens while the panel is being built.
  void _foldersChanged() {
    if (_foldersTold || widget.onOpenFoldersChange == null) return;
    _foldersTold = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _foldersTold = false;
      if (mounted) widget.onOpenFoldersChange?.call(_filesView.openFolders);
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    // A chat drawn in this one's place may have them already.
    if (widget.actions?._chat == this) widget.actions?._chat = null;
    // The chat closed mid-run: what the run did so far is saved - and, with several, what each
    // chat answering unseen did: nothing follows them from here on.
    // (Nobody waits for the writes here, so nothing times them: not `saveNow`.)
    if (_several || widget.controller.value.isRunning) unawaited(_saver.leave());
    if (_several) {
      widget.controller.flushHiddenChats();
      unawaited(_saver.saveFollowed());
      for (final id in _saver.unsaved) {
        unawaited(_saver.retry(id));
      }
    }
    _unfollow?.call();
    _saver.stop();
    widget.controller.removeListener(_onChange);
    widget.mcpApps?.removeListener(_bound);
    unawaited(_watch?.cancel());
    _binding?.removeListener(_bound);
    _binding?.dispose();
    _workspace?.dispose();
    _filesView.dispose();
    _ownContext?.dispose();
    _sharing.dispose();
    _historyFocus.dispose();
    super.dispose();
  }

  // The conversation is saved as the view has it whenever its transcript changed ([ChatSaver]):
  // at once when nothing runs, while a run goes after each model call that finishes and each
  // message added. With the save when the app leaves the screen, an app killed mid-run reopens
  // with what it had (a reopened chat shows the messages finished: the reducer's `load`).
  void _onChange() {
    _tellBinding();
    // Something was said in the new chat: it is not the one to go back to any more.
    if (widget.controller.value case final v when v.sessionId == _blank && v.messages.isNotEmpty) {
      _blank = null;
    }
    final opening = _opening;
    if (opening != null) {
      // A saved chat opened: nothing new to save. (What is said of the chat left is not it.) One
      // still being answered is shown as the controller has it, which no history has yet.
      if (widget.controller.value.sessionId == opening) {
        _openingLive ? _saver.update() : _saver.read();
      }
      return;
    }
    _saver.update();
    _adoptPending();
  }

  Future<bool> _save() {
    widget.controller.flushHiddenChats();
    return _saver.saveNow();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Leaving the screen (the app switcher, the home screen, a call): the system may end the app
    // without another word - what the run did so far is saved now.
    if (state == AppLifecycleState.resumed) return;
    if (_several) {
      widget.controller.flushHiddenChats();
      unawaited(_saver.saveNow());
    } else {
      unawaited(_saver.leave());
    }
  }

  /// Another window saved this chat since this one read it, and the save put this view's own
  /// messages among that window's: show the chat as it is saved now - until this view does, every
  /// save of it is a merge again (the store keeps it so: `PortChatStore`), which is correct but
  /// can leave a partial answer in the chat twice. Only an idle chat whose messages are still the
  /// very list that was saved (so still the chat that was saved, and unchanged since) is replaced:
  /// a run in progress never is - the chat is read and shown when the run is over
  /// ([_adoptPending]).
  void _showMerged(ChatRecord saved, Object? sent) {
    if (!mounted) return;
    final v = widget.controller.value;
    if (v.isRunning || !identical(v.json['messages'], sent)) {
      if (v.sessionId == saved.id) _mergedPending = saved.id;
      return;
    }
    _open(saved);
  }

  /// The run is over: read the chat that a save merged another window's turns into during it, and
  /// show it, so this view and the store hold the same chat again. Queued behind the save of the
  /// view (the store serves one request at a time), and shown only if the view is still what that
  /// save held.
  void _adoptPending() {
    final id = _mergedPending;
    final store = widget.history;
    final v = widget.controller.value;
    if (id == null || v.isRunning || v.restoring) return;
    _mergedPending = null;
    if (store == null || v.sessionId != id) return;
    unawaited(_adopt(store, id));
  }

  Future<void> _adopt(ChatHistory store, String id) async {
    final shown = _opened;
    try {
      final record = await store.get(id);
      if (record == null || !mounted || _opened != shown) return;
      final v = widget.controller.value;
      if (v.isRunning || v.sessionId != id || !_saver.handed(v)) {
        return;
      }
      _open(record);
    } catch (e, st) {
      _reportHistoryError(e, st, 'reading the saved chat');
    }
  }

  void _reportHistoryError(Object error, StackTrace stack, String doing) {
    FlutterError.reportError(
      FlutterErrorDetails(
        exception: error,
        stack: stack,
        library: 'dudko_agent_flutter',
        context: ErrorDescription('while $doing'),
      ),
    );
  }

  /// A chat that could not be saved, as this app has it, unless it is the one shown.
  ChatRecord? _held(String id) => id == widget.controller.value.sessionId ? null : _saver.held(id);

  /// Show a saved chat.
  void _open(ChatRecord c) {
    // The chat that is left is written first.
    if (c.id != widget.controller.value.sessionId) {
      _rememberBlank();
      unawaited(_saver.leave());
    }
    if (_mergedPending == c.id) _mergedPending = null;
    _opened++;
    _opening = c.id;
    _openingLive = _answering(c.id);
    try {
      widget.controller.loadChat(c.id, messages: c.messages, totalUsage: c.totalUsage);
    } finally {
      _opening = null;
    }
  }

  // A new chat with nothing said is in no list: "New chat" is the way back to it.
  void _rememberBlank() {
    final v = widget.controller.value;
    if (!_several || v.isRunning || v.messages.isNotEmpty) return;
    if (!_chats.any((c) => c.id == v.sessionId)) _blank = v.sessionId;
  }

  /// A new, empty conversation.
  void _startNew() {
    _rememberBlank();
    // The chat that is left is written first.
    unawaited(_saver.leave());
    final c = widget.controller;
    if (c is RemoteAgentController) {
      c.reset();
    } else {
      // The one left empty before, with what was typed there; else a chat of its own.
      c.loadChat(_blank ?? newChatId(), messages: const []);
    }
  }

  void _select(ChatRecord c) {
    _reveal = null;
    final open = widget.controller.value.sessionId;
    if (c.id != open) _binding?.intend(ChatChangeCause.pick, c.id);
    if (c.id != open && _answering(c.id)) {
      // Still being answered: the controller shows it as it is. (One being read is not shown.)
      _asked++;
      _open(c);
    } else if (_saver.held(c.id) != null) {
      // Open already: what shows is what there is to save, and what is stored is older.
      if (c.id != open) unawaited(_openHeld(c));
    } else if (c.loaded && !_saver.writing(c.id)) {
      _open(c);
    } else {
      // (A listing's copy is older than a write under way.)
      unawaited(_openRead(c));
    }
    if (_narrow) setState(() => _historyChoice = false);
  }

  /// Open a chat that could not be saved: tried once more first, then shown as this app has it
  /// while it still is not saved, else as it is stored.
  Future<void> _openHeld(ChatRecord row) async {
    final store = widget.history;
    final from = widget.controller.value;
    final went = _several && from.isRunning;
    final mine = ++_asked;
    await _saver.tryAgain(row.id);
    if (!mounted || widget.history != store || mine != _asked) return;
    // The person went elsewhere meanwhile, or sent a message.
    final v = widget.controller.value;
    if (v.sessionId != from.sessionId || (v.isRunning && !went)) return;
    if (went && _saidSince(from, v)) return;
    final held = _saver.held(row.id);
    if (held != null) {
      _open(held);
    } else {
      await _openRead(row);
    }
  }

  /// A search result picked: its chat opened, the found message brought into view.
  void _openResult(ChatSearchHit hit) {
    final current = widget.controller.value.sessionId;
    if (hit.chatId != current) {
      _select(
        _rows.where((c) => c.id == hit.chatId).firstOrNull ??
            ChatRecord.header(
              id: hit.chatId,
              title: hit.title,
              createdAt: hit.updatedAt,
              updatedAt: hit.updatedAt,
            ),
      );
    } else if (_narrow) {
      _historyChoice = false;
    }
    final messageId = hit.messageId;
    final snippet = hit.snippet;
    setState(() {
      _revealChat = hit.chatId;
      _reveal = messageId == null
          ? null
          : MessageReveal(
              messageId: messageId,
              words: snippet == null
                  ? const []
                  : searchWords(
                      [for (final r in snippet.ranges) r.textInside(snippet.text)].join(' '),
                    ),
              opened: hit.chatId != current,
            );
    });
  }

  void _newChat() {
    _binding?.intend(ChatChangeCause.newChat);
    _startNew();
    if (_narrow) setState(() => _historyChoice = false);
  }

  /// Open the chat [id] that is being answered (a refusal's button).
  void _openChat(String id) => _select(
    _rows.where((c) => c.id == id).firstOrNull ??
        ChatRecord.header(id: id, title: '', createdAt: 0, updatedAt: 0),
  );

  Future<void> _delete(BuildContext context, ChatRecord rec) async {
    final c = widget.controller;
    final several = _several;
    final v = c.value;
    if (several && (_answering(rec.id) || (rec.id == v.sessionId && v.isRunning))) {
      // Said first: deleting it stops the answer.
      if (_asking || !await _sureToStop(context, rec) || !mounted) return;
    }
    _binding?.intend(ChatChangeCause.delete, rec.id);
    // (One being read is not shown after.)
    if (_reading == rec.id) _asked++;
    // Its run is stopped and over before the chat goes: nothing of it is written after. (A tool
    // that does not end by itself is not waited for.)
    if (several) await c.stopSession(rec.id).timeout(const Duration(seconds: 10), onTimeout: () {});
    await _saver.forget(rec.id);
    if (several) {
      _drafts.forget(rec.id);
      _places.remove(rec.id);
    }
    // The open chat deleted: a new one in its place (as the web chat does), unless the person
    // went to another one meanwhile.
    if (mounted && rec.id == widget.controller.value.sessionId) _startNew();
    if (several) {
      // The agent's memory of it goes too - after the chat is left: what a conversation by voice
      // had not written yet is written then, and goes with the rest.
      unawaited(
        c
            .forgetSession(rec.id)
            .catchError(
              (Object e, StackTrace st) => _reportHistoryError(e, st, 'forgetting a deleted chat'),
            ),
      );
    }
  }

  Future<bool> _sureToStop(BuildContext context, ChatRecord rec) async {
    final l = AgentLabels.of(context);
    _asking = true;
    try {
      if (widget.confirmDeleteAnswering case final ask?) return await ask(rec);
      return await showDeviceModelDialog(
            context,
            maxWidth: 360,
            builder: (_) => DeviceModelQuestion(
              key: const ValueKey('chat-delete-answering'),
              title: l.t('deleteChat'),
              text: l.t('deleteAnsweringChat'),
              confirm: l.t('delete'),
              confirmKey: const ValueKey('chat-delete-answering-yes'),
              danger: true,
            ),
          ) ??
          false;
    } catch (e, st) {
      _reportHistoryError(e, st, 'asking before a chat is deleted');
      return false;
    } finally {
      _asking = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = AgentChatTheme.resolve(
      platformBrightness: MediaQuery.maybePlatformBrightnessOf(context) ?? Brightness.light,
      preset: widget.preset,
      theme: widget.theme == 'auto' ? null : widget.theme,
      skin: widget.skin,
      extra: widget.tokens,
    );
    final labels =
        widget.labels ??
        AgentLabels.forLocale(
          widget.locale ?? Localizations.maybeLocaleOf(context)?.toLanguageTag() ?? 'en',
        );
    return AgentChatThemeScope(
      theme: theme,
      child: AgentLabelsScope(
        labels: labels,
        child: ListenableBuilder(
          listenable: Listenable.merge([widget.controller, widget.voice, widget.voiceTurns]),
          builder: (context, _) => McpAppApprovalScope(
            onApprove: (id, {required remember}) =>
                widget.controller.approve(id, remember: remember),
            onDeny: (id, reason) => widget.controller.deny(id, reason),
            allowRemember: widget.allowRemember ?? widget.controller is! RemoteAgentController,
            child: KeyedSubtree(
              key: _panelKey,
              child: _panel(context, theme, labels, widget.controller.value),
            ),
          ),
        ),
      ),
    );
  }

  Widget _panel(BuildContext context, AgentChatTheme t, AgentLabels l, AgentSnapshot s) {
    final c = widget.controller;
    final remote = c is RemoteAgentController;
    final history = widget.history != null && widget.showHistory;
    final files = _workspace != null && widget.showFilesPanel;
    return LayoutBuilder(
      builder: (context, box) {
        final narrow = box.maxWidth < widget.narrowWidth;
        // What has the keyboard stays in view when the window narrows under it.
        if (narrow && !_narrow && _historyFocus.hasFocus) {
          _historyChoice = true;
          _filesOnTop = false;
        }
        _narrow = narrow;
        // Beside a wide chat both panels may be open; over a narrow one, one shows at a time.
        final filesWanted = files && _filesOpen;
        final historyOpen =
            history && (_historyChoice ?? !narrow) && !(narrow && filesWanted && _filesOnTop);
        final filesOpen = filesWanted && !(narrow && historyOpen);
        _historyShown = historyOpen;
        _historyBuilt = history && _historyChoice != false && (historyOpen || _historyBuilt);
        final low = box.maxHeight <= lowChat;
        final talk = widget.voice?.parts(
          context,
          compact: narrow || low,
          composer: widget.showComposer,
        );
        // Voice turn by turn: the same, for the mode that stays in the chat.
        final turns = widget.voiceTurns?.parts(
          context,
          compact: narrow || low,
          chatId: s.sessionId,
          composer: widget.showComposer && !widget.textOnly && !remote,
        );
        final main = _main(
          context,
          t,
          l,
          s,
          remote,
          history,
          narrow,
          low,
          historyOpen,
          filesOpen,
          talk,
          turns,
          tiny: box.maxHeight < tinyChat,
        );
        // `.awr-chat--narrow > .awr-chat__sidebar`: min(88%, 360px).
        final over = math.min(box.maxWidth * 0.88, 360.0);
        Widget close(VoidCallback onClose) => ChatIconButton(
          key: const ValueKey('panel-close'),
          // `.awr-chat__closeside`: the web's × is the character, 26 px and light.
          icon: Text(
            '\u00d7',
            style: t.text(size: 26, weight: FontWeight.w300).copyWith(height: 1),
          ),
          size: minTarget,
          tooltip: l.t('close'),
          onPressed: onClose,
        );
        const shadow = [BoxShadow(color: Color(0x2e000000), offset: Offset(0, 8), blurRadius: 24)];
        Widget aside(Widget child, {required bool start}) {
          // The chat's layout gives the width (beside a wide chat the line comes on top of it).
          final pane = Container(
            decoration: BoxDecoration(
              color: t.isGlass ? t.composerBg : t.subtle,
              border: BorderDirectional(
                end: start ? BorderSide(color: t.border) : BorderSide.none,
                start: start ? BorderSide.none : BorderSide(color: t.border),
              ),
              boxShadow: narrow && !t.isGlass ? shadow : null,
            ),
            child: ChatPanelScope(bar: narrow, child: child),
          );
          if (!t.isGlass) return pane;
          // Glass (`.awr-chat__sidebar` / `.awr-chat__files`: `backdrop-filter`): the pane blurs
          // what is behind it - over a narrow chat, the transcript would read through it.
          return DecoratedBox(
            // One key per side: beside a wide chat both panels can be open at once.
            key: ValueKey(start ? 'chat-aside-glass' : 'chat-aside-glass-end'),
            decoration: BoxDecoration(boxShadow: narrow ? shadow : null),
            child: ClipRect(
              child: BackdropFilter(
                filter: ImageFilter.blur(sigmaX: t.glassBlur / 2, sigmaY: t.glassBlur / 2),
                child: pane,
              ),
            ),
          );
        }

        // Esc and the shade close the panel over a narrow chat.
        void closeOverlay() => setState(() {
          if (historyOpen) _historyChoice = false;
          _filesOpen = false;
        });
        // A panel that opens comes in from its side (beside the chat a little, over it too). The
        // same widgets beside the chat and over it, shown or hidden: what is in it stays.
        Widget slot(Widget pane, {required bool start, required bool shown}) {
          final over = narrow && shown;
          return Offstage(
            offstage: !shown,
            child: TickerMode(
              enabled: shown,
              child: ExcludeFocus(
                excluding: !shown,
                child: CallbackShortcuts(
                  bindings: {
                    if (over) const SingleActivator(LogicalKeyboardKey.escape): closeOverlay,
                  },
                  child: _Enter(
                    key: ValueKey(start ? 'chat-enter-history' : 'chat-enter-files'),
                    from: start ? -16 : 16,
                    animate: _drawn,
                    shown: shown,
                    child: _OverlayFocus(active: over, child: pane),
                  ),
                ),
              ),
            ),
          );
        }

        if (!_drawn) {
          WidgetsBinding.instance.addPostFrameCallback((_) => _drawn = true);
        }
        final sidebar = _historyBuilt
            ? aside(
                start: true,
                Semantics(
                  container: true,
                  label: l.t('history'),
                  child: SearchMemoryScope(
                    memory: _chatSearch,
                    child: ChatHistoryList(
                      chats: _rows,
                      activeId: s.sessionId,
                      onSelect: _select,
                      onNew: _newChat,
                      onDelete: (rec) => unawaited(_delete(context, rec)),
                      // Switching while a run goes would leave it writing into another chat - but
                      // for chats that answer on their own.
                      disabled: s.isRunning && !_several,
                      marks: _several ? s.chats : null,
                      showChatActivity: widget.showChatActivity,
                      headerEnd: narrow
                          ? close(() => setState(() => _historyChoice = false))
                          : null,
                      showChatSearch: widget.showChatSearch,
                      chatSearch: widget.chatSearch,
                      readChat: switch (widget.history) {
                        final ChatPeek store => store.peek,
                        final store => store?.get,
                      },
                      listError: _historyError,
                      onOpenResult: _openResult,
                    ),
                  ),
                ),
              )
            : null;
        final filesPanel = filesWanted
            ? aside(
                start: false,
                Semantics(
                  container: true,
                  label: l.t('files'),
                  child: SearchMemoryScope(
                    memory: _fileSearch,
                    child: FilesPanel(
                      files: _workspace!,
                      htmlScripts: widget.htmlScripts,
                      surfaceFactory: widget.sandboxedFrameFactory,
                      initialPath: _filesPath,
                      openRequest: _openRequest,
                      view: _filesView,
                      folders: widget.fileFolders,
                      showMenu: widget.showFilesMenu,
                      showNote: widget.showFilesNote,
                      showFileSearch: widget.showFileSearch,
                      fileSearch: widget.fileSearch,
                      headerEnd: narrow ? close(() => setState(() => _filesOpen = false)) : null,
                    ),
                  ),
                ),
              )
            : null;
        final overlay = narrow && (historyOpen || filesOpen);
        Widget panel = ChatPanels(
          main: ExcludeSemantics(excluding: overlay, child: main),
          history: sidebar == null
              ? null
              : slot(
                  Focus(
                    focusNode: _historyFocus,
                    canRequestFocus: false,
                    skipTraversal: true,
                    child: sidebar,
                  ),
                  start: true,
                  shown: historyOpen,
                ),
          files: filesPanel == null ? null : slot(filesPanel, start: false, shown: filesOpen),
          over: narrow ? over : null,
          scrim: overlay
              ? GestureDetector(
                  key: const ValueKey('panel-scrim'),
                  onTap: closeOverlay,
                  child: _Enter(
                    from: 0,
                    animate: _drawn,
                    child: ColoredBox(color: t.scrim),
                  ),
                )
              : null,
          defaultHistoryWidth: t.sidebarWidth,
          defaultFilesWidth: t.filesWidth,
          historyLimits: (min: t.sidebarMinWidth, max: t.sidebarMaxWidth),
          filesLimits: (min: t.filesMinWidth, max: t.filesMaxWidth),
          chatMin: t.chatMinWidth,
          historyWidth: _historyWidth,
          filesWidth: _filesWidth,
          resizableHistory: widget.resizableHistory,
          resizableFiles: widget.resizableFiles,
          onHistoryWidthChange: (w) {
            _historyWidth = w;
            widget.onHistoryWidthChange?.call(w);
          },
          onFilesWidthChange: (w) {
            _filesWidth = w;
            widget.onFilesWidthChange?.call(w);
          },
          coarse: widget.coarsePointer ?? ChatPointerScope.coarseOf(context),
        );
        panel = ChatPointerScope(
          coarse: widget.coarsePointer ?? ChatPointerScope.coarseOf(context),
          child: panel,
        );
        // Always a row, so that a column that comes beside the chat takes nothing from what the
        // chat keeps (the typed words, the transcript's place).
        panel = Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(child: panel),
            if (talk?.side case final side?)
              SizedBox(width: math.min(300, box.maxWidth * 0.32), child: side),
          ],
        );
        final style = t.text();
        return ChatMotionScope(
          motion: widget.motion,
          child: Material(
            type: MaterialType.transparency,
            child: DefaultTextStyle(
              style: style,
              child: IconTheme(
                data: IconThemeData(color: t.icon),
                // One kind of widget on every skin: a skin changed under the chat (the host's, or
                // the assistant's "App settings") keeps what is in it - the typed words, the
                // transcript's place, what is open.
                child: CustomPaint(
                  painter: t.isGlass
                      ? _GlassBackdrop(t.bg, t.glassTint1, t.glassTint2)
                      : _GlassBackdrop(t.bg, null, null),
                  child: Stack(
                    fit: StackFit.passthrough,
                    children: [
                      panel,
                      if (talk?.extra case final extra?)
                        Positioned.fill(
                          child: AgentChatVoiceCover(covered: overlay, child: extra),
                        ),
                      if (turns?.extra case final extra?) Positioned.fill(child: extra),
                    ],
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _main(
    BuildContext context,
    AgentChatTheme t,
    AgentLabels l,
    AgentSnapshot s,
    bool remote,
    bool history,
    bool narrow,
    bool low,
    bool historyOpen,
    bool filesOpen,
    AgentChatVoiceParts? talk,
    AgentChatTurnsParts? turns, {
    required bool tiny,
  }) {
    final c = widget.controller;
    final talking = talk?.active ?? false;
    final taking = turns?.active ?? false;
    // One microphone, one mode: while turn by turn is on, no way into a conversation.
    final entry = taking ? null : talk?.entry;
    final heads = [if (!taking || talking) ?talk?.header, ?turns?.header];
    final Widget? head = heads.length > 1
        ? Row(mainAxisSize: MainAxisSize.min, spacing: 8, children: heads)
        : heads.firstOrNull;
    final several = _several;
    // A card folding away is its chat's: it does not follow into another one.
    if (several && _consentChat != s.sessionId) {
      _consentChat = s.sessionId;
      _leaving = null;
    }
    // Not the request a conversation by voice asks about on its own card.
    final asked = talk?.approvalId == null
        ? s.pendingApprovals
        : [
            for (final a in s.pendingApprovals)
              if (a.id != talk!.approvalId) a,
          ];
    final approvals = widget.showApprovals && asked.isNotEmpty
        ? (() {
            final fallback = ToolApprovalPrompt(
              approvals: asked,
              allowRemember: widget.allowRemember ?? !remote,
              showSiteNote: widget.showSiteNote,
              onApprove: (id, {required remember}) => c.approve(id, remember: remember),
              onDeny: (id, reason) => c.deny(id, reason),
            );
            final card = widget.approvalBuilder?.call(context, asked, fallback) ?? fallback;
            // The voice mode is used from a step away: what is pressed in it is 44 px.
            return taking ? ChatPointerScope(coarse: true, child: card) : card;
          })()
        : null;
    final questions = widget.showQuestions && s.pendingQuestions.isNotEmpty
        ? (() {
            final fallback = QuestionPrompt(
              questions: s.pendingQuestions,
              onAnswer: (id, a) => c.answerQuestion(id, a),
            );
            return widget.questionBuilder?.call(context, s.pendingQuestions, fallback) ?? fallback;
          })()
        : null;
    // The thinking chip: the host's own wins; else, when asked for, the agent's own level.
    final thinkingChip =
        widget.thinking ??
        (widget.showThinking ? thinkingChipOf(c, AgentLabels.of(context)) : null);
    final mcp = widget.mcp;
    final elicitations = widget.showElicitation && mcp != null
        ? ListenableBuilder(
            listenable: mcp,
            builder: (context, _) {
              // A question of a chat that is not shown waits there.
              final mine = [
                for (final e in mcp.pendingElicitations)
                  if (c.asksShownChat(e.id)) e,
              ];
              final fallback = ElicitationPrompt(
                elicitations: mine,
                outcomes: s.elicitations,
                onAnswer: mcp.answerElicitation,
                onOpenLink: widget.onOpenElicitationLink,
              );
              return widget.elicitationBuilder?.call(context, mine, fallback) ?? fallback;
            },
          )
        : null;
    final apps = widget.showApps ? widget.mcpApps : null;
    apps?.approvals = [for (final a in s.pendingApprovals) a.json];
    final appRequests = apps != null && apps.requests.isNotEmpty
        ? AppRequestPrompt(requests: apps.requests, onAnswer: apps.answer)
        : null;
    final consent = _approvalsSlot(
      context,
      approvals,
      folds: asked.any((a) => a.change != null || a.site != null),
    );
    var waiting =
        (consent != null || questions != null || elicitations != null || appRequests != null)
        ? [?consent, ?questions, ?elicitations, ?appRequests]
        : const <Widget>[];
    // With several chats at once, the cards say which chat asks.
    if (several && widget.showCardChat && waiting.isNotEmpty) {
      final title = _titleOf(s.sessionId);
      waiting = [
        _CardsOfChat(
          name: title.isNotEmpty
              ? title
              : chatTitle(objs(s.json, 'messages'), fallback: l.t('newChat')),
          listenable: elicitations == null ? null : mcp,
          asked: () =>
              consent != null ||
              questions != null ||
              appRequests != null ||
              (elicitations != null && mcp!.pendingElicitations.any((e) => c.asksShownChat(e.id))),
          cards: waiting,
        ),
      ];
    }
    final answering = !several
        ? const <AnsweringChat>[]
        : [
            for (final MapEntry(key: id, value: mark) in s.chats.entries)
              if (mark == ChatActivity.working || mark == ChatActivity.waiting)
                AnsweringChat(id: id, title: _titleOf(id)),
          ];
    final textOnly = widget.textOnly || remote;
    final composerFallback = AgentComposer(
      // Its state goes with it wherever a host's [AgentChat.composerBuilder] puts it: what is
      // typed, and that a press must not open the microphone yet.
      key: _composerKey,
      running: s.isRunning,
      status: s.status,
      ready: s.isReady,
      queued: s.queued,
      undelivered: s.undelivered,
      onSend: (text, attachments) => _sendMessage(text, attachments, textOnly: textOnly),
      // What voice turn by turn heard goes the same way, marked as spoken.
      voiceTurns: talking ? null : turns?.composer,
      onSendSpoken: talking || turns?.composer == null
          ? null
          : (text, attachments) =>
                _sendMessage(text, attachments, textOnly: textOnly, byVoice: true),
      commands: [
        ...agentCommands(
          c,
          AgentLabels.of(context),
          thinking: thinkingChip,
          builtins: widget.builtinCommands,
          skills: widget.skillCommands,
          // Saved chats: "/new" is the list's "New chat", whether the list is shown or not.
          onNewChat: widget.history == null ? null : _newChat,
          newChatDisabled: several ? false : null,
          onVoice: switch (entry) {
            final entry? when !entry.disabled => entry.onStart,
            _ => null,
          },
        ),
        ...widget.commands,
      ],
      showCommands: widget.showCommands,
      voiceEntry: entry,
      model: widget.model,
      thinking: thinkingChip,
      longText: widget.longText,
      attachmentOptions: textOnly ? null : widget.attachmentOptions,
      dropAndPaste: widget.dropAndPaste,
      dropZone: _panelKey,
      capabilities: c.capabilities,
      convertFile: widget.convertFile,
      convert: widget.convert,
      onSteer: (text) => c.send(text, context: _contextToSteer(_sharing.value)),
      onStop: c.stop,
      onSendUndelivered: c.sendUndelivered,
      onDiscardUndelivered: c.discardUndelivered,
      attachments: widget.attachments,
      onAttach: widget.onAttach,
      onRemoveAttachment: widget.onRemoveAttachment,
      textOnly: textOnly,
      // While a conversation by voice listens, the message box has no microphones of its own.
      showMic: widget.showMic && !(talk?.active ?? false),
      speech: widget.speech,
      voiceMessage: talk?.active ?? false ? null : widget.voiceMessage,
      toolbar: widget.composerToolbar,
      showAgents: widget.showAgents,
      approvalMode: widget.showApprovalMode && !remote ? s.approvalMode : null,
      onApprovalMode: c.setApprovalMode,
      subagents: s.subagents,
      onStopSubagent: (id) => c.stopSubagent(id),
      graph: s.graph ?? _runMessage(s)?.graph,
      onOpenGraph: () => _openGraph(context, s.runMessageId, null),
      draft: apps?.draft,
      pageContext: widget.showPageContext
          ? ComposerPageContext(preview: _contexts.preview, sharing: _sharing)
          : null,
      showPageContext: widget.showPageContext,
      chat: several ? s.sessionId : null,
      // Without a history no other chat can be opened: the box keeps what is in it across them.
      drafts: several && widget.history != null ? _drafts : null,
      runStartedAt: several ? _runStartedAt(s) : null,
      lastRunMs: several ? _lastRunMs(s) : null,
      refusalOf: !several
          ? null
          : (command) => command == null || command.startsRun
                ? c.runRefusal()
                : command.name == 'compact'
                ? c.runRefusal(RefusedWork.compact)
                : null,
      answering: answering,
      onOpenChat: several && widget.history != null ? _openChat : null,
      onStopAll: several ? c.stopAll : null,
      showStopAll: widget.showStopAll,
      showRunRefusal: widget.showRunRefusal,
    );
    final composer = widget.showComposer
        ? (widget.composerBuilder?.call(context, s, composerFallback) ?? composerFallback)
        : null;
    final binding = _binding;
    final notHere = widget.showChatNotHere && binding != null && binding.notHere
        ? Padding(
            padding: EdgeInsets.fromLTRB(t.gap(12), t.gap(8), t.gap(12), 0),
            child: Semantics(
              liveRegion: true,
              child: ChatCard(
                accent: t.warn,
                padding: EdgeInsets.only(left: t.gap(12)),
                child: Row(
                  children: [
                    Expanded(child: Text(l.t('chatNotHere'), style: t.text())),
                    ChatIconButton(
                      icon: Icons.close,
                      tooltip: l.t('dismiss'),
                      onPressed: binding.dismiss,
                    ),
                  ],
                ),
              ),
            ),
          )
        : null;
    Widget transcriptOf(double inset) => s.restoring || (binding?.opening ?? false)
        ? Semantics(liveRegion: true, label: l.t('restoring'), child: const RestoringPlaceholder())
        : MessageList(
            // With chats that answer meanwhile, a transcript each: a reading aloud stops on
            // leaving, an app's frame goes with its chat, and each keeps its place.
            key: several ? ValueKey('messages-${s.sessionId}') : null,
            place: several ? _places[s.sessionId] : null,
            onPlace: several ? (at) => _places[s.sessionId] = at : null,
            inset: inset,
            state: s,
            reveal: _revealChat == s.sessionId ? _reveal : null,
            narrow: narrow,
            trailing: waiting,
            onStopSubagent: widget.stoppableSubagents ? (id) => c.stopSubagent(id) : null,
            options: widget.transcript,
            messageBuilder: widget.messageBuilder,
            contentBuilder: widget.contentBuilder,
            readAloud: widget.readAloud,
            turns: turns?.reading,
            onHeard: c.markHeard,
            toolCallBuilder: widget.toolCallBuilder,
            blockedText: widget.blockedText,
            emptyState: widget.emptyState,
            onOpenLink: widget.onOpenLink,
            onOpenFile:
                widget.onOpenFile ??
                (_workspace == null || !widget.showFilesPanel
                    ? null
                    : (path) => _openFile(context, path)),
            onOpenGraph: (id, focus) => _openGraph(context, id, focus),
            mediaBuilder: (context, media, m) {
              final fallback = GeneratedMedia(
                key: ValueKey('media-${m.id}-${media.path}'),
                media: media,
                files: _workspace,
                audioBuilder: widget.audioBuilder,
                onOpenFile:
                    widget.onOpenFile ??
                    (_workspace == null || !widget.showFilesPanel
                        ? null
                        : (path) => _openFile(context, path)),
              );
              return widget.mediaBuilder?.call(context, media, m, fallback) ?? fallback;
            },
            filesBuilder: _workspace == null || !widget.showFileChips
                ? null
                : (context, m) {
                    final written = [
                      for (final f in m.writtenFiles)
                        if (f['path'] is String) f['path']! as String,
                    ];
                    if (m.pending && written.isEmpty) return null;
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (written.isNotEmpty)
                          FileChips(
                            files: _workspace!,
                            paths: written,
                            mediaTypes: {
                              for (final f in m.writtenFiles)
                                if (f['path'] is String && f['mediaType'] is String)
                                  f['path']! as String: f['mediaType']! as String,
                            },
                            htmlScripts: widget.htmlScripts,
                            surfaceFactory: widget.sandboxedFrameFactory,
                          ),
                        if (!m.pending)
                          NamedFileChips(
                            files: _workspace!,
                            text: m.content,
                            // What has a chip of its own here: the written files, and the
                            // generated media while they are shown.
                            exclude: [
                              ...written,
                              if (widget.transcript.showMedia) ...m.media.map((x) => x.path),
                            ],
                            htmlScripts: widget.htmlScripts,
                            surfaceFactory: widget.sandboxedFrameFactory,
                          ),
                      ],
                    );
                  },
            toolCardBuilder: _toolCards(),
            appBuilder: apps == null
                ? null
                : (context, app, m) => McpAppFrame(
                    key: ValueKey('mcp-app-${app['id']}'),
                    app: McpAppRef.fromJson(app),
                    host: apps,
                  ),
          );
    Widget pane(Widget child) => t.isGlass
        ? ClipRect(
            child: BackdropFilter(
              filter: ImageFilter.blur(sigmaX: t.glassBlur / 2, sigmaY: t.glassBlur / 2),
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: t.composerBg,
                  border: Border(top: BorderSide(color: t.glassEdge)),
                ),
                child: child,
              ),
            ),
          )
        : child;
    // `.awr-chat__footer`: 8 12 12, and 6 8 8 on a phone (`max-width: 480px`).
    final phone = MediaQuery.sizeOf(context).width <= 480;
    final footer = phone
        ? const EdgeInsets.fromLTRB(8, 6, 8, 8)
        : EdgeInsets.fromLTRB(t.gap(12), t.gap(8), t.gap(12), t.gap(12));
    // A host's readable column ([columnMaxWidth], the app's `.app .awr-chat__body` /
    // `.awr-chat__footer`): on a wide chat the transcript and the composer keep to it, centred.
    double insetFor(double width, double base) {
      final column = widget.columnMaxWidth;
      if (column == null) return 0;
      return math.max(0, (width - column) / 2 - base);
    }

    final bodyBase = phone ? t.gap(10) : t.gap(16);
    final dockAlone = talk?.dock != null && talk!.dockAlone;
    final dock = switch ((talk?.dock, turns?.dock)) {
      (final a?, final b?) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: t.gap(8),
        children: [a, b],
      ),
      (final a, final b) => a ?? b,
    };
    Widget footerOf(double width, double most) {
      // A low chat keeps less around the box.
      final around = low ? const EdgeInsets.fromLTRB(8, 4, 8, 4) : footer;
      return ConstrainedBox(
        constraints: BoxConstraints(maxHeight: most),
        child: ChatRoom(
          low: low,
          tiny: tiny,
          composer: math.max(0, most - around.vertical),
          // The footer is no pane of its own on glass: only the header and the message box are
          // (`:is(.awr-chat__header, .awr-composer2)`).
          child: Padding(
            padding: around + EdgeInsets.symmetric(horizontal: insetFor(width, around.left)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                if (widget.showContext != null)
                  Padding(
                    padding: EdgeInsets.only(bottom: composer == null ? 0 : t.gap(8)),
                    child: ContextMeter(
                      usage: s.usage,
                      usedTokens: s.usage.inputTokens,
                      budgetTokens: widget.showContext! > 0 ? widget.showContext! : null,
                      budget: s.budget,
                      compactions: s.compactions,
                      compacting: several
                          ? _compactingIn.contains(s.sessionId)
                          : _compactingIn.isNotEmpty,
                      onCompact: s.isRunning || remote || c.runRefusal(RefusedWork.compact) != null
                          ? null
                          : () {
                              final chat = s.sessionId;
                              setState(() => _compactingIn.add(chat));
                              unawaited(
                                widget.controller.compact().whenComplete(() {
                                  if (mounted) setState(() => _compactingIn.remove(chat));
                                }),
                              );
                            },
                    ),
                  ),
                if (composer != null || dock != null)
                  Flexible(
                    child: GivingColumn(
                      gives: 1,
                      gap: t.gap(8),
                      // What a conversation by voice adds leaves the message box its rows.
                      least: dock == null || dockAlone || composer == null
                          ? 0
                          : math.min(132, most / 2),
                      children: [
                        dock ?? const SizedBox.shrink(),
                        if (composer != null)
                          _Kept(
                            hidden: dockAlone,
                            child: LayoutBuilder(
                              builder: (context, box) => ChatRoom(
                                low: low,
                                tiny: tiny,
                                composer: dock == null
                                    ? math.max(0, most - around.vertical)
                                    : box.maxHeight,
                                child: composer,
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ),
      );
    }

    return LayoutBuilder(
      builder: (context, box) {
        // On a phone held upright the header stays as it is when the keyboard opens.
        final lowHeader = low && box.maxWidth >= 500;
        // A wide chat whose side panels leave this column thin (a tablet): the header has no room
        // for a conversation's indicator, or its offer, among its buttons.
        final margin = lowHeader ? null : widget.headerStyle?.margin;
        final below =
            head != null &&
            !narrow &&
            box.maxWidth - (margin?.horizontal ?? 0) < _voiceRoom(context, on: talking || taking);
        final header = widget.showHeader
            ? _header(
                context,
                t,
                l,
                s,
                remote,
                history,
                narrow,
                historyOpen,
                filesOpen,
                talk,
                head: head,
                low: lowHeader,
                voiceBelow: below,
                clocked: turns?.clocked ?? false,
              )
            : null;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // A host that draws the header's own box ([ChatHeaderStyle.decoration], the app's pill)
            // gets the glass on that box (`_header`), not a full-width pane behind it.
            if (header != null) widget.headerStyle?.decoration != null ? header : pane(header),
            ?notHere,
            // A header of the host's own or none, or one with no room: the conversation's indicator
            // has a row.
            if (header == null || below)
              if (head case final own?)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 12),
                  child: Align(alignment: AlignmentDirectional.centerEnd, child: own),
                ),
            Expanded(
              child: Stack(
                fit: StackFit.expand,
                children: [
                  // Under the conversation's screen the transcript and the message box stay as
                  // they are: their place, the typed words, what is attached.
                  _Kept(
                    hidden: talk?.screen != null,
                    child: LayoutBuilder(
                      builder: (context, rest) => Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Expanded(child: transcriptOf(insetFor(rest.maxWidth, bodyBase))),
                          if (composer != null || widget.showContext != null || dock != null)
                            // The transcript keeps a strip for a line or two of the last message;
                            // the footer has the rest, at least what the box itself needs.
                            footerOf(
                              rest.maxWidth,
                              math.max(
                                rest.maxHeight - 64,
                                math.min(rest.maxHeight, dock == null || dockAlone ? 128 : 240),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                  ?talk?.screen,
                ],
              ),
            ),
          ],
        );
      },
    );
  }

  /// The message box's send: the gate, the attachments into the workspace, the page context,
  /// then the run. [byVoice]: the words were heard by voice turn by turn.
  Future<String?> _sendMessage(
    String text,
    List<ComposerAttachment> attachments, {
    required bool textOnly,
    bool byVoice = false,
  }) async {
    final c = widget.controller;
    final several = _several;
    // Whether this message shares the page context: the chip's switch as it is NOW.
    final share = _sharing.value;
    final chat = c.value.sessionId;
    // The host's gate first: refused, the box keeps the message (no notice: the host said why).
    final gate = widget.beforeSend;
    if (gate != null && !await gate(text)) return '';
    // The attachments go into the workspace first (all or nothing), named to the model there.
    final vfs = widget.files;
    if (vfs != null && widget.keepAttachments && attachments.isNotEmpty && !textOnly) {
      final saved = await saveAttachments(vfs, attachments);
      if (saved.failed.isNotEmpty) {
        if (!mounted) return '';
        return AgentLabels.of(
          context,
        ).t('attachmentSaveFailed', {'names': saved.failed.join(', ')});
      }
    }
    final message = composerMessage(text, attachments, longText: widget.longText);
    final toSend = _contextToSend(share);
    final pageCtx = toSend is Future ? await toSend : toSend;
    if (!mounted) return null;
    // Another chat is on screen by now: the message stays in its own box, not sent here.
    if (several && c.value.sessionId != chat) return '';
    // A limit reached meanwhile: the box keeps the message and says why.
    if (several && c.runRefusal() != null) return '';
    unawaited(
      c.run(
        message.goal,
        label: attachments.isEmpty ? null : text,
        attachments: attachments.isEmpty ? null : [for (final a in attachments) a.toJson()],
        files: message.files.isEmpty ? null : message.files,
        context: pageCtx,
        byVoice: byVoice,
      ),
    );
    return null;
  }

  ChatMessageView? _runMessage(AgentSnapshot s) =>
      s.messages.where((m) => m.id == s.runMessageId).firstOrNull;

  /// The graph of an answer (or of the run going on) in a sheet over the chat, following the run.
  void _openGraph(BuildContext context, String? messageId, GraphFocus? focus) {
    final c = widget.controller;
    GraphView? graphOf() {
      final s = c.value;
      final m = s.messages.where((x) => x.id == messageId).firstOrNull;
      return m?.graph ?? (messageId == null || messageId == s.runMessageId ? s.graph : null);
    }

    if (graphOf() == null) return;
    unawaited(
      showGraphSheet(
        context,
        // The sheet covers the chat, not the whole screen: an app that frames the chat (its own
        // bars, a side panel) keeps them.
        within: this.context,
        graphOf: graphOf,
        listenable: c,
        focus: focus,
        onOpenLink: widget.onOpenLink,
      ),
    );
  }

  Widget _header(
    BuildContext context,
    AgentChatTheme t,
    AgentLabels l,
    AgentSnapshot s,
    bool remote,
    bool history,
    bool narrow,
    bool historyOpen,
    bool filesOpen,
    AgentChatVoiceParts? talk, {
    required Widget? head,
    required bool low,
    required bool voiceBelow,
    // Voice turn by turn shows its clock in the header.
    required bool clocked,
  }) {
    final status = s.isRunning ? 'running' : s.status;
    final talking = talk?.active ?? false;
    // A voice mode's clock says what the status would.
    final indicated = talking || clocked;
    final usage = widget.showTotalUsage && !(indicated && (narrow || low));
    // The chats that are not shown and wait for the person, for the list's button and what a
    // screen reader is told.
    final activity = history && _several && widget.showChatActivity;
    final elsewhere = [
      if (activity)
        for (final MapEntry(key: id, value: mark) in s.chats.entries)
          if (mark == ChatActivity.waiting) _titleOf(id),
    ];
    // (With the list open its rows say it.)
    final waitsBehind = elsewhere.isNotEmpty && !historyOpen;
    Widget toggle() {
      final button = ChatIconButton(
        key: const ValueKey('history-toggle'),
        icon: AwrIcons.history,
        on: historyOpen,
        radius: widget.headerStyle?.buttonRadius,
        toggled: historyOpen,
        tooltip: waitsBehind ? '${l.t('showHistory')}, ${l.t('appWaiting')}' : l.t('showHistory'),
        onPressed: () => setState(() {
          _historyChoice = !historyOpen;
          if (historyOpen) return;
          _filesOnTop = false;
          if (narrow) _filesOpen = false;
        }),
      );
      if (!activity) return button;
      return Stack(
        clipBehavior: Clip.none,
        children: [
          button,
          PositionedDirectional(
            top: -3,
            end: -3,
            child: IgnorePointer(child: _WaitsBehindMark(waitsBehind)),
          ),
          if (elsewhere.isNotEmpty)
            Positioned.fill(
              child: IgnorePointer(
                child: Semantics(
                  key: const ValueKey('waiting-elsewhere'),
                  container: true,
                  liveRegion: true,
                  label: [
                    for (final title in elsewhere)
                      title.isEmpty ? l.t('appWaiting') : '$title: ${l.t('appWaiting')}',
                  ].join('. '),
                  child: const SizedBox.expand(),
                ),
              ),
            ),
        ],
      );
    }

    // `.awr-chat__header`: 8 px between its parts, 8 12 around them, at least 44 px, a line under.
    final parts = <Widget>[
      if (history) toggle(),
      // A host's brand: cut (its own ellipsis) when a phone has no room for every part.
      if (widget.headerStart case final start?) HeaderPart(fit: HeaderFit.shrink, child: start),
      // `.awr-chat__header .awr-chat__title`: `flex: 1 1 auto; min-width: 0`, cut first.
      HeaderPart(
        fit: HeaderFit.fill,
        child: widget.title == null
            ? const SizedBox.shrink()
            : Semantics(
                header: true,
                child: Text(
                  widget.title!,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: t.text(weight: FontWeight.w600),
                ),
              ),
      ),
      // A narrow header keeps the dot and drops the word.
      // While a conversation by voice is on, its indicator says what the status would.
      if (widget.showStatus && !indicated) StatusDot(status: status, showText: false),
      // ... and so does a chat between two panels, once the usage has given way.
      if (widget.showStatus && !narrow && !indicated)
        HeaderPart(
          fit: HeaderFit.drop,
          joined: true,
          child: Padding(
            padding: const EdgeInsetsDirectional.only(start: 6),
            child: ExcludeSemantics(
              child: Text(l.t('status.$status'), maxLines: 1, softWrap: false, style: t.text()),
            ),
          ),
        ),
      // The web's badge is in the row before the first run too, empty: it keeps its 8 px gap.
      if (usage && s.totalUsage.isEmpty) const SizedBox.shrink(),
      // The conversation's total gives way first where the row has no room for it, each part of
      // it whole and the last one first (each answer still shows its own usage under it).
      if (usage && !s.totalUsage.isEmpty) ...[
        HeaderPart(
          fit: HeaderFit.drop,
          child: UsageBadge(usage: s.totalUsage, compact: true, title: l.t('totalUsage')),
        ),
        if (!narrow)
          for (var i = 0; i < usageParts(s.totalUsage, l).length; i++)
            HeaderPart(
              fit: HeaderFit.drop,
              joined: true,
              child: UsagePart(usage: s.totalUsage, index: i, title: l.t('totalUsage')),
            ),
      ],
      if (!voiceBelow) ?head,
      if (_workspace != null && widget.showFiles)
        ChatIconButton(
          key: const ValueKey('files-open'),
          icon: AwrIcons.file,
          on: filesOpen,
          radius: widget.headerStyle?.buttonRadius,
          toggled: filesOpen,
          tooltip: l.t('showFiles'),
          onPressed: () => setState(() {
            _filesOpen = !filesOpen;
            _filesPath = null;
            if (!_filesOpen) return;
            _filesOnTop = true;
            if (narrow && historyOpen) _historyChoice = false;
          }),
        ),
      ?widget.headerEnd,
    ];
    final style = widget.headerStyle;
    var own = style?.decoration;
    // A low chat has a slim bar: the host's colours, without its margin, height or pill.
    if (low && own is BoxDecoration) {
      own = BoxDecoration(
        color: own.color,
        gradient: own.gradient,
        border: Border(bottom: BorderSide(color: t.border)),
      );
    }
    final around = style?.padding?.resolve(Directionality.of(context));
    final margin = low && style?.margin != null ? EdgeInsets.zero : style?.margin;
    // On glass, a box of the host's own is the pane: blurred inside its own shape, the margin
    // left clear (the web's `.app .awr-chat__header` pill: `backdrop-filter` on the pill alone).
    final glassBox = t.isGlass && own != null;
    final box = Container(
      key: const ValueKey('chat-header'),
      margin: glassBox ? null : margin,
      padding: low
          ? EdgeInsets.fromLTRB(around?.left ?? t.gap(12), 2, around?.right ?? t.gap(12), 2)
          : style?.padding ?? EdgeInsets.symmetric(horizontal: t.gap(12), vertical: t.gap(8)),
      decoration:
          own ??
          BoxDecoration(
            border: Border(bottom: BorderSide(color: t.border)),
          ),
      // The web's `min-height: 44px` is the content's (content-box): 60 px and the line.
      constraints: low
          ? const BoxConstraints(minHeight: minTarget + 1)
          : style?.height != null
          ? BoxConstraints.tightFor(height: style!.height)
          : BoxConstraints(minHeight: 44 + 2 * t.gap(8) + 1),
      child: HeaderRow(gap: style?.gap ?? t.gap(8), children: parts),
    );
    final radius = own is BoxDecoration ? own.borderRadius : null;
    final fallback = glassBox
        ? Padding(
            padding: margin ?? EdgeInsets.zero,
            child: ClipRRect(
              borderRadius: radius ?? BorderRadius.zero,
              child: BackdropFilter(
                filter: ImageFilter.blur(sigmaX: t.glassBlur / 2, sigmaY: t.glassBlur / 2),
                child: box,
              ),
            ),
          )
        : box;
    return widget.headerBuilder?.call(context, s, fallback) ?? fallback;
  }
}

/// Saved messages as `Json` (for a host that keeps its own history).
List<Json> messagesJsonOf(AgentSnapshot s) => [for (final m in s.messages) m.json];

/// The chat's backdrop: the canvas colour, and on the glass skin (`--awr-glass-backdrop`) two
/// elliptical tints over it - `radial-gradient(120% 90% at 0% 0%, tint-1, transparent 60%)` and
/// `radial-gradient(110% 80% at 100% 100%, tint-2, transparent 58%)`.
class _GlassBackdrop extends CustomPainter {
  const _GlassBackdrop(this.canvasColor, this.tint1, this.tint2);
  final Color canvasColor;
  final Color? tint1;
  final Color? tint2;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    canvas.drawRect(rect, Paint()..color = canvasColor);
    void tint(Color color, Offset at, double rx, double ry, double end) {
      if (rx <= 0 || ry <= 0) return;
      final matrix = Matrix4.identity()
        ..translateByDouble(at.dx, at.dy, 0, 1)
        ..scaleByDouble(rx, ry, 1, 1);
      canvas.drawRect(
        rect,
        Paint()
          ..shader = ui.Gradient.radial(
            Offset.zero,
            1,
            [color, color.withValues(alpha: 0)],
            [0, end],
            TileMode.clamp,
            matrix.storage,
          ),
      );
    }

    if (tint1 case final color?) {
      tint(color, Offset.zero, size.width * 1.2, size.height * 0.9, 0.6);
    }
    if (tint2 case final color?) {
      tint(color, size.bottomRight(Offset.zero), size.width * 1.1, size.height * 0.8, 0.58);
    }
  }

  @override
  bool shouldRepaint(_GlassBackdrop old) =>
      canvasColor != old.canvasColor || tint1 != old.tint1 || tint2 != old.tint2;
}

/// The header's box drawn by a host ([AgentChat.headerStyle]): what the web host does with CSS
/// on `.awr-chat__header` - its margin, padding, decoration (a pill, a bar), a fixed height and
/// the gap between its parts. A part left null is the chat's own.
@immutable
class ChatHeaderStyle {
  const ChatHeaderStyle({
    this.margin,
    this.padding,
    this.decoration,
    this.height,
    this.gap,
    this.buttonRadius,
  });
  final EdgeInsetsGeometry? margin;
  final EdgeInsetsGeometry? padding;
  final Decoration? decoration;
  final double? height;
  final double? gap;

  /// The corner of the header's own buttons (chats, files): a header drawn as a pill gives them
  /// round ones. Default: the control's.
  final double? buttonRadius;
}

/// [child], or - [hidden] - the same child laid out and kept, but not seen, touched, focused or
/// read out, and with nothing in it moving.
class _Kept extends StatelessWidget {
  const _Kept({required this.hidden, required this.child});
  final bool hidden;
  final Widget child;

  @override
  Widget build(BuildContext context) => Offstage(
    offstage: hidden,
    child: TickerMode(
      enabled: !hidden,
      child: ExcludeFocus(excluding: hidden, child: child),
    ),
  );
}

/// The web's entrance of a panel: a fade, and [from] px (from the start side when negative,
/// mirrored right to left) on the way in. With less motion asked for, the fade alone.
class _Enter extends StatefulWidget {
  const _Enter({
    super.key,
    required this.from,
    required this.animate,
    this.shown = true,
    required this.child,
  });
  final double from;
  final bool animate;
  final bool shown;
  final Widget child;

  @override
  State<_Enter> createState() => _EnterState();
}

class _EnterState extends State<_Enter> with SingleTickerProviderStateMixin {
  late final AnimationController _in = AnimationController(vsync: this, value: 1);
  var _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    _comeIn();
  }

  @override
  void didUpdateWidget(_Enter old) {
    super.didUpdateWidget(old);
    // Shown again after it was hidden: it comes in as one just opened.
    if (widget.shown && !old.shown) _comeIn();
  }

  void _comeIn() {
    final motion = ChatMotion.of(context);
    final duration = motion.move > Duration.zero ? motion.move : motion.fade;
    if (!widget.animate || duration == Duration.zero) return;
    _in
      ..duration = duration
      ..forward(from: 0);
  }

  @override
  void dispose() {
    _in.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final motion = ChatMotion.of(context);
    final sign = Directionality.of(context) == TextDirection.rtl ? -1.0 : 1.0;
    final from = motion.move > Duration.zero ? widget.from * sign : 0.0;
    return AnimatedBuilder(
      animation: _in,
      child: widget.child,
      builder: (context, child) {
        final t = motion.curve.transform(_in.value);
        return Transform.translate(
          offset: Offset(from * (1 - t), 0),
          child: Opacity(opacity: t.clamp(0.0, 1.0), child: child),
        );
      },
    );
  }
}

/// A panel over the chat (a narrow screen) takes the focus as it opens, so Esc closes it: the
/// button that opened it holds the focus, and `autofocus` does not take it from there. Beside the
/// chat it is no scope of its own; its content keeps its state either way.
class _OverlayFocus extends StatefulWidget {
  const _OverlayFocus({required this.active, required this.child});
  final bool active;
  final Widget child;

  @override
  State<_OverlayFocus> createState() => _OverlayFocusState();
}

class _OverlayFocusState extends State<_OverlayFocus> {
  final _node = FocusScopeNode(debugLabel: 'chat overlay');
  final _content = GlobalKey(debugLabel: 'chat panel');

  @override
  void initState() {
    super.initState();
    if (widget.active) _take();
  }

  @override
  void didUpdateWidget(_OverlayFocus old) {
    super.didUpdateWidget(old);
    if (widget.active && !old.active) _take();
  }

  void _take() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && widget.active && !_node.hasFocus) _node.requestFocus();
    });
  }

  @override
  void dispose() {
    _node.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final content = KeyedSubtree(key: _content, child: widget.child);
    return widget.active ? FocusScope(node: _node, child: content) : content;
  }
}
