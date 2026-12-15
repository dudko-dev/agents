// The targets the chat is held to: the web chat's own sizes on a touch screen (agent-web-ui's
// `styles.css`, `@media (pointer: coarse)`) - 38 px icon buttons and Send, 34 px toolbar chips,
// 44 px in a narrow panel and for a question's options, 40 px for a question's and a form's
// buttons. The smallest of them is the bound: a plain button (`.awr-btn`: 4 + a 13 px line + 4 and
// its border) is 30 px high, and a chip that shows only its icon on a narrow composer 28 px wide
// (14 + 2 x 6 + its 1 px border).

import 'package:flutter/semantics.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

const webTapTargetGuideline = _WebTargets();

class _WebTargets extends MinimumTapTargetGuideline {
  const _WebTargets()
    : super(
        size: const Size(28, 30),
        link: 'https://github.com/dudko-dev/agents/blob/main/packages/agent-web-ui/src/styles.css',
      );

  // A line of text that unfolds what is under it (the web's `<summary>`: "Plan", a tool call's
  // row) is a target in a line of text, as a link is: it has the line's height, on the web too.
  @override
  bool shouldSkipNode(SemanticsNode node) {
    if (super.shouldSkipNode(node)) return true;
    final data = node.getSemanticsData();
    if (data.flagsCollection.isExpanded.toBoolOrNull() != null && node.rect.height < 28) {
      return true;
    }
    return _cutByItsScroller(node);
  }

  // A row at the edge of the list it scrolls in may be cut there (a menu is 280 px at most).
  // Flutter's guideline means to skip such a node, but compares it with its scroller AFTER
  // moving it by the scroller's own offset - a scroller inside a 1 px border is never matched.
  static bool _cutByItsScroller(SemanticsNode node) {
    var bounds = node.rect;
    SemanticsNode? current = node;
    while (current != null) {
      final transform = current.transform;
      if (transform != null) bounds = MatrixUtils.transformRect(transform, bounds);
      final parent = current.parent;
      if (parent != null && parent.flagsCollection.hasImplicitScrolling) {
        final box = parent.rect;
        const gap = 0.001;
        if (bounds.top - box.top <= gap ||
            box.bottom - bounds.bottom <= gap ||
            bounds.left - box.left <= gap ||
            box.right - bounds.right <= gap) {
          return true;
        }
      }
      current = parent;
    }
    return false;
  }
}

/// The run's agents are drawn twice, as on the web: in the answer's activity and in the chip's
/// menu. This is the menu's copy.
Finder inAgentsMenu(Finder what) =>
    find.descendant(of: find.byKey(const ValueKey('agents-menu')), matching: what);
