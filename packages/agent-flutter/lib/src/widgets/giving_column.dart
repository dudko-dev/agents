// A column in which one part gives way: the others take what they need, it takes what they leave
// (`flex: 0 1 auto` beside `flex: none`). What a `Column` cannot say: its flexible parts share
// the room equally, whatever they need.

import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

/// [children] under each other, [gap] apart (a part without height has no gap). The one at
/// [gives] is offered what the others leave, at least [least]; the others at most what leaves it
/// that much. Room left over is given to the part at [grows], which stands in the middle of it.
class GivingColumn extends MultiChildRenderObjectWidget {
  const GivingColumn({
    super.key,
    required this.gives,
    this.grows,
    this.gap = 0,
    this.least = 0,
    this.room,
    this.align = CrossAxisAlignment.stretch,
    required super.children,
  });
  final int gives;
  final int? grows;
  final double gap;
  final double least;

  /// The height to share; null: the constraint's. Where the parts need more (inside a scroller),
  /// the column is higher than this.
  final double? room;

  /// `stretch`, `center` or `start`.
  final CrossAxisAlignment align;

  @override
  RenderGivingColumn createRenderObject(BuildContext context) =>
      RenderGivingColumn()..set(this, Directionality.of(context));

  @override
  void updateRenderObject(BuildContext context, RenderGivingColumn renderObject) =>
      renderObject.set(this, Directionality.of(context));
}

class _Data extends ContainerBoxParentData<RenderBox> {}

/// [GivingColumn]'s render object.
class RenderGivingColumn extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, _Data>,
        RenderBoxContainerDefaultsMixin<RenderBox, _Data> {
  late GivingColumn _w;
  late TextDirection _direction;

  void set(GivingColumn widget, TextDirection direction) {
    _w = widget;
    _direction = direction;
    markNeedsLayout();
  }

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! _Data) child.parentData = _Data();
  }

  Size _lay(BoxConstraints constraints, ChildLayouter lay, {bool place = false}) {
    final parts = getChildrenAsList();
    final room = _w.room ?? constraints.maxHeight;
    final wide = _w.align == CrossAxisAlignment.stretch && constraints.hasBoundedWidth;
    BoxConstraints within(double height) => BoxConstraints(
      minWidth: wide ? constraints.maxWidth : 0,
      maxWidth: constraints.maxWidth,
      maxHeight: math.max(0, height),
    );
    final sizes = List.filled(parts.length, Size.zero);
    var used = 0.0;
    var shown = 0;
    for (var i = 0; i < parts.length; i++) {
      if (i == _w.gives) continue;
      sizes[i] = lay(parts[i], within(_w.room != null ? double.infinity : room - used - _w.least));
      if (sizes[i].height <= 0) continue;
      used += sizes[i].height + _w.gap;
      shown++;
    }
    if (_w.gives < parts.length) {
      final left = math.max(room - used, _w.least);
      final size = lay(parts[_w.gives], within(left));
      sizes[_w.gives] = size;
      if (size.height > 0) {
        used += size.height + _w.gap;
        shown++;
      }
    }
    if (shown > 0) used -= _w.gap;
    final grows = _w.grows;
    final extra = grows != null && room.isFinite ? math.max(0.0, room - used) : 0.0;
    final width = constraints.hasBoundedWidth
        ? constraints.maxWidth
        : sizes.fold(0.0, (w, s) => math.max(w, s.width));
    if (place) {
      var y = 0.0;
      for (var i = 0; i < parts.length; i++) {
        final s = sizes[i];
        if (i == grows) y += extra / 2;
        final start = _direction == TextDirection.rtl ? width - s.width : 0.0;
        (parts[i].parentData! as _Data).offset = Offset(
          _w.align == CrossAxisAlignment.center ? (width - s.width) / 2 : start,
          y,
        );
        if (i == grows) y += extra / 2;
        if (s.height > 0) y += s.height + _w.gap;
      }
    }
    return constraints.constrain(Size(width, used + extra));
  }

  @override
  void performLayout() => size = _lay(constraints, ChildLayoutHelper.layoutChild, place: true);

  @override
  Size computeDryLayout(BoxConstraints constraints) =>
      _lay(constraints, ChildLayoutHelper.dryLayoutChild);

  @override
  void paint(PaintingContext context, Offset offset) => defaultPaint(context, offset);

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      defaultHitTestChildren(result, position: position);
}
