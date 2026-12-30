// The composer's field and toolbar as one layout: the toolbar under the field, or, in a low chat
// with room for it, around the field in its own row. The same widgets either way, so the field
// keeps its focus and caret while the two swap, and they move there softly. Where the toolbar
// has no room for every part, parts give way: the model's name is cut, then the chips lose their
// words, then the run's clock, the model and the "/" button leave. Send and Stop stay.

import 'dart:math' as math;
import 'dart:ui' show lerpDouble;

import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:material_ui/material_ui.dart';

/// Where a part goes: the field, the toolbar's start, its middle, its end.
enum DeckRole { field, lead, middle, end }

/// What a toolbar part does when the row has no room for all of them.
enum DeckGive {
  /// Always whole.
  keep,

  /// The "/" button: the last to leave.
  command,

  /// The run's clock: the first to leave.
  clock,

  /// A chip whose words go before the chip does ([DeckWords]).
  words,

  /// The model's chip: its name is cut, and it leaves when there is no room for any.
  name,

  /// A host's flexible part: what is left.
  rest,
}

/// The narrowest field beside the toolbar: under it the toolbar goes below the field.
const deckFieldMin = 160.0;

/// A part of [ComposerDeck].
class DeckPart extends ParentDataWidget<DeckData> {
  const DeckPart({
    super.key,
    required this.role,
    this.give = DeckGive.keep,
    this.snug,
    required super.child,
  });
  final DeckRole role;
  final DeckGive give;

  /// The width of a chip's icons alone: what a touch target wider than them gives up first.
  final double? snug;

  @override
  void applyParentData(RenderObject renderObject) {
    final data = renderObject.parentData! as DeckData;
    if (data.role != role || data.give != give || data.snug != snug) {
      data
        ..role = role
        ..give = give
        ..snug = snug;
      renderObject.parent?.markNeedsLayout();
    }
  }

  @override
  Type get debugTypicalAncestorWidgetClass => ComposerDeck;
}

/// The field and the toolbar of the composer; [inRow]: the toolbar beside the field where it fits.
class ComposerDeck extends StatefulWidget {
  const ComposerDeck({
    super.key,
    required this.inRow,
    required this.wordless,
    required this.space,
    required this.duration,
    required this.curve,
    required this.children,
  });
  final bool inRow;

  /// The width of a chip without its words.
  final double wordless;

  /// Between the field and the toolbar under it.
  final double space;
  final Duration duration;
  final Curve curve;
  final List<DeckPart> children;

  @override
  State<ComposerDeck> createState() => _ComposerDeckState();
}

class _ComposerDeckState extends State<ComposerDeck> with SingleTickerProviderStateMixin {
  @override
  Widget build(BuildContext context) => _Deck(vsync: this, deck: widget);
}

class _Deck extends MultiChildRenderObjectWidget {
  _Deck({required this.vsync, required this.deck}) : super(children: deck.children);
  final TickerProvider vsync;
  final ComposerDeck deck;

  @override
  RenderComposerDeck createRenderObject(BuildContext context) =>
      RenderComposerDeck(vsync: vsync, textDirection: Directionality.of(context))..configure(deck);

  @override
  void updateRenderObject(BuildContext context, RenderComposerDeck renderObject) => renderObject
    ..textDirection = Directionality.of(context)
    ..configure(deck);
}

/// [ComposerDeck]'s data on a part.
class DeckData extends ContainerBoxParentData<RenderBox> {
  DeckRole role = DeckRole.lead;
  DeckGive give = DeckGive.keep;
  double? snug;
  bool shown = true;
}

/// [ComposerDeck]'s render object.
class RenderComposerDeck extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, DeckData>,
        RenderBoxContainerDefaultsMixin<RenderBox, DeckData> {
  RenderComposerDeck({required TickerProvider vsync, required TextDirection textDirection})
    : _textDirection = textDirection {
    _moving = AnimationController(vsync: vsync)..addListener(_moved);
  }

  static const _gap = 2.0;

  late final AnimationController _moving;
  // Where the toolbar is on its way to: 1 in the field's row, 0 under it. Null before a layout.
  double? _to;
  double _drawn = 0;
  Curve _curve = Curves.linear;

  bool _inRow = false;
  double _wordless = 32;
  double _space = 6;

  TextDirection _textDirection;
  set textDirection(TextDirection v) {
    if (v == _textDirection) return;
    _textDirection = v;
    markNeedsLayout();
  }

  void configure(ComposerDeck deck) {
    _curve = deck.curve;
    _moving.duration = deck.duration;
    if (deck.inRow != _inRow || deck.wordless != _wordless || deck.space != _space) {
      _inRow = deck.inRow;
      _wordless = deck.wordless;
      _space = deck.space;
      markNeedsLayout();
    }
  }

  void _moved() {
    if (_moving.value != _drawn) markNeedsLayout();
  }

  @override
  void dispose() {
    _moving.dispose();
    super.dispose();
  }

  @override
  void detach() {
    _moving.stop();
    super.detach();
  }

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! DeckData) child.parentData = DeckData();
  }

  static DeckData _data(RenderBox c) => c.parentData! as DeckData;

  @override
  void performLayout() {
    final width = constraints.maxWidth;
    final field = <RenderBox>[];
    final tools = <RenderBox>[];
    var child = firstChild;
    while (child != null) {
      (_data(child).role == DeckRole.field ? field : tools).add(child);
      child = childAfter(child);
    }
    final loose = BoxConstraints(maxWidth: width);
    final widths = <RenderBox, double>{};
    for (final c in tools) {
      _data(c).shown = true;
      c.layout(loose, parentUsesSize: true);
      widths[c] = c.size.width;
    }

    double total() {
      var sum = 0.0;
      var parts = 0;
      for (final c in tools) {
        if (!_data(c).shown || widths[c]! <= 0) continue;
        sum += widths[c]!;
        parts++;
      }
      return sum + _gap * math.max(0, parts - 1);
    }

    void cut(RenderBox c, double to) {
      c.layout(BoxConstraints(maxWidth: math.max(0, to)), parentUsesSize: true);
      widths[c] = c.size.width;
    }

    Iterable<RenderBox> giving(DeckGive give) =>
        tools.where((c) => _data(c).give == give && _data(c).shown);

    final natural = {for (final c in tools) c: widths[c]!};

    // The least the toolbar takes beside a field: decides whether it fits in the field's row.
    var least = 0.0;
    for (final c in tools) {
      least += switch (_data(c).give) {
        DeckGive.clock || DeckGive.rest => 0,
        DeckGive.words => widths[c]! == 0 ? 0 : math.min(widths[c]!, _wordless) + _gap,
        DeckGive.name => math.min(widths[c]!, 56) + _gap,
        _ => widths[c]! + _gap,
      };
    }
    final row = _inRow && field.isNotEmpty && width - least - _gap >= deckFieldMin;
    // In the row the field has the larger share where there is one.
    final fieldWish = math.max(deckFieldMin, math.min(width * 0.42, 320.0));
    final room = row ? math.max(least, width - fieldWish - 2 * _gap) : width;

    void fit() {
      // First the air of a touch target around a chip's icons.
      for (final c in giving(DeckGive.words)) {
        if (total() <= room) return;
        final snug = _data(c).snug;
        if (snug != null && widths[c]! > snug && widths[c]! <= 44) {
          cut(c, math.max(snug, widths[c]! - (total() - room)));
        }
      }
      for (final c in giving(DeckGive.name)) {
        if (total() <= room) return;
        cut(c, math.max(math.min(natural[c]!, 120), widths[c]! - (total() - room)));
      }
      for (final c in giving(DeckGive.words)) {
        if (total() <= room) return;
        if (widths[c]! > _wordless) cut(c, _wordless);
      }
      for (final c in giving(DeckGive.name)) {
        if (total() <= room) return;
        cut(c, math.max(math.min(natural[c]!, 56), widths[c]! - (total() - room)));
      }
      for (final give in [DeckGive.clock, DeckGive.name, DeckGive.command]) {
        for (final c in giving(give).toList()) {
          if (total() <= room) return;
          _data(c).shown = false;
        }
      }
    }

    fit();
    // What is left over goes back: to a chip its words (the consent mode first), then to the
    // model's name, then to a host's flexible part.
    for (final c in giving(DeckGive.words).toList().reversed) {
      if (widths[c]! < natural[c]! && total() - widths[c]! + natural[c]! <= room) {
        cut(c, natural[c]!);
      }
    }
    for (final c in giving(DeckGive.name)) {
      final free = room - total();
      if (free > 0 && widths[c]! < natural[c]!) cut(c, math.min(natural[c]!, widths[c]! + free));
    }
    for (final c in giving(DeckGive.rest)) {
      cut(c, widths[c]! + room - total());
    }

    final bar = tools.fold<double>(
      0,
      (h, c) => _data(c).shown && widths[c]! > 0 ? math.max(h, c.size.height) : h,
    );
    double side(DeckRole role) {
      var sum = 0.0;
      for (final c in tools) {
        final d = _data(c);
        if (d.role == role && d.shown && widths[c]! > 0) sum += widths[c]! + _gap;
      }
      return sum;
    }

    final lead = side(DeckRole.lead);
    final middle = side(DeckRole.middle);
    final end = side(DeckRole.end);

    // The first layout is where it is; a later change moves there.
    final to = row ? 1.0 : 0.0;
    if (to != _to) {
      final first = _to == null;
      _to = to;
      if (first || _moving.duration == Duration.zero) {
        _moving.stop();
        _drawn = to;
        _moving.value = to;
      } else {
        // Not during this layout: a ticker's first value arrives at once.
        SchedulerBinding.instance.addPostFrameCallback((_) {
          if (attached) _moving.animateTo(to, curve: Curves.linear);
        });
      }
    }
    _drawn = _moving.value;
    final t = _curve.transform(_moving.value);

    // The field: the whole width, or what the toolbar leaves in its row.
    final rowWidth = row ? math.max(0.0, width - lead - middle - end) : width;
    final fieldWidth = lerpDouble(width, rowWidth, t)!;
    var fieldHeight = 0.0;
    for (final c in field) {
      c.layout(BoxConstraints.tightFor(width: fieldWidth), parentUsesSize: true);
      fieldHeight = math.max(fieldHeight, c.size.height);
    }
    final under = fieldHeight + _space + bar;
    final beside = math.max(fieldHeight, bar);
    final height = lerpDouble(under, beside, t)!;
    size = constraints.constrain(Size(width, height));

    final rtl = _textDirection == TextDirection.rtl;
    void place(RenderBox c, double x, double y) =>
        _data(c).offset = Offset(rtl ? size.width - x - c.size.width : x, y);

    for (final c in field) {
      place(c, row ? lead * t : 0, (beside - fieldHeight) / 2 * t);
    }
    // Under the field the toolbar is its own line; beside it, on the field's last line.
    final barTop = lerpDouble(fieldHeight + _space, beside - bar, t)!;
    // Under the field the middle follows the start; beside it, the field.
    final shift = row ? (width - end - middle + _gap - lead) * t : 0.0;
    var atStart = 0.0;
    var atMiddle = lead;
    var atEnd = width - end + _gap;
    for (final c in tools) {
      final d = _data(c);
      final y = barTop + (bar - c.size.height) / 2;
      if (!d.shown || widths[c]! <= 0) {
        place(c, 0, y);
        continue;
      }
      switch (d.role) {
        case DeckRole.middle:
          place(c, atMiddle + shift, y);
          atMiddle += widths[c]! + _gap;
        case DeckRole.end:
          place(c, atEnd, y);
          atEnd += widths[c]! + _gap;
        case DeckRole.lead || DeckRole.field:
          place(c, atStart, y);
          atStart += widths[c]! + _gap;
      }
    }
  }

  Iterable<RenderBox> get _shown sync* {
    var child = firstChild;
    while (child != null) {
      if (_data(child).shown) yield child;
      child = childAfter(child);
    }
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    for (final c in _shown) {
      context.paintChild(c, _data(c).offset + offset);
    }
  }

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) {
    for (final c in _shown.toList().reversed) {
      final hit = result.addWithPaintOffset(
        offset: _data(c).offset,
        position: position,
        hitTest: (result, at) => c.hitTest(result, position: at),
      );
      if (hit) return true;
    }
    return false;
  }

  @override
  void visitChildrenForSemantics(RenderObjectVisitor visitor) => _shown.forEach(visitor);
}
