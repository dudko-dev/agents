// The chat header's row (`.awr-chat__header`): its parts in a line, 8 px apart, the title taking
// the room left - and, where a phone has no room for all of them, lower-priority parts giving way
// as the web's do (the title and the host's brand cut with an ellipsis - `min-width: 0`,
// `text-overflow: ellipsis` -, the conversation's total dropped part by part from its end).
// With room for everything it lays the parts out exactly as a `Row` did.

import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:material_ui/material_ui.dart';

/// What a part of the header does when the row is too narrow for all of them.
enum HeaderFit {
  /// Always at its own width (a button, the status dot).
  fixed,

  /// The title: whatever room is left; cut first.
  fill,

  /// Cut to the room left after the parts that drop out are gone (a host's brand).
  shrink,

  /// Left out first when the row is too narrow (the conversation's total).
  drop,
}

/// A part of [HeaderRow].
class HeaderPart extends ParentDataWidget<HeaderPartData> {
  const HeaderPart({super.key, required this.fit, this.joined = false, required super.child});
  final HeaderFit fit;

  /// Next to the part before it, without the row's gap: the two read as one line.
  final bool joined;

  @override
  void applyParentData(RenderObject renderObject) {
    final data = renderObject.parentData! as HeaderPartData;
    if (data.fit != fit || data.joined != joined) {
      data
        ..fit = fit
        ..joined = joined;
      renderObject.parent?.markNeedsLayout();
    }
  }

  @override
  Type get debugTypicalAncestorWidgetClass => HeaderRow;
}

/// The header's parts in a line, [gap] apart, vertically centred. A child that is not a
/// [HeaderPart] is [HeaderFit.fixed].
class HeaderRow extends MultiChildRenderObjectWidget {
  const HeaderRow({super.key, required this.gap, super.children});
  final double gap;

  @override
  RenderObject createRenderObject(BuildContext context) =>
      RenderHeaderRow(gap, Directionality.of(context));

  @override
  void updateRenderObject(BuildContext context, RenderHeaderRow renderObject) {
    renderObject
      ..gap = gap
      ..textDirection = Directionality.of(context);
  }
}

/// [HeaderRow]'s data on a part.
class HeaderPartData extends ContainerBoxParentData<RenderBox> {
  HeaderFit fit = HeaderFit.fixed;
  bool joined = false;
  bool shown = true;
}

/// [HeaderRow]'s render object.
class RenderHeaderRow extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, HeaderPartData>,
        RenderBoxContainerDefaultsMixin<RenderBox, HeaderPartData> {
  RenderHeaderRow(this._gap, this._textDirection);

  double _gap;
  set gap(double v) {
    if (v == _gap) return;
    _gap = v;
    markNeedsLayout();
  }

  TextDirection _textDirection;
  set textDirection(TextDirection v) {
    if (v == _textDirection) return;
    _textDirection = v;
    markNeedsLayout();
  }

  /// The gap before each of [parts] but the first.
  double _gaps(Iterable<RenderBox> parts) =>
      _gap * parts.skip(1).where((c) => !_data(c).joined).length;

  bool _clipped = false;

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! HeaderPartData) child.parentData = HeaderPartData();
  }

  List<RenderBox> get _children {
    final out = <RenderBox>[];
    var child = firstChild;
    while (child != null) {
      out.add(child);
      child = childAfter(child);
    }
    return out;
  }

  static HeaderPartData _data(RenderBox c) => c.parentData! as HeaderPartData;

  @override
  void performLayout() {
    final children = _children;
    final loose = BoxConstraints(maxHeight: constraints.maxHeight);
    // Each part at its own width (as a Row lays out a part without a flex); the title at none.
    final natural = <RenderBox, double>{};
    for (final c in children) {
      final d = _data(c)..shown = true;
      if (d.fit == HeaderFit.fill) {
        natural[c] = 0;
      } else {
        c.layout(loose, parentUsesSize: true);
        natural[c] = c.size.width;
      }
    }
    double used() {
      final shown = children.where((c) => _data(c).shown).toList();
      return shown.fold<double>(0, (sum, c) => sum + natural[c]!) + _gaps(shown);
    }

    final width = constraints.hasBoundedWidth ? constraints.maxWidth : used();
    // Too narrow: the parts that drop out go first, the last of them first...
    for (final c in children.reversed) {
      if (used() <= width) break;
      if (_data(c).fit == HeaderFit.drop) _data(c).shown = false;
    }
    // ...then the parts that shrink are cut, the last of them first.
    var excess = used() - width;
    for (final c in children.reversed) {
      if (excess <= 0) break;
      if (_data(c).fit != HeaderFit.shrink || !_data(c).shown) continue;
      final cap = math.max(0.0, natural[c]! - excess);
      c.layout(loose.copyWith(maxWidth: cap), parentUsesSize: true);
      excess -= natural[c]! - c.size.width;
      natural[c] = c.size.width;
    }
    // The title takes what is left.
    final left = math.max(0.0, width - used());
    var height = 0.0;
    for (final c in children) {
      final d = _data(c);
      if (!d.shown) {
        c.layout(const BoxConstraints.tightFor(width: 0, height: 0));
        continue;
      }
      if (d.fit == HeaderFit.fill) {
        c.layout(loose.copyWith(minWidth: left, maxWidth: left), parentUsesSize: true);
        natural[c] = left;
      }
      height = math.max(height, c.size.height);
    }
    size = constraints.constrain(Size(width, height));
    _clipped = used() > size.width + 0.5;
    var x = 0.0;
    var first = true;
    final rtl = _textDirection == TextDirection.rtl;
    for (final c in children) {
      final d = _data(c);
      if (!d.shown) {
        d.offset = Offset.zero;
        continue;
      }
      final w = natural[c]!;
      if (!first && !d.joined) x += _gap;
      first = false;
      final dy = (size.height - c.size.height) / 2;
      d.offset = Offset(rtl ? size.width - x - w : x, dy);
      x += w;
    }
  }

  // Intrinsics: every part side by side (what the row asks for room for).
  @override
  double computeMinIntrinsicWidth(double height) => 0;

  @override
  double computeMaxIntrinsicWidth(double height) {
    final children = _children;
    return children.fold<double>(0, (s, c) => s + c.getMaxIntrinsicWidth(height)) + _gaps(children);
  }

  @override
  double computeMinIntrinsicHeight(double width) =>
      _children.fold<double>(0, (h, c) => math.max(h, c.getMinIntrinsicHeight(double.infinity)));

  @override
  double computeMaxIntrinsicHeight(double width) =>
      _children.fold<double>(0, (h, c) => math.max(h, c.getMaxIntrinsicHeight(double.infinity)));

  @override
  Size computeDryLayout(BoxConstraints constraints) {
    final loose = BoxConstraints(maxHeight: constraints.maxHeight);
    var height = 0.0;
    var width = 0.0;
    final children = _children;
    for (final c in children) {
      final s = c.getDryLayout(loose);
      height = math.max(height, s.height);
      if (_data(c).fit != HeaderFit.fill) width += s.width;
    }
    width += _gaps(children);
    return constraints.constrain(
      Size(constraints.hasBoundedWidth ? constraints.maxWidth : width, height),
    );
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    void paintShown(PaintingContext context, Offset offset) {
      for (final c in _children) {
        final d = _data(c);
        if (d.shown) context.paintChild(c, d.offset + offset);
      }
    }

    // Only when even the parts that cannot shrink are wider than the row: cut at its edge.
    if (_clipped) {
      _clip.layer = context.pushClipRect(
        needsCompositing,
        offset,
        Offset.zero & size,
        paintShown,
        oldLayer: _clip.layer,
      );
    } else {
      _clip.layer = null;
      paintShown(context, offset);
    }
  }

  final _clip = LayerHandle<ClipRectLayer>();

  @override
  void dispose() {
    _clip.layer = null;
    super.dispose();
  }

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) {
    for (final c in _children.reversed) {
      final d = _data(c);
      if (!d.shown) continue;
      final hit = result.addWithPaintOffset(
        offset: d.offset,
        position: position,
        hitTest: (result, transformed) => c.hitTest(result, position: transformed),
      );
      if (hit) return true;
    }
    return false;
  }

  @override
  void visitChildrenForSemantics(RenderObjectVisitor visitor) {
    for (final c in _children) {
      if (_data(c).shown) visitor(c);
    }
  }
}
