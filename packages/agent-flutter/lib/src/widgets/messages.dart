// The transcript (`MessageList`): the person's messages, and each answer with ITS OWN activity -
// a summary ("2 steps · 3 tool calls"), open while the answer is produced; the steps and tool
// calls; the plan; the answer's thoughts; the answer as Markdown; a usage line with its duration.
// A stopped answer that wrote nothing shows `answerStopped`. While the view is at the end it
// follows the answer; once the person scrolls up, nothing that arrives moves what they read.

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../state/json.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import '../voice/read_aloud.dart';
import '../voice/session/read_position.dart';
import 'direction.dart';
import 'follow_scroll.dart';
import 'format.dart';
import 'graph.dart';
import 'icons.dart';
import 'markdown_view.dart';
import 'media.dart';
import 'motion.dart';
import 'parts.dart';
import 'reveal.dart';
import 'steps.dart';
import 'voice_slot.dart';

/// Builds one message yourself; [fallback] is the default.
typedef MessageBuilder =
    Widget Function(BuildContext context, ChatMessageView message, Widget fallback);

/// What of an answer's activity is shown (`showActivity`, `showToolCalls`, ...).
class TranscriptOptions {
  const TranscriptOptions({
    this.showActivity = true,
    this.showToolCalls = true,
    this.showUsage = true,
    this.showThoughts = true,
    this.showPlan = true,
    this.activityOpen = false,
    this.showGraph = true,
    this.showLearned = true,
    this.showToolCards = true,
    this.showTiers = true,
    this.showDecisions = true,
    this.showReplanFailed = true,
    this.showSubagents = true,
    this.showNotes = true,
    this.showMedia = true,
  });

  /// The tier a step ran on, its model and its escalations (`showTiers`).
  final bool showTiers;

  /// What the decision model chose, under the step or the answer it decided for (`showDecisions`).
  final bool showDecisions;

  /// The warning after a step the replanner failed at (`showReplanFailed`).
  final bool showReplanFailed;

  /// The helpers a step started, as a tree under it (`showSubagents`).
  final bool showSubagents;

  /// What the person said while the run went, where it reached the agent (`showNotes`).
  final bool showNotes;

  /// What the run generated, in the answer - pictures inline, audio through the host's player -
  /// and the transcripts of the audio it heard (`showMedia`).
  final bool showMedia;
  final bool showActivity;
  final bool showToolCalls;
  final bool showUsage;
  final bool showThoughts;
  final bool showPlan;

  /// Keep finished answers' activity expanded.
  final bool activityOpen;

  /// A run in the Orchestrator mode: the "Graph of agents" button under its answer and its visit
  /// rows opening the graph (nothing without `MessageList.onOpenGraph`).
  final bool showGraph;

  /// The lessons an answer wrote down (`learned: a, b`) under it.
  final bool showLearned;

  /// The host's cards for an answer's tool calls (`MessageList.toolCardBuilder`).
  final bool showToolCards;
}

/// A tool call as a card in the answer itself - outside the folded activity, above the text - for
/// the calls the person should see without opening it (a fact remembered: `MemoryCard`). Return
/// null for the rest.
typedef ToolCardBuilder =
    Widget? Function(BuildContext context, ToolCallView call, ChatMessageView message);

/// Draws an MCP App of an answer (`AgentChat.mcpApps` passes `McpAppFrame`); null: none.
typedef AppBuilder =
    Widget? Function(BuildContext context, Map<String, Object?> app, ChatMessageView message);

/// Draws what an answer hands over under its text (`AgentChat` with `files`: the files it wrote and
/// the ones it names); null: nothing.
typedef AnswerFilesBuilder = Widget? Function(BuildContext context, ChatMessageView message);

/// Draws one file a run generated, in its answer (`AgentChat` passes [GeneratedMedia] over the
/// workspace, through the host's `mediaBuilder`).
typedef MediaItemBuilder =
    Widget Function(BuildContext context, MediaView media, ChatMessageView message);

/// Draws an answer's TEXT inside its bubble, the bubble and the rest of the answer kept (the
/// React package's `renderContent`): a host says a run's error in its own words, say. [fallback]
/// is the chat's own (the Markdown).
typedef AnswerContentBuilder =
    Widget Function(BuildContext context, ChatMessageView message, Widget fallback);

/// Read the answers aloud: a Listen button on each finished answer (`<AgentChat readAloud>`).
class ReadAloudOptions {
  const ReadAloudOptions({required this.speak, this.lang, this.textOf});

  /// The engine: [createDeviceSpeaker] (the device's voices) or [createAudioSpeaker] (a
  /// provider's). Keep it the same object while nothing changes: a new one stops the reading.
  final SpeakText speak;

  /// The interface's language (BCP-47), the first choice for a text in its script: each answer is
  /// read in ITS language - the script of its letters decides ([languageOfText]).
  final String? lang;

  /// What is read of an answer. Default: its Markdown as words ([speakableText], code left out).
  final String Function(ChatMessageView message)? textOf;
}

/// Where a transcript is being read: at its end, or above it - then by the message at the top of
/// the view, which holds when what stands around it changes.
@immutable
class TranscriptPlace {
  /// At the end, following what arrives.
  const TranscriptPlace.end() : following = true, pixels = 0, message = null, offset = 0;

  /// Above the end: at [pixels], which is [offset] into the message [message].
  const TranscriptPlace.reading({required this.pixels, this.message, this.offset = 0})
    : following = false;
  final bool following;
  final double pixels;
  final String? message;
  final double offset;
}

/// The transcript.
class MessageList extends StatefulWidget {
  const MessageList({
    super.key,
    required this.state,
    this.inset = 0,
    this.options = const TranscriptOptions(),
    this.messageBuilder,
    this.toolCallBuilder,
    this.blockedText,
    this.emptyState,
    this.onOpenLink,
    this.onOpenFile,
    this.footer,
    this.trailing = const [],
    this.narrow = false,
    this.onStopSubagent,
    this.onOpenGraph,
    this.toolCardBuilder,
    this.appBuilder,
    this.filesBuilder,
    this.mediaBuilder,
    this.contentBuilder,
    this.readAloud,
    this.turns,
    this.onHeard,
    this.reveal,
    this.place,
    this.onPlace,
  });
  final AgentUiState state;

  /// Where to show the transcript when it is first drawn (null: at its end).
  final TranscriptPlace? place;

  /// Told where it is being read, as that changes: what a host keeps to show it there again.
  final ValueChanged<TranscriptPlace>? onPlace;

  /// A message to bring into view (a search result opened).
  final MessageReveal? reveal;

  /// More room on each side (a host's readable column, [AgentChat.columnMaxWidth]).
  final double inset;

  /// A Listen button under each finished answer's text (none without it).
  final ReadAloudOptions? readAloud;

  /// Voice turn by turn (`AgentChat(voiceTurns: ...)`): the answer it reads, where a reading
  /// stopped, Listen through the mode while it is on.
  final ChatTurnsReading? turns;

  /// "Finish reading" outside the mode takes the mark away (`controller.markHeard`). Without it
  /// no such button stands there, and the mark is only shown.
  final void Function(String messageId, int? offset)? onHeard;

  /// An answer's text, the host's way (`AgentChat.contentBuilder`).
  final AnswerContentBuilder? contentBuilder;

  /// An answer's files, under its text.
  final AnswerFilesBuilder? filesBuilder;

  /// One generated file of an answer (default: [GeneratedMedia] without a workspace - a chip).
  final MediaItemBuilder? mediaBuilder;

  /// The host's cards for an answer's tool calls (nothing is drawn without it).
  final ToolCardBuilder? toolCardBuilder;

  /// The MCP Apps of an answer, between its activity and its text.
  final AppBuilder? appBuilder;
  final TranscriptOptions options;
  final MessageBuilder? messageBuilder;
  final Widget Function(BuildContext, ToolCallView, Widget)? toolCallBuilder;

  /// [StepList.blockedText].
  final String Function(String summary)? blockedText;
  final Widget? emptyState;
  final void Function(String href)? onOpenLink;
  final void Function(String path)? onOpenFile;

  /// Drawn after the last message (the waiting cards).
  final Widget? footer;

  /// What waits for the person, after the messages and scrolling with them (the consent cards,
  /// the model's question): the web chat's body holds them under the transcript.
  final List<Widget> trailing;

  /// The chat is narrow (`AgentChat.narrowWidth`).
  final bool narrow;

  /// Stops one helper from its row in the activity.
  final void Function(String id)? onStopSubagent;

  /// Opens the graph of agents of an answer (the Orchestrator mode), at a visit when [focus].
  final void Function(String messageId, GraphFocus? focus)? onOpenGraph;

  @override
  State<MessageList> createState() => _MessageListState();
}

class _MessageListState extends State<MessageList> with SingleTickerProviderStateMixin {
  late final _scroll = FollowScrollController(
    initialScrollOffset: widget.place?.following == false ? widget.place!.pixels : 0,
  );
  var _telling = false;
  ReadAloudController? _reader;

  // A message asked to be shown: every message is laid out while it is scrolled to.
  final _frames = <String, BuildContext>{};
  MessageReveal? _revealing;
  RevealFlash? _flash;
  late final _appear = AnimationController(vsync: this, value: 1);

  void _maybeReveal() {
    final reveal = widget.reveal;
    if (reveal == null || reveal.done || identical(reveal, _revealing)) return;
    if (!widget.state.messages.any((m) => m.id == reveal.messageId)) return;
    _revealing = reveal;
    // A conversation opened for it is not seen at its end first.
    if (reveal.opened) _appear.value = 0;
    WidgetsBinding.instance.addPostFrameCallback((_) => unawaited(_show(reveal)));
  }

  Future<void> _show(MessageReveal reveal) async {
    bool stale() => !mounted || !identical(reveal, _revealing) || !_scroll.hasClients;
    if (stale()) return _shown(reveal);
    final box = _frames[reveal.messageId]?.findRenderObject();
    if (box is! RenderBox) return _shown(reveal);
    final motion = ChatMotion.of(context);
    final position = _scroll.position;
    final view = position.viewportDimension;
    double within(double v) => v.clamp(position.minScrollExtent, position.maxScrollExtent);
    final rect = matchRectIn(box, reveal.words) ?? (Offset.zero & Size(box.size.width, 0));
    final at = RenderAbstractViewport.of(box).getOffsetToReveal(box, 0, rect: rect).offset;
    // The match a third of the way down.
    final target = within(at - view * 0.3);
    _scroll.release();
    void light() => setState(() => _flash = RevealFlash(reveal.messageId));
    _appear.duration = motion.fade;
    if (motion.move == Duration.zero) {
      position.jumpTo(target);
      light();
      await _appear.forward();
    } else {
      // Far off: fade, come in near it, and glide the rest - the chat's curve takes a third of
      // the way in its first frame, so the way is kept short.
      if (reveal.opened || (target - position.pixels).abs() > view * 0.5) {
        if (!reveal.opened) await _appear.reverse();
        if (stale()) return _shown(reveal);
        position.jumpTo(within(target - (target - position.pixels).sign * view * 0.25));
        unawaited(_appear.forward());
      }
      light();
      await position.animateTo(target, duration: motion.move, curve: motion.curve);
    }
    _shown(reveal);
  }

  void _shown(MessageReveal reveal) {
    if (!mounted || !identical(reveal, _revealing)) return;
    reveal.done = true;
    _appear.value = 1;
    setState(() => _revealing = null);
  }

  /// One reading at a time over the answers; a new engine (another voice chosen) stops it.
  void _follow(ReadAloudOptions? options) {
    final reader = _reader;
    if (reader != null && options != null && identical(reader.speak, options.speak)) {
      reader.lang = options.lang;
      return;
    }
    _reader = options == null ? null : ReadAloudController(options.speak, lang: options.lang);
    if (reader != null) {
      // What is being read stops now; the controller goes once nothing listens to it.
      reader.stop();
      WidgetsBinding.instance.addPostFrameCallback((_) => reader.dispose());
    }
  }

  /// A run is under way, or an answer is still being written (the web chat's `arriving`).
  static bool _arriving(AgentUiState s) =>
      s.status == 'running' || s.messages.any((m) => m.pending);

  static int _turns(AgentUiState s) => s.messages.where((m) => m.isUser).length;

  @override
  void initState() {
    super.initState();
    _follow(widget.readAloud);
    final s = widget.state;
    _scroll.live = _arriving(s);
    final place = widget.place;
    if (place != null && !place.following) {
      // Shown where it was being read.
      _scroll.release();
      WidgetsBinding.instance.addPostFrameCallback((_) => _restore(place));
    } else if (s.messages.isNotEmpty && !_scroll.live) {
      // A conversation read back onto the screen: shown at its end, and its parts that keep
      // arriving after the first drawing (pictures) are followed until the person touches it.
      _scroll.opened();
    }
    _scroll.addListener(_tellPlace);
    _maybeReveal();
  }

  /// The message [place] is in, put where it was: what stands above it may have changed.
  void _restore(TranscriptPlace place) {
    if (!mounted || !_scroll.hasClients) return;
    final box = _frames[place.message]?.findRenderObject();
    if (box is! RenderBox || !box.attached) return;
    final position = _scroll.position;
    final at = RenderAbstractViewport.of(box).getOffsetToReveal(box, 0).offset;
    final target = (at + place.offset).clamp(position.minScrollExtent, position.maxScrollExtent);
    if ((target - position.pixels).abs() > 0.5) position.jumpTo(target);
  }

  // After the frame: a place is read off what is laid out.
  void _tellPlace() {
    if (widget.onPlace == null || _telling) return;
    _telling = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _telling = false;
      final tell = widget.onPlace;
      if (!mounted || tell == null || !_scroll.hasClients) return;
      if (_scroll.following) return tell(const TranscriptPlace.end());
      final pixels = _scroll.position.pixels;
      String? message;
      var offset = 0.0;
      for (final m in widget.state.messages) {
        final box = _frames[m.id]?.findRenderObject();
        if (box is! RenderBox || !box.attached || !box.hasSize) continue;
        final at = RenderAbstractViewport.of(box).getOffsetToReveal(box, 0).offset;
        // The last message that begins above the view's top, else the first one drawn.
        if (message == null || at <= pixels) {
          message = m.id;
          offset = pixels - at;
        }
        if (at > pixels) break;
      }
      tell(TranscriptPlace.reading(pixels: pixels, message: message, offset: offset));
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  @override
  void didUpdateWidget(MessageList oldWidget) {
    super.didUpdateWidget(oldWidget);
    _follow(widget.readAloud);
    final s = widget.state;
    final was = oldWidget.state;
    _scroll.live = _arriving(s);
    if (!identical(s.json, was.json)) _scroll.rendered();
    // A message of the person's own takes the view to the end, wherever they were reading.
    if (_turns(s) > _turns(was)) {
      _scroll.turn();
    } else if (s.messages.firstOrNull?.id != was.messages.firstOrNull?.id &&
        s.messages.isNotEmpty &&
        !_scroll.live) {
      // Another conversation was opened (a saved chat, a session replayed).
      _scroll.opened();
    }
    _maybeReveal();
  }

  @override
  void dispose() {
    _reader?.dispose();
    _scroll.dispose();
    _appear.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final reader = _reader;
    final messages = widget.state.messages;
    final after = [?widget.footer, ...widget.trailing];
    // `.awr-chat__body`: 16 px around the transcript; 12 / 10 / 12 on a phone (`max-width: 480px`).
    final phone = MediaQuery.sizeOf(context).width <= 480;
    final padding =
        (phone
            ? EdgeInsets.fromLTRB(t.gap(10), t.gap(12), t.gap(10), t.gap(12))
            : EdgeInsets.all(t.gap(16))) +
        EdgeInsets.symmetric(horizontal: widget.inset);
    if (messages.isEmpty && widget.footer == null) {
      // `.awr-messages__empty`: at the top of the body, centred, muted. A prompt waiting below it
      // (the MCP questions' card is there whenever servers are, empty until one asks) does not
      // take its place.
      final empty = Align(
        alignment: Alignment.topCenter,
        child: Padding(
          padding: padding + const EdgeInsets.symmetric(horizontal: 8, vertical: 24),
          child:
              widget.emptyState ??
              Text(
                l.t('emptyState'),
                textAlign: TextAlign.center,
                style: t.text(color: t.muted),
              ),
        ),
      );
      if (widget.trailing.isEmpty) return empty;
      // The prompts keep their own height and scroll where the transcript is too low for it.
      return LayoutBuilder(
        builder: (context, box) => Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(child: empty),
            ConstrainedBox(
              constraints: BoxConstraints(maxHeight: box.maxHeight),
              child: SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (final w in widget.trailing)
                      Padding(padding: padding.copyWith(top: 0), child: w),
                  ],
                ),
              ),
            ),
          ],
        ),
      );
    }
    // The person's own touch (a press, the wheel) ends the following of what was opened.
    return Listener(
      onPointerDown: (_) => _scroll.touched(),
      onPointerSignal: (_) => _scroll.touched(),
      child: FadeTransition(
        opacity: _appear,
        child: ListView.builder(
          controller: _scroll,
          padding: padding,
          // ignore: deprecated_member_use
          cacheExtent: _revealing == null ? null : 1e7,
          itemCount: messages.length + after.length,
          itemBuilder: (context, i) {
            if (i >= messages.length) {
              return Padding(
                padding: EdgeInsets.only(top: i == 0 ? 0 : t.gap(12)),
                child: after[i - messages.length],
              );
            }
            final m = messages[i];
            final isRun = m.id == widget.state.runMessageId;
            final fallback = m.isUser
                ? _UserMessage(message: m, phone: phone)
                : _AssistantMessage(
                    message: m,
                    phone: phone,
                    plan: isRun ? widget.state.plan : null,
                    planThought: isRun ? widget.state.planThought : null,
                    replan: isRun ? widget.state.replan : null,
                    options: widget.options,
                    toolCallBuilder: widget.toolCallBuilder,
                    blockedText: widget.blockedText,
                    toolCardBuilder: widget.toolCardBuilder,
                    appBuilder: widget.appBuilder,
                    filesBuilder: widget.filesBuilder,
                    mediaBuilder: widget.mediaBuilder,
                    contentBuilder: widget.contentBuilder,
                    reader: reader,
                    readText: widget.readAloud?.textOf,
                    turns: widget.turns,
                    onHeard: widget.onHeard,
                    onOpenLink: widget.onOpenLink,
                    onOpenFile: widget.onOpenFile,
                    onStopSubagent: widget.onStopSubagent,
                    onOpenGraph: widget.onOpenGraph == null || !widget.options.showGraph
                        ? null
                        : (focus) => widget.onOpenGraph!(m.id, focus),
                  );
            final built = widget.messageBuilder?.call(context, m, fallback) ?? fallback;
            return Padding(
              key: ValueKey(m.id),
              padding: EdgeInsets.only(top: i == 0 ? 0 : t.gap(10)),
              child: MessageFrame(
                id: m.id,
                flash: _flash?.messageId == m.id ? _flash : null,
                frames: _frames,
                child: built,
              ),
            );
          },
        ),
      ),
    );
  }
}

/// The transcript's stand-in while a saved conversation is read (`.awr-messages__restoring`):
/// three quiet shapes of a conversation, never the empty state.
class RestoringPlaceholder extends StatelessWidget {
  const RestoringPlaceholder({super.key});

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    Widget bar(double width, double height, Color color, {bool end = false}) => Align(
      alignment: end ? AlignmentDirectional.centerEnd : AlignmentDirectional.centerStart,
      child: FractionallySizedBox(
        widthFactor: width,
        child: Container(
          height: height,
          decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(14)),
        ),
      ),
    );
    return Padding(
      padding: EdgeInsets.all(t.gap(16)) + const EdgeInsets.symmetric(vertical: 4),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          bar(0.46, 36, Color.lerp(t.subtle, t.accent, 0.1)!, end: true),
          const SizedBox(height: 10),
          bar(0.62, 36, t.subtle),
          const SizedBox(height: 10),
          bar(0.78, 72, t.subtle),
        ],
      ),
    );
  }
}

/// A message's column (`.awr-msg__col`): as wide as its widest part, [share] of the row at most.
class _MessageColumn extends StatelessWidget {
  const _MessageColumn({required this.share, required this.child});
  final double share;
  final Widget child;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) => ConstrainedBox(
      constraints: BoxConstraints(maxWidth: box.maxWidth * share),
      child: child,
    ),
  );
}

/// A card as wide as its content (a block in a column that hugs its parts), never wider than the
/// column; with [fit] off it takes the column's whole width.
class _FitWidth extends StatelessWidget {
  const _FitWidth({required this.fit, required this.child});
  final bool fit;
  final Widget child;

  @override
  Widget build(BuildContext context) =>
      fit ? IntrinsicWidth(child: child) : SizedBox(width: double.infinity, child: child);
}

/// A column as wide as its widest part, its parts at the start, one of them ([stretch])
/// taking the column's whole width.
class _StretchColumn extends MultiChildRenderObjectWidget {
  const _StretchColumn({required this.stretch, required this.rtl, required super.children});
  final int? stretch;
  final bool rtl;

  @override
  RenderObject createRenderObject(BuildContext context) => _RenderStretchColumn(stretch, rtl);

  @override
  void updateRenderObject(BuildContext context, _RenderStretchColumn renderObject) => renderObject
    ..stretch = stretch
    ..rtl = rtl;
}

class _StretchColumnParentData extends ContainerBoxParentData<RenderBox> {}

class _RenderStretchColumn extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, _StretchColumnParentData>,
        RenderBoxContainerDefaultsMixin<RenderBox, _StretchColumnParentData> {
  _RenderStretchColumn(this._stretch, this._rtl);
  int? _stretch;
  set stretch(int? value) {
    if (value == _stretch) return;
    _stretch = value;
    markNeedsLayout();
  }

  bool _rtl;
  set rtl(bool value) {
    if (value == _rtl) return;
    _rtl = value;
    markNeedsLayout();
  }

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! _StretchColumnParentData) {
      child.parentData = _StretchColumnParentData();
    }
  }

  @override
  void performLayout() {
    final parts = getChildrenAsList();
    final loose = BoxConstraints(maxWidth: constraints.maxWidth);
    var width = 0.0;
    for (final c in parts) {
      c.layout(loose, parentUsesSize: true);
      // A part that draws nothing (chips still being listed) has no say in the width.
      if (c.size.height > 0) width = math.max(width, c.size.width);
    }
    final wide = _stretch;
    if (wide != null && wide < parts.length && parts[wide].size.width < width) {
      parts[wide].layout(BoxConstraints.tightFor(width: width), parentUsesSize: true);
    }
    var y = 0.0;
    for (final c in parts) {
      (c.parentData! as _StretchColumnParentData).offset = Offset(
        _rtl ? width - c.size.width : 0,
        y,
      );
      y += c.size.height;
    }
    size = constraints.constrain(Size(width, y));
  }

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      defaultHitTestChildren(result, position: position);

  @override
  void paint(PaintingContext context, Offset offset) => defaultPaint(context, offset);
}

/// [gap] above a part of a column - unless the part draws nothing (chips still being listed, a
/// host's empty slot): a flex gap is between parts that are there.
class _GapAbove extends SingleChildRenderObjectWidget {
  const _GapAbove({required this.gap, required super.child});
  final double gap;

  @override
  RenderObject createRenderObject(BuildContext context) => _RenderGapAbove(gap);

  @override
  void updateRenderObject(BuildContext context, _RenderGapAbove renderObject) =>
      renderObject.gap = gap;
}

class _RenderGapAbove extends RenderShiftedBox {
  _RenderGapAbove(this._gap) : super(null);
  double _gap;
  set gap(double value) {
    if (value == _gap) return;
    _gap = value;
    markNeedsLayout();
  }

  @override
  double computeMinIntrinsicHeight(double width) => computeMaxIntrinsicHeight(width);

  @override
  double computeMaxIntrinsicHeight(double width) {
    final h = child?.getMaxIntrinsicHeight(width) ?? 0;
    return h > 0 ? h + _gap : 0;
  }

  @override
  Size computeDryLayout(BoxConstraints constraints) {
    final s = child?.getDryLayout(constraints.loosen()) ?? Size.zero;
    return constraints.constrain(Size(s.width, s.height > 0 ? s.height + _gap : 0));
  }

  @override
  void performLayout() {
    final c = child;
    if (c == null) {
      size = constraints.smallest;
      return;
    }
    c.layout(constraints.deflate(EdgeInsets.only(top: _gap)), parentUsesSize: true);
    final tall = c.size.height > 0;
    (c.parentData! as BoxParentData).offset = Offset(0, tall ? _gap : 0);
    size = constraints.constrain(Size(c.size.width, tall ? c.size.height + _gap : 0));
  }
}

/// A bubble's corners (`.awr-msg__bubble`): the bubble radius, and min(4px, it) at the corner the
/// message hangs from.
BorderRadius _bubbleRadius(AgentChatTheme t, {required bool user}) {
  final r = Radius.circular(t.radiusBubble);
  final tail = Radius.circular(math.min(4, t.radiusBubble));
  return BorderRadiusDirectional.only(
    topStart: r,
    topEnd: r,
    bottomStart: user ? r : tail,
    bottomEnd: user ? tail : r,
  ).resolve(TextDirection.ltr);
}

class _UserMessage extends StatelessWidget {
  const _UserMessage({required this.message, required this.phone});
  final ChatMessageView message;
  final bool phone;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final words = message.content.isNotEmpty
        ? message.content
        : message.attachments.isNotEmpty
        ? l.t('attachmentsOnly')
        : '';
    // `.awr-msg__col`: 85% of the row (the whole row on a phone), its parts 6 px apart, at the end.
    return Align(
      alignment: AlignmentDirectional.centerEnd,
      child: _MessageColumn(
        share: phone ? 1 : 0.85,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          mainAxisSize: MainAxisSize.min,
          children: [
            if (words.isNotEmpty)
              Container(
                padding: EdgeInsets.symmetric(horizontal: t.gap(12), vertical: t.gap(8)),
                decoration: BoxDecoration(
                  color: t.userBg,
                  borderRadius: _bubbleRadius(t, user: true),
                ),
                // Not `SelectableText`: its caret room makes the bubble 3 px wider than the words.
                child: SelectionArea(
                  child: Text(
                    words,
                    textDirection: directionOf(message.content),
                    style: t.text(color: t.userFg),
                  ),
                ),
              ),
            if (message.attachments.isNotEmpty)
              Padding(
                padding: EdgeInsets.only(top: words.isEmpty ? 0 : t.gap(6)),
                child: Wrap(
                  alignment: WrapAlignment.end,
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    for (final a in message.attachments)
                      ChatFileChip(
                        name: a.name,
                        kind: a.mediaType.startsWith('audio/') ? 'audio' : 'file',
                      ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// A file's chip (`.awr-chip.awr-file`): its icon, its name (and a note under it), an × when it
/// can be taken away.
class ChatFileChip extends StatelessWidget {
  const ChatFileChip({
    super.key,
    required this.name,
    this.kind = 'file',
    this.note,
    this.thumb,
    this.onRemove,
    this.removeLabel,
  });
  final String name;

  /// `file` | `audio`.
  final String kind;
  final String? note;

  /// A picture's own thumbnail (28 px) in place of the icon.
  final Widget? thumb;
  final VoidCallback? onRemove;
  final String? removeLabel;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Container(
      constraints: const BoxConstraints(maxWidth: 240),
      padding: EdgeInsets.fromLTRB(8, 2, onRemove == null ? 8 : 4, 2),
      decoration: BoxDecoration(
        color: t.bg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: t.border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          thumb ?? AwrIcon(kind == 'audio' ? AwrIcons.wave : AwrIcons.file, size: 14, color: t.fg),
          const SizedBox(width: 6),
          Flexible(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.text(size: 12)),
                if (note != null)
                  Text(
                    note!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: t.text(size: 11, color: t.muted),
                  ),
              ],
            ),
          ),
          if (onRemove != null) ...[
            const SizedBox(width: 6),
            ChatIconButton(
              icon: AwrIcons.x,
              // The web's 12 px icon in a 20 px button with 6 px of padding is drawn 8 px wide.
              iconSize: 8,
              size: 20,
              tooltip: removeLabel ?? '',
              onPressed: onRemove,
            ),
          ],
        ],
      ),
    );
  }
}

class _AssistantMessage extends StatefulWidget {
  const _AssistantMessage({
    required this.message,
    required this.options,
    required this.phone,
    this.plan,
    this.planThought,
    this.replan,
    this.toolCallBuilder,
    this.blockedText,
    this.toolCardBuilder,
    this.appBuilder,
    this.filesBuilder,
    this.mediaBuilder,
    this.contentBuilder,
    this.reader,
    this.readText,
    this.turns,
    this.onHeard,
    this.onOpenLink,
    this.onOpenFile,
    this.onOpenGraph,
    this.onStopSubagent,
  });
  final AnswerContentBuilder? contentBuilder;
  final ReadAloudController? reader;
  final String Function(ChatMessageView message)? readText;
  final ChatTurnsReading? turns;
  final void Function(String messageId, int? offset)? onHeard;
  final bool phone;
  final void Function(String id)? onStopSubagent;
  final ToolCardBuilder? toolCardBuilder;
  final AnswerFilesBuilder? filesBuilder;
  final MediaItemBuilder? mediaBuilder;

  /// The MCP Apps of an answer, between its activity and its text.
  final AppBuilder? appBuilder;
  final ChatMessageView message;
  final TranscriptOptions options;
  final PlanView? plan;
  final String? planThought;
  final ReplanStateView? replan;
  final Widget Function(BuildContext, ToolCallView, Widget)? toolCallBuilder;
  final String Function(String summary)? blockedText;
  final void Function(String href)? onOpenLink;
  final void Function(String path)? onOpenFile;
  final void Function(GraphFocus? focus)? onOpenGraph;

  @override
  State<_AssistantMessage> createState() => _AssistantMessageState();
}

class _AssistantMessageState extends State<_AssistantMessage> {
  bool? _open;

  /// "in 12k · out 456 · think 120 · cached 9.0k · 3.2 s" (`usageLine`).
  String _usageLine(AgentLabels l, UsageView? u, int? durationMs) => [
    if (u != null && u.totalTokens > 0) ...[
      '${l.t('tokensIn')} ${formatTokens(u.inputTokens)}',
      '${l.t('tokensOut')} ${formatTokens(u.outputTokens)}',
      if (u.reasoningTokens > 0) '${l.t('tokensThink')} ${formatTokens(u.reasoningTokens)}',
      if (u.cachedInputTokens > 0) '${l.t('tokensCached')} ${formatTokens(u.cachedInputTokens)}',
    ],
    if (durationMs != null) formatDuration(durationMs),
  ].join(' · ');

  Widget _markdown(AgentChatTheme t, ChatMessageView m, {Color? color}) => DefaultTextStyle.merge(
    style: TextStyle(color: m.error ? t.danger : null),
    child: AgentMarkdown(
      m.content,
      style: color == null ? null : t.text(color: color),
      streaming: m.pending,
      onOpenLink: widget.onOpenLink,
      onOpenFile: widget.onOpenFile,
    ),
  );

  String _spoken(ChatMessageView m, AgentLabels l) => widget.readText != null
      ? widget.readText!(m)
      : speakableText(m.content, code: l.t('readAloudCode'));

  /// From where the reading stopped to the end: through the mode while it is on, else by the
  /// Listen button's own voice, and the mark is taken away.
  void _finishReading(AgentLabels l) {
    final m = widget.message;
    final turns = widget.turns;
    if (turns != null && turns.on) return turns.finish(m.id);
    final from = m.heardUpTo;
    final reader = widget.reader;
    if (reader == null || from == null) return;
    final rest = m.content.substring(math.min(from, m.content.length));
    reader.start(m.id, _spoken(ChatMessageView({...m.json, 'content': rest}), l), written: m.lang);
    widget.onHeard?.call(m.id, null);
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final m = widget.message;
    final o = widget.options;
    final steps = m.steps;
    final calls = steps.fold<int>(0, (n, s) => n + s.toolCalls.length);
    final open = _open ?? (m.pending || o.activityOpen);
    // A graph's run: its visits and the agents (nodes) that ran - its steps are theirs.
    final graph = m.graph;
    final visits = graph?.run.visits ?? const <PipelineVisitView>[];
    final graphCalls = visits.fold<int>(0, (n, v) => n + v.tools.length);
    final escalations = steps.fold<int>(0, (n, s) => n + list(s.json, 'escalations').length);
    final written = m.writtenFiles.length;
    // `activitySummary`.
    final summary = [
      if (graph != null) ...[
        l.n('graphVisits', visits.length),
        l.n('agents', {for (final v in visits) v.nodeId}.length),
      ] else
        l.n('steps', steps.length),
      if (o.showToolCalls) l.n('toolCalls', calls + graphCalls),
      if (o.showTiers && escalations > 0) l.n('escalations', escalations),
      if (m.subagents.isNotEmpty && graph == null) l.n('subagents', m.subagents.length),
      if (o.showLearned && m.learned.isNotEmpty) l.t('learnedNow', {'names': m.learned.join(', ')}),
      if (widget.filesBuilder != null && written > 0) l.n('filesCount', written),
      if (widget.appBuilder != null && m.apps.isNotEmpty) l.n('appsCount', m.apps.length),
    ].join(' · ');
    final plan = widget.plan;
    final fetches = objs(m.json, 'fetches');
    final decisions = objs(m.json, 'decisions');
    final hasActivity =
        o.showActivity &&
        (steps.isNotEmpty ||
            visits.isNotEmpty ||
            m.subagents.isNotEmpty ||
            (o.showPlan && plan != null && plan.steps.length > 1));
    final content = m.content;
    final turns = widget.turns;
    final inMode = turns?.on ?? false;
    // A finished answer that can be read aloud.
    final readable =
        (widget.reader != null || inMode) && content.isNotEmpty && !m.pending && !m.error;
    final playing = inMode && turns!.current?.messageId == m.id;
    // The mark: where the reading stopped, or - read on now - where it went on from.
    final from = playing && turns.current!.from > 0 ? turns.current!.from : null;
    final mark = turns?.showReadMark == false ? null : from ?? m.heardUpTo;
    // Where the reading stopped. The text is whole: only the voice stopped.
    final (read, unread) = mark != null && content.isNotEmpty
        ? splitAtHeard(content, mark)
        : ('', '');
    Widget answer(String text, {Color? color}) {
      final part = text == content ? m : ChatMessageView({...m.json, 'content': text});
      final md = _markdown(t, part, color: color);
      return widget.contentBuilder?.call(context, part, md) ?? md;
    }

    final Widget? shown = content.isNotEmpty
        ? read.isNotEmpty && unread.isNotEmpty
              ? Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    answer(read),
                    _ReadMark(
                      key: ValueKey('read-mark-${m.id}'),
                      words: l.t(from != null ? 'turns.continuingFromHere' : 'turns.readUpToHere'),
                    ),
                    // Not heard: quieter, until it is read on.
                    answer(unread, color: from != null ? null : t.muted),
                  ],
                )
              : answer(content)
        : m.stopped
        ? Text(
            l.t('answerStopped'),
            style: t.text(color: t.muted).copyWith(fontStyle: FontStyle.italic),
          )
        : m.pending
        ? Semantics(
            label: l.t('status.running'),
            child: SizedBox(
              height: t.fontSize * 1.5,
              child: Center(widthFactor: 1, child: AwrSpinner(size: 14, color: t.muted)),
            ),
          )
        : null;
    // An answer saved while it was written and read again with its run gone: said so.
    final body = !m.interrupted
        ? shown
        : Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              if (shown != null) ...[shown, const SizedBox(height: 6)],
              Text(
                l.t('answerInterrupted'),
                style: t.text(color: t.muted).copyWith(fontStyle: FontStyle.italic),
              ),
            ],
          );
    final usage = o.showUsage ? _usageLine(l, m.usage, m.durationMs) : '';
    final thought = t.text(size: 13, color: t.muted);
    // What the activity holds: 8 px under its summary, then each part with its own margin.
    final inside = <Widget>[
      // The plan's thought and a revised plan belong to the run under way (`liveExtra`).
      if (graph == null &&
          m.pending &&
          o.showPlan &&
          plan != null &&
          (widget.planThought ?? '').trim().isNotEmpty)
        ChatDisclosure(
          style: t.text(color: t.muted, weight: FontWeight.w500),
          summary: Text(l.t('planned')),
          child: Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(widget.planThought!.trim(), style: t.text(color: t.muted)),
          ),
        ),
      if (graph == null &&
          m.pending &&
          widget.replan != null &&
          widget.replan!.mode == 'revise' &&
          widget.replan!.reason.isNotEmpty)
        Text(
          l.t('replanned', {'reason': widget.replan!.reason}),
          style: thought.copyWith(fontStyle: FontStyle.italic),
        ),
      if (graph != null) GraphVisitRows(graph: graph, onOpen: widget.onOpenGraph),
      if (steps.isNotEmpty || m.subagents.isNotEmpty || m.notes.isNotEmpty)
        StepList(
          steps: steps,
          showToolCalls: o.showToolCalls,
          showThoughts: o.showThoughts,
          showUsage: o.showUsage,
          showTiers: o.showTiers,
          showDecisions: o.showDecisions,
          showReplanFailed: o.showReplanFailed,
          showSubagents: o.showSubagents,
          showNotes: o.showNotes,
          live: !m.interrupted,
          notes: m.notes,
          approvals: m.approvals,
          subagents: graph != null ? const [] : m.subagents,
          onStopSubagent: widget.onStopSubagent,
          toolCallBuilder: widget.toolCallBuilder,
          blockedText: widget.blockedText,
        ),
      if (o.showDecisions)
        for (final d in decisions)
          if (d['stepId'] == null)
            Text(
              decisionNote(d, l),
              style: t.text(size: 11, color: d['accepted'] == true ? t.muted : t.warn),
            ),
      if (o.showLearned && fetches.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              for (final f in fetches)
                Row(
                  children: [
                    AwrIcon(AwrIcons.globe, size: 12, color: t.muted),
                    const SizedBox(width: 4),
                    Flexible(
                      child: Text(
                        '${f['url'] ?? ''}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: t.text(size: 12, mono: true),
                      ),
                    ),
                    const SizedBox(width: 4),
                    Text(
                      f['allowed'] == false ? '${f['reason'] ?? ''}' : '${f['status'] ?? 'ok'}',
                      style: t.text(size: 12, color: f['allowed'] == false ? t.danger : t.muted),
                    ),
                  ],
                ),
            ],
          ),
        ),
      if (o.showLearned && m.learned.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Row(
            children: [
              AwrIcon(AwrIcons.book, size: 12, color: t.muted),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  l.t('learnedNow', {'names': m.learned.join(', ')}),
                  style: t.text(size: 12, color: t.muted),
                ),
              ),
            ],
          ),
        ),
      if (o.showThoughts && m.reasoning.trim().isNotEmpty)
        ChatThought(label: l.t('answerThoughts'), text: m.reasoning.trim()),
    ];
    final column = <Widget>[
      if (graph != null && widget.onOpenGraph != null)
        ChatButton(
          key: ValueKey('graph-open-${m.id}'),
          icon: AwrIcons.bot,
          label:
              '${l.t('graphOpen')} · ${l.t('graphVersion', {'count': graph.latest?.version ?? 1})}',
          onPressed: () => widget.onOpenGraph!(null),
        ),
      if (hasActivity)
        _FitWidth(
          // A graph's rows lay themselves out by the width they are given: the card takes it all.
          fit: graph == null,
          child: Container(
            padding: open
                ? EdgeInsets.symmetric(horizontal: t.gap(12), vertical: t.gap(10))
                // Closed, the web's flex gap under the summary is still there (8 px).
                : const EdgeInsets.fromLTRB(10, 4, 10, 12),
            decoration: BoxDecoration(
              color: t.cardBg,
              borderRadius: BorderRadius.circular(t.radiusCard),
              border: Border.all(color: t.cardBorder),
              boxShadow: t.shadow,
            ),
            child: ChatDisclosure(
              key: ValueKey('activity-${m.id}'),
              open: open,
              onToggle: (v) => setState(() => _open = v),
              summary: Text(summary, maxLines: 2, overflow: TextOverflow.ellipsis),
              child: Padding(
                padding: EdgeInsets.only(top: t.gap(8)),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (var i = 0; i < inside.length; i++) ...[inside[i]],
                  ],
                ),
              ),
            ),
          ),
        ),
      // The host's cards for this answer's tool calls, above its text.
      if (o.showToolCards && widget.toolCardBuilder != null)
        for (final s in steps)
          for (final c in s.toolCalls)
            if (widget.toolCardBuilder!(context, c, m) case final card?)
              SizedBox(width: double.infinity, child: card),
      if (widget.appBuilder != null && !m.isUser)
        for (final a in m.apps)
          if (widget.appBuilder!(context, a, m) case final frame?)
            SizedBox(width: double.infinity, child: frame),
      // `.awr-msg__transcripts`: what the audio said, before the answer's text.
      if (o.showMedia)
        for (final x in m.transcripts)
          SizedBox(
            width: double.infinity,
            child: AudioTranscript(transcript: x),
          ),
      if (body != null)
        _Outlined(
          // The answer being read.
          key: ValueKey('bubble-${m.id}'),
          color: playing && turns.showPlayingMark ? t.turn : null,
          radius: _bubbleRadius(t, user: false),
          child: Container(
            padding: EdgeInsets.symmetric(horizontal: t.gap(12), vertical: t.gap(8)),
            decoration: BoxDecoration(
              color: t.assistantBg,
              borderRadius: _bubbleRadius(t, user: false),
              border: m.error ? Border.all(color: t.danger) : null,
            ),
            // The bubble hugs its words (the Markdown's blocks take the width they are given).
            child: IntrinsicWidth(child: body),
          ),
        ),
      // Listen right under the text it reads - not under a picture, a file or an attachment of
      // the answer, where it looked like theirs.
      if (readable)
        if (inMode)
          _TurnsReadControl(
            key: ValueKey('read-aloud-${m.id}'),
            playing: playing,
            onRead: () => turns.read(m.id),
            onStop: turns!.stop,
            onFinish: !playing && m.heardUpTo != null && turns.showFinishReading
                ? () => _finishReading(l)
                : null,
          )
        else
          ReadAloudControl(
            key: ValueKey('read-aloud-${m.id}'),
            id: m.id,
            text: () => _spoken(m, l),
            language: m.lang,
            reader: widget.reader!,
            onFinish:
                m.heardUpTo != null && widget.onHeard != null && (turns?.showFinishReading ?? true)
                ? () => _finishReading(l)
                : null,
          ),
      // `.awr-msg__media`: what the run generated, after the Listen button, 6 px apart.
      if (o.showMedia && m.media.isNotEmpty)
        Wrap(
          key: ValueKey('media-${m.id}'),
          spacing: 6,
          runSpacing: 6,
          children: [
            for (final x in m.media)
              widget.mediaBuilder?.call(context, x, m) ?? GeneratedMedia(media: x),
          ],
        ),
      if (widget.filesBuilder?.call(context, m) case final files?)
        SizedBox(width: double.infinity, child: files),
      if (usage.isNotEmpty)
        Semantics(
          label: '${l.t('usageTitle')}: $usage',
          excludeSemantics: true,
          child: Text(
            usage,
            key: ValueKey('usage-${m.id}'),
            style: t
                .text(size: 11, color: t.muted)
                .copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
          ),
        ),
    ];
    // `.awr-msg__col`: 92% of the row (the whole row on a phone), its parts 6 px apart.
    return Align(
      alignment: AlignmentDirectional.centerStart,
      child: _MessageColumn(
        share: widget.phone ? 1 : 0.92,
        child: _StretchColumn(
          // `.awr-msg__col > .awr-activity { align-self: stretch }`: the activity is as wide
          // as the column, which is as wide as its widest part.
          stretch: hasActivity ? (graph != null && widget.onOpenGraph != null ? 1 : 0) : null,
          rtl: Directionality.of(context) == TextDirection.rtl,
          children: [
            for (var i = 0; i < column.length; i++)
              i == 0 ? column[i] : _GapAbove(gap: t.gap(6), child: column[i]),
          ],
        ),
      ),
    );
  }
}

/// An answer's Listen button, and Pause / Resume / Stop while it is the one read
/// (`.awr-readaloud`: a wrapping row, 4 / 14 px apart, 12 px, muted).
class ReadAloudControl extends StatelessWidget {
  const ReadAloudControl({
    super.key,
    required this.id,
    required this.text,
    required this.reader,
    this.language,
    this.onFinish,
  });
  final String id;

  /// The language the text was produced in (`ChatMessageView.lang`), ahead of the interface's.
  final String? language;

  /// Read at the tap, not at every build.
  final String Function() text;
  final ReadAloudController reader;

  /// "Finish reading", beside Listen: an answer whose reading stopped before its end.
  final VoidCallback? onFinish;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    // `.awr-readaloud__btn`: 28 px high, 40 for a finger.
    final height = ChatPointerScope.coarseOf(context) ? 40.0 : 28.0;
    Widget button(AwrIconData icon, String label, VoidCallback onPressed) =>
        _ReadButton(icon: icon, label: label, height: height, onPressed: onPressed);
    return ListenableBuilder(
      listenable: reader,
      builder: (context, _) {
        final mine = reader.current == id;
        final failed = reader.failed?.id == id ? reader.failed : null;
        return Wrap(
          spacing: 14,
          runSpacing: 4,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            if (!mine)
              if (onFinish case final finish?)
                button(AwrIcons.play, l.t('turns.finishReading'), finish),
            if (!mine)
              button(
                AwrIcons.speaker,
                l.t('readAloud'),
                () => reader.start(id, text(), written: language),
              )
            else ...[
              if (reader.state == ReadAloudState.loading)
                Semantics(
                  liveRegion: true,
                  child: ConstrainedBox(
                    constraints: BoxConstraints(minHeight: height),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        AwrSpinner(size: 14, color: t.muted),
                        const SizedBox(width: 5),
                        Text(l.t('readAloudLoading'), style: t.text(size: 12, color: t.muted)),
                      ],
                    ),
                  ),
                )
              else if (reader.state == ReadAloudState.paused)
                button(AwrIcons.play, l.t('readAloudResume'), reader.resume)
              else
                button(AwrIcons.pause, l.t('readAloudPause'), reader.pause),
              button(AwrIcons.stop, l.t('readAloudStop'), reader.stop),
            ],
            if (failed != null)
              Semantics(
                liveRegion: true,
                child: Text(
                  failed.message ?? l.t('readAloudFailed'),
                  style: t.text(size: 12, color: t.warn),
                ),
              ),
          ],
        );
      },
    );
  }
}

class _ReadButton extends StatelessWidget {
  const _ReadButton({
    required this.icon,
    required this.label,
    required this.height,
    required this.onPressed,
  });
  final AwrIconData icon;
  final String label;
  final double height;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return ChatPressable(
      onPressed: onPressed,
      semanticLabel: label,
      excludeSemantics: true,
      builder: (context, state) => Container(
        constraints: BoxConstraints(minHeight: height),
        foregroundDecoration: chatFocusRing(t, state.focused, 2),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            AwrIcon(icon, size: 14, color: t.link),
            const SizedBox(width: 5),
            Flexible(
              child: Text(
                label,
                style: t
                    .text(size: 12, color: t.link)
                    .copyWith(
                      decoration: state.hovered ? TextDecoration.underline : null,
                      decorationColor: t.link,
                    ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Listen while voice turn by turn is on: the mode reads, there is no pause, only stop (and on
/// from there). 44 px: the mode is used from a step away.
class _TurnsReadControl extends StatelessWidget {
  const _TurnsReadControl({
    super.key,
    required this.playing,
    required this.onRead,
    required this.onStop,
    this.onFinish,
  });
  final bool playing;
  final VoidCallback onRead;
  final VoidCallback onStop;
  final VoidCallback? onFinish;

  @override
  Widget build(BuildContext context) {
    final l = AgentLabels.of(context);
    Widget button(AwrIconData icon, String key, VoidCallback onPressed) =>
        _ReadButton(icon: icon, label: l.t(key), height: minTarget, onPressed: onPressed);
    return Wrap(
      spacing: 14,
      runSpacing: 4,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (playing)
          button(AwrIcons.stop, 'readAloudStop', onStop)
        else ...[
          if (onFinish case final finish?) button(AwrIcons.play, 'turns.finishReading', finish),
          button(AwrIcons.speaker, 'readAloud', onRead),
        ],
      ],
    );
  }
}

/// A 2 px line 2 px outside the bubble (`outline`, `outline-offset`): it takes no room.
class _Outlined extends StatelessWidget {
  const _Outlined({super.key, required this.color, required this.radius, required this.child});
  final Color? color;
  final BorderRadius radius;
  final Widget child;

  @override
  Widget build(BuildContext context) => CustomPaint(
    foregroundPainter: color == null ? null : _OutlinePainter(color!, radius),
    child: child,
  );
}

class _OutlinePainter extends CustomPainter {
  const _OutlinePainter(this.color, this.radius);
  final Color color;
  final BorderRadius radius;

  @override
  void paint(Canvas canvas, Size size) => canvas.drawRRect(
    radius.toRRect(Offset.zero & size).inflate(3),
    Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2,
  );

  @override
  bool shouldRepaint(_OutlinePainter old) => old.color != color || old.radius != radius;
}

/// "Read up to here", between a line on each side (`.awr-readmark`).
class _ReadMark extends StatelessWidget {
  const _ReadMark({super.key, required this.words});
  final String words;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final style = t.text(size: t.fontSize * 0.8, color: t.muted).copyWith(height: 1.4);
    return CustomPaint(
      painter: _MarkLines(
        words: words,
        style: style,
        color: t.turn,
        scaler: MediaQuery.textScalerOf(context),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 4),
        child: Text(words, textAlign: TextAlign.center, style: style),
      ),
    );
  }
}

class _MarkLines extends CustomPainter {
  const _MarkLines({
    required this.words,
    required this.style,
    required this.color,
    required this.scaler,
  });
  final String words;
  final TextStyle style;
  final Color color;
  final TextScaler scaler;

  @override
  void paint(Canvas canvas, Size size) {
    final measure = TextPainter(
      text: TextSpan(text: words, style: style),
      textDirection: TextDirection.ltr,
      textScaler: scaler,
      textWidthBasis: TextWidthBasis.longestLine,
    )..layout(maxWidth: math.max(0, size.width - 40));
    // Each side: from the edge to 8 px before the words.
    final line = (size.width - measure.width) / 2 - 8;
    measure.dispose();
    if (line <= 0) return;
    final paint = Paint()
      ..color = color
      ..strokeWidth = 2;
    final y = size.height / 2;
    canvas.drawLine(Offset(0, y), Offset(line, y), paint);
    canvas.drawLine(Offset(size.width - line, y), Offset(size.width, y), paint);
  }

  @override
  bool shouldRepaint(_MarkLines old) =>
      old.words != words || old.style != style || old.color != color || old.scaler != scaler;
}
