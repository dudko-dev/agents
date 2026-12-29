// What the search's results share: a text with what was found marked (text spans only - titles,
// messages and names are shown as the characters they are), and a result's box.

import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import '../search/match.dart';
import '../theme/theme.dart';
import 'file_list.dart';
import 'parts.dart';

/// The colour behind a match (the web's `.awr-find__mark`); its letters in the text's own colour,
/// readable on it in every look.
Color searchMark(AgentChatTheme t) => t.accent.withValues(alpha: 0.38);

/// The style a [Text] of [style] is drawn with here.
TextStyle _drawn(BuildContext context, TextStyle style) {
  final merged = DefaultTextStyle.of(context).style.merge(style);
  return MediaQuery.boldTextOf(context)
      ? merged.merge(const TextStyle(fontWeight: FontWeight.bold))
      : merged;
}

/// What [text] in [style] takes here: on one line, or wrapped into [lines] of [maxWidth].
Size measureText(
  BuildContext context,
  String text,
  TextStyle style, {
  double maxWidth = double.infinity,
  int? lines,
}) {
  final painter = TextPainter(
    text: TextSpan(text: text, style: _drawn(context, style)),
    textDirection: Directionality.of(context),
    textScaler: MediaQuery.textScalerOf(context),
    textHeightBehavior: DefaultTextHeightBehavior.maybeOf(context),
    locale: Localizations.maybeLocaleOf(context),
    maxLines: lines,
  )..layout(maxWidth: math.max(0, maxWidth));
  final size = painter.size;
  painter.dispose();
  return size;
}

/// [text] cut in its middle to [width] - a name keeps its beginning and its end - with [ranges]
/// where they land; when nothing marked would be left to see, from near the first mark instead.
SearchSnippet cutSnippet(
  String text,
  List<TextRange> ranges,
  double width,
  TextStyle style,
  TextScaler scaler,
) {
  final cut = MiddleEllipsis.cut(text, width, style, scaler);
  if (cut == text) return SearchSnippet(text, ranges);
  for (var at = cut.indexOf('…'); at >= 0; at = cut.indexOf('…', at + 1)) {
    final head = cut.substring(0, at);
    final tail = cut.substring(at + 1);
    if (!text.startsWith(head) || !text.endsWith(tail)) continue;
    final from = text.length - tail.length;
    final shift = head.length + 1 - from;
    final kept = [
      for (final r in ranges) ...[
        if (r.start < head.length) TextRange(start: r.start, end: math.min(r.end, head.length)),
        if (r.end > from) TextRange(start: math.max(r.start, from) + shift, end: r.end + shift),
      ],
    ];
    if (kept.isNotEmpty || ranges.isEmpty) return SearchSnippet(cut, kept);
    break;
  }
  return ranges.isEmpty
      ? SearchSnippet(cut)
      : snippetOf(text, ranges, before: 6, length: math.max(8, cut.length - 2));
}

/// [text] with [ranges] marked; [middle]: one line that does not fit is cut in its middle.
class MarkedText extends StatelessWidget {
  const MarkedText(
    this.text, {
    super.key,
    required this.ranges,
    required this.style,
    this.maxLines = 1,
    this.middle = false,
  });
  final String text;
  final List<TextRange> ranges;
  final TextStyle style;
  final int maxLines;
  final bool middle;

  @override
  Widget build(BuildContext context) => !middle
      ? _marked(context, text, ranges)
      : LayoutBuilder(
          builder: (context, box) {
            final shown = cutSnippet(
              text,
              ranges,
              box.maxWidth,
              _drawn(context, style),
              MediaQuery.textScalerOf(context),
            );
            return _marked(context, shown.text, shown.ranges, label: text);
          },
        );

  Widget _marked(BuildContext context, String text, List<TextRange> ranges, {String? label}) {
    final t = AgentChatTheme.of(context);
    final mark = TextStyle(backgroundColor: searchMark(t), color: t.fg);
    final spans = <TextSpan>[];
    var at = 0;
    for (final r in ranges) {
      final start = r.start.clamp(at, text.length);
      final end = r.end.clamp(start, text.length);
      if (end == start) continue;
      if (start > at) spans.add(TextSpan(text: text.substring(at, start)));
      spans.add(TextSpan(text: text.substring(start, end), style: mark));
      at = end;
    }
    if (at < text.length) spans.add(TextSpan(text: text.substring(at)));
    return Text.rich(
      TextSpan(children: spans),
      style: style,
      maxLines: maxLines,
      overflow: TextOverflow.ellipsis,
      // A name cut for the eye is read whole.
      semanticsLabel: label != null && label != text ? label : null,
    );
  }
}

/// A title as a result shows it: from near its first match when that is far in.
SearchSnippet titleSnippet(String title, List<TextRange> ranges) =>
    ranges.isEmpty || ranges.first.start <= 24
    ? SearchSnippet(title, ranges)
    : snippetOf(title, ranges, before: 16, length: 80);

/// A result's box: the panels' own rows' fill, under the pointer and when it is what is open.
class SearchRowBox extends StatefulWidget {
  const SearchRowBox({super.key, required this.active, required this.child});
  final bool active;
  final Widget child;

  @override
  State<SearchRowBox> createState() => _SearchRowBoxState();
}

class _SearchRowBoxState extends State<SearchRowBox> {
  var _hovered = false;

  @override
  Widget build(BuildContext context) {
    final bar = ChatPanelScope.barOf(context);
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: ChatRowFill(
        active: widget.active,
        hovered: _hovered,
        child: ConstrainedBox(
          constraints: BoxConstraints(minHeight: bar ? minTarget : 0),
          child: widget.child,
        ),
      ),
    );
  }
}
