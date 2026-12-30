// The transcript's scroll position while content arrives: a port of agent-web-ui's
// `follow-scroll.ts` (the rule, pure) and of the React package's `useFollowScroll` (applying it).
//
// Two states. FOLLOWING: the view is at the end and stays there, whatever grows or shrinks.
// READING: the person moved up, and the view is theirs - nothing that arrives moves what they
// read; going back down to the end follows again.
//
// The web sets the position in a layout effect and from a ResizeObserver, before the browser
// paints. Here the position is corrected DURING LAYOUT (`correctForNewDimensions`, the viewport
// lays itself out again at the corrected offset), so no frame is drawn at the old position and
// nothing jumps a frame later; never `jumpTo` / `animateTo` per piece of an answer (a jump also
// ends the person's drag). The position is set at once, never animated: there is no motion to
// reduce.

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

/// A scroller's measures (logical pixels), named as the web's `ScrollMeasure`.
@immutable
class ScrollMeasure {
  const ScrollMeasure({
    required this.scrollTop,
    required this.scrollHeight,
    required this.clientHeight,
  });

  /// A position's measures: the content is `maxScrollExtent + viewportDimension` tall.
  factory ScrollMeasure.of(ScrollMetrics m) => ScrollMeasure(
    scrollTop: m.pixels - m.minScrollExtent,
    scrollHeight: m.maxScrollExtent - m.minScrollExtent + m.viewportDimension,
    clientHeight: m.viewportDimension,
  );

  final double scrollTop;
  final double scrollHeight;
  final double clientHeight;
}

/// How far from the end still counts as "back at the end" when moving down (`FOLLOW_REJOIN_PX`).
const double followRejoinPx = 80;

/// How far above the end a move up must leave the view to count as the person's
/// (`FOLLOW_LEAVE_PX`): under it, the bounce at the end of a touch scroll or a rounding.
const double followLeavePx = 2;

/// How long the parts of a conversation just opened are followed, at most (`OPENED_SETTLE_MS`).
const Duration followOpenedSettle = Duration(seconds: 10);

/// How far the view is from the end (`endGap`).
double endGap(ScrollMeasure m) => m.scrollHeight - m.scrollTop - m.clientHeight;

/// The furthest position the view had a reason to be at: its own, or the end (a bounce is beyond).
double _reach(ScrollMeasure m) =>
    math.min(m.scrollTop, math.max(0, m.scrollHeight - m.clientHeight));

/// Whether the view follows after a move (`followsAfterScroll`): `before` is what the scroller
/// measured when it was last looked at, `now` what it measures after the move.
///
/// - The content or the box changed size since: the move is the layout's - nothing changes.
/// - A move up that leaves the end: the person reads - stop following.
/// - A move down that ends near the end: follow again.
bool followsAfterScroll(bool following, ScrollMeasure before, ScrollMeasure now) {
  if (before.scrollHeight != now.scrollHeight || before.clientHeight != now.clientHeight) {
    return following;
  }
  if (now.scrollTop < _reach(before) - followLeavePx) return false;
  if (now.scrollTop > before.scrollTop) return endGap(now) < followRejoinPx ? true : following;
  return following;
}

/// What the person is looking at: boxes in the view, and where each of them was IN THE CONTENT
/// (not on the screen: the person's own scrolling since is no shift to undo).
class _Anchor {
  _Anchor(this.marks);

  /// In order of preference (the smallest first): the first one still drawn is kept in place.
  final List<({RenderBox box, double at})> marks;
}

/// Where a box is in the scrolled content: its offsets up to the list's item, and the item's
/// offset in the list. Read from the parents' layout data only, never a size or a paint transform
/// (neither may be read while the viewport lays itself out); null when the box is not in a list.
double? _contentY(RenderBox box) {
  var y = 0.0;
  RenderObject node = box;
  while (true) {
    final parent = node.parent;
    if (parent == null) return null;
    if (parent is RenderSliverMultiBoxAdaptor && node is RenderBox) {
      final at = parent.childScrollOffset(node);
      return at == null ? null : y + at;
    }
    if (parent is! RenderBox) return null;
    // A proxy keeps its child where it is (its parent data has no offset).
    final data = node.parentData;
    if (data is BoxParentData) y += data.offset.dy;
    node = parent;
  }
}

/// The transcript's [ScrollController] (`useFollowScroll`): follows the end while the view is
/// there, leaves a person who moved up where they read. [MessageList] drives it:
///
/// - [live]: content is arriving (a run is under way) - every change of size is followed;
/// - [turn]: the person sent a message - the view goes to the end, wherever they were reading;
/// - [opened]: a conversation was READ BACK onto the screen - shown at its end, and its parts
///   that keep arriving with no run (pictures) are followed until the person touches the
///   transcript ([touched]) or [followOpenedSettle] passes;
/// - [rendered]: the transcript was built again this frame (not only a part that grew by itself:
///   while nothing arrives, a part that grows by itself - an activity the person opened -
///   unfolds where it is, and the view stops following, as if they had moved up).
class FollowScrollController extends ScrollController {
  FollowScrollController({this.live = true, super.initialScrollOffset, super.debugLabel});

  /// Whether the view follows the end.
  bool get following => _following;
  bool _following = true;

  /// Content is arriving (a run is under way).
  bool live;

  bool _settling = false;
  bool _rendered = false;
  Timer? _settle;
  ScrollMeasure? _last;
  _Anchor? _anchor;
  bool _capturing = false;

  /// The person's own message: the view goes to the end.
  void turn() {
    _following = true;
    _anchor = null;
    _relayout();
  }

  /// Another conversation is drawn: shown at its end, and followed while its parts arrive.
  void opened() {
    _following = true;
    _anchor = null;
    _settling = true;
    _settle?.cancel();
    _settle = Timer(followOpenedSettle, () => _settling = false);
    _relayout();
  }

  /// The person touched the transcript (a press, the wheel): what was opened has settled.
  void touched() {
    _settling = false;
    _settle?.cancel();
  }

  /// The view is moved somewhere on purpose (a search result's message): nothing pulls it back
  /// to the end.
  void release() {
    _following = false;
    _settling = false;
    _settle?.cancel();
    _anchor = null;
  }

  /// The transcript was built again: what changes size in this frame is what arrived.
  void rendered() {
    if (_rendered) return;
    _rendered = true;
    SchedulerBinding.instance.addPostFrameCallback((_) => _rendered = false);
  }

  void _relayout() {
    for (final p in positions) {
      if (p is _FollowScrollPosition) p._relayout();
    }
  }

  @override
  ScrollPosition createScrollPosition(
    ScrollPhysics physics,
    ScrollContext context,
    ScrollPosition? oldPosition,
  ) => _FollowScrollPosition(
    follow: this,
    physics: physics,
    context: context,
    oldPosition: oldPosition,
    initialPixels: initialScrollOffset,
    keepScrollOffset: keepScrollOffset,
    debugLabel: debugLabel,
  );

  @override
  void dispose() {
    _settle?.cancel();
    _anchor = null;
    super.dispose();
  }

  /// After the frame: what the person is looking at, while they read (`anchorOf`).
  void _captureLater(_FollowScrollPosition position) {
    if (_following) {
      _anchor = null;
      return;
    }
    if (_capturing) return;
    _capturing = true;
    SchedulerBinding.instance.addPostFrameCallback((_) {
      _capturing = false;
      if (_following || !position.hasPixels) return;
      _anchor = position._anchorOf();
    });
  }
}

class _FollowScrollPosition extends ScrollPositionWithSingleContext {
  _FollowScrollPosition({
    required this.follow,
    required super.physics,
    required super.context,
    super.oldPosition,
    super.initialPixels,
    super.keepScrollOffset,
    super.debugLabel,
  }) {
    addListener(_moved);
  }

  final FollowScrollController follow;
  RenderViewportBase? _viewport;

  /// The viewport this position scrolls (found once, under the scrollable).
  RenderViewportBase? get _view {
    final known = _viewport;
    if (known != null && known.attached && identical(known.offset, this)) return known;
    _viewport = null;
    RenderViewportBase? found;
    void visit(RenderObject o) {
      if (found != null) return;
      if (o is RenderViewportBase && identical(o.offset, this)) {
        found = o;
        return;
      }
      o.visitChildren(visit);
    }

    final root = context.storageContext.findRenderObject();
    if (root != null) visit(root);
    return _viewport = found;
  }

  void _relayout() {
    final v = _view;
    if (v != null && v.attached) v.markNeedsLayout();
  }

  /// A move (the person's drag, fling, wheel; a host's jump). Layout corrections do not notify.
  void _moved() {
    if (!hasContentDimensions || !hasPixels) return;
    final now = ScrollMeasure.of(this);
    final before = follow._last ?? now;
    // Unlike in a browser, a move here is never the layout's (a correction during layout does not
    // notify): it is the person's or the host's own (`ensureVisible`), and it ends the settling
    // of what was opened.
    follow.touched();
    follow._following = followsAfterScroll(follow._following, before, now);
    // A move up that leaves the view more than the bounce allowance above the end is the
    // person's, however small each step of it was: a slow drag, or the tail of a fling, moves a
    // pixel a frame - each step under the allowance, together far from the end.
    if (now.scrollTop < before.scrollTop && endGap(now) > followLeavePx) follow._following = false;
    follow._last = now;
    follow._captureLater(this);
  }

  @override
  bool applyContentDimensions(double minScrollExtent, double maxScrollExtent) {
    final first = !haveDimensions;
    if (!super.applyContentDimensions(minScrollExtent, maxScrollExtent)) return false;
    // The first layout (a conversation drawn): at its end.
    if (first && follow._following && maxScrollExtent - pixels > 0.5) {
      correctPixels(maxScrollExtent);
      return false;
    }
    follow._last = ScrollMeasure.of(this);
    follow._captureLater(this);
    return true;
  }

  @override
  bool correctForNewDimensions(ScrollMetrics oldPosition, ScrollMetrics newPosition) {
    final f = follow;
    final end = newPosition.maxScrollExtent;
    if (f._following) {
      final arriving = f._rendered || f.live || f._settling;
      if (arriving || oldPosition.viewportDimension != newPosition.viewportDimension) {
        // Only the viewport changed (the keyboard), nothing arrived: the view keeps its distance
        // from the end. The person may be a pixel or two into a move up - an iOS keyboard's inset
        // moves the viewport by a fraction of a pixel from frame to frame, and pulled back to the
        // end in every frame, a slow drag or fling up from the end never left it.
        final keep = arriving
            ? 0.0
            : math.max(0.0, oldPosition.maxScrollExtent - oldPosition.pixels);
        final target = end - keep;
        // Only ever forward while the person moves: a position beyond the end is a touch
        // scroll's bounce, on its way back. Untouched, a transcript that got shorter keeps its
        // end at the bottom too.
        if (target - pixels > 0.5 || (pixels - end > 0.5 && !(activity?.isScrolling ?? false))) {
          correctPixels(target);
          return false;
        }
        return true;
      }
      // Nothing arrives, and a part grew by itself: the person's own doing - it unfolds where
      // it is, and the view is theirs, as if they had moved up.
      if (end - pixels > 0.5) f._following = false;
      return super.correctForNewDimensions(oldPosition, newPosition);
    }
    // Reading: what they read is put back where it was (a part above it grew or folded).
    final shift = _anchorShift();
    if (shift != null && pixels >= newPosition.minScrollExtent && pixels <= end) {
      final target = math.min(end, math.max(newPosition.minScrollExtent, pixels + shift));
      if ((target - pixels).abs() > 0.5) {
        correctPixels(target);
        return false;
      }
    }
    return super.correctForNewDimensions(oldPosition, newPosition);
  }

  /// How far the first mark still drawn moved in the content since it was seen.
  double? _anchorShift() {
    final a = follow._anchor;
    if (a == null) return null;
    for (final m in a.marks) {
      if (!m.box.attached) continue;
      final y = _contentY(m.box);
      if (y != null) return y - m.at;
    }
    return null;
  }

  /// A few points down the middle of the top of the view; of what is under each, the smallest
  /// box (a line of text, not the message around it). Several, so that one which goes away (the
  /// activity, which folds when the run ends) leaves the next.
  _Anchor? _anchorOf() {
    final v = _view;
    if (v == null || !v.attached || !v.hasSize) return null;
    final size = v.size;
    if (size.isEmpty) return null;
    final marks = <({RenderBox box, double at, double height})>[];
    for (final dy in const [8.0, 24.0, 48.0, 80.0, 120.0, 180.0]) {
      if (dy >= size.height) break;
      final result = BoxHitTestResult();
      v.hitTest(result, position: Offset(size.width / 2, dy));
      for (final entry in result.path) {
        final target = entry.target;
        if (target is! RenderBox || identical(target, v) || !target.hasSize) continue;
        if (target.size.height <= 0) continue;
        final at = _contentY(target);
        if (at != null && !marks.any((m) => identical(m.box, target))) {
          marks.add((box: target, at: at, height: target.size.height));
        }
        break;
      }
    }
    if (marks.isEmpty) return null;
    marks.sort((a, b) => a.height.compareTo(b.height));
    return _Anchor([for (final m in marks) (box: m.box, at: m.at)]);
  }

  @override
  void dispose() {
    removeListener(_moved);
    super.dispose();
  }
}
