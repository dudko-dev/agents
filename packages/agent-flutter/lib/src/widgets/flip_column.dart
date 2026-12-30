// A column whose rows keep their identity (by id) and move to their new places: a row that stays
// slides there from where it is drawn, a new one fades in, a gone one fades out where it was -
// never out of the flow of the others. A change while rows move continues from where they are.
//
// The scroll position is corrected during layout, so no frame is drawn at an old place: the row
// under the pointer or the keyboard stays where it is on screen whatever is added above it, and
// content that got shorter slides down rather than jumping.

import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

import 'motion.dart';

/// One row: [id] says which row it is across lists.
class FlipItem {
  const FlipItem(this.id, this.child);
  final String id;
  final Widget child;
}

class FlipColumn extends StatefulWidget {
  const FlipColumn({
    super.key,
    required this.items,
    required this.motion,
    this.scroll,
    this.anchor,
    this.padding = EdgeInsets.zero,
    this.spacing = 2,
  });
  final List<FlipItem> items;
  final ChatMotion motion;

  /// The controller of the scroll view this is the whole content of.
  final ScrollController? scroll;

  /// The row to keep where it is on screen (the one under the pointer or the keyboard).
  final String? Function()? anchor;
  final EdgeInsets padding;
  final double spacing;

  @override
  State<FlipColumn> createState() => _FlipColumnState();
}

class _FlipColumnState extends State<FlipColumn> with TickerProviderStateMixin {
  /// Rows that left the list, still fading out.
  final _leaving = <String, FlipItem>{};

  @override
  void didUpdateWidget(FlipColumn oldWidget) {
    super.didUpdateWidget(oldWidget);
    final now = {for (final i in widget.items) i.id};
    if (widget.motion.move == Duration.zero) {
      _leaving.clear();
    } else {
      for (final old in oldWidget.items) {
        if (!now.contains(old.id)) _leaving[old.id] = old;
      }
      _leaving.removeWhere((id, _) => now.contains(id));
    }
  }

  void _settled() {
    if (!mounted || _leaving.isEmpty) return;
    setState(_leaving.clear);
  }

  // Every row has the same tree around it, staying or leaving: the same element, the same render
  // object, the same place to move from.
  Widget _slot(FlipItem item, bool leaving) => _FlipSlot(
    key: ValueKey(item.id),
    id: item.id,
    leaving: leaving,
    child: IgnorePointer(
      ignoring: leaving,
      child: ExcludeSemantics(
        excluding: leaving,
        child: ExcludeFocus(
          excluding: leaving,
          child: RepaintBoundary(child: item.child),
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => _FlipLayout(
    vsync: this,
    motion: widget.motion,
    scroll: widget.scroll,
    anchor: widget.anchor,
    padding: widget.padding,
    spacing: widget.spacing,
    onSettled: _settled,
    children: [
      // Leaving rows first: drawn under the ones that move over them.
      for (final item in _leaving.values) _slot(item, true),
      for (final item in widget.items) _slot(item, false),
    ],
  );
}

class _FlipSlot extends ParentDataWidget<_FlipData> {
  const _FlipSlot({super.key, required this.id, required this.leaving, required super.child});
  final String id;
  final bool leaving;

  @override
  void applyParentData(RenderObject renderObject) {
    final data = renderObject.parentData! as _FlipData;
    if (data.id == id && data.leaving == leaving) return;
    data.id = id;
    data.leaving = leaving;
    renderObject.parent?.markNeedsLayout();
  }

  @override
  Type get debugTypicalAncestorWidgetClass => _FlipLayout;
}

class _FlipData extends ContainerBoxParentData<RenderBox> {
  String id = '';
  bool leaving = false;

  /// Laid out before: it has a place to move from.
  bool placed = false;

  /// Its place in the layout, and how far from it it is drawn when the movement starts.
  double y = 0;
  double slide = 0;

  /// Its opacity when the movement starts, and at its end.
  double from = 1;
  double to = 1;

  final layer = LayerHandle<OpacityLayer>();

  @override
  void detach() {
    layer.layer = null;
    super.detach();
  }
}

class _FlipLayout extends MultiChildRenderObjectWidget {
  const _FlipLayout({
    required this.vsync,
    required this.motion,
    required this.scroll,
    required this.anchor,
    required this.padding,
    required this.spacing,
    required this.onSettled,
    required super.children,
  });
  final TickerProvider vsync;
  final ChatMotion motion;
  final ScrollController? scroll;
  final String? Function()? anchor;
  final EdgeInsets padding;
  final double spacing;
  final VoidCallback onSettled;

  @override
  RenderFlipColumn createRenderObject(BuildContext context) => RenderFlipColumn._(this);

  @override
  void updateRenderObject(BuildContext context, RenderFlipColumn renderObject) =>
      renderObject._update(this);
}

/// The render object of a [FlipColumn].
class RenderFlipColumn extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, _FlipData>,
        RenderBoxContainerDefaultsMixin<RenderBox, _FlipData> {
  RenderFlipColumn._(_FlipLayout widget)
    : _motion = widget.motion,
      _scroll = widget.scroll,
      _anchor = widget.anchor,
      _padding = widget.padding,
      _spacing = widget.spacing,
      _onSettled = widget.onSettled {
    _move = AnimationController(vsync: widget.vsync, value: 1, duration: widget.motion.move)
      ..addListener(_tick)
      ..addStatusListener(_status);
  }

  ChatMotion _motion;
  ScrollController? _scroll;
  String? Function()? _anchor;
  EdgeInsets _padding;
  double _spacing;
  VoidCallback _onSettled;
  late final AnimationController _move;
  double? _width;

  void _update(_FlipLayout widget) {
    _motion = widget.motion;
    _move.duration = widget.motion.move;
    _anchor = widget.anchor;
    _onSettled = widget.onSettled;
    if (_scroll != widget.scroll) {
      if (attached) _scroll?.removeListener(markNeedsPaint);
      _scroll = widget.scroll;
      if (attached) _scroll?.addListener(markNeedsPaint);
    }
    if (_padding != widget.padding || _spacing != widget.spacing) {
      _padding = widget.padding;
      _spacing = widget.spacing;
      markNeedsLayout();
    }
  }

  @override
  void attach(PipelineOwner owner) {
    super.attach(owner);
    _scroll?.addListener(markNeedsPaint);
  }

  @override
  void detach() {
    _scroll?.removeListener(markNeedsPaint);
    super.detach();
  }

  @override
  void dispose() {
    _move.dispose();
    var child = firstChild;
    while (child != null) {
      final data = child.parentData! as _FlipData;
      data.layer.layer = null;
      child = data.nextSibling;
    }
    super.dispose();
  }

  @override
  void setupParentData(RenderObject child) {
    if (child.parentData is! _FlipData) child.parentData = _FlipData();
  }

  double get _t => _move.value;

  double _opacityOf(_FlipData data) {
    if (data.from == data.to) return data.to;
    // A gone row is faint by the half of the way; a new one waits for its place a moment.
    final (begin, end) = data.to > data.from ? (0.25, 1.0) : (0.0, 0.5);
    final k = Interval(begin, end, curve: _motion.curve).transform(_t);
    return data.from + (data.to - data.from) * k;
  }

  double _slideOf(_FlipData data) => data.slide * (1 - _motion.curve.transform(_t));

  // The rows' offsets follow the movement, so that hit testing, focus and screen readers find
  // them where they are drawn.
  void _place() {
    var child = firstChild;
    while (child != null) {
      final data = child.parentData! as _FlipData;
      data.offset = Offset(_padding.left, data.y + _slideOf(data));
      child = data.nextSibling;
    }
  }

  void _tick() {
    if (!attached) return;
    _place();
    markNeedsPaint();
  }

  void _status(AnimationStatus status) {
    if (status != AnimationStatus.completed) return;
    markNeedsSemanticsUpdate();
    SchedulerBinding.instance.addPostFrameCallback((_) => _onSettled());
  }

  @override
  void performLayout() {
    final width = constraints.maxWidth;
    final inner = math.max(0.0, width - _padding.horizontal);
    // A new width, or no motion: everything is where it belongs at once.
    final snap = _motion.move == Duration.zero || _width == null || width != _width;
    _width = width;

    final rows = <({RenderBox box, _FlipData data, double drawn, double opacity, double y})>[];
    var y = _padding.top;
    var flow = false;
    var child = firstChild;
    while (child != null) {
      final data = child.parentData! as _FlipData;
      final drawn = data.y + _slideOf(data);
      final opacity = _opacityOf(data);
      child.layout(BoxConstraints.tightFor(width: inner), parentUsesSize: true);
      var at = data.y;
      if (!data.leaving) {
        if (flow) y += _spacing;
        flow = true;
        at = y;
        y += child.size.height;
      }
      rows.add((box: child, data: data, drawn: drawn, opacity: opacity, y: at));
      child = data.nextSibling;
    }
    final content = y + _padding.bottom;
    final (:want, :height) = _target(rows, content, snap);
    size = constraints.constrain(Size(width, height));

    final shift = _correctScroll(want);
    // What is further away than a screen comes from a screen away.
    final far = switch (_scroll) {
      final s? when s.positions.length == 1 && s.position.hasViewportDimension =>
        s.position.viewportDimension,
      _ => double.infinity,
    };

    var moved = false;
    for (final r in rows) {
      final data = r.data;
      final to = data.leaving ? 0.0 : 1.0;
      if (!data.placed) {
        moved = true;
      } else if (to != data.to || (!data.leaving && (r.y - data.y - shift).abs() > 0.5)) {
        moved = true;
      }
    }
    if (snap) {
      for (final r in rows) {
        r.data
          ..y = r.y
          ..slide = 0
          ..to = r.data.leaving ? 0 : 1
          ..from = r.data.leaving ? 0 : 1
          ..placed = true;
      }
      _move.value = 1;
      if (rows.any((r) => r.data.leaving)) {
        SchedulerBinding.instance.addPostFrameCallback((_) => _onSettled());
      }
    } else if (moved) {
      for (final r in rows) {
        final data = r.data;
        if (data.leaving) {
          // Where it is drawn, on screen.
          data
            ..y = data.placed ? r.drawn + shift : r.y
            ..slide = 0
            ..from = data.placed ? r.opacity : 0
            ..to = 0;
        } else {
          data
            ..y = r.y
            ..slide = data.placed ? (r.drawn + shift - r.y).clamp(-far, far) : 0
            ..from = data.placed ? r.opacity : 0
            ..to = 1;
        }
        data.placed = true;
      }
      _move.forward(from: 0);
    } else {
      // Nothing moves that did not already: a movement under way goes on.
      for (final r in rows) {
        r.data.y = r.data.leaving ? r.data.y + shift : r.y;
      }
    }
    _place();
  }

  /// Where the scroll position is to be so that the anchored row stays where it is on screen, and
  /// how tall the column is for that: a list too short to scroll there gets room under it.
  ({double? want, double height}) _target(
    List<({RenderBox box, _FlipData data, double drawn, double opacity, double y})> rows,
    double content,
    bool snap,
  ) {
    final scroll = _scroll;
    if (snap || scroll == null || scroll.positions.length != 1) {
      return (want: null, height: content);
    }
    final position = scroll.position;
    if (!position.hasPixels || !position.hasViewportDimension) {
      return (want: null, height: content);
    }
    var want = position.pixels;
    var height = content;
    final anchored = _anchor?.call();
    if (anchored != null) {
      for (final r in rows) {
        if (r.data.id == anchored && r.data.placed && !r.data.leaving) {
          want += r.y - r.data.y;
          if (want > 0) height = math.max(content, want + position.viewportDimension);
          break;
        }
      }
    }
    final end = math.max(0.0, height - position.viewportDimension);
    // A bounce beyond the ends is the person's own, on its way back.
    if (position.pixels >= 0 && position.pixels <= position.maxScrollExtent + 0.5) {
      want = want.clamp(0.0, end);
    }
    return (want: want, height: height);
  }

  /// Moves the position to [want]; how far that was.
  double _correctScroll(double? want) {
    if (want == null) return 0;
    final position = _scroll!.position;
    final shift = want - position.pixels;
    if (shift.abs() < 0.01) return 0;
    position.correctBy(shift);
    return shift;
  }

  @override
  Size computeDryLayout(BoxConstraints constraints) {
    final inner = math.max(0.0, constraints.maxWidth - _padding.horizontal);
    var height = _padding.vertical;
    var child = firstChild;
    var flow = false;
    while (child != null) {
      final data = child.parentData! as _FlipData;
      if (!data.leaving) {
        if (flow) height += _spacing;
        flow = true;
        height += child.getDryLayout(BoxConstraints.tightFor(width: inner)).height;
      }
      child = data.nextSibling;
    }
    return constraints.constrain(Size(constraints.maxWidth, height));
  }

  @override
  bool get alwaysNeedsCompositing => true;

  @override
  void paint(PaintingContext context, Offset offset) {
    // Only what is in the view is drawn: hundreds of rows cost what a screen of them does.
    var top = double.negativeInfinity;
    var bottom = double.infinity;
    final scroll = _scroll;
    if (scroll != null && scroll.positions.length == 1) {
      final position = scroll.position;
      if (position.hasPixels && position.hasViewportDimension) {
        top = position.pixels - 100;
        bottom = position.pixels + position.viewportDimension + 100;
      }
    }
    var child = firstChild;
    while (child != null) {
      final box = child;
      final data = box.parentData! as _FlipData;
      final opacity = _opacityOf(data);
      final at = data.offset.dy;
      if (opacity > 0.004 && at + box.size.height >= top && at <= bottom) {
        if (opacity >= 0.996) {
          data.layer.layer = null;
          context.paintChild(box, offset + data.offset);
        } else {
          data.layer.layer = context.pushOpacity(
            offset + data.offset,
            (opacity * 255).round(),
            (inner, at) => inner.paintChild(box, at),
            oldLayer: data.layer.layer,
          );
        }
      }
      child = data.nextSibling;
    }
  }

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      defaultHitTestChildren(result, position: position);

  @override
  void visitChildrenForSemantics(RenderObjectVisitor visitor) {
    var child = firstChild;
    while (child != null) {
      final data = child.parentData! as _FlipData;
      if (!data.leaving) visitor(child);
      child = data.nextSibling;
    }
  }

  /// Where each row is drawn now, from the top of the column (tests).
  Map<String, ({double top, double opacity, bool leaving})> get debugRows {
    final out = <String, ({double top, double opacity, bool leaving})>{};
    var child = firstChild;
    while (child != null) {
      final data = child.parentData! as _FlipData;
      out[data.id] = (top: data.offset.dy, opacity: _opacityOf(data), leaving: data.leaving);
      child = data.nextSibling;
    }
    return out;
  }
}
