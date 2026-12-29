// An answer's Markdown drawn as Flutter widgets: the tree of `parse.dart` (the web chat's parser,
// ported), each node a widget or a text span - never HTML, never a picture loaded from the text.
// A link is drawn as a link and handed to the host's [AgentMarkdown.onOpenLink] (only the
// http(s) / mailto addresses the parser lets through ever reach it); a workspace file to
// [AgentMarkdown.onOpenFile]. Without a handler, a link is its words.

import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';

import '../markdown/parse.dart';
import '../state/json.dart';
import '../theme/theme.dart';
import 'direction.dart';

/// An answer's Markdown. [streaming]: the text is still being written (what its last line cannot
/// be told yet is held back; what is open is drawn as if it closed).
class AgentMarkdown extends StatefulWidget {
  const AgentMarkdown(
    this.text, {
    super.key,
    this.streaming = false,
    this.onOpenLink,
    this.onOpenFile,
    this.style,
    this.selectable = true,
  });

  final String text;
  final bool streaming;
  final void Function(String href)? onOpenLink;
  final void Function(String path)? onOpenFile;
  final TextStyle? style;
  final bool selectable;

  @override
  State<AgentMarkdown> createState() => _AgentMarkdownState();
}

class _AgentMarkdownState extends State<AgentMarkdown> {
  final List<TapGestureRecognizer> _recognizers = [];
  String? _parsedText;
  bool? _parsedStreaming;
  List<Json> _blocks = const [];

  @override
  void dispose() {
    for (final r in _recognizers) {
      r.dispose();
    }
    super.dispose();
  }

  List<Json> _parse() {
    if (_parsedText != widget.text || _parsedStreaming != widget.streaming) {
      _parsedText = widget.text;
      _parsedStreaming = widget.streaming;
      _blocks = widget.streaming
          ? parseMarkdownStreamingText(widget.text)
          : parseMarkdown(widget.text);
    }
    return _blocks;
  }

  @override
  Widget build(BuildContext context) {
    for (final r in _recognizers) {
      r.dispose();
    }
    _recognizers.clear();
    final t = AgentChatTheme.of(context);
    final base = widget.style ?? t.text();
    final blocks = _parse();
    final children = <Widget>[for (final b in blocks) _block(context, t, base, b, 0)];
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 0; i < children.length; i++)
          Padding(
            padding: EdgeInsets.only(top: i == 0 ? 0 : t.gap(8)),
            child: children[i],
          ),
      ],
    );
    final direction = directionOf(widget.text) ?? Directionality.of(context);
    return Directionality(
      textDirection: direction,
      child: widget.selectable ? SelectionArea(child: body) : body,
    );
  }

  Widget _block(BuildContext context, AgentChatTheme t, TextStyle base, Json b, int depth) {
    switch (b['t']) {
      case 'p':
        return Text.rich(TextSpan(children: _inline(t, base, objs(b, 'c'))), style: base);
      case 'h':
        final level = (b['level'] as num?)?.toInt() ?? 1;
        final size = base.fontSize! * const [1.5, 1.3, 1.15, 1.05, 1.0, 0.95][level - 1];
        final style = base.copyWith(fontSize: size, fontWeight: FontWeight.w700, height: 1.3);
        return Semantics(
          header: true,
          child: Text.rich(TextSpan(children: _inline(t, style, objs(b, 'c'))), style: style),
        );
      case 'code':
        return _codeBlock(t, base, '${b['v'] ?? ''}', '${b['lang'] ?? ''}');
      case 'quote':
        return Container(
          padding: EdgeInsetsDirectional.only(start: t.gap(10)),
          decoration: BoxDecoration(
            border: BorderDirectional(start: BorderSide(color: t.border, width: 3)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final x in objs(b, 'c'))
                _block(context, t, base.copyWith(color: t.muted), x, depth + 1),
            ],
          ),
        );
      case 'hr':
        return Divider(color: t.border, height: t.gap(12));
      case 'list':
        return _list(context, t, base, b, depth);
      case 'table':
        return _table(t, base, b);
      default:
        return const SizedBox.shrink();
    }
  }

  Widget _codeBlock(AgentChatTheme t, TextStyle base, String code, String lang) {
    final style = t.text(size: base.fontSize! * 0.92, mono: true);
    return Semantics(
      label: lang.isEmpty ? null : lang,
      child: Container(
        decoration: BoxDecoration(
          color: t.codeBg,
          borderRadius: BorderRadius.circular(t.radiusControl),
          border: Border.all(color: t.border),
        ),
        // Code reads left to right in every language.
        child: Directionality(
          textDirection: TextDirection.ltr,
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: EdgeInsets.all(t.gap(10)),
            child: Text(code, style: style, softWrap: false),
          ),
        ),
      ),
    );
  }

  Widget _list(BuildContext context, AgentChatTheme t, TextStyle base, Json b, int depth) {
    final ordered = b['ordered'] == true;
    final start = (b['start'] as num?)?.toInt() ?? 1;
    final items = objs(b, 'items');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < items.length; i++)
          Padding(
            padding: EdgeInsets.only(top: i == 0 ? 0 : t.gap(2)),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: ordered ? base.fontSize! * 2 : base.fontSize! * 1.3,
                  child: Text(
                    ordered ? '${start + i}.' : (depth.isEven ? '•' : '◦'),
                    style: base.copyWith(color: t.muted),
                    textAlign: TextAlign.end,
                  ),
                ),
                SizedBox(width: t.gap(6)),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text.rich(TextSpan(children: _inline(t, base, objs(items[i], 'c')))),
                      if (items[i]['sub'] is Map)
                        _list(context, t, base, asJsonObject(items[i]['sub'])!, depth + 1),
                    ],
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }

  Widget _table(AgentChatTheme t, TextStyle base, Json b) {
    final align = list(b, 'align');
    final head = list(b, 'head');
    final rows = list(b, 'rows');
    TextAlign alignOf(int k) => switch (k < align.length ? align[k] : null) {
      'center' => TextAlign.center,
      'right' => TextAlign.right,
      'left' => TextAlign.left,
      _ => TextAlign.start,
    };
    Widget cell(Object? runs, int k, {bool header = false}) => Padding(
      padding: EdgeInsets.symmetric(horizontal: t.gap(8), vertical: t.gap(4)),
      child: Text.rich(
        TextSpan(
          children: _inline(t, header ? base.copyWith(fontWeight: FontWeight.w600) : base, [
            for (final x in (runs as List? ?? const [])) ?asJsonObject(x),
          ]),
        ),
        textAlign: alignOf(k),
      ),
    );
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Table(
        defaultColumnWidth: const IntrinsicColumnWidth(),
        border: TableBorder.all(color: t.border),
        children: [
          TableRow(
            decoration: BoxDecoration(color: t.subtle),
            children: [for (var k = 0; k < head.length; k++) cell(head[k], k, header: true)],
          ),
          for (final r in rows)
            TableRow(children: [for (var k = 0; k < head.length; k++) cell((r as List)[k], k)]),
        ],
      ),
    );
  }

  List<InlineSpan> _inline(AgentChatTheme t, TextStyle style, List<Json> runs) {
    final out = <InlineSpan>[];
    for (final r in runs) {
      switch (r['t']) {
        case 'text':
          out.add(TextSpan(text: '${r['v']}', style: style));
        case 'br':
          out.add(const TextSpan(text: '\n'));
        case 'code':
          final path = r['path'];
          out.add(
            _tappable(
              t,
              TextSpan(
                text: '${r['v']}',
                style: t
                    .text(size: style.fontSize! * 0.92, mono: true, color: style.color)
                    .copyWith(backgroundColor: t.codeBg),
              ),
              path is String && widget.onOpenFile != null ? () => widget.onOpenFile!(path) : null,
            ),
          );
        case 'strong':
          out.addAll(_inline(t, style.copyWith(fontWeight: FontWeight.w700), objs(r, 'c')));
        case 'em':
          out.addAll(_inline(t, style.copyWith(fontStyle: FontStyle.italic), objs(r, 'c')));
        case 'del':
          out.addAll(
            _inline(t, style.copyWith(decoration: TextDecoration.lineThrough), objs(r, 'c')),
          );
        case 'link' || 'file':
          final isLink = r['t'] == 'link';
          final target = '${r[isLink ? 'href' : 'path']}';
          final handler = isLink ? widget.onOpenLink : widget.onOpenFile;
          final onTap = handler == null ? null : () => handler(target);
          out.add(
            _tappable(
              t,
              TextSpan(
                // A link's words as one run: the recognizer is on the run that is hit.
                text: _words(objs(r, 'c')),
                style: style.copyWith(
                  color: onTap == null ? style.color : t.link,
                  decoration: onTap == null ? null : TextDecoration.underline,
                ),
                semanticsLabel: _words(objs(r, 'c')),
              ),
              onTap,
            ),
          );
      }
    }
    return out;
  }

  String _words(List<Json> runs) => [
    for (final r in runs)
      switch (r['t']) {
        'text' || 'code' => '${r['v']}',
        'br' => ' ',
        _ => _words(objs(r, 'c')),
      },
  ].join();

  InlineSpan _tappable(AgentChatTheme t, TextSpan span, VoidCallback? onTap) {
    if (onTap == null) return span;
    final recognizer = TapGestureRecognizer()..onTap = onTap;
    _recognizers.add(recognizer);
    return TextSpan(
      text: span.text,
      style: span.style,
      semanticsLabel: span.semanticsLabel,
      recognizer: recognizer,
      mouseCursor: SystemMouseCursors.click,
    );
  }
}
