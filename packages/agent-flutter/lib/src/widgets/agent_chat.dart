// The whole chat (`AgentChat`): a header (title, status, the conversation's tokens, the saved
// chats, the consent mode), the transcript, what waits for the person (consent cards, the model's
// question) and the message box - on any `AgentController` (an agent on the device or on a
// server). Every part can be hidden (`show*`), relabelled (`labels`) or drawn by the host
// (`*Builder`); the look is the web chat's tokens (`preset`, `theme`, `skin`). On a narrow screen
// (under [AgentChat.narrowWidth]) the saved chats open over the chat; 320 px wide is the floor it
// is drawn for.

import 'dart:async';
import 'dart:ui' show ImageFilter;

import 'package:dudko_agent/dudko_agent.dart' show VirtualFileSystem;
import 'package:material_ui/material_ui.dart';

import '../controller/controller.dart';
import '../controller/remote_controller.dart';
import '../l10n/labels.dart';
import '../mcp/elicitation_form.dart';
import '../mcp/mcp_app_host.dart';
import '../mcp/mcp_servers.dart';
import '../state/json.dart';
import '../state/types.dart';
import '../store/chat_binding.dart';
import '../store/chat_store.dart';
import '../theme/theme.dart';
import '../composer/save_attachments.dart';
import 'composer.dart';
import 'files.dart';
import '../files/sandboxed_surface.dart';
import 'graph.dart';
import 'mcp.dart';
import 'mcp_app.dart';
import 'messages.dart';
import 'parts.dart';
import 'prompts.dart';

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
/// delete; [disabled] while a run goes.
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

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final time = formatTime ?? chatTimeOf;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: EdgeInsets.fromLTRB(t.gap(12), t.gap(8), t.gap(8), t.gap(4)),
          child: Row(
            children: [
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text(
                    title ?? l.t('history'),
                    style: t.text(weight: FontWeight.w700),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ),
              ChatButton(
                key: const ValueKey('history-new'),
                label: l.t('newChat'),
                icon: Icons.add,
                onPressed: disabled ? null : onNew,
              ),
              ?headerEnd,
            ],
          ),
        ),
        Expanded(
          child: chats.isEmpty
              ? Padding(
                  padding: EdgeInsets.all(t.gap(12)),
                  child: Text(l.t('historyEmpty'), style: t.text(color: t.muted)),
                )
              : Material(
                  // The tiles paint their selection on this, over the sidebar's colour.
                  type: MaterialType.transparency,
                  child: ListView(
                    children: [
                      for (final c in chats)
                        () {
                          final active = c.id == activeId;
                          final row = Semantics(
                            key: ValueKey('history-${c.id}'),
                            selected: active,
                            child: ListTile(
                              dense: true,
                              minTileHeight: minTarget,
                              selected: active,
                              enabled: !disabled,
                              selectedTileColor: t.accent.withValues(alpha: 0.12),
                              title: Text(
                                c.title,
                                style: t.text(
                                  size: t.fontSize * 0.92,
                                  weight: active ? FontWeight.w600 : FontWeight.w400,
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                              subtitle: Text(
                                '${time(c.updatedAt)} · ${l.n('messagesCount', c.messages.length)}',
                                style: t.text(size: t.fontSize * 0.8, color: t.muted),
                                overflow: TextOverflow.ellipsis,
                              ),
                              onTap: disabled || active ? null : () => onSelect(c),
                              trailing: onDelete == null
                                  ? null
                                  : ChatIconButton(
                                      icon: Icons.delete_outline,
                                      tooltip: '${l.t('deleteChat')}: ${c.title}',
                                      onPressed: disabled ? null : () => onDelete!(c),
                                    ),
                            ),
                          );
                          return chatBuilder?.call(context, c, active, row) ?? row;
                        }(),
                    ],
                  ),
                ),
        ),
      ],
    );
  }
}

/// The chat panel.
class AgentChat extends StatefulWidget {
  const AgentChat({
    super.key,
    required this.controller,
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
    this.showApprovals = true,
    this.showQuestions = true,
    this.showComposer = true,
    this.showAgents = true,
    this.showContext,
    this.transcript = const TranscriptOptions(),
    this.allowRemember,
    this.narrowWidth = 760,
    this.headerBuilder,
    this.messageBuilder,
    this.toolCallBuilder,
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
    this.composerToolbar,
    this.model,
    this.thinking,
    this.showThinking = false,
    this.commands = const [],
    this.builtinCommands = true,
    this.skillCommands = true,
    this.showCommands = true,
    this.attachmentOptions = const ComposerAttachmentOptions(),
    this.convertFile,
    this.longText,
    this.files,
    this.showFiles = true,
    this.htmlScripts = false,
    this.sandboxedFrameFactory,
    this.chatId,
    this.onChatChange,
    this.showChatNotHere = true,
    this.mcp,
    this.showElicitations = true,
    this.elicitationBuilder,
    this.onOpenElicitationLink,
    this.toolCardBuilder,
    this.mcpApps,
    this.showApps = true,
  });

  final AgentController controller;
  final String? title;

  /// Saved chats on the device: listed in the sidebar, each run's conversation saved there.
  final ChatStore? history;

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
  final bool showApprovals;
  final bool showQuestions;
  final bool showComposer;

  /// A context meter above the composer against this budget (tokens); null: none.
  final int? showContext;
  final TranscriptOptions transcript;

  /// "Always allow" on consent cards (default: not for an agent on a server).
  final bool? allowRemember;
  final double narrowWidth;

  final Widget Function(BuildContext context, AgentSnapshot s, Widget fallback)? headerBuilder;
  final MessageBuilder? messageBuilder;
  final Widget Function(BuildContext, ToolCallView, Widget)? toolCallBuilder;
  final Widget Function(BuildContext context, List<ApprovalView> approvals, Widget fallback)?
  approvalBuilder;
  final Widget Function(BuildContext context, List<PendingQuestion> questions, Widget fallback)?
  questionBuilder;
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

  /// Turn a file the model cannot read into text (a PDF to Markdown, say).
  final Future<ConvertedFile?> Function(PickedFile file)? convertFile;

  /// The message box's limit: over it a paste is attached whole, never cut.
  final ComposerLongText? longText;

  /// The workspace (the core's `VirtualFileSystem`, on the device: `SembastVfsStore`): a Files
  /// button in the header (`FilesPanel`), the files an answer wrote and names as chips under it
  /// (`FileChips`, `NamedFileChips`), a workspace link in an answer opens its preview, and the
  /// composer's attachments are saved there first (under `/attachments/`, named to the model).
  final VirtualFileSystem? files;

  /// The Files button and the chips (default true, with [files]).
  final bool showFiles;

  /// Run an `.html` file's own inline scripts in its sandboxed frame (default off).
  final bool htmlScripts;

  /// The sandboxed frame's drawing surface (default: the platform's; tests give a fake).
  final SandboxedFrameSurfaceFactory? sandboxedFrameFactory;

  /// The composer's agents chip (the run's subagents, Stop for a running one). Default true.
  final bool showAgents;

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
  final bool showElicitations;
  final Widget Function(BuildContext context, List<PendingElicitation> pending, Widget fallback)?
  elicitationBuilder;

  /// Opens a server's link (URL mode), on the person's tap only. Without it no link is opened.
  final OpenElicitationLink? onOpenElicitationLink;

  /// A tool call as a card in its answer (a fact remembered: `MemoryCard`); null for the rest.
  final ToolCardBuilder? toolCardBuilder;

  /// MCP Apps: drawn in their answers (`McpAppFrame`), on an origin of their own through the
  /// host's sandbox page; what they ask besides a tool call as cards above the message box.
  final McpAppHost? mcpApps;

  /// Draw MCP Apps (default true; needs [mcpApps]).
  final bool showApps;

  @override
  State<AgentChat> createState() => _AgentChatState();
}

class _AgentChatState extends State<AgentChat> {
  List<ChatRecord> _chats = const [];
  StreamSubscription<List<ChatRecord>>? _watch;
  bool _historyOpen = false;
  Object? _savedMessages;
  bool _loading = false;
  // The list was read at least once (the binding decides nothing before).
  bool _listed = false;
  ChatBinding? _binding;
  WorkspaceFiles? _workspace;
  bool _compacting = false;

  void _makeWorkspace() {
    _workspace?.dispose();
    final vfs = widget.files;
    _workspace = vfs == null ? null : WorkspaceFiles(vfs);
  }

  /// A workspace file's preview over the chat (a link of an answer, "Show in Files").
  void _openFile(BuildContext context, String path) {
    final w = _workspace;
    if (w == null) return;
    unawaited(
      showFilesPanel(
        context,
        w,
        path: path,
        htmlScripts: widget.htmlScripts,
        surfaceFactory: widget.sandboxedFrameFactory,
      ),
    );
  }

  @override
  void initState() {
    super.initState();
    _makeWorkspace();
    widget.controller.addListener(_onChange);
    widget.mcpApps?.addListener(_bound);
    _watchHistory();
    _bind();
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
        final rec = await store.get(id);
        if (rec == null || !mounted) return false;
        _open(rec);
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

  void _tellBinding() {
    final chats = _chats;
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
    if (old.controller != widget.controller) {
      old.controller.removeListener(_onChange);
      widget.controller.addListener(_onChange);
    }
    if (old.mcpApps != widget.mcpApps) {
      old.mcpApps?.removeListener(_bound);
      widget.mcpApps?.addListener(_bound);
    }
    if (old.files != widget.files) _makeWorkspace();
    if (old.history != widget.history) {
      _listed = false;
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
    _watch = store.watch().listen((chats) {
      if (!mounted) return;
      setState(() {
        _chats = chats;
        _listed = true;
      });
      _tellBinding();
    });
  }

  @override
  void dispose() {
    widget.controller.removeListener(_onChange);
    widget.mcpApps?.removeListener(_bound);
    unawaited(_watch?.cancel());
    _binding?.removeListener(_bound);
    _binding?.dispose();
    _workspace?.dispose();
    super.dispose();
  }

  void _onChange() {
    _tellBinding();
    final s = widget.controller.value;
    // The conversation is saved as the view has it whenever its transcript changed and nothing
    // runs (a run that ended - however fast -, a chat read back from a server).
    final messages = s.json['messages'];
    if (_loading) {
      // A saved chat opened: nothing new to save.
      _savedMessages = messages;
      return;
    }
    if (s.isRunning || s.restoring || identical(messages, _savedMessages)) return;
    _savedMessages = messages;
    unawaited(_save(s));
  }

  Future<void> _save(AgentSnapshot s) async {
    final store = widget.history;
    if (store == null || s.sessionId.isEmpty || s.messages.isEmpty) return;
    await store.save(
      s.sessionId,
      [for (final m in s.messages) m.json],
      totalUsage: s.totalUsage.json,
      source: widget.historySource,
    );
  }

  /// Show a saved chat.
  void _open(ChatRecord c) {
    _loading = true;
    try {
      widget.controller.loadChat(c.id, messages: c.messages, totalUsage: c.totalUsage);
    } finally {
      _loading = false;
    }
  }

  /// A new, empty conversation.
  void _startNew() {
    final c = widget.controller;
    if (c is RemoteAgentController) {
      c.reset();
    } else {
      c.loadChat(newChatId(), messages: const []);
    }
  }

  void _select(ChatRecord c) {
    if (c.id != widget.controller.value.sessionId) _binding?.intend(ChatChangeCause.pick, c.id);
    _open(c);
    setState(() => _historyOpen = false);
  }

  void _newChat() {
    _binding?.intend(ChatChangeCause.newChat);
    _startNew();
    setState(() => _historyOpen = false);
  }

  Future<void> _delete(ChatRecord rec) async {
    final open = rec.id == widget.controller.value.sessionId;
    _binding?.intend(ChatChangeCause.delete, rec.id);
    await widget.history!.delete(rec.id);
    // The open chat deleted: a new one in its place (as the web chat does).
    if (open && mounted) _startNew();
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
        child: ValueListenableBuilder<AgentSnapshot>(
          valueListenable: widget.controller,
          builder: (context, s, _) => McpAppApprovalScope(
            onApprove: (id, {required remember}) =>
                widget.controller.approve(id, remember: remember),
            onDeny: (id, reason) => widget.controller.deny(id, reason),
            allowRemember: widget.allowRemember ?? widget.controller is! RemoteAgentController,
            child: _panel(context, theme, labels, s),
          ),
        ),
      ),
    );
  }

  Widget _panel(BuildContext context, AgentChatTheme t, AgentLabels l, AgentSnapshot s) {
    final c = widget.controller;
    final remote = c is RemoteAgentController;
    final history = widget.history != null && widget.showHistory;
    return LayoutBuilder(
      builder: (context, box) {
        final narrow = box.maxWidth < widget.narrowWidth;
        final main = _main(context, t, l, s, remote, history, narrow);
        final sidebar = history
            ? Container(
                width: narrow ? (box.maxWidth * 0.85).clamp(0, 300).toDouble() : 240,
                decoration: BoxDecoration(
                  color: t.isGlass ? t.composerBg : t.subtle,
                  border: Border(right: BorderSide(color: t.border)),
                ),
                child: ChatHistoryList(
                  chats: _chats,
                  activeId: s.sessionId,
                  onSelect: _select,
                  onNew: _newChat,
                  onDelete: (rec) => unawaited(_delete(rec)),
                  // Switching while a run goes would leave it writing into another chat.
                  disabled: s.isRunning,
                ),
              )
            : null;
        Widget panel;
        if (sidebar == null) {
          panel = main;
        } else if (!narrow) {
          panel = Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_historyOpen || !narrow) sidebar,
              Expanded(child: main),
            ],
          );
        } else {
          panel = Stack(
            children: [
              Positioned.fill(child: main),
              if (_historyOpen) ...[
                Positioned.fill(
                  child: GestureDetector(
                    onTap: () => setState(() => _historyOpen = false),
                    child: ColoredBox(color: t.scrim),
                  ),
                ),
                Positioned(
                  top: 0,
                  bottom: 0,
                  left: 0,
                  child: Material(color: t.bg, child: sidebar),
                ),
              ],
            ],
          );
        }
        final style = t.text();
        return Material(
          type: MaterialType.transparency,
          child: DefaultTextStyle(
            style: style,
            child: IconTheme(
              data: IconThemeData(color: t.icon),
              child: DecoratedBox(
                decoration: t.isGlass
                    ? BoxDecoration(
                        color: t.bg,
                        gradient: RadialGradient(
                          center: Alignment.topLeft,
                          radius: 1.4,
                          colors: [t.glassTint1, t.glassTint1.withValues(alpha: 0)],
                        ),
                      )
                    : BoxDecoration(color: t.bg),
                child: t.isGlass
                    ? DecoratedBox(
                        decoration: BoxDecoration(
                          gradient: RadialGradient(
                            center: Alignment.bottomRight,
                            radius: 1.3,
                            colors: [t.glassTint2, t.glassTint2.withValues(alpha: 0)],
                          ),
                        ),
                        child: panel,
                      )
                    : panel,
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
  ) {
    final c = widget.controller;
    final header = widget.showHeader ? _header(context, t, l, s, remote, history, narrow) : null;
    final approvals = widget.showApprovals && s.pendingApprovals.isNotEmpty
        ? (() {
            final fallback = ToolApprovalPrompt(
              approvals: s.pendingApprovals,
              allowRemember: widget.allowRemember ?? !remote,
              onApprove: (id, {required remember}) => c.approve(id, remember: remember),
              onDeny: (id, reason) => c.deny(id, reason),
            );
            return widget.approvalBuilder?.call(context, s.pendingApprovals, fallback) ?? fallback;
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
    final elicitations = widget.showElicitations && mcp != null
        ? ListenableBuilder(
            listenable: mcp,
            builder: (context, _) {
              final fallback = ElicitationPrompt(
                elicitations: mcp.pendingElicitations,
                outcomes: s.elicitations,
                onAnswer: mcp.answerElicitation,
                onOpenLink: widget.onOpenElicitationLink,
              );
              return widget.elicitationBuilder?.call(context, mcp.pendingElicitations, fallback) ??
                  fallback;
            },
          )
        : null;
    final apps = widget.showApps ? widget.mcpApps : null;
    apps?.approvals = [for (final a in s.pendingApprovals) a.json];
    final appRequests = apps != null && apps.requests.isNotEmpty
        ? AppRequestPrompt(requests: apps.requests, onAnswer: apps.answer)
        : null;
    final waiting =
        (approvals != null || questions != null || elicitations != null || appRequests != null)
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [?approvals, ?questions, ?elicitations, ?appRequests],
          )
        : null;
    final textOnly = widget.textOnly || remote;
    final composerFallback = AgentComposer(
      running: s.isRunning,
      status: s.status,
      ready: s.isReady,
      queued: s.queued,
      undelivered: s.undelivered,
      onSend: (text, attachments) async {
        // The attachments go into the workspace first (all or nothing), named to the model there.
        final vfs = widget.files;
        if (vfs != null && attachments.isNotEmpty && !textOnly) {
          final saved = await saveAttachments(vfs, attachments);
          if (saved.failed.isNotEmpty) {
            return AgentLabels.of(
              this.context,
            ).t('attachmentSaveFailed', {'names': saved.failed.join(', ')});
          }
        }
        final message = composerMessage(text, attachments, longText: widget.longText);
        unawaited(
          c.run(
            message.goal,
            label: attachments.isEmpty ? null : text,
            attachments: attachments.isEmpty ? null : [for (final a in attachments) a.toJson()],
            files: message.files.isEmpty ? null : message.files,
          ),
        );
        return null;
      },
      commands: [
        ...agentCommands(
          c,
          AgentLabels.of(context),
          thinking: thinkingChip,
          builtins: widget.builtinCommands,
          skills: widget.skillCommands,
        ),
        ...widget.commands,
      ],
      showCommands: widget.showCommands,
      model: widget.model,
      thinking: thinkingChip,
      longText: widget.longText,
      attachmentOptions: textOnly ? null : widget.attachmentOptions,
      capabilities: c.capabilities,
      convertFile: widget.convertFile,
      onSteer: c.send,
      onStop: c.stop,
      onSendUndelivered: c.sendUndelivered,
      onDiscardUndelivered: c.discardUndelivered,
      attachments: widget.attachments,
      onAttach: widget.onAttach,
      onRemoveAttachment: widget.onRemoveAttachment,
      textOnly: textOnly,
      showMic: widget.showMic,
      speech: widget.speech,
      toolbar: widget.composerToolbar,
      showAgents: widget.showAgents,
      subagents: s.subagents,
      onStopSubagent: (id) => c.stopSubagent(id),
      graph: s.graph ?? _runMessage(s)?.graph,
      onOpenGraph: () => _openGraph(context, s.runMessageId, null),
      draft: apps?.draft,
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
    final transcript = s.restoring || (binding?.opening ?? false)
        ? Center(
            child: Semantics(
              liveRegion: true,
              child: Text(l.t('restoring'), style: t.text(color: t.muted)),
            ),
          )
        : MessageList(
            state: s,
            options: widget.transcript,
            messageBuilder: widget.messageBuilder,
            toolCallBuilder: widget.toolCallBuilder,
            emptyState: widget.emptyState,
            onOpenLink: widget.onOpenLink,
            onOpenFile:
                widget.onOpenFile ??
                (_workspace == null ? null : (path) => _openFile(context, path)),
            onOpenGraph: (id, focus) => _openGraph(context, id, focus),
            filesBuilder: _workspace == null || !widget.showFiles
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
                            exclude: written,
                            htmlScripts: widget.htmlScripts,
                            surfaceFactory: widget.sandboxedFrameFactory,
                          ),
                      ],
                    );
                  },
            toolCardBuilder: widget.toolCardBuilder,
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
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (header != null) pane(header),
        ?notHere,
        Expanded(child: transcript),
        if (waiting != null || composer != null || widget.showContext != null)
          pane(
            Padding(
              padding: EdgeInsets.fromLTRB(t.gap(12), t.gap(8), t.gap(12), t.gap(12)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (waiting != null)
                    ConstrainedBox(
                      constraints: BoxConstraints(
                        maxHeight: MediaQuery.sizeOf(context).height * 0.5,
                      ),
                      child: SingleChildScrollView(child: waiting),
                    ),
                  if (widget.showContext != null)
                    ContextMeter(
                      usage: s.usage,
                      usedTokens: s.usage.inputTokens,
                      budgetTokens: widget.showContext! > 0 ? widget.showContext! : null,
                      budget: s.budget,
                      compactions: s.compactions,
                      compacting: _compacting,
                      onCompact: s.isRunning || remote
                          ? null
                          : () {
                              setState(() => _compacting = true);
                              unawaited(
                                widget.controller.compact().whenComplete(() {
                                  if (mounted) setState(() => _compacting = false);
                                }),
                              );
                            },
                    ),
                  ?composer,
                ],
              ),
            ),
          ),
      ],
    );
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
  ) {
    final fallback = Container(
      constraints: const BoxConstraints(minHeight: 52),
      padding: EdgeInsets.symmetric(horizontal: t.gap(8)),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: t.border)),
      ),
      child: Row(
        children: [
          if (history && narrow)
            ChatIconButton(
              icon: Icons.menu,
              tooltip: l.t('showHistory'),
              onPressed: () => setState(() => _historyOpen = !_historyOpen),
            ),
          SizedBox(width: t.gap(4)),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                if (widget.title != null)
                  Semantics(
                    header: true,
                    child: Text(
                      widget.title!,
                      style: t.text(weight: FontWeight.w700),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                if (widget.showStatus) StatusDot(status: s.isRunning ? 'running' : s.status),
              ],
            ),
          ),
          if (widget.showTotalUsage && !s.totalUsage.isEmpty)
            Flexible(
              flex: 0,
              child: ConstrainedBox(
                constraints: BoxConstraints(maxWidth: narrow ? 120 : 240),
                child: UsageBadge(usage: s.totalUsage, compact: true, title: l.t('totalUsage')),
              ),
            ),
          if (_workspace != null && widget.showFiles)
            ListenableBuilder(
              listenable: _workspace!,
              builder: (context, _) => ChatIconButton(
                key: const ValueKey('files-open'),
                icon: Icons.folder_outlined,
                tooltip: '${l.t('showFiles')} (${_workspace!.files.length})',
                onPressed: () => unawaited(
                  showFilesPanel(
                    context,
                    _workspace!,
                    htmlScripts: widget.htmlScripts,
                    surfaceFactory: widget.sandboxedFrameFactory,
                  ),
                ),
              ),
            ),
          if (widget.showApprovalMode && !remote)
            ApprovalModeSwitch(mode: s.approvalMode, onChanged: widget.controller.setApprovalMode),
        ],
      ),
    );
    return widget.headerBuilder?.call(context, s, fallback) ?? fallback;
  }
}

/// Saved messages as `Json` (for a host that keeps its own history).
List<Json> messagesJsonOf(AgentSnapshot s) => [for (final m in s.messages) m.json];
