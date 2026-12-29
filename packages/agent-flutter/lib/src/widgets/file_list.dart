// The files panel's list: the listing as a tree of folders (or flat), a file's preview right
// under its row, and everything that comes, goes, opens or closes moving softly.
//
// Every item's height is the model's own (`SliverVariedExtentList`): a preview's content is
// measured and the item then grows to it, so nothing that loads later moves the list by a jerk,
// and the scroll offset can be held on a row while what is above it opens or closes. Only the
// rows in view are built, so hundreds of files cost what a screen of them costs.

import 'dart:math' as math;

import 'package:dudko_agent/dudko_agent.dart' show VirtualFileInfo, comparePaths;
import 'package:flutter/gestures.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../files/named_files.dart';
import '../files/tree.dart';
import '../l10n/labels.dart';
import '../theme/theme.dart';
import 'files.dart';
import 'format.dart';
import 'icons.dart';
import 'motion.dart';
import 'parts.dart';

/// What the files panel keeps while it is closed and opened again (and what a host may keep on
/// the device): which folders are open, and which files it has shown - a new one opens its folder
/// and is brought into view.
class FilesViewState extends ChangeNotifier {
  FilesViewState({Map<String, bool>? openFolders}) : _choices = {...?openFolders};

  final Map<String, bool> _choices;
  Set<String>? _first;
  Set<String>? _seen;

  /// The folders a person (or a new file) opened or closed, by path; the others are as on the
  /// first look (all open for a few files, else the one with the newest file).
  Map<String, bool> get openFolders => Map.unmodifiable(_choices);

  bool isOpen(String path) => _choices[path] ?? (_first?.contains(path) ?? false);

  void setOpen(Iterable<String> paths, bool open) {
    var changed = false;
    for (final p in paths) {
      if (_choices[p] == open) continue;
      _choices[p] = open;
      changed = true;
    }
    if (changed) notifyListeners();
  }

  /// Take in what a host kept (a choice made here since wins).
  void restore(Map<String, bool> openFolders) {
    for (final e in openFolders.entries) {
      _choices.putIfAbsent(e.key, () => e.value);
    }
  }

  /// The files of [files] not seen before (none on the first look).
  List<VirtualFileInfo> _see(FileFolder root, List<VirtualFileInfo> files) {
    if (_first == null && files.isNotEmpty) _first = initialOpenFolders(root);
    final seen = _seen;
    _seen = {for (final f in files) f.path};
    if (seen == null) return const [];
    return [
      for (final f in files)
        if (!seen.contains(f.path)) f,
    ];
  }
}

/// A value on its way to another; aimed again, it goes on from where it is.
class _Slide {
  _Slide(this.value) : from = value, to = value;
  double value;
  double from;
  double to;
  Duration? start;
  bool get done => value == to;

  void aim(double target) {
    if (target == to) return;
    from = value;
    to = target;
    start = null;
  }

  void tick(Duration now, Duration duration, Curve curve) {
    if (done) return;
    final since = now - (start ??= now);
    final t = duration <= Duration.zero ? 1.0 : since.inMicroseconds / duration.inMicroseconds;
    value = t >= 1 ? to : from + (to - from) * curve.transform(math.max(0, t));
  }
}

/// The row the list holds still (or walks to its place), by its distance from the list's top.
class _Anchor {
  _Anchor(this.key, double y) : y = _Slide(y);
  final String key;
  final _Slide y;
}

enum _Kind { folder, file, preview }

class _Item {
  const _Item(this.id, this.kind, this.extent, this.full, {this.depth = 0, this.folder, this.file});
  final String id;
  final _Kind kind;

  /// What it takes now, and what it takes when whole.
  final double extent;
  final double full;
  final int depth;
  final FileFolder? folder;
  final VirtualFileInfo? file;
}

/// The list as laid out now: its items, where each row is, its height.
class _Flat {
  final items = <_Item>[];
  final at = <String, double>{};
  final index = <String, int>{};
  double y = 0;

  void add(_Item item, double limit) {
    at[item.id] = y;
    final shown = math.max(0.0, math.min(item.full, limit - y));
    // A preview is built even while it takes no room: that is how its height is learnt.
    if (shown > 0 || item.kind == _Kind.preview) {
      index[item.id] = items.length;
      items.add(
        _Item(
          item.id,
          item.kind,
          shown,
          item.full,
          depth: item.depth,
          folder: item.folder,
          file: item.file,
        ),
      );
    }
    y += item.full;
  }
}

/// The room between two rows.
const _gap = 2.0;

/// How much of a preview is brought into view under its row: its start.
const _previewStart = 160.0;

/// The step of a level of the tree.
const _indent = 16.0;

class FilesList extends StatefulWidget {
  const FilesList({
    super.key,
    required this.files,
    required this.view,
    required this.preview,
    this.folders = true,
    this.onDelete,
    this.initialPath,
    this.openRequest = 0,
  });

  final WorkspaceFiles files;
  final FilesViewState view;

  /// A file's preview; it calls `onLoaded` once it is drawn at its own size.
  final Widget Function(String path, VoidCallback onClose, VoidCallback onLoaded) preview;
  final bool folders;

  /// Delete a file (null: rows have no delete).
  final ValueChanged<String>? onDelete;

  /// The file to open at once; a new [openRequest] opens it again.
  final String? initialPath;
  final int openRequest;

  @override
  State<FilesList> createState() => _FilesListState();
}

class _FilesListState extends State<FilesList> with SingleTickerProviderStateMixin {
  final _scroll = ScrollController();
  late final Ticker _ticker;

  List<VirtualFileInfo> _shown = const [];
  FileFolder _tree = fileTreeOf(const []);
  var _listed = false;

  /// Rows coming (to 1) and going (to 0), by id; absent: whole.
  final _appear = <String, _Slide>{};

  /// The removed files still on their way out.
  final _leaving = <String, VirtualFileInfo>{};

  /// Folders opening (to 1) or closing (to 0); absent: as the view says.
  final _opening = <String, _Slide>{};

  /// The heights of the previews open or closing.
  final _previews = <String, _Slide>{};
  final _measured = <String, double>{};
  final _loaded = <String>{};

  String? _open;
  String? _wanted;

  /// The preview opening now: while it grows, the list moves to keep it in view. Once it has
  /// settled, what a person unfolds inside it only grows downwards, under a row that stays put.
  String? _fresh;
  _Anchor? _anchor;

  /// Room above the first row and under the last, there only while it keeps the held row where it
  /// is: what closes above a row in a list that cannot scroll that far must not pull the row from
  /// under the pointer. Given back softly once the pointer has left, or at the next scroll.
  var _lead = 0.0;
  var _tail = 0.0;
  _Slide? _leadBack;
  _Slide? _tailBack;
  _Flat _flat = _Flat();

  // Whether a person is at the list: the pointer or a finger on it, the keyboard in it, or
  // they have scrolled it. A file that comes by itself then does not move what they look at.
  var _hovering = false;
  var _pointers = 0;
  var _focused = false;
  var _scrolled = false;

  /// The files a person deleted here: their rows go as a press expects, the rest move up.
  final _deleted = <String>{};
  var _viewport = 0.0;
  var _padTop = 0.0;
  var _padBottom = 0.0;
  var _row = 30.0;
  var _moves = const ChatMotion(move: Duration.zero, fade: Duration.zero, curve: Curves.linear);

  @override
  void initState() {
    super.initState();
    _ticker = createTicker(_tick);
    widget.files.addListener(_filesChanged);
    widget.view.addListener(_viewChanged);
    _wanted = widget.initialPath;
    _filesChanged();
  }

  @override
  void didUpdateWidget(FilesList old) {
    super.didUpdateWidget(old);
    if (old.files != widget.files) {
      old.files.removeListener(_filesChanged);
      widget.files.addListener(_filesChanged);
      _listed = false;
      _filesChanged();
    }
    if (old.view != widget.view) {
      old.view.removeListener(_viewChanged);
      widget.view.addListener(_viewChanged);
    }
    if (old.folders != widget.folders) _anchor = null;
    final asked = widget.initialPath;
    if (asked != null && (asked != old.initialPath || widget.openRequest != old.openRequest)) {
      _wanted = asked;
      _openWanted();
    }
  }

  @override
  void dispose() {
    widget.files.removeListener(_filesChanged);
    widget.view.removeListener(_viewChanged);
    _ticker.dispose();
    _scroll.dispose();
    super.dispose();
  }

  static String _fileId(String path) => 'f:$path';
  static String _folderId(String path) => 'd:$path';

  void _run() {
    if (!_ticker.isActive) _ticker.start();
  }

  void _tick(Duration now) {
    var busy = false;
    void advance(_Slide s) {
      s.tick(now, _moves.move, _moves.curve);
      busy = busy || !s.done;
    }

    _appear.values.forEach(advance);
    _opening.values.forEach(advance);
    _previews.values.forEach(advance);
    final anchor = _anchor;
    if (anchor != null) advance(anchor.y);
    if (_leadBack case final back?) advance(back);
    if (_tailBack case final back?) advance(back);
    var gone = false;
    _appear.removeWhere((id, s) {
      if (!s.done) return false;
      if (s.to == 0) gone = _leaving.remove(id.substring(2)) != null || gone;
      return true;
    });
    _opening.removeWhere((_, s) => s.done);
    _previews.removeWhere((path, s) {
      final closed = s.done && s.to == 0 && path != _open;
      if (closed) {
        _loaded.remove(path);
        _measured.remove(path);
      }
      return closed;
    });
    final fresh = _fresh;
    if (fresh != null && _loaded.contains(fresh)) {
      final slide = _previews[fresh];
      if (slide != null && slide.done && slide.to > 0) _fresh = null;
    }
    if (gone) _regroup();
    setState(() {});
    if (!busy) _ticker.stop();
  }

  void _regroup() {
    final all = [..._shown, ..._leaving.values]..sort((a, b) => comparePaths(a.path, b.path));
    _tree = fileTreeOf(all);
  }

  /// The row to hold still while files come and go by themselves: the open file's while it is
  /// in view, else the first one wholly in view; with its place in the viewport.
  (String, double)? _heldRow(Set<String> staying) {
    if (!_scroll.hasClients || !_scroll.position.hasPixels) return null;
    final flat = _layout();
    double screen(String id) => _padTop + _lead + flat.at[id]! - _scroll.position.pixels;
    final open = _open;
    if (open != null && staying.contains(open) && flat.at.containsKey(_fileId(open))) {
      final y = screen(_fileId(open));
      if (y + _row > 0 && y < _viewport) return (_fileId(open), y);
    }
    (String, double)? partly;
    for (final item in flat.items) {
      final file = item.file;
      if (file != null && !staying.contains(file.path)) continue;
      final y = screen(item.id);
      if (y >= _viewport) break;
      if (y >= -0.5) return (item.id, y);
      if (y + item.extent > 0) partly ??= (item.id, y);
    }
    return partly;
  }

  void _filesChanged() {
    final files = widget.files.files;
    if (!_listed && !widget.files.listed) return;
    final before = {for (final f in _shown) f.path: f};
    final paths = {for (final f in files) f.path};
    final busy = _listed && (_open != null || _hovering || _pointers > 0 || _focused || _scrolled);
    final held = busy ? _heldRow(paths) : null;
    var goneByItself = false;
    for (final f in before.values) {
      if (!paths.contains(f.path)) {
        _leaving[f.path] = f;
        (_appear[_fileId(f.path)] ??= _Slide(1)).aim(0);
        _previews[f.path]?.aim(0);
        if (_open == f.path) _open = null;
        if (_deleted.remove(f.path) || !busy) {
          _release();
        } else {
          goneByItself = true;
        }
      }
    }
    for (final f in files) {
      // Back while it was still leaving (written again).
      if (_leaving.remove(f.path) != null) _appear[_fileId(f.path)]?.aim(1);
    }
    final first = !_listed;
    final knownFolders = _foldersIn(_tree);
    _shown = files;
    _listed = true;
    _regroup();
    final added = widget.view._see(_tree, files);
    if (!first) {
      for (final f in added) {
        if (before.containsKey(f.path)) continue;
        _appear[_fileId(f.path)] = _Slide(0)..aim(1);
      }
      for (final folder in _foldersIn(_tree).difference(knownFolders)) {
        _appear[_folderId(folder)] = _Slide(0)..aim(1);
      }
    }
    // A new file's folders open; the list goes to it only when nobody is at the list.
    if (widget.folders && added.isNotEmpty) {
      _openFolders({for (final f in added) ...foldersOfPath(f.path)}, true);
    }
    if (held != null && (added.isNotEmpty || goneByItself)) {
      final (id, y) = held;
      _leadBack = _tailBack = null;
      // A row already held keeps its way (a preview still being brought into view).
      if (_anchor?.key != id) _anchor = _Anchor(id, y);
    }
    final wanted = _wanted;
    if (wanted != null && paths.contains(wanted)) {
      _openWanted();
    } else if (added.isNotEmpty && !busy) {
      var newest = added.first;
      for (final f in added) {
        if (f.updatedAt >= newest.updatedAt) newest = f;
      }
      _reveal(newest.path);
    }
    _run();
    if (mounted) setState(() {});
  }

  static Set<String> _foldersIn(FileFolder root) {
    final out = <String>{};
    void walk(FileFolder f) {
      for (final sub in f.folders) {
        out.add(sub.path);
        walk(sub);
      }
    }

    walk(root);
    return out;
  }

  void _viewChanged() {
    if (mounted) setState(() {});
  }

  /// Where a row is in the list's viewport now, or null when the list has not been drawn.
  double? _screenY(String id) {
    final at = _layout().at[id];
    if (at == null || !_scroll.hasClients) return null;
    return _padTop + _lead + at - _scroll.position.pixels;
  }

  /// The held row is let go: the room that kept it is given back.
  void _release() {
    _anchor = null;
    if (_lead > 0) _leadBack = _Slide(_lead)..aim(0);
    if (_tail > 0) _tailBack = _Slide(_tail)..aim(0);
    if (_lead > 0 || _tail > 0) _run();
  }

  /// [y] moved as little as it must for a row and the start of what is [below] it to be in view.
  double _inView(double y, double below) {
    final lowest = _viewport - _row - math.min(below, _previewStart) - _padBottom;
    return math.max(0, math.min(y, lowest));
  }

  void _openFolders(Iterable<String> paths, bool open) {
    for (final path in paths) {
      final was = widget.view.isOpen(path);
      if (was == open) continue;
      (_opening[path] ??= _Slide(was ? 1 : 0)).aim(open ? 1 : 0);
    }
    widget.view.setOpen(paths, open);
    _run();
  }

  /// Bring the row of [path] into view (its folders are open).
  void _reveal(String path) {
    final id = _fileId(path);
    final from = _screenY(id);
    if (from == null) {
      // Not drawn yet: the first layout places it.
      _anchor = _Anchor(id, double.infinity);
      return;
    }
    final anchor = _anchor = _Anchor(id, from);
    anchor.y.aim(_inView(from, 0));
    _run();
  }

  void _openWanted() {
    final path = _wanted;
    if (path == null || !_listed || !widget.files.exists(path)) return;
    _wanted = null;
    _show(path);
    if (widget.folders) _openFolders(foldersOfPath(path), true);
    final from = _screenY(_fileId(path));
    final anchor = _anchor = _Anchor(_fileId(path), from ?? double.infinity);
    if (from != null) anchor.y.aim(_inView(from, _measured[path] ?? 0));
    _fresh = path;
    _run();
  }

  void _show(String? path) {
    final was = _open;
    if (was == path) return;
    if (was != null) _previews[was]?.aim(0);
    _open = path;
    _fresh = path;
    if (path != null) {
      final slide = _previews.putIfAbsent(path, () => _Slide(0));
      final known = _measured[path];
      if (_loaded.contains(path) && known != null) slide.aim(known);
    }
  }

  /// A press on a file's row, or the preview's close.
  void _toggle(String path) {
    final id = _fileId(path);
    _leadBack = _tailBack = null;
    final y = _screenY(id);
    setState(() {
      _show(_open == path ? null : path);
      _anchor = y == null ? null : _Anchor(id, y);
      final anchor = _anchor;
      // Already loaded (opened again while it was closing): its height is known now.
      if (anchor != null && _open == path && _loaded.contains(path)) {
        anchor.y.aim(_inView(anchor.y.value, _measured[path] ?? 0));
      }
    });
    _run();
  }

  void _toggleFolder(FileFolder folder) {
    final id = _folderId(folder.path);
    _leadBack = _tailBack = null;
    final y = _screenY(id);
    setState(() {
      _anchor = y == null ? null : _Anchor(id, y);
      _openFolders([folder.path], !widget.view.isOpen(folder.path));
    });
  }

  /// A preview's height as drawn; `whole`: its content is in.
  void _measure(String path, double height, bool whole) {
    if (!mounted || !whole) return;
    _measured[path] = height;
    final slide = _previews[path];
    if (slide == null || _open != path || slide.to == height) return;
    slide.aim(height);
    final anchor = _anchor;
    if (_fresh == path && anchor != null && anchor.key == _fileId(path)) {
      final to = anchor.y.to;
      if (to.isFinite) anchor.y.aim(_inView(to, height));
    }
    _run();
    setState(() {});
  }

  /// A preview's content is in: from the next frame its height counts.
  void _ready(String path) {
    if (_loaded.contains(path)) return;
    SchedulerBinding.instance.addPostFrameCallback((_) {
      if (mounted && _previews.containsKey(path)) setState(() => _loaded.add(path));
    });
    SchedulerBinding.instance.ensureVisualUpdate();
  }

  // ── the model ──

  double _factor(String id) => _appear[id]?.value ?? 1;

  double _openOf(String path) => _opening[path]?.value ?? (widget.view.isOpen(path) ? 1.0 : 0.0);

  double _previewOf(String path) => _previews[path]?.value ?? 0;

  double _fileHeight(VirtualFileInfo f) =>
      (_row + _gap + _previewOf(f.path)) * _factor(_fileId(f.path));

  double _contentsHeight(FileFolder folder) {
    var h = 0.0;
    for (final sub in folder.folders) {
      h += _folderHeight(sub);
    }
    for (final f in folder.files) {
      h += _fileHeight(f);
    }
    return h;
  }

  double _folderHeight(FileFolder folder) =>
      (_row + _gap + _contentsHeight(folder) * _openOf(folder.path)) *
      _factor(_folderId(folder.path));

  void _addFile(_Flat flat, VirtualFileInfo f, int depth, double limit) {
    final start = flat.y;
    final whole = _fileHeight(f);
    final end = math.min(limit, start + whole);
    flat.add(_Item(_fileId(f.path), _Kind.file, 0, _row + _gap, depth: depth, file: f), end);
    if (_previews.containsKey(f.path)) {
      flat.add(
        _Item('p:${f.path}', _Kind.preview, 0, _previewOf(f.path), depth: depth, file: f),
        end,
      );
    }
    flat.y = start + whole;
  }

  void _addContents(_Flat flat, FileFolder folder, int depth, double limit) {
    for (final sub in folder.folders) {
      final start = flat.y;
      final whole = _folderHeight(sub);
      final end = math.min(limit, start + whole);
      flat.add(
        _Item(_folderId(sub.path), _Kind.folder, 0, _row + _gap, depth: depth, folder: sub),
        end,
      );
      final inner = _contentsHeight(sub) * _openOf(sub.path);
      // Walked even when closed: a row that is about to be shown has its place already.
      _addContents(flat, sub, depth + 1, math.min(end, flat.y + inner));
      flat.y = start + whole;
    }
    for (final f in folder.files) {
      _addFile(flat, f, depth, limit);
    }
  }

  _Flat _layout() {
    final flat = _Flat();
    if (widget.folders) {
      _addContents(flat, _tree, 0, double.infinity);
    } else {
      final all = [..._shown, ..._leaving.values]..sort((a, b) => comparePaths(a.path, b.path));
      for (final f in all) {
        _addFile(flat, f, 0, double.infinity);
      }
    }
    return flat;
  }

  /// Keep the held row where it should be: the offset moves with what changes above it, and
  /// where the list cannot scroll that far, room is made above (or under) the rows.
  void _hold() {
    if (!_scroll.hasClients) return;
    final position = _scroll.position;
    if (!position.hasPixels) return;
    final anchor = _anchor;
    final at = anchor == null ? null : _flat.at[anchor.key];
    if (anchor == null || at == null) {
      _giveBack(position);
      return;
    }
    var y = anchor.y.value;
    if (!y.isFinite) {
      // Placed by the first layout that knows it.
      y = _inView(_padTop + at, _measured[_open] ?? 0);
      anchor.y
        ..value = y
        ..from = y
        ..to = y;
    }
    // The scroll offset, less the room above, that leaves the row at y.
    final offset = _padTop + at - y;
    final content = _padTop + _flat.y + _padBottom;
    _lead = math.max(0, -offset);
    final want = math.max(0.0, offset);
    _tail = math.max(0, want + _viewport - (content + _lead));
    // A list that is scrolled nowhere needs no room under it to stay there.
    if (want == 0) _tail = 0;
    if ((want - position.pixels).abs() > 0.001) position.correctBy(want - position.pixels);
  }

  /// The room on its way back to nothing; what is scrolled past already goes at once, unseen.
  void _giveBack(ScrollPosition position) {
    if (_leadBack case final back?) {
      _lead = back.value;
      if (back.done) _leadBack = null;
    }
    if (_tailBack case final back?) {
      _tail = back.value;
      if (back.done) _tailBack = null;
    }
    if (_lead > 0 && position.pixels >= _lead) {
      position.correctBy(-_lead);
      _lead = 0;
      _leadBack = null;
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final bar = ChatPanelScope.barOf(context);
    final coarse = ChatPointerScope.coarseOf(context);
    _moves = ChatMotion.of(context);
    final line = MediaQuery.textScalerOf(context).scale(12) * 1.5 + 12;
    _row = math.max(bar ? minTarget : (coarse ? 40 : 30), line).roundToDouble();
    _padTop = bar ? 6 : 0;
    _padBottom = bar ? 12 : 8;
    return LayoutBuilder(
      builder: (context, box) {
        _viewport = box.maxHeight;
        final flat = _flat = _layout();
        _hold();
        final cap = math.max(160.0, (box.maxHeight * 0.6).floorToDouble());
        return MouseRegion(
          onEnter: (_) => _hovering = true,
          // The room kept for a held row goes back; without any, a preview still opening goes
          // on being brought into view.
          onExit: (_) {
            _hovering = false;
            if (_lead > 0 || _tail > 0) setState(_release);
          },
          child: NotificationListener<ScrollStartNotification>(
            onNotification: (n) {
              // A scroll of the person's (or one while nothing moves): the list holds nothing
              // any more.
              if (n.depth == 0 && (n.dragDetails != null || !_ticker.isActive)) _release();
              if (n.depth == 0 && (n.dragDetails != null || _pointers > 0)) _scrolled = true;
              return false;
            },
            child: Listener(
              onPointerDown: (_) => _pointers++,
              onPointerUp: (_) => _pointers = math.max(0, _pointers - 1),
              onPointerCancel: (_) => _pointers = math.max(0, _pointers - 1),
              onPointerSignal: (e) {
                if (e is! PointerScrollEvent) return;
                _scrolled = true;
                _release();
              },
              child: Focus(
                canRequestFocus: false,
                skipTraversal: true,
                includeSemantics: false,
                onFocusChange: (v) => _focused = v,
                child: CustomScrollView(
                  controller: _scroll,
                  slivers: [
                    SliverPadding(
                      padding: EdgeInsets.fromLTRB(6, _padTop + _lead, 6, _padBottom + _tail),
                      sliver: SliverVariedExtentList(
                        itemExtentBuilder: (i, _) =>
                            i < flat.items.length ? flat.items[i].extent : null,
                        delegate: SliverChildBuilderDelegate(
                          (context, i) => i < flat.items.length
                              ? _item(context, t, flat.items[i], cap, bar, coarse)
                              : null,
                          childCount: flat.items.length,
                          findChildIndexCallback: (key) =>
                              flat.index[(key as ValueKey<String>).value],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _item(
    BuildContext context,
    AgentChatTheme t,
    _Item item,
    double cap,
    bool bar,
    bool coarse,
  ) {
    final l = AgentLabels.of(context);
    final key = ValueKey<String>(item.id);
    final button = bar ? minTarget : (coarse ? 40.0 : null);
    switch (item.kind) {
      case _Kind.preview:
        final path = item.file!.path;
        return _Kept(
          key: key,
          child: ClipRect(
            child: OverflowBox(
              alignment: Alignment.topCenter,
              minHeight: 0,
              maxHeight: cap,
              child: _Measure(
                whole: _loaded.contains(path),
                onHeight: (h, whole) => _measure(path, h, whole),
                child: Padding(
                  padding: EdgeInsetsDirectional.fromSTEB(2 + item.depth * _indent, 2, 2, _gap + 4),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: t.bg,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: t.border),
                    ),
                    // Inside the outline, so that nothing of the preview is drawn over it.
                    child: Padding(
                      padding: const EdgeInsets.all(1),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(7),
                        child: SingleChildScrollView(
                          primary: false,
                          child: widget.preview(path, () => _toggle(path), () => _ready(path)),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      case _Kind.folder:
        final folder = item.folder!;
        final open = widget.view.isOpen(folder.path);
        return _Clipped(
          key: key,
          height: item.full,
          opacity: _factor(item.id),
          child: _FolderRow(
            folder: folder,
            open: open,
            turn: _openOf(folder.path),
            indent: item.depth * _indent,
            height: _row,
            onPressed: () => _toggleFolder(folder),
            onSet: (v) {
              if (v != widget.view.isOpen(folder.path)) _toggleFolder(folder);
            },
          ),
        );
      case _Kind.file:
        final f = item.file!;
        final gone = _leaving.containsKey(f.path);
        final name = fileNameOf(f.path);
        return _Clipped(
          key: key,
          height: item.full,
          opacity: _factor(item.id),
          child: IgnorePointer(
            ignoring: gone,
            child: ExcludeSemantics(
              excluding: gone,
              child: _FileRow(
                key: ValueKey('files-item-${f.path}'),
                path: f.path,
                name: widget.folders ? name : f.path,
                flat: !widget.folders,
                size: formatBytes(f.size),
                indent: item.depth * _indent,
                height: _row,
                button: button,
                space: bar ? 8 : 2,
                active: _open == f.path,
                onOpen: () => _toggle(f.path),
                downloadLabel: l.t('fileDownload', {'name': name}),
                onDownload: () => widget.files.download(f.path),
                deleteLabel: '${l.t('delete')} $name',
                onDelete: widget.onDelete == null
                    ? null
                    : () {
                        _deleted.add(f.path);
                        widget.onDelete!(f.path);
                      },
              ),
            ),
          ),
        );
    }
  }
}

/// A row in the room it has now: whole inside, cut from the bottom.
class _Clipped extends StatelessWidget {
  const _Clipped({super.key, required this.height, required this.opacity, required this.child});
  final double height;
  final double opacity;
  final Widget child;

  @override
  Widget build(BuildContext context) => ClipRect(
    child: OverflowBox(
      alignment: Alignment.topCenter,
      minHeight: height,
      maxHeight: height,
      child: Padding(
        padding: const EdgeInsets.only(bottom: _gap),
        child: Opacity(opacity: opacity.clamp(0, 1), child: child),
      ),
    ),
  );
}

/// A preview stays as it is while scrolled out of view: it is not read again.
class _Kept extends StatefulWidget {
  const _Kept({super.key, required this.child});
  final Widget child;

  @override
  State<_Kept> createState() => _KeptState();
}

class _KeptState extends State<_Kept> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return widget.child;
  }
}

/// Says its child's height whenever it changes (after the frame).
class _Measure extends SingleChildRenderObjectWidget {
  const _Measure({required this.whole, required this.onHeight, required super.child});

  /// The content is in: the height is said again, now that it counts.
  final bool whole;
  final void Function(double height, bool whole) onHeight;

  @override
  RenderObject createRenderObject(BuildContext context) => _RenderMeasure(whole, onHeight);

  @override
  void updateRenderObject(BuildContext context, _RenderMeasure renderObject) {
    renderObject
      ..onHeight = onHeight
      ..whole = whole;
  }
}

class _RenderMeasure extends RenderProxyBox {
  _RenderMeasure(this._whole, this.onHeight);
  void Function(double height, bool whole) onHeight;
  double? _last;

  bool _whole;
  set whole(bool value) {
    if (value == _whole) return;
    _whole = value;
    _last = null;
    markNeedsLayout();
  }

  @override
  void performLayout() {
    super.performLayout();
    final h = size.height;
    if (h == _last) return;
    _last = h;
    final whole = _whole;
    SchedulerBinding.instance.addPostFrameCallback((_) => onHeight(h, whole));
    SchedulerBinding.instance.ensureVisualUpdate();
  }
}

/// One line of text cut in its middle, so that a name keeps its beginning and its end with the
/// extension; [label] is what a screen reader is told (default: the whole text).
class MiddleEllipsis extends StatefulWidget {
  const MiddleEllipsis(this.text, {super.key, required this.style, this.label});
  final String text;
  final TextStyle style;
  final String? label;

  @override
  State<MiddleEllipsis> createState() => _MiddleEllipsisState();
}

class _MiddleEllipsisState extends State<MiddleEllipsis> {
  (String, double, TextStyle, TextScaler)? _for;
  var _cut = '';

  static String _fit(String text, double width, TextStyle style, TextScaler scaler) {
    final painter = TextPainter(textDirection: TextDirection.ltr, textScaler: scaler, maxLines: 1);
    bool fits(String s) {
      painter.text = TextSpan(text: s, style: style);
      painter.layout();
      return painter.width <= width;
    }

    try {
      // A name past a screen's width is never measured whole.
      if (text.length <= 400 && fits(text)) return text;
      final all = text.characters.toList();
      final dot = all.lastIndexOf('.');
      final extension = dot > 0 && all.length - dot <= 9 ? all.length - dot : 0;
      // With [kept] characters: the end keeps the extension and a few before it.
      String cut(int kept) {
        final int tail = math.min(kept, math.max(extension + math.min(5, kept ~/ 3), kept ~/ 3));
        return '${all.take(kept - tail).join()}…${all.skip(all.length - tail).join()}';
      }

      var low = 0;
      var high = math.min(all.length - 1, 400);
      while (low < high) {
        final mid = (low + high + 1) ~/ 2;
        if (fits(cut(mid))) {
          low = mid;
        } else {
          high = mid - 1;
        }
      }
      return cut(low);
    } finally {
      painter.dispose();
    }
  }

  @override
  Widget build(BuildContext context) {
    final style = DefaultTextStyle.of(context).style.merge(widget.style);
    final scaler = MediaQuery.textScalerOf(context);
    final rtl = Directionality.of(context) == TextDirection.rtl;
    return LayoutBuilder(
      builder: (context, box) {
        final now = (widget.text, box.maxWidth, style, scaler);
        if (now != _for) {
          _for = now;
          _cut = _fit(widget.text, box.maxWidth, style, scaler);
        }
        return Text(
          _cut,
          maxLines: 1,
          softWrap: false,
          overflow: TextOverflow.clip,
          style: widget.style,
          // A file's name reads left to right, on the side its row starts.
          textDirection: TextDirection.ltr,
          textAlign: rtl ? TextAlign.right : TextAlign.left,
          semanticsLabel: widget.label ?? widget.text,
        );
      },
    );
  }
}

/// A folder of the tree: its chevron, its name, how many files are under it and their size.
class _FolderRow extends StatefulWidget {
  const _FolderRow({
    required this.folder,
    required this.open,
    required this.turn,
    required this.indent,
    required this.height,
    required this.onPressed,
    required this.onSet,
  });
  final FileFolder folder;
  final bool open;

  /// How far the chevron has turned, 0 closed to 1 open.
  final double turn;
  final double indent;
  final double height;
  final VoidCallback onPressed;
  final ValueChanged<bool> onSet;

  @override
  State<_FolderRow> createState() => _FolderRowState();
}

class _FolderRowState extends State<_FolderRow> {
  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final rtl = Directionality.of(context) == TextDirection.rtl;
    final folder = widget.folder;
    final size = formatBytes(folder.size);
    final forward = rtl ? LogicalKeyboardKey.arrowLeft : LogicalKeyboardKey.arrowRight;
    final back = rtl ? LogicalKeyboardKey.arrowRight : LogicalKeyboardKey.arrowLeft;
    return CallbackShortcuts(
      bindings: {
        SingleActivator(forward): () => widget.onSet(true),
        SingleActivator(back): () => widget.onSet(false),
      },
      child: Tooltip(
        message: folder.path,
        excludeFromSemantics: true,
        child: ChatPressable(
          key: ValueKey('files-folder-${folder.path}'),
          onPressed: widget.onPressed,
          expanded: widget.open,
          semanticLabel: '${folder.name}, ${l.t('filesCount', {'count': folder.count})}, $size',
          excludeSemantics: true,
          builder: (context, state) => Container(
            height: widget.height,
            foregroundDecoration: chatFocusRing(t, state.focused, 8),
            decoration: BoxDecoration(
              color: state.hovered ? chatRowHover(t) : null,
              borderRadius: BorderRadius.circular(8),
            ),
            padding: EdgeInsetsDirectional.only(start: 6 + widget.indent, end: 8),
            child: Row(
              children: [
                Transform.rotate(
                  angle: widget.turn * math.pi / 2 * (rtl ? -1 : 1),
                  child: AwrIcon(
                    rtl ? AwrIcons.chevronLeft : AwrIcons.chevronRight,
                    size: 14,
                    color: t.icon,
                  ),
                ),
                const SizedBox(width: 6),
                AwrIcon(AwrIcons.folder, size: 15, color: t.accent),
                const SizedBox(width: 6),
                Expanded(
                  child: MiddleEllipsis(
                    folder.name,
                    style: t.text(size: 13, weight: FontWeight.w600),
                  ),
                ),
                const SizedBox(width: 6),
                Text('${folder.count} · $size', style: t.text(size: 11, color: t.muted)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// A file's row (`.awr-filelist__item`): its icon, its name (its path in a flat list), its size;
/// download and delete at its end.
class _FileRow extends StatefulWidget {
  const _FileRow({
    super.key,
    required this.path,
    required this.name,
    required this.flat,
    required this.size,
    required this.indent,
    required this.height,
    required this.button,
    required this.space,
    required this.active,
    required this.onOpen,
    required this.downloadLabel,
    required this.onDownload,
    required this.deleteLabel,
    required this.onDelete,
  });
  final String path;
  final String name;
  final bool flat;
  final String size;
  final double indent;
  final double height;
  final double? button;
  final double space;
  final bool active;
  final VoidCallback onOpen;
  final String downloadLabel;
  final VoidCallback onDownload;
  final String deleteLabel;
  final VoidCallback? onDelete;

  @override
  State<_FileRow> createState() => _FileRowState();
}

class _FileRowState extends State<_FileRow> {
  var _hovered = false;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: ChatRowFill(
        active: widget.active,
        hovered: _hovered,
        child: SizedBox(
          height: widget.height,
          child: Row(
            children: [
              Expanded(
                child: Tooltip(
                  message: widget.path,
                  excludeFromSemantics: true,
                  child: ChatPressable(
                    key: ValueKey('files-row-${widget.path}'),
                    onPressed: widget.onOpen,
                    expanded: widget.active,
                    builder: (context, state) => Container(
                      height: widget.height,
                      foregroundDecoration: chatFocusRing(t, state.focused, 8),
                      padding: EdgeInsetsDirectional.only(start: 8 + widget.indent, end: 8),
                      child: Row(
                        children: [
                          AwrIcon(AwrIcons.file, size: 14, color: t.fg),
                          const SizedBox(width: 6),
                          Expanded(
                            child: MiddleEllipsis(
                              widget.name,
                              label: widget.path,
                              // A name in the tree; a flat list shows paths, in the code's font.
                              style: widget.flat ? t.text(size: 12, mono: true) : t.text(size: 13),
                            ),
                          ),
                          const SizedBox(width: 6),
                          Text(widget.size, style: t.text(size: 11, color: t.muted)),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
              SizedBox(width: widget.space),
              ChatIconButton(
                icon: AwrIcons.download,
                iconSize: 14,
                size: widget.button,
                tooltip: widget.downloadLabel,
                onPressed: widget.onDownload,
              ),
              if (widget.onDelete != null) ...[
                SizedBox(width: widget.space),
                ChatIconButton(
                  icon: AwrIcons.x,
                  iconSize: 14,
                  size: widget.button,
                  tooltip: widget.deleteLabel,
                  onPressed: widget.onDelete,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
