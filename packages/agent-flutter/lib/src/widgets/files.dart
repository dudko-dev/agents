// The workspace in the chat (the React package's `FilesPanel`, `FileChips`, `NamedFileChips`,
// `WorkspaceFileLink`'s preview, `FilePreview`, `SourceView`, `SandboxedFrame`): the files the
// person added and the agent wrote, a chip for each file an answer wrote or names, a preview by
// kind - a page in the sandboxed frame (`html_preview.dart`'s three layers; on Linux / Windows in
// a window of its own opened on a press, its source beside the button; its source as text where
// no web engine can draw it), a picture, Markdown formatted or as source, text and code
// as text - a download through the platform's save dialog, and the panel of every file.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart' show VirtualFileSystem, VirtualFileInfo, VirtualFile;
import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

import '../composer/composer_logic.dart' show freeAttachmentPath;
import '../composer/pick_files.dart';
import '../files/html_preview.dart';
import '../files/named_files.dart';
import '../files/preview_window.dart';
import '../files/sandboxed_surface.dart';
import '../files/zip_write.dart';
import '../l10n/labels.dart';
import '../search/file_search.dart';
import '../theme/theme.dart';
import 'file_list.dart';
import 'file_search_body.dart';
import 'format.dart';
import 'icons.dart';
import 'image_viewer.dart';
import 'markdown_view.dart';
import 'parts.dart';

/// How much of a text file a preview shows before "Show the rest" / a download.
const filePreviewChars = 20000;

/// The workspace as the chat shows it: the listing (kept up to date from the file system's
/// changes), whether a path is a file of it (`NamedFileChips` asks the listing, never the store),
/// reading and saving a file.
class WorkspaceFiles extends ChangeNotifier {
  WorkspaceFiles(this.vfs, {this.save}) {
    _sub = vfs.changes.listen((_) => unawaited(refresh()));
    unawaited(refresh());
  }

  final VirtualFileSystem vfs;

  /// Saves a file for the person (default: the platform's save dialog, `FilePicker.saveFile`).
  final Future<void> Function(String name, Uint8List bytes, String mediaType)? save;
  StreamSubscription<Object?>? _sub;
  List<VirtualFileInfo> _files = const [];
  Set<String> _paths = const {};
  bool _disposed = false;

  List<VirtualFileInfo> get files => _files;

  /// Why the listing could not be read, when the last read of it failed.
  Object? get error => _error;
  Object? _error;
  bool exists(String path) => _paths.contains(path);
  VirtualFileInfo? info(String path) => _files.where((f) => f.path == path).firstOrNull;

  Future<void>? _listing;
  bool _stale = false;
  bool _listed = false;

  /// Whether the listing has been read once (before that, [files] is empty because it is not
  /// known yet).
  bool get listed => _listed;

  /// Read the listing again. One at a time: what changes while it is read asks for one more
  /// after it, however many changes there were.
  Future<void> refresh() {
    _stale = true;
    return _listing ??= _list();
  }

  Future<void> _list() async {
    try {
      while (_stale && !_disposed) {
        _stale = false;
        final List<VirtualFileInfo> list;
        try {
          list = await vfs.list();
        } catch (e) {
          if (_stale) continue;
          if (!_disposed) {
            _error = e;
            notifyListeners();
          }
          rethrow;
        }
        if (_disposed) return;
        _error = null;
        _files = list;
        _paths = {for (final f in list) f.path};
        _listed = true;
        notifyListeners();
      }
    } finally {
      _listing = null;
    }
  }

  /// A file's content; null when it is gone, or listed and not readable.
  Future<VirtualFile?> read(String path) async {
    try {
      return await vfs.read(path);
    } catch (_) {
      return null;
    }
  }

  /// The pictures among [paths] (the core's image types), read for the viewer, and where [path]
  /// is among them.
  Future<({List<ViewerImage> images, int index})> pictures(List<String> paths, String path) async {
    final images = <ViewerImage>[];
    var index = 0;
    for (final p in paths) {
      final f = await read(p);
      if (f == null || fileKindOf(p, f.mimeType) != 'image') continue;
      if (p == path) index = images.length;
      images.add(ViewerImage(bytes: f.bytes, name: fileNameOf(p), mediaType: f.mimeType));
    }
    return (images: images, index: index);
  }

  /// Open [path] in the image viewer, with the other pictures of [paths] beside it.
  Future<void> view(BuildContext context, String path, [List<String>? paths]) async {
    final got = await pictures(paths ?? [path], path);
    if (!context.mounted || got.images.isEmpty) return;
    await showImageViewer(context, got.images, index: got.index);
  }

  /// Hand a file to the person (a download).
  Future<void> download(String path) async {
    final f = await read(path);
    if (f == null) return;
    final name = fileNameOf(path);
    if (save != null) return save!(name, f.bytes, f.mimeType);
    await FilePicker.saveFile(fileName: name, bytes: f.bytes, mimeType: f.mimeType);
  }

  /// Hand every file to the person in one ZIP, `agent-files-YYYY-MM-DD.zip` (the day in the
  /// device's own calendar). Throws [ZipWriteError] for more than a ZIP takes.
  Future<void> downloadAll({DateTime? now}) async {
    final entries = <(String, Uint8List)>[];
    var total = 0;
    for (final info in [..._files]) {
      total += info.size;
      if (total > ZipLimits.maxTotalBytes) {
        throw const ZipWriteError('too-large', 'more than ${ZipLimits.maxTotalBytes} bytes');
      }
      final f = await read(info.path);
      if (f != null) entries.add((info.path.substring(1), f.bytes));
    }
    final at = now ?? DateTime.now();
    // A large workspace is packed off the UI thread (on the web: on it, there is no other).
    final bytes = total > 4 * 1024 * 1024
        ? await compute(_zip, (entries, at))
        : writeZip(entries, at: at);
    String two(int n) => '$n'.padLeft(2, '0');
    final name = 'agent-files-${at.year}-${two(at.month)}-${two(at.day)}.zip';
    if (save != null) return save!(name, bytes, 'application/zip');
    await FilePicker.saveFile(fileName: name, bytes: bytes, mimeType: 'application/zip');
  }

  static Uint8List _zip((List<(String, Uint8List)>, DateTime) args) =>
      writeZip(args.$1, at: args.$2);

  /// Delete every file of the workspace.
  Future<void> deleteAll() async {
    for (final info in await vfs.list()) {
      await vfs.delete(info.path);
    }
  }

  /// Put picked files into the workspace (under `/attachments/`, never over another file).
  Future<List<String>> add(List<PickedFile> picked) async {
    final out = <String>[];
    for (final p in picked) {
      final path = await freeAttachmentPath(p.name, (x) async => await vfs.read(x) != null);
      final kind = fileKindOf(path, p.mediaType);
      if (kind == 'image' || kind == 'file') {
        await vfs.write(path, p.bytes, mimeType: p.mediaType);
      } else {
        await vfs.write(path, utf8.decode(p.bytes, allowMalformed: true), mimeType: p.mediaType);
      }
      out.add(path);
    }
    return out;
  }

  @override
  void dispose() {
    _disposed = true;
    _sub?.cancel();
    super.dispose();
  }
}

AwrIconData _iconOf(String kind) => switch (kind) {
  'image' => AwrIcons.image,
  'html' || 'code' || 'json' => AwrIcons.code,
  'csv' => AwrIcons.table,
  'markdown' || 'text' => AwrIcons.fileText,
  _ => AwrIcons.file,
};

String _kindLabel(AgentLabels l, String kind) => switch (kind) {
  'image' => l.t('kind.image'),
  'file' => l.t('kind.file'),
  _ => l.t('kind.text'),
};

/// Text as source: monospace, selectable; HTML coloured by `tokenizeHtml` (drawn as text, never
/// as markup), cut at [maxChars] with a note.
class SourceView extends StatelessWidget {
  const SourceView({super.key, required this.text, this.html = false, this.maxChars});
  final String text;
  final bool html;
  final int? maxChars;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final cut = maxChars != null && text.length > maxChars!;
    final shown = cut ? text.substring(0, maxChars) : text;
    final base = t.text(size: t.fontSize * 0.84, mono: true);
    final spans = html
        ? [
            for (final tok in tokenizeHtml(shown))
              TextSpan(
                text: tok.text,
                style: switch (tok.kind) {
                  'tag' => base.copyWith(color: t.accent),
                  'attr' => base.copyWith(fontWeight: FontWeight.w600),
                  'string' => base.copyWith(color: t.warn),
                  'comment' => base.copyWith(color: t.muted, fontStyle: FontStyle.italic),
                  _ => base,
                },
              ),
          ]
        : [TextSpan(text: shown, style: base)];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SelectableText.rich(TextSpan(children: spans)),
        if (cut)
          Padding(
            padding: EdgeInsets.only(top: t.gap(6)),
            child: Text(
              l.t('fileCut', {'chars': maxChars}),
              style: t.text(size: t.fontSize * 0.82, color: t.muted),
            ),
          ),
      ],
    );
  }
}

/// Untrusted HTML in the sandboxed frame (the web's three layers, `html_preview.dart`): no access
/// to the app, no network, no navigation; scripts only with [scripts]. On Linux and Windows the
/// same page opens in a window of its own on a press (`SandboxedWindowSurface`), its source shown
/// here; where no web engine can draw it, its source, said so.
class SandboxedFrame extends StatefulWidget {
  const SandboxedFrame({
    super.key,
    required this.html,
    this.scripts = false,
    this.height = 300,
    this.surfaceFactory,
    this.title,
  });
  final String html;
  final bool scripts;
  final double height;

  /// What the page is called (a file's name): the window's title and its button's words.
  final String? title;

  /// Make the drawing surface (default: the platform's, `createSandboxedFrameSurface`; tests give
  /// a fake).
  final SandboxedFrameSurfaceFactory? surfaceFactory;

  @override
  State<SandboxedFrame> createState() => _SandboxedFrameState();
}

class _SandboxedFrameState extends State<SandboxedFrame> {
  SandboxedFrameSurface? _surface;

  @override
  void initState() {
    super.initState();
    _make();
  }

  void _make() {
    final surface = (widget.surfaceFactory ?? createSandboxedFrameSurface)();
    _surface = surface;
    if (surface is SandboxedWindowSurface) {
      surface.title = widget.title ?? '';
      surface.addListener(_changed);
    }
    if (surface != null) {
      unawaited(
        surface.load(widget.html, scripts: widget.scripts).then((_) {
          if (mounted) setState(() {});
        }),
      );
    }
  }

  @override
  void didUpdateWidget(SandboxedFrame old) {
    super.didUpdateWidget(old);
    if (old.html != widget.html || old.scripts != widget.scripts) {
      // A window showing the old page is closed with its surface.
      _drop();
      _make();
    } else if (old.title != widget.title) {
      final s = _surface;
      if (s is SandboxedWindowSurface) s.title = widget.title ?? '';
    }
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  void _drop() {
    final s = _surface;
    if (s is SandboxedWindowSurface) s.removeListener(_changed);
    s?.dispose();
  }

  @override
  void dispose() {
    _drop();
    super.dispose();
  }

  Widget _source() => SourceView(text: widget.html, html: true, maxChars: filePreviewChars);

  /// Linux / Windows: the button that opens the page's window, where it is, and the source.
  Widget _window(SandboxedWindowSurface surface) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final state = surface.state;
    final note = switch (state) {
      PreviewWindowState.open => l.t('appWindow'),
      PreviewWindowState.tooLarge => l.t('htmlTooLarge'),
      PreviewWindowState.failed => l.t('htmlNoFrameHere'),
      _ => null,
    };
    final canOpen = state == PreviewWindowState.ready || state == PreviewWindowState.open;
    final title = widget.title;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (canOpen || state == PreviewWindowState.opening)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: ChatButton(
              key: const ValueKey('html-window-open'),
              icon: AwrIcons.external,
              label: title == null || title.isEmpty
                  ? l.t('preview')
                  : l.t('fileOpen', {'name': title}),
              onPressed: canOpen ? () => unawaited(surface.open()) : null,
            ),
          ),
        if (note != null)
          Padding(
            padding: EdgeInsets.only(top: t.gap(4)),
            child: Text(
              note,
              style: t.text(size: t.fontSize * 0.84, color: t.muted),
            ),
          ),
        SizedBox(height: t.gap(6)),
        _source(),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final surface = _surface;
    if (surface is SandboxedWindowSurface) return _window(surface);
    if (surface == null) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            l.t('htmlNoFrameHere'),
            style: t.text(size: t.fontSize * 0.84, color: t.muted),
          ),
          SizedBox(height: t.gap(6)),
          _source(),
        ],
      );
    }
    return SizedBox(
      height: clampFrameHeight(widget.height).toDouble(),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(t.radiusControl),
        child: surface.build(context),
      ),
    );
  }
}

/// A file's preview by its kind: a page in the sandboxed frame or as source, a picture, Markdown
/// formatted or as source, text as text, anything else "no preview" - with a download.
class FilePreview extends StatefulWidget {
  const FilePreview({
    super.key,
    required this.files,
    required this.path,
    this.onClose,
    this.htmlScripts = false,
    this.htmlHeight = 300,
    this.surfaceFactory,
    this.onOpenImage,
    this.onLoaded,
  });
  final WorkspaceFiles files;

  /// Called once the file is drawn at its own size (read; a picture: decoded).
  final VoidCallback? onLoaded;
  final String path;
  final VoidCallback? onClose;

  /// Run a page's own inline scripts in its frame (default off).
  final bool htmlScripts;
  final double htmlHeight;
  final SandboxedFrameSurfaceFactory? surfaceFactory;

  /// A picture tapped (the image viewer).
  final void Function(String path)? onOpenImage;

  @override
  State<FilePreview> createState() => _FilePreviewState();
}

class _FilePreviewState extends State<FilePreview> {
  VirtualFile? _file;
  bool _read = false;
  bool _source = false;
  bool _tall = false;
  bool _all = false;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void didUpdateWidget(FilePreview old) {
    super.didUpdateWidget(old);
    if (old.path != widget.path) unawaited(_load());
  }

  Future<void> _load() async {
    final f = await widget.files.read(widget.path);
    if (!mounted) return;
    setState(() {
      _file = f;
      _read = true;
    });
    // A picture says so itself, once it is decoded.
    if (f == null || fileKindOf(f.path, f.mimeType) != 'image') widget.onLoaded?.call();
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final f = _file;
    final name = fileNameOf(widget.path);
    final kind = f == null ? 'file' : fileKindOf(f.path, f.mimeType);
    final text = f == null || kind == 'image' || kind == 'file' ? '' : f.text;
    final tooLarge = kind == 'html' && text.length > htmlPreviewMaxChars;
    final canRender = kind == 'markdown' || (kind == 'html' && !tooLarge);
    final source = !canRender || _source;
    final linked = kind == 'html' && !source ? linkedFilesOf(text) : const <String>[];
    Widget body;
    if (!_read) {
      body = const SizedBox(height: 24);
    } else if (f == null) {
      body = Text(l.t('fileGone'), style: t.text(color: t.muted));
    } else if (kind == 'image') {
      body = Semantics(
        image: true,
        label: name,
        child: GestureDetector(
          onTap: () => widget.onOpenImage != null
              ? widget.onOpenImage!(widget.path)
              : unawaited(widget.files.view(context, widget.path)),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 360),
            child: Image.memory(
              f.bytes,
              fit: BoxFit.contain,
              gaplessPlayback: true,
              frameBuilder: (context, child, frame, sync) {
                if (frame != null || sync) widget.onLoaded?.call();
                return child;
              },
              errorBuilder: (context, error, stack) {
                widget.onLoaded?.call();
                return Text(l.t('fileNoPreview'), style: t.text(color: t.muted));
              },
            ),
          ),
        ),
      );
    } else if (kind == 'file') {
      body = Text(l.t('fileNoPreview'), style: t.text(color: t.muted));
    } else if (kind == 'html' && !source) {
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SandboxedFrame(
            html: text,
            scripts: widget.htmlScripts,
            height: _tall ? widget.htmlHeight * 2 : widget.htmlHeight,
            surfaceFactory: widget.surfaceFactory,
            title: name,
          ),
          if (linked.isNotEmpty)
            Padding(
              padding: EdgeInsets.only(top: t.gap(4)),
              child: Text(
                l.t('htmlLinkedFiles', {'names': linked.join(', ')}),
                style: t.text(size: t.fontSize * 0.8, color: t.muted),
              ),
            ),
        ],
      );
    } else if (kind == 'markdown' && !source) {
      final shown = _all || text.length <= filePreviewChars
          ? text
          : text.substring(0, filePreviewChars);
      body = AgentMarkdown(shown);
    } else {
      final long = text.length > 1200 || '\n'.allMatches(text).length > 16;
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (tooLarge)
            Padding(
              padding: EdgeInsets.only(bottom: t.gap(6)),
              child: Text(l.t('htmlTooLarge'), style: t.text(color: t.muted)),
            ),
          ConstrainedBox(
            constraints: BoxConstraints(maxHeight: long && !_all ? 320 : double.infinity),
            child: SingleChildScrollView(
              primary: false,
              child: SourceView(text: text, html: kind == 'html', maxChars: filePreviewChars),
            ),
          ),
          if (long)
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: ChatButton(
                label: _all ? l.t('fileShowLess') : l.t('fileShowRest'),
                onPressed: () => setState(() => _all = !_all),
              ),
            ),
        ],
      );
    }
    return ChatCard(
      key: ValueKey('file-preview-${widget.path}'),
      padding: EdgeInsets.all(t.gap(8)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              AwrIcon(_iconOf(kind), size: 16, color: t.icon),
              SizedBox(width: t.gap(6)),
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(
                          text: name,
                          style: t.text(weight: FontWeight.w600),
                        ),
                        TextSpan(
                          text:
                              ' · ${kind == 'html' ? l.t('htmlFrameTitle') : _kindLabel(l, kind)}',
                          style: t.text(size: t.fontSize * 0.84, color: t.muted),
                        ),
                      ],
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ),
              if (canRender)
                ChatIconButton(
                  icon: source ? AwrIcons.eye : AwrIcons.code,
                  tooltip: source
                      ? (kind == 'html' ? l.t('preview') : l.t('fileRendered'))
                      : l.t('fileSource'),
                  onPressed: () => setState(() => _source = !_source),
                ),
              if (kind == 'html' && !source)
                ChatIconButton(
                  icon: _tall ? AwrIcons.shrink : AwrIcons.expand,
                  tooltip: _tall ? l.t('htmlShorter') : l.t('htmlTaller'),
                  onPressed: () => setState(() => _tall = !_tall),
                ),
              if (f != null)
                ChatIconButton(
                  icon: AwrIcons.download,
                  tooltip: l.t('fileDownload', {'name': name}),
                  onPressed: () => unawaited(widget.files.download(widget.path)),
                ),
              if (widget.onClose != null)
                ChatIconButton(
                  icon: AwrIcons.x,
                  tooltip: l.t('closePreview'),
                  onPressed: widget.onClose,
                ),
            ],
          ),
          if (kind == 'html' && f != null)
            Padding(
              padding: EdgeInsets.only(bottom: t.gap(6)),
              child: Text(
                source
                    ? l.t('htmlSourceNote')
                    : '${l.t('htmlSandboxed')} · ${l.t('htmlNoNetwork')}${widget.htmlScripts ? '' : ' · ${l.t('htmlScriptsOff')}'}',
                style: t.text(size: t.fontSize * 0.8, color: t.muted),
              ),
            ),
          body,
          if (f != null)
            Padding(
              padding: EdgeInsets.only(top: t.gap(4)),
              child: Text(
                '${widget.path} · ${formatBytes(f.size)}'
                '${text.isNotEmpty ? ' · ${l.t('fileLines', {'count': lineCountOfText(text)})}' : ''}',
                style: t.text(size: t.fontSize * 0.78, color: t.muted),
                overflow: TextOverflow.ellipsis,
              ),
            ),
        ],
      ),
    );
  }
}

/// The lines of a text as the core's `fs_read` counts them.
int lineCountOfText(String text) {
  final lines = text.split('\n');
  return lines.length > 1 && lines.last.isEmpty ? lines.length - 1 : lines.length;
}

/// One file as a chip: its kind's icon, its name; gone from the workspace, it says so.
class FileChip extends StatelessWidget {
  const FileChip({
    super.key,
    required this.path,
    this.mediaType,
    this.gone = false,
    this.open = false,
    this.onTap,
  });
  final String path;
  final String? mediaType;
  final bool gone;
  final bool open;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final name = fileNameOf(path);
    final kind = fileKindOf(path, mediaType ?? '');
    return Semantics(
      button: !gone,
      expanded: gone ? null : open,
      label: gone ? '$name · ${l.t('fileGone')}' : l.t('fileOpen', {'name': name}),
      excludeSemantics: true,
      child: Tooltip(
        message: path,
        child: InkWell(
          key: ValueKey('file-chip-$path'),
          onTap: gone ? null : onTap,
          borderRadius: BorderRadius.circular(999),
          child: Container(
            constraints: const BoxConstraints(minHeight: minTarget),
            padding: EdgeInsets.symmetric(horizontal: t.gap(10)),
            decoration: BoxDecoration(
              color: open ? t.accent.withValues(alpha: 0.12) : t.cardBg,
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: open ? t.accent : t.cardBorder),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                AwrIcon(_iconOf(kind), size: 16, color: gone ? t.muted : t.icon),
                SizedBox(width: t.gap(6)),
                ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 200),
                  child: Text(
                    gone ? '$name · ${l.t('fileGone')}' : name,
                    overflow: TextOverflow.ellipsis,
                    style: t
                        .text(size: t.fontSize * 0.86, color: gone ? t.muted : t.fg)
                        .copyWith(decoration: gone ? TextDecoration.lineThrough : null),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// A row of file chips under a heading ("Files written in this answer: 2"); one opens its
/// preview below the row.
class FileChips extends StatefulWidget {
  const FileChips({
    super.key,
    required this.files,
    required this.paths,
    this.mediaTypes = const {},
    this.heading,
    this.showHeader = true,
    this.htmlScripts = false,
    this.surfaceFactory,
    this.onOpenImage,
  });
  final WorkspaceFiles files;
  final List<String> paths;
  final Map<String, String> mediaTypes;

  /// The heading's words (default `filesWritten`).
  final String? heading;
  final bool showHeader;
  final bool htmlScripts;
  final SandboxedFrameSurfaceFactory? surfaceFactory;
  final void Function(String path)? onOpenImage;

  @override
  State<FileChips> createState() => _FileChipsState();
}

class _FileChipsState extends State<FileChips> {
  String? _open;

  @override
  Widget build(BuildContext context) {
    if (widget.paths.isEmpty) return const SizedBox.shrink();
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    return ListenableBuilder(
      listenable: widget.files,
      builder: (context, _) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (widget.showHeader)
            Padding(
              padding: EdgeInsets.only(bottom: t.gap(4)),
              child: Text(
                widget.heading ?? l.n('filesWritten', widget.paths.length),
                style: t.text(size: t.fontSize * 0.84, color: t.muted),
              ),
            ),
          Wrap(
            spacing: t.gap(6),
            runSpacing: t.gap(6),
            children: [
              for (final p in widget.paths)
                FileChip(
                  path: p,
                  mediaType: widget.mediaTypes[p] ?? widget.files.info(p)?.mimeType,
                  gone: !widget.files.exists(p),
                  open: _open == p,
                  onTap: () {
                    final type = widget.mediaTypes[p] ?? widget.files.info(p)?.mimeType ?? '';
                    // A picture opens in the viewer, with the other pictures of the answer.
                    if (fileKindOf(p, type) == 'image') {
                      final open = widget.onOpenImage;
                      if (open != null) return open(p);
                      unawaited(widget.files.view(context, p, widget.paths));
                      return;
                    }
                    setState(() => _open = _open == p ? null : p);
                  },
                ),
            ],
          ),
          if (_open != null && widget.files.exists(_open!))
            Padding(
              padding: EdgeInsets.only(top: t.gap(6)),
              child: FilePreview(
                files: widget.files,
                path: _open!,
                htmlScripts: widget.htmlScripts,
                surfaceFactory: widget.surfaceFactory,
                onOpenImage: widget.onOpenImage,
                onClose: () => setState(() => _open = null),
              ),
            ),
        ],
      ),
    );
  }
}

/// The workspace files an answer NAMES in its text (`pathsNamedIn` → `namedFilesOf` on the
/// listing): chips under it, at most [max], without the ones it wrote ([exclude]).
class NamedFileChips extends StatelessWidget {
  const NamedFileChips({
    super.key,
    required this.files,
    required this.text,
    this.exclude = const [],
    this.max = namedFilesMax,
    this.htmlScripts = false,
    this.surfaceFactory,
    this.onOpenImage,
  });
  final WorkspaceFiles files;
  final String text;
  final Iterable<String> exclude;
  final int max;
  final bool htmlScripts;
  final SandboxedFrameSurfaceFactory? surfaceFactory;
  final void Function(String path)? onOpenImage;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: files,
    builder: (context, _) {
      final paths = namedFilesOf(pathsNamedIn(text), files.exists, exclude: exclude, max: max);
      if (paths.isEmpty) return const SizedBox.shrink();
      return FileChips(
        files: files,
        paths: paths,
        heading: AgentLabels.of(context).n('filesNamed', paths.length),
        htmlScripts: htmlScripts,
        surfaceFactory: surfaceFactory,
        onOpenImage: onOpenImage,
      );
    },
  );
}

/// Every file of the workspace, as a tree of its folders (or flat): add (the platform's picker),
/// open (its preview, under its row), download, delete; "⋯" downloads all as a ZIP or deletes all
/// (asking first).
class FilesPanel extends StatefulWidget {
  const FilesPanel({
    super.key,
    required this.files,
    this.pick,
    this.allowDelete = true,
    this.htmlScripts = false,
    this.surfaceFactory,
    this.onOpenImage,
    this.initialPath,
    this.headerEnd,
    this.allowUpload = true,
    this.folders = true,
    this.view,
    this.openFolders,
    this.onOpenFoldersChange,
    this.showMenu = true,
    this.showNote = true,
    this.openRequest = 0,
    this.showFileSearch = true,
    this.fileSearch,
  });
  final WorkspaceFiles files;

  /// Drawn at the end of the panel's head (the chat's close button on a narrow screen).
  final Widget? headerEnd;

  /// The "+" that adds files (`allowUpload`).
  final bool allowUpload;

  /// The picker for "Add files" (default: the platform's; null result: nothing added).
  final Future<List<PickedFile>> Function()? pick;
  final bool allowDelete;
  final bool htmlScripts;
  final SandboxedFrameSurfaceFactory? surfaceFactory;
  final void Function(String path)? onOpenImage;

  /// The file to open at once ("Show in Files"): its folders are opened and it is brought into
  /// view. A new [openRequest] does it again for the same path.
  final String? initialPath;
  final int openRequest;

  /// The files grouped by their folders in a tree (false: one list of paths).
  final bool folders;

  /// Which folders are open: kept by the host to outlast the panel (default: kept by the panel).
  final FilesViewState? view;

  /// Without a [view]: the folders a person opened or closed before, by path, and every change
  /// of those choices (a host's own store).
  final Map<String, bool>? openFolders;
  final ValueChanged<Map<String, bool>>? onOpenFoldersChange;

  /// The "⋯" of the head: download all, delete all.
  final bool showMenu;

  /// The line under the list saying that the files stay on this device.
  final bool showNote;

  /// The "Search files" field at the top, and its results in place of the list while something is
  /// typed: files by name, then by their text (text-like files only). A result's preview opens
  /// under its row. Off: no field, nothing read.
  final bool showFileSearch;

  /// A search of your own instead of the built-in one over [files] ([WorkspaceFileSearch]).
  final FileSearch? fileSearch;

  @override
  State<FilesPanel> createState() => _FilesPanelState();
}

class _FilesPanelState extends State<FilesPanel> {
  FilesViewState? _own;
  var _told = false;
  String? _error;

  FilesViewState _keptHere() =>
      _own ??= FilesViewState(openFolders: widget.openFolders)..addListener(_tell);

  /// After the frame: a folder opens while the list is being built.
  void _tell() {
    if (_told || widget.onOpenFoldersChange == null) return;
    _told = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _told = false;
      if (mounted) widget.onOpenFoldersChange?.call(_own!.openFolders);
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  @override
  void didUpdateWidget(FilesPanel old) {
    super.didUpdateWidget(old);
    if (old.openFolders != widget.openFolders) _own?.restore(widget.openFolders ?? const {});
  }

  @override
  void dispose() {
    _own?.dispose();
    super.dispose();
  }

  Future<void> _add() async {
    List<PickedFile> picked;
    try {
      picked = await (widget.pick ?? pickComposerFiles)();
    } catch (_) {
      return;
    }
    await widget.files.add(picked);
  }

  Future<void> _downloadAll() async {
    final l = AgentLabels.of(context);
    setState(() => _error = null);
    try {
      await widget.files.downloadAll();
    } catch (e) {
      final big = e is ZipWriteError && e.code == 'too-large';
      final words = big
          ? l.t(kIsWeb ? 'filesZipTooLarge' : 'filesZipTooLargeApp', {
              'mb': ZipLimits.maxTotalBytes ~/ (1024 * 1024),
            })
          : l.t('filesZipFailed');
      if (mounted) setState(() => _error = words);
    }
  }

  Future<void> _deleteAll() async {
    final theme = AgentChatTheme.of(context);
    final labels = AgentLabels.of(context);
    final sure = await showDialog<bool>(
      context: context,
      builder: (ctx) => AgentChatThemeScope(
        theme: theme,
        child: AgentLabelsScope(
          labels: labels,
          child: Dialog(
            key: const ValueKey('files-delete-all'),
            backgroundColor: theme.bg,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(theme.radius),
              side: BorderSide(color: theme.border),
            ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 360),
              // Taller than the screen (large text, a low window), it scrolls.
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(labels.t('filesDeleteAllConfirm'), style: theme.text()),
                    const SizedBox(height: 14),
                    Wrap(
                      alignment: WrapAlignment.end,
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        ChatButton(
                          label: labels.t('cancel'),
                          autofocus: true,
                          minHeight: 40,
                          onPressed: () => Navigator.of(ctx).pop(false),
                        ),
                        ChatButton(
                          key: const ValueKey('files-delete-all-yes'),
                          label: labels.t('filesDeleteAll'),
                          danger: true,
                          filled: true,
                          minHeight: 40,
                          onPressed: () => Navigator.of(ctx).pop(true),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
    if (sure == true) await _deleting(widget.files.deleteAll);
  }

  /// Delete, and say so when the store would not.
  Future<void> _deleting(Future<void> Function() delete) async {
    final l = AgentLabels.of(context);
    setState(() => _error = null);
    try {
      await delete();
    } catch (_) {
      if (mounted) setState(() => _error = l.t('filesDeleteFailed'));
    }
  }

  Widget _preview(String path, VoidCallback onClose, VoidCallback onLoaded) => FilePreview(
    key: ValueKey('files-preview-$path'),
    files: widget.files,
    path: path,
    htmlScripts: widget.htmlScripts,
    surfaceFactory: widget.surfaceFactory,
    onOpenImage: widget.onOpenImage,
    onLoaded: onLoaded,
    onClose: onClose,
  );

  ValueChanged<String>? get _delete => widget.allowDelete
      ? (path) => unawaited(_deleting(() => widget.files.vfs.delete(path)))
      : null;

  Widget _tree({required bool away}) => FilesList(
    files: widget.files,
    view: widget.view ?? _keptHere(),
    folders: widget.folders,
    onDelete: _delete,
    initialPath: widget.initialPath,
    openRequest: widget.openRequest,
    away: away,
    preview: _preview,
  );

  Widget _searchable() => !widget.showFileSearch
      ? _tree(away: false)
      : FileSearchBody(
          files: widget.files,
          search: widget.fileSearch,
          preview: _preview,
          onDelete: _delete,
          // "Show in Files": the tree is to be seen, whatever was searched.
          request: (widget.initialPath, widget.openRequest),
          list: (away) => _tree(away: away),
        );

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final bar = ChatPanelScope.barOf(context);
    final coarse = ChatPointerScope.coarseOf(context);
    final size = bar ? minTarget : (coarse ? 40.0 : null);
    return LayoutBuilder(
      builder: (context, box) => ListenableBuilder(
        listenable: widget.files,
        builder: (context, _) {
          // On a low panel (a phone on its side, large text) the words scroll in their share of it:
          // they never push the list, or themselves, out.
          Widget words(String text, double size, EdgeInsets padding, double share) =>
              ConstrainedBox(
                constraints: BoxConstraints(maxHeight: box.maxHeight * share),
                child: SingleChildScrollView(
                  padding: padding,
                  child: Text(
                    text,
                    style: t.text(size: size, color: t.muted),
                  ),
                ),
              );
          final empty = widget.files.files.isEmpty;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ChatPanelHead(
                title: l.t('files'),
                children: [
                  if (widget.allowUpload)
                    ChatIconButton(
                      key: const ValueKey('files-add'),
                      icon: AwrIcons.plus,
                      size: size,
                      tooltip: l.t('upload'),
                      onPressed: () => unawaited(_add()),
                    ),
                  if (widget.showMenu && !empty)
                    ChatMenuAnchor(
                      align: ChatMenuAlign.right,
                      menuKey: const ValueKey('files-menu'),
                      builder: (context, open, toggle) => ChatIconButton(
                        key: const ValueKey('files-more'),
                        icon: AwrIcons.more,
                        size: size,
                        tooltip: l.t('filesMenu'),
                        onPressed: toggle,
                      ),
                      menu: (context, close) => [
                        ChatMenuItem(
                          key: const ValueKey('files-download-all'),
                          leading: const AwrIcon(AwrIcons.download, size: 14),
                          label: l.t('filesDownloadAll'),
                          onPressed: () {
                            close();
                            unawaited(_downloadAll());
                          },
                        ),
                        if (widget.allowDelete)
                          ChatMenuItem(
                            key: const ValueKey('files-delete-all-item'),
                            leading: AwrIcon(AwrIcons.trash, size: 14, color: t.danger),
                            label: l.t('filesDeleteAll'),
                            onPressed: () {
                              close();
                              unawaited(_deleteAll());
                            },
                          ),
                      ],
                    ),
                  ?widget.headerEnd,
                ],
              ),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                  child: Semantics(
                    liveRegion: true,
                    child: Text(_error!, style: t.text(size: 12, color: t.danger)),
                  ),
                ),
              if (empty)
                words(
                  l.t('filesEmpty'),
                  12,
                  const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  0.4,
                ),
              Expanded(child: _searchable()),
              if (widget.showNote)
                words(l.t('filesNote'), 11, const EdgeInsets.fromLTRB(12, 4, 12, 8), 0.25),
            ],
          );
        },
      ),
    );
  }
}

/// Open [FilesPanel] over the chat (a sheet; the whole screen on a phone).
Future<void> showFilesPanel(
  BuildContext context,
  WorkspaceFiles files, {
  String? path,
  bool htmlScripts = false,
  SandboxedFrameSurfaceFactory? surfaceFactory,
  void Function(String path)? onOpenImage,
  bool showFileSearch = true,
  FileSearch? fileSearch,
}) {
  final theme = AgentChatTheme.of(context);
  final labels = AgentLabels.of(context);
  return showDialog<void>(
    context: context,
    builder: (ctx) {
      final narrow = MediaQuery.sizeOf(ctx).width < 600;
      final panel = AgentChatThemeScope(
        theme: theme,
        child: AgentLabelsScope(
          labels: labels,
          child: Material(
            key: const ValueKey('files-dialog-panel'),
            color: theme.bg,
            child: SafeArea(
              child: Padding(
                padding: EdgeInsets.all(theme.gap(12)),
                child: Column(
                  children: [
                    Align(
                      alignment: AlignmentDirectional.centerEnd,
                      child: ChatIconButton(
                        icon: AwrIcons.x,
                        tooltip: labels.t('close'),
                        onPressed: () => Navigator.of(ctx).pop(),
                      ),
                    ),
                    Expanded(
                      child: FilesPanel(
                        files: files,
                        initialPath: path,
                        htmlScripts: htmlScripts,
                        surfaceFactory: surfaceFactory,
                        onOpenImage: onOpenImage,
                        showFileSearch: showFileSearch,
                        fileSearch: fileSearch,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      return narrow
          ? Dialog.fullscreen(child: panel)
          // `.awr-filedialog__panel`: min(760px, 100%) inside the dialog's 12 px.
          : Dialog(
              insetPadding: const EdgeInsets.all(12),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 760, maxHeight: 760),
                child: panel,
              ),
            );
    },
  );
}
