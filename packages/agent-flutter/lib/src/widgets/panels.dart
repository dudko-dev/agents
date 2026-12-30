// The side panels of a wide chat (the saved chats, the files) and their width: a handle on a
// panel's inner edge drags it between a smallest and a largest width, and the chat's column is
// never squeezed under a usable one - the panels give way first, when the window shrinks too.
// While a handle is dragged the edge is where the pointer is, frame for frame, and only the
// panels' room is laid out again (nothing is rebuilt). A reset, an arrow key and a width the
// window takes away move there softly.

import 'dart:math' as math;

import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../theme/theme.dart';
import 'motion.dart';

/// The bounds of a side panel's width (without its line).
typedef PanelLimits = ({double min, double max});

/// A window too narrow for both panels at their smallest takes them under it before it leaves the
/// chat's column narrower than this (nor does it get narrower while a panel is on its way to a
/// new width).
const chatColumnFloor = 300.0;

/// A panel's line beside the chat.
const _line = 1.0;

/// The widths of the panels beside a chat [total] wide: each as wished ([history], [files]; null:
/// no such panel) within its limits; where the chat would get less than [chat], they give up what
/// they have over their smallest width; and only where it would still get less than
/// [chatColumnFloor] do they shrink under it, alike.
({double history, double files}) solvePanelWidths({
  required double total,
  double? history,
  double? files,
  required PanelLimits historyLimits,
  required PanelLimits filesLimits,
  required double chat,
}) {
  double within(double? v, PanelLimits l) => v == null ? 0 : v.clamp(l.min, l.max).toDouble();
  var h = within(history, historyLimits);
  var f = within(files, filesLimits);
  final lines = (history == null ? 0 : _line) + (files == null ? 0 : _line);
  final room = math.max(0.0, total - chat - lines);
  final over = h + f - room;
  if (over <= 0) return (history: h, files: f);
  final slackH = history == null ? 0.0 : h - historyLimits.min;
  final slackF = files == null ? 0.0 : f - filesLimits.min;
  if (over <= slackH + slackF) {
    final share = over / (slackH + slackF);
    return (history: h - slackH * share, files: f - slackF * share);
  }
  h = history == null ? 0 : historyLimits.min;
  f = files == null ? 0 : filesLimits.min;
  final least = math.max(0.0, total - math.min(chat, chatColumnFloor) - lines);
  final part = math.min(1.0, least / (h + f));
  return (history: h * part, files: f * part);
}

/// Past a bound the handle gives a little and no further.
double _soft(double v, double min, double max, bool gives) {
  const most = 8.0;
  if (v < min) return gives ? min - most * (1 - math.exp((v - min) / 24)) : min;
  if (v > max) return gives ? max + most * (1 - math.exp((max - v) / 24)) : max;
  return v;
}

/// The chat and its side panels: beside a wide chat the saved chats, the chat, the files - with
/// the handles between them; over a narrow one ([over]) a panel lies on top of the chat. One tree
/// for both: a screen turned keeps what is in the chat and in the panels.
class ChatPanels extends StatefulWidget {
  const ChatPanels({
    super.key,
    required this.main,
    this.history,
    this.files,
    required this.defaultHistoryWidth,
    required this.defaultFilesWidth,
    required this.historyLimits,
    required this.filesLimits,
    required this.chatMin,
    this.historyWidth,
    this.filesWidth,
    this.resizableHistory = true,
    this.resizableFiles = true,
    this.onHistoryWidthChange,
    this.onFilesWidthChange,
    required this.coarse,
    this.over,
    this.scrim,
  });

  final Widget main;

  /// The saved chats' panel, at the chat's start; null: not built.
  final Widget? history;

  /// The files panel, at the chat's end; null: not built.
  final Widget? files;

  /// Set for a narrow chat: the chat keeps the whole width and a panel lies over it, this wide.
  final double? over;

  /// The shade between a narrow chat and the panel over it.
  final Widget? scrim;
  final double defaultHistoryWidth;
  final double defaultFilesWidth;
  final PanelLimits historyLimits;
  final PanelLimits filesLimits;

  /// The narrowest the chat's column gets while the panels have room to give.
  final double chatMin;

  /// The width chosen before (a host's own store); null: the default.
  final double? historyWidth;
  final double? filesWidth;
  final bool resizableHistory;
  final bool resizableFiles;

  /// A person changed a width (null: back to the default).
  final ValueChanged<double?>? onHistoryWidthChange;
  final ValueChanged<double?>? onFilesWidthChange;
  final bool coarse;

  @override
  State<ChatPanels> createState() => _ChatPanelsState();
}

enum _Side { history, files }

class _ChatPanelsState extends State<ChatPanels> with SingleTickerProviderStateMixin {
  late final AnimationController _moving = AnimationController(vsync: this);
  final _dragged = ValueNotifier<(_Side, double)?>(null);
  late double? _history = widget.historyWidth;
  late double? _files = widget.filesWidth;

  // What is drawn now, where it came from, and where it goes.
  ({double history, double files})? _now;
  ({double history, double files}) _from = (history: 0, files: 0);
  ({double history, double files}) _to = (history: 0, files: 0);
  var _had = (history: false, files: false);
  Curve _curve = Curves.linear;

  @override
  void didUpdateWidget(ChatPanels old) {
    super.didUpdateWidget(old);
    if (old.historyWidth != widget.historyWidth) _history = widget.historyWidth;
    if (old.filesWidth != widget.filesWidth) _files = widget.filesWidth;
    // Over a narrow chat nothing moves aside: the next wide layout starts from its own widths.
    if (widget.over != null) {
      _now = null;
      _dragged.value = null;
    }
  }

  @override
  void dispose() {
    _moving.dispose();
    _dragged.dispose();
    super.dispose();
  }

  ({double history, double files}) _target(double total) => solvePanelWidths(
    total: total,
    historyLimits: widget.historyLimits,
    filesLimits: widget.filesLimits,
    chat: widget.chatMin,
    history: widget.history == null ? null : (_history ?? widget.defaultHistoryWidth),
    files: widget.files == null ? null : (_files ?? widget.defaultFilesWidth),
  );

  ({double history, double files}) _between() {
    final t = _curve.transform(_moving.value);
    double at(double a, double b) => a + (b - a) * t;
    return (history: at(_from.history, _to.history), files: at(_from.files, _to.files));
  }

  /// The widths to draw in [total]: on the way to [target], the chat never under its floor.
  ({double history, double files}) _widths(double total, ChatMotion motion) {
    final target = _target(total);
    final has = (history: widget.history != null, files: widget.files != null);
    final drag = _dragged.value;
    _curve = motion.curve;
    final before = _now;
    if (before == null || drag != null) {
      _from = _to = target;
    } else if (target != _to || has != _had) {
      // A panel that appears is there at once (its entrance is its own); the other gives way.
      _from = (
        history: _had.history && has.history ? before.history : target.history,
        files: _had.files && has.files ? before.files : target.files,
      );
      _to = target;
      if (motion.move == Duration.zero || _from == _to) {
        _from = _to;
      } else {
        _moving
          ..duration = motion.move
          ..value = 0;
        // Not during the layout this is read in.
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _moving.forward(from: 0);
        });
      }
    }
    _had = has;
    var w = _from == _to ? _to : _between();
    if (drag != null) {
      w = switch (drag.$1) {
        _Side.history => (history: drag.$2, files: w.files),
        _Side.files => (history: w.history, files: drag.$2),
      };
    } else {
      final lines = (has.history ? _line : 0) + (has.files ? _line : 0);
      final room = math.max(0.0, total - math.min(widget.chatMin, chatColumnFloor) - lines);
      if (w.history + w.files > room && w.history + w.files > 0) {
        final part = room / (w.history + w.files);
        w = (history: w.history * part, files: w.files * part);
      }
    }
    return _now = w;
  }

  PanelLimits _limits(_Side side) =>
      side == _Side.history ? widget.historyLimits : widget.filesLimits;

  /// The most a panel may be dragged to now: its own limit, and the chat's column beside the
  /// other panel.
  double _most(_Side side, double total) {
    final now = _now!;
    final other = side == _Side.history ? now.files : now.history;
    final lines = (widget.history != null ? _line : 0) + (widget.files != null ? _line : 0);
    return math.max(0.0, math.min(_limits(side).max, total - widget.chatMin - other - lines));
  }

  double _least(_Side side, double total) => math.min(_limits(side).min, _most(side, total));

  double _widthOf(_Side side) => side == _Side.history ? _now!.history : _now!.files;

  /// Settle a width a person chose (null: the default), from what is drawn now.
  void _choose(_Side side, double? width) {
    setState(() {
      if (side == _Side.history) {
        _history = width;
      } else {
        _files = width;
      }
      // Where the drag left it is where it moves from.
      _from = _to = _now!;
    });
    (side == _Side.history ? widget.onHistoryWidthChange : widget.onFilesWidthChange)?.call(width);
  }

  Widget _handle(_Side side, double total, ChatMotion motion, AgentLabels l) {
    final least = _least(side, total);
    final most = _most(side, total);
    return ResizeHandle(
      key: ValueKey('resize-${side.name}'),
      label: l.t(side == _Side.history ? 'resizeHistory' : 'resizeFiles'),
      width: _widthOf(side),
      min: least,
      max: most,
      atStart: side == _Side.history,
      coarse: widget.coarse,
      onDrag: (w) {
        _moving.stop();
        _dragged.value = (side, _soft(w, least, most, motion.move > Duration.zero));
      },
      onDragEnd: () {
        final drag = _dragged.value;
        if (drag == null) return;
        _dragged.value = null;
        _choose(side, drag.$2.clamp(least, most).roundToDouble());
      },
      onStep: (w) => _choose(side, w.clamp(least, most).roundToDouble()),
      onReset: () => _choose(side, null),
    );
  }

  @override
  Widget build(BuildContext context) {
    final motion = ChatMotion.of(context);
    final l = AgentLabels.of(context);
    final history = widget.history;
    final files = widget.files;
    final main = widget.main;
    return LayoutBuilder(
      builder: (context, box) => ListenableBuilder(
        listenable: Listenable.merge([_moving, _dragged]),
        builder: (context, _) {
          final total = box.maxWidth;
          final over = widget.over;
          final wide = over == null;
          final w = wide ? _widths(total, motion) : (history: over, files: over);
          final drag = wide ? _dragged.value : null;
          final line = wide ? _line : 0.0;
          final start = !wide || history == null ? 0.0 : math.min(total, w.history + line);
          final end = !wide || files == null ? 0.0 : math.min(total - start, w.files + line);
          return Stack(
            fit: StackFit.expand,
            children: [
              // The panels and the chat are the same widgets each time: only laid out again.
              PositionedDirectional(
                key: const ValueKey('chat-main'),
                top: 0,
                bottom: 0,
                start: start,
                end: end,
                child: main,
              ),
              if (widget.scrim != null)
                Positioned.fill(key: const ValueKey('chat-scrim'), child: widget.scrim!),
              if (history != null)
                PositionedDirectional(
                  key: const ValueKey('chat-history'),
                  top: 0,
                  bottom: 0,
                  start: 0,
                  width: w.history + line,
                  child: history,
                ),
              if (files != null)
                PositionedDirectional(
                  key: const ValueKey('chat-files'),
                  top: 0,
                  bottom: 0,
                  end: 0,
                  width: w.files + line,
                  child: files,
                ),
              if (wide && history != null && widget.resizableHistory)
                _place(_Side.history, w.history, _handle(_Side.history, total, motion, l)),
              if (wide && files != null && widget.resizableFiles)
                _place(_Side.files, w.files, _handle(_Side.files, total, motion, l)),
              if (drag != null)
                PositionedDirectional(
                  start: drag.$1 == _Side.history ? drag.$2 + 14 : null,
                  end: drag.$1 == _Side.files ? drag.$2 + 14 : null,
                  top: 0,
                  bottom: 0,
                  child: IgnorePointer(
                    child: Center(
                      child: Padding(
                        padding: const EdgeInsets.only(top: 76),
                        child: _Badge(width: drag.$2),
                      ),
                    ),
                  ),
                ),
            ],
          );
        },
      ),
    );
  }

  /// A handle over its panel's inner edge. A mouse's strip lies mostly on the side of the edge
  /// that has no scroll bar; a finger's grip is in the middle only, mostly over the chat, so that
  /// it covers no row's button.
  Widget _place(_Side side, double width, Widget handle) {
    final strip = widget.coarse ? 40.0 : 10.0;
    final inPanel = side == _Side.history ? (widget.coarse ? 8.0 : 2.0) : 8.0;
    final inset = width + _line / 2 - inPanel;
    return PositionedDirectional(
      start: side == _Side.history ? inset : null,
      end: side == _Side.files ? inset : null,
      width: strip,
      top: 0,
      bottom: 0,
      child: widget.coarse
          ? Center(
              child: SizedBox(height: 64, width: strip, child: handle),
            )
          : handle,
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge({required this.width});
  final double width;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return ExcludeSemantics(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(color: t.accentFill, borderRadius: BorderRadius.circular(6)),
        child: Text(
          '${width.round()} px',
          textDirection: TextDirection.ltr,
          style: t
              .text(size: 12, weight: FontWeight.w600, color: t.accentFg)
              .copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
        ),
      ),
    );
  }
}

/// The handle on a panel's inner edge: drag to set the width, arrow keys (Home, End) step it,
/// a double click or tap puts the default back; announced as a slider.
class ResizeHandle extends StatefulWidget {
  const ResizeHandle({
    super.key,
    required this.label,
    required this.width,
    required this.min,
    required this.max,
    required this.atStart,
    required this.coarse,
    required this.onDrag,
    required this.onDragEnd,
    required this.onStep,
    required this.onReset,
  });
  final String label;
  final double width;
  final double min;
  final double max;

  /// The panel is at the start of the reading direction (the edge grows it forward).
  final bool atStart;
  final bool coarse;
  final ValueChanged<double> onDrag;
  final VoidCallback onDragEnd;
  final ValueChanged<double> onStep;
  final VoidCallback onReset;

  @override
  State<ResizeHandle> createState() => _ResizeHandleState();
}

class _ResizeHandleState extends State<ResizeHandle> {
  static const _step = 16.0;

  var _hovered = false;
  var _focused = false;
  ({int pointer, double x, double width, bool moved})? _drag;
  Duration? _tapped;
  double _tappedX = 0;

  /// Which way the pointer goes to make the panel wider.
  double get _forward =>
      (widget.atStart ? 1 : -1) * (Directionality.of(context) == TextDirection.rtl ? -1 : 1);

  void _down(PointerDownEvent e) {
    if (e.buttons != kPrimaryButton || _drag != null) return;
    setState(
      () => _drag = (pointer: e.pointer, x: e.position.dx, width: widget.width, moved: false),
    );
  }

  void _move(PointerMoveEvent e) {
    final drag = _drag;
    if (drag == null || e.pointer != drag.pointer) return;
    final dx = e.position.dx - drag.x;
    // A press that trembles is still a press (a double tap).
    if (!drag.moved && dx.abs() < (e.kind == PointerDeviceKind.mouse ? 2 : 8)) return;
    _drag = (pointer: drag.pointer, x: drag.x, width: drag.width, moved: true);
    widget.onDrag(drag.width + dx * _forward);
  }

  void _up(PointerEvent e) {
    final drag = _drag;
    if (drag == null || e.pointer != drag.pointer) return;
    setState(() => _drag = null);
    if (drag.moved) {
      _tapped = null;
      widget.onDragEnd();
      return;
    }
    if (e is! PointerUpEvent) return;
    final last = _tapped;
    if (last != null &&
        e.timeStamp - last <= kDoubleTapTimeout &&
        (e.position.dx - _tappedX).abs() <= kDoubleTapSlop) {
      _tapped = null;
      widget.onReset();
    } else {
      _tapped = e.timeStamp;
      _tappedX = e.position.dx;
    }
  }

  void _arrow(double direction) => widget.onStep(widget.width + _step * direction * _forward);

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final motion = ChatMotion.of(context);
    final on = _hovered || _focused || _drag != null;
    String px(double v) => '${v.clamp(widget.min, widget.max).round()} px';
    // Where the panel's edge is inside the strip, from its left side (mirrored right to left).
    final edge = widget.coarse ? (widget.atStart ? 8.0 : 32.0) : 2.0;
    return Semantics(
      container: true,
      slider: true,
      label: widget.label,
      value: px(widget.width),
      increasedValue: px(widget.width + _step),
      decreasedValue: px(widget.width - _step),
      onIncrease: () => widget.onStep(widget.width + _step),
      onDecrease: () => widget.onStep(widget.width - _step),
      child: CallbackShortcuts(
        bindings: {
          const SingleActivator(LogicalKeyboardKey.arrowRight): () => _arrow(1),
          const SingleActivator(LogicalKeyboardKey.arrowLeft): () => _arrow(-1),
          const SingleActivator(LogicalKeyboardKey.home): () => widget.onStep(widget.min),
          const SingleActivator(LogicalKeyboardKey.end): () => widget.onStep(widget.max),
          const SingleActivator(LogicalKeyboardKey.enter): widget.onReset,
        },
        child: Focus(
          onFocusChange: (v) => setState(() => _focused = v),
          child: MouseRegion(
            cursor: SystemMouseCursors.resizeColumn,
            onEnter: (_) => setState(() => _hovered = true),
            onExit: (_) => setState(() => _hovered = false),
            child: Listener(
              behavior: HitTestBehavior.opaque,
              onPointerDown: _down,
              onPointerMove: _move,
              onPointerUp: _up,
              onPointerCancel: _up,
              // Under a finger the row under the grip must not scroll with the drag.
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                excludeFromSemantics: true,
                onHorizontalDragUpdate: (_) {},
                child: LayoutBuilder(
                  builder: (context, box) {
                    final rtl = Directionality.of(context) == TextDirection.rtl;
                    final x = rtl ? box.maxWidth - edge : edge;
                    return Stack(
                      clipBehavior: Clip.none,
                      children: [
                        Positioned(
                          left: x - 1,
                          width: 2,
                          top: 0,
                          bottom: 0,
                          child: AnimatedOpacity(
                            key: const ValueKey('resize-line'),
                            opacity: on && !widget.coarse ? 1 : 0,
                            duration: motion.fade,
                            child: ColoredBox(color: t.accent),
                          ),
                        ),
                        Positioned(
                          left: x - 3,
                          width: 6,
                          top: 0,
                          bottom: 0,
                          child: Center(
                            child: AnimatedOpacity(
                              key: const ValueKey('resize-grip'),
                              // A finger has no hover: its grip is always there.
                              opacity: on ? 1 : (widget.coarse ? 0.7 : 0),
                              duration: motion.fade,
                              child: Container(
                                height: 36,
                                decoration: BoxDecoration(
                                  color: on ? t.accent : t.muted,
                                  borderRadius: BorderRadius.circular(3),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    );
                  },
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
