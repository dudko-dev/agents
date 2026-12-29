// The search of a side panel: the field above the list, and the results in its place while there
// is a query - their sections and rows, moving rather than jumping (`FlipColumn`), walked with the
// arrows and Tab, and said to a screen reader.

import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../search/panel_search.dart';
import '../search/progressive.dart';
import '../theme/theme.dart';
import 'flip_column.dart';
import 'icons.dart';
import 'motion.dart';
import 'parts.dart';
import 'search_field.dart';
import 'search_rows.dart';
import 'search_swap.dart';

/// One result: [id] is the thing found (a chat, a file), whichever section it is in.
class SearchRow {
  const SearchRow({required this.id, required this.build, this.onOpen, this.file, this.height});
  final String id;

  /// The file the result is, in a view that shows its preview under it.
  final String? file;

  /// What the row takes in a list [width] wide whose plain rows are [row] high (a view that
  /// lays out only what is seen asks).
  final double Function(double width, double row)? height;

  /// The row; [focusNode] is for its main control, [open] says whether its preview is under it,
  /// [toggle] presses that.
  final Widget Function(BuildContext context, FocusNode focusNode, bool open, VoidCallback toggle)
  build;

  /// Enter in the field opens the first result.
  final VoidCallback? onOpen;
}

class SearchSection {
  const SearchSection({
    required this.id,
    required this.title,
    required this.rows,
    this.rule = false,
  });
  final String id;

  /// "In the title · 3"
  final String Function(int count) title;

  /// A line in place of the heading, which then only a screen reader says.
  final bool rule;
  final List<SearchRow> rows;
}

/// One thing of the results as they are drawn: a section's title, a result, how the search goes.
class SearchPart {
  const SearchPart({
    required this.id,
    required this.section,
    required this.build,
    this.file,
    this.height,
  });

  /// Which it is; a result keeps it from one section to another.
  final String id;
  final String section;
  final String? file;
  final double Function(double width, double row)? height;
  final Widget Function(BuildContext context, bool open, VoidCallback toggle) build;
}

/// The results drawn by the panel itself, every one of them.
typedef SearchView =
    Widget Function(
      BuildContext context,
      List<SearchPart> parts, {
      required ScrollController scroll,

      /// The result with the keyboard, or else under the pointer.
      required String? Function() pinned,

      /// They changed by themselves, not from typing.
      required bool quiet,
    });

/// What a panel closed and opened again takes up: the query, the results, the place in them.
class SearchMemory {
  String query = '';
  Object? results;
  double scroll = 0;
  int? shown;
  Object? request;
}

class SearchMemoryScope extends InheritedWidget {
  const SearchMemoryScope({super.key, required this.memory, required super.child});
  final SearchMemory memory;

  @override
  bool updateShouldNotify(SearchMemoryScope oldWidget) => oldWidget.memory != memory;
}

/// Rows built at first; more as they are scrolled to.
const _page = 60;

/// The results' scroll position: where a panel closed and opened again left it, the first time.
class _StartAt extends ScrollController {
  _StartAt(this._start) : super(keepScrollOffset: false);
  double _start;

  @override
  double get initialScrollOffset => _start;

  @override
  void attach(ScrollPosition position) {
    super.attach(position);
    _start = 0;
  }
}

class PanelSearchBody<R extends SearchResults> extends StatefulWidget {
  const PanelSearchBody({
    super.key,
    required this.name,
    required this.label,
    required this.search,
    required this.sections,
    required this.stamp,
    required this.child,
    this.onIdle,
    this.view,
    this.request,
    this.steady,
  });

  /// The keys' stem (`chat-search`).
  final String name;

  /// The field's placeholder and name.
  final String label;
  final Stream<R> Function(String query) search;
  final List<SearchSection> Function(BuildContext context, R results, String query) sections;

  /// Changes when what is searched does.
  final Object stamp;

  /// The list shown while there is no query; [away] while results are in its place.
  final Widget Function(bool away) child;

  /// The query was cleared.
  final VoidCallback? onIdle;

  /// Draws the results (default: a column whose rows slide, a page of them at first).
  final SearchView? view;

  /// Something is asked to be seen in the list: when this changes, the query is cleared.
  final Object? request;

  /// What to draw of [results], found for [query] (default: them).
  final R Function(R results, String query)? steady;

  @override
  State<PanelSearchBody<R>> createState() => _PanelSearchBodyState<R>();
}

class _PanelSearchBodyState<R extends SearchResults> extends State<PanelSearchBody<R>> {
  late final PanelSearch<R> _search = PanelSearch<R>((query) => widget.search(query));
  late final TextEditingController _query;
  late final ScrollController _scroll;
  final _field = FocusNode(debugLabel: 'search field');
  final _nodes = <String, FocusNode>{};
  final _toggles = <String, VoidCallback>{};
  SearchMemory? _memory;
  String? _hovered;
  var _shown = _page;
  var _order = const <SearchRow>[];
  var _more = false;

  @override
  void initState() {
    super.initState();
    final memory = _memory = context.getInheritedWidgetOfExactType<SearchMemoryScope>()?.memory;
    if (memory != null) {
      if (memory.request != widget.request) memory.query = '';
      memory.request = widget.request;
    }
    _query = TextEditingController(text: memory?.query ?? '')..addListener(_typed);
    _scroll = _StartAt(memory?.scroll ?? 0)..addListener(_scrolled);
    _shown = memory?.shown ?? _page;
    if (memory != null && memory.query.isNotEmpty) {
      _search.restore(memory.query, memory.results is R ? memory.results as R : null);
    }
  }

  @override
  void didUpdateWidget(PanelSearchBody<R> oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.request != oldWidget.request) {
      _memory?.request = widget.request;
      _query.clear();
    }
    if (widget.stamp != oldWidget.stamp) _search.changed();
  }

  @override
  void dispose() {
    _memory
      ?..query = _query.text
      ..results = _search.results
      ..shown = _shown;
    _search.dispose();
    _query.dispose();
    _scroll.dispose();
    _field.dispose();
    for (final n in _nodes.values) {
      n.dispose();
    }
    super.dispose();
  }

  void _typed() {
    if (_query.text == _search.query) return;
    _search.setQuery(_query.text);
    if (!_search.active) {
      _shown = _page;
      _memory?.scroll = 0;
      widget.onIdle?.call();
    }
  }

  void _scrolled() {
    final position = _scroll.position;
    _memory?.scroll = position.pixels;
    if (_more && position.extentAfter < position.viewportDimension) {
      setState(() => _shown += _page);
    }
  }

  /// The row with the keyboard, or else under the pointer: it stays where it is.
  String? _anchor() {
    for (final row in _order) {
      if (_nodes[row.id]?.hasFocus ?? false) return row.id;
    }
    return _hovered;
  }

  /// Enter: the first result, opened.
  void _openFirst() {
    final first = _order.firstOrNull;
    if (first == null) return;
    first.file == null ? first.onOpen?.call() : _toggles[first.id]?.call();
  }

  void _focusRow(int index, {bool down = true}) {
    if (index < 0 || index >= _order.length) return;
    final node = _nodes[_order[index].id];
    final at = node?.context;
    if (node == null || at == null) return;
    node.requestFocus();
    final motion = ChatMotion.of(context);
    unawaited(
      Scrollable.ensureVisible(
        at,
        duration: motion.move == Duration.zero ? Duration.zero : motion.fade,
        curve: motion.curve,
        alignmentPolicy: down
            ? ScrollPositionAlignmentPolicy.keepVisibleAtEnd
            : ScrollPositionAlignmentPolicy.keepVisibleAtStart,
      ),
    );
  }

  KeyEventResult _keys(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent && event is! KeyRepeatEvent) return KeyEventResult.ignored;
    if (!_search.active) return KeyEventResult.ignored;
    if (event.logicalKey == LogicalKeyboardKey.escape) {
      _query.clear();
      _field.requestFocus();
      return KeyEventResult.handled;
    }
    final at = _order.indexWhere((r) => _nodes[r.id]?.hasFocus ?? false);
    if (at < 0) return KeyEventResult.ignored;
    if (event.logicalKey == LogicalKeyboardKey.arrowDown) {
      if (at + 1 >= _order.length && _more) {
        setState(() => _shown += _page);
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _focusRow(at + 1);
        });
      } else {
        _focusRow(at + 1);
      }
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.arrowUp) {
      if (at == 0) {
        _field.requestFocus();
      } else {
        _focusRow(at - 1, down: false);
      }
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final l = AgentLabels.of(context);
    // Tab goes from the field through what is under it before it leaves the panel.
    return FocusTraversalGroup(
      child: Focus(
        canRequestFocus: false,
        skipTraversal: true,
        onKeyEvent: _keys,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            PanelSearchField(
              name: widget.name,
              controller: _query,
              focusNode: _field,
              label: widget.label,
              clearLabel: l.t('searchClear'),
              onSubmit: _openFirst,
              onArrowDown: () => _focusRow(0),
            ),
            Expanded(
              child: ListenableBuilder(
                listenable: _search,
                builder: (context, _) {
                  final motion = ChatMotion.of(context);
                  final showing = _search.showing;
                  return SearchSwap(
                    showResults: showing,
                    duration: motion.fade,
                    curve: motion.curve,
                    list: widget.child(showing),
                    results: showing ? _results(context, motion) : const SizedBox.shrink(),
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _results(BuildContext context, ChatMotion motion) {
    final l = AgentLabels.of(context);
    final t = AgentChatTheme.of(context);
    final bar = ChatPanelScope.barOf(context);
    final found = _search.results;
    final results = found == null
        ? null
        : widget.steady?.call(found, _search.resultsQuery) ?? found;
    final done = results?.done ?? false;
    final count = results?.count ?? 0;
    final failed = _search.error != null;
    final searching = _search.searching && !done;
    final view = widget.view;

    final parts = <SearchPart>[];
    final order = <SearchRow>[];
    var more = false;
    final sections = results == null
        ? const <SearchSection>[]
        : widget.sections(context, results, _search.query);
    final titleStyle = t.text(size: 11, color: t.muted);
    final titleLine = view == null ? 0.0 : measureText(context, 'x', titleStyle).height;
    for (final section in sections) {
      if (section.rows.isEmpty) continue;
      final title = section.title(section.rows.length);
      parts.add(
        SearchPart(
          id: 'section:${section.id}',
          section: section.id,
          height: (_, _) => section.rule ? 15 : titleLine + 10,
          build: (_, _, _) => section.rule ? _Rule(title) : _SectionTitle(title),
        ),
      );
      final shown = view == null ? _shown : section.rows.length;
      more = more || section.rows.length > shown;
      for (final row in section.rows.take(shown)) {
        final node = _nodes[row.id] ??= FocusNode(debugLabel: 'result ${row.id}');
        order.add(row);
        parts.add(
          SearchPart(
            id: row.id,
            section: section.id,
            file: row.file,
            height: row.height,
            build: (context, open, toggle) {
              _toggles[row.id] = toggle;
              return MouseRegion(
                onEnter: (_) => _hovered = row.id,
                onExit: (_) {
                  if (_hovered == row.id) _hovered = null;
                },
                child: row.build(context, node, open, toggle),
              );
            },
          ),
        );
      }
    }
    _order = order;
    _more = more;

    final status = searching
        ? ('searching', l.t('searching'))
        : failed && (done || results == null)
        ? ('unread', l.t('searchUnread'))
        : done && count == 0
        ? ('nothing', l.t('searchNothing'))
        : null;
    if (status != null) {
      parts.add(
        SearchPart(
          id: 'status:${status.$1}',
          section: 'status',
          height: (width, _) =>
              16 +
              measureText(
                context,
                status.$2,
                t.text(size: 12),
                maxWidth: width - 16 - (searching ? 20 : 0),
              ).height,
          build: (_, _, _) => _Status(status.$2, busy: searching),
        ),
      );
    }

    // What a screen reader is told: that it searches, when that takes long; then how many.
    final said = done || (results == null && failed)
        ? [
            if (count > 0) l.n('searchResults', count) else if (!failed) l.t('searchNothing'),
            if (failed) l.t('searchUnread'),
          ].join('. ')
        : searching
        ? l.t('searching')
        : '';

    return Stack(
      children: [
        Positioned.fill(
          child: view != null
              ? view(context, parts, scroll: _scroll, pinned: _anchor, quiet: _search.quiet)
              : SingleChildScrollView(
                  key: ValueKey('${widget.name}-results'),
                  controller: _scroll,
                  primary: false,
                  keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
                  child: FlipColumn(
                    items: [
                      for (final part in parts)
                        FlipItem(
                          part.id,
                          Builder(builder: (context) => part.build(context, false, () {})),
                        ),
                    ],
                    motion: motion,
                    scroll: _scroll,
                    anchor: _anchor,
                    padding: EdgeInsets.fromLTRB(bar ? 8 : 6, 0, bar ? 8 : 6, bar ? 12 : 8),
                    spacing: 2,
                  ),
                ),
        ),
        Positioned(
          left: 0,
          top: 0,
          child: Semantics(
            key: ValueKey('${widget.name}-said'),
            container: true,
            liveRegion: true,
            label: said,
            textDirection: Directionality.of(context),
            child: const SizedBox(width: 1, height: 1),
          ),
        ),
      ],
    );
  }
}

/// The line over what came after the results were drawn.
class _Rule extends StatelessWidget {
  const _Rule(this.label);
  final String label;

  @override
  Widget build(BuildContext context) => Semantics(
    header: true,
    label: label,
    child: Padding(
      padding: const EdgeInsets.fromLTRB(6, 8, 6, 6),
      child: SizedBox(
        key: const ValueKey('search-late'),
        width: double.infinity,
        height: 1,
        child: ColoredBox(color: AgentChatTheme.of(context).border),
      ),
    ),
  );
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 6, 8, 4),
      child: Semantics(
        header: true,
        child: Text(
          text,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: t.text(size: 11, color: t.muted),
        ),
      ),
    );
  }
}

class _Status extends StatelessWidget {
  const _Status(this.text, {required this.busy});
  final String text;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    // The live region says it (`PanelSearchBody`): not read twice.
    return ExcludeSemantics(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(8, 8, 8, 8),
        child: Row(
          children: [
            if (busy) ...[AwrSpinner(size: 12, color: t.muted), const SizedBox(width: 8)],
            Expanded(
              child: Text(text, style: t.text(size: 12, color: t.muted)),
            ),
          ],
        ),
      ),
    );
  }
}
