// The files panel's search: "By name · N" (the name, its folder, download and delete), then "In
// the text · N" (the name, the line around the first match, the folder). Its results are drawn by
// the tree's own list (`FilesList.entries`): a result's preview opens under its row as there, and
// rows come, go and open the same way.

import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import '../files/named_files.dart';
import '../l10n/labels.dart';
import '../search/file_search.dart';
import '../search/match.dart';
import '../theme/theme.dart';
import 'file_list.dart';
import 'files.dart';
import 'icons.dart';
import 'parts.dart';
import 'search_body.dart';
import 'search_rows.dart';

/// The row's padding inside, across and down.
const _across = 8.0;
const _down = 6.0;

/// The results as they are drawn: what a search of the same words found first, in its order, and
/// under it all what came after (a file written meanwhile) - which so moves no row.
class _Drawn extends FileSearchResults {
  const _Drawn(this.words, {super.byName, super.inText, this.late = const []}) : super(done: true);
  final String words;

  /// What came after, each with whether it was found by its text.
  final List<(FileSearchHit, bool)> late;

  @override
  int get count => super.count + late.length;
}

class FileSearchBody extends StatefulWidget {
  const FileSearchBody({
    super.key,
    required this.files,
    required this.preview,
    required this.onDelete,
    required this.list,
    this.search,
    this.request,
  });
  final WorkspaceFiles files;

  /// A file's preview, as [FilesList.preview].
  final Widget Function(String path, VoidCallback onClose, VoidCallback onLoaded) preview;

  /// Null: files are not deleted from here.
  final ValueChanged<String>? onDelete;

  /// The list itself, shown while there is no query; [away] while the results are in its place.
  final Widget Function(bool away) list;

  /// The host's own search (default: [WorkspaceFileSearch] over [files]).
  final FileSearch? search;

  /// As [PanelSearchBody.request].
  final Object? request;

  @override
  State<FileSearchBody> createState() => _FileSearchBodyState();
}

class _FileSearchBodyState extends State<FileSearchBody> {
  late final WorkspaceFileSearch _workspace = WorkspaceFileSearch(
    files: () => widget.files.files,
    read: (path) => widget.files.vfs.read(path),
    listError: () => widget.files.error,
  );
  _Drawn? _drawn;

  FileSearchResults _steady(FileSearchResults found, String query) {
    final words = searchWords(query).join(' ');
    var drawn = _drawn;
    if (drawn != null && drawn.words != words) drawn = _drawn = null;
    if (drawn == null) {
      if (!found.done) return found;
      _drawn = _Drawn(words, byName: found.byName, inText: found.inText);
      return found;
    }
    // A look again under way: what is drawn stays.
    if (!found.done) return drawn;
    final now = {
      for (final hit in [...found.byName, ...found.inText]) hit.path,
    };
    // A hit stays as it was drawn (a line found anew could push the rows under it) until its
    // file is gone.
    bool stays(FileSearchHit hit) => now.contains(hit.path) || widget.files.exists(hit.path);
    final byName = drawn.byName.where(stays).toList();
    final inText = drawn.inText.where(stays).toList();
    final late = drawn.late.where((e) => stays(e.$1)).toList();
    final listed = {
      for (final hit in [...byName, ...inText]) hit.path,
      for (final e in late) e.$1.path,
    };
    for (final hit in found.byName) {
      if (listed.add(hit.path)) late.add((hit, false));
    }
    for (final hit in found.inText) {
      if (listed.add(hit.path)) late.add((hit, true));
    }
    return _drawn = _Drawn(words, byName: byName, inText: inText, late: late);
  }

  @override
  Widget build(BuildContext context) {
    final l = AgentLabels.of(context);
    return PanelSearchBody<FileSearchResults>(
      name: 'file-search',
      label: l.t('searchFiles'),
      search: widget.search ?? _workspace.call,
      stamp: (widget.files.files, widget.files.error),
      request: widget.request,
      steady: _steady,
      onIdle: () {
        _workspace.forget();
        _drawn = null;
      },
      sections: (context, results, query) {
        final words = searchWords(query);
        List<SearchRow> rows(Iterable<(FileSearchHit, bool)> hits) => [
          for (final (hit, text) in hits)
            // A file deleted while its result shows leaves at once.
            if (widget.search != null || widget.files.exists(hit.path))
              text ? _textRow(context, hit, words) : _nameRow(context, hit, words),
        ];
        return [
          SearchSection(
            id: 'name',
            title: (n) => l.n('searchByName', n),
            rows: rows([for (final hit in results.byName) (hit, false)]),
          ),
          SearchSection(
            id: 'text',
            title: (n) => l.n('searchInText', n),
            rows: rows([for (final hit in results.inText) (hit, true)]),
          ),
          if (results is _Drawn)
            SearchSection(
              id: 'late',
              title: (n) => l.n('searchResults', n),
              rows: rows(results.late),
              rule: true,
            ),
        ];
      },
      view: (context, parts, {required scroll, required pinned, required quiet}) =>
          FilesList.entries(
            files: widget.files,
            preview: widget.preview,
            controller: scroll,
            pinned: pinned,
            holdFirst: quiet,
            entries: [
              for (final part in parts)
                FilesListEntry(
                  // A file found by name and then by its text is two rows: one goes, one comes.
                  id: part.file == null ? part.id : '${part.section}:${part.id}',
                  path: part.file,
                  height: part.height!,
                  builder: part.build,
                ),
            ],
          ),
      child: widget.list,
    );
  }

  SearchRow _nameRow(BuildContext context, FileSearchHit hit, List<String> words) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final bar = ChatPanelScope.barOf(context);
    final coarse = ChatPointerScope.coarseOf(context);
    // As the tree's rows: their buttons, the room between.
    final button = bar ? minTarget : (coarse ? 40.0 : null);
    final box = button ?? 30.0;
    final space = bar ? 8.0 : 2.0;
    final delete = widget.onDelete;
    final buttons = delete == null ? space + box : 2 * (space + box);
    final name = fileNameOf(hit.path);
    final folder = hit.folder;
    final nameStyle = t.text(size: 13);
    final folderStyle = t.text(size: 11, color: t.muted);
    final nameSize = measureText(context, name, nameStyle);
    final folderSize = folder.isEmpty ? Size.zero : measureText(context, folder, folderStyle);
    // Beside the name where both fit whole, else under it.
    bool beside(double width) =>
        folder.isEmpty ||
        nameSize.width + 6 + folderSize.width <= width - buttons - 2 * _across - 20;
    double height(double width, double row) =>
        beside(width) ? row : math.max(row, 2 * _down + nameSize.height + folderSize.height);
    return SearchRow(
      id: hit.path,
      file: hit.path,
      height: height,
      build: (context, focus, open, toggle) => SearchRowBox(
        active: open,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final nameText = MarkedText(
              name,
              ranges: matchRanges(name, words),
              style: nameStyle,
              middle: true,
            );
            final folderText = folder.isEmpty
                ? null
                : MarkedText(
                    folder,
                    ranges: matchRanges(folder, words),
                    style: folderStyle,
                    middle: true,
                  );
            return Row(
              children: [
                Expanded(
                  child: ChatPressable(
                    key: ValueKey('file-result-${hit.path}'),
                    onPressed: toggle,
                    focusNode: focus,
                    expanded: open,
                    builder: (context, state) => Container(
                      height: constraints.maxHeight,
                      foregroundDecoration: chatFocusRing(t, state.focused, 8),
                      padding: const EdgeInsets.symmetric(horizontal: _across),
                      child: Row(
                        children: [
                          AwrIcon(AwrIcons.file, size: 14, color: t.fg),
                          const SizedBox(width: 6),
                          Expanded(
                            child: beside(constraints.maxWidth)
                                ? Row(
                                    children: [
                                      Expanded(child: nameText),
                                      if (folderText != null) ...[
                                        const SizedBox(width: 6),
                                        SizedBox(width: folderSize.width + 1, child: folderText),
                                      ],
                                    ],
                                  )
                                : Column(
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    crossAxisAlignment: CrossAxisAlignment.stretch,
                                    children: [nameText, ?folderText],
                                  ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                SizedBox(width: space),
                ChatIconButton(
                  icon: AwrIcons.download,
                  iconSize: 14,
                  size: button,
                  tooltip: l.t('fileDownload', {'name': name}),
                  onPressed: () => widget.files.download(hit.path),
                ),
                if (delete != null) ...[
                  SizedBox(width: space),
                  ChatIconButton(
                    icon: AwrIcons.x,
                    iconSize: 14,
                    size: button,
                    tooltip: '${l.t('delete')} $name',
                    onPressed: () => delete(hit.path),
                  ),
                ],
              ],
            );
          },
        ),
      ),
    );
  }

  SearchRow _textRow(BuildContext context, FileSearchHit hit, List<String> words) {
    final t = AgentChatTheme.of(context);
    final bar = ChatPanelScope.barOf(context);
    final snippet = hit.snippet;
    final folder = hit.folder;
    final nameStyle = t.text(size: bar ? null : 13, weight: FontWeight.w600);
    final snippetStyle = t.text(size: 12, color: t.muted);
    final folderStyle = t.text(size: bar ? 12 : 11, color: t.muted);
    final nameLine = measureText(context, hit.name, nameStyle).height;
    final snippetSize = measureText(context, snippet?.text ?? '', snippetStyle);
    final folderLine = folder.isEmpty ? 0.0 : measureText(context, folder, folderStyle).height;
    // The line around the match takes one line where it fits, else two.
    double snippetHeight(double width) => snippet == null
        ? 0
        : snippetSize.height * (snippetSize.width <= width - 2 * _across ? 1 : 2);
    double height(double width, double row) => math.max(
      bar ? 52 : minTarget - 4,
      2 * _down +
          nameLine +
          (snippet == null ? 0 : 2 + snippetHeight(width)) +
          (folder.isEmpty ? 0 : 2 + folderLine),
    );
    return SearchRow(
      id: hit.path,
      file: hit.path,
      height: height,
      build: (context, focus, open, toggle) => SearchRowBox(
        active: open,
        child: LayoutBuilder(
          builder: (context, constraints) => ChatPressable(
            key: ValueKey('file-result-${hit.path}'),
            onPressed: toggle,
            focusNode: focus,
            expanded: open,
            builder: (context, state) => Container(
              height: constraints.maxHeight,
              width: double.infinity,
              foregroundDecoration: chatFocusRing(t, state.focused, 8),
              padding: const EdgeInsets.symmetric(horizontal: _across),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SizedBox(
                    height: nameLine,
                    child: MarkedText(
                      hit.name,
                      ranges: matchRanges(hit.name, words),
                      style: nameStyle,
                      middle: true,
                    ),
                  ),
                  if (snippet != null) ...[
                    const SizedBox(height: 2),
                    SizedBox(
                      height: snippetHeight(constraints.maxWidth),
                      child: MarkedText(
                        snippet.text,
                        ranges: snippet.ranges,
                        maxLines: 2,
                        style: snippetStyle,
                      ),
                    ),
                  ],
                  if (folder.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    SizedBox(
                      height: folderLine,
                      child: MarkedText(
                        folder,
                        ranges: matchRanges(folder, words),
                        style: folderStyle,
                        middle: true,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
