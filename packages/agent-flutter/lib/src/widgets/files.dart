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
import '../l10n/labels.dart';
import '../theme/theme.dart';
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
  bool exists(String path) => _paths.contains(path);
  VirtualFileInfo? info(String path) => _files.where((f) => f.path == path).firstOrNull;

  Future<void>? _listing;
  bool _stale = false;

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
        } catch (_) {
          if (_stale) continue;
          rethrow;
        }
        if (_disposed) return;
        _files = list;
        _paths = {for (final f in list) f.path};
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
  });
  final WorkspaceFiles files;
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
            child: Image.memory(f.bytes, fit: BoxFit.contain, gaplessPlayback: true),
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

/// Every file of the workspace: add (the platform's picker), open (its preview), download, delete.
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

  /// The file to open at once ("Show in Files").
  final String? initialPath;

  @override
  State<FilesPanel> createState() => _FilesPanelState();
}

class _FilesPanelState extends State<FilesPanel> {
  late String? _open = widget.initialPath;

  Future<void> _add() async {
    List<PickedFile> picked;
    try {
      picked = await (widget.pick ?? pickComposerFiles)();
    } catch (_) {
      return;
    }
    await widget.files.add(picked);
  }

  @override
  void didUpdateWidget(FilesPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialPath != oldWidget.initialPath && widget.initialPath != null) {
      _open = widget.initialPath;
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final bar = ChatPanelScope.barOf(context);
    return ListenableBuilder(
      listenable: widget.files,
      builder: (context, _) {
        final files = widget.files.files;
        final open = _open != null && widget.files.exists(_open!) ? _open : null;
        return LayoutBuilder(
          builder: (context, box) => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ChatPanelHead(
                title: l.t('files'),
                children: [
                  if (widget.allowUpload)
                    ChatIconButton(
                      key: const ValueKey('files-add'),
                      icon: AwrIcons.plus,
                      size: bar ? minTarget : null,
                      tooltip: l.t('upload'),
                      onPressed: () => unawaited(_add()),
                    ),
                  ?widget.headerEnd,
                ],
              ),
              if (files.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  child: Text(l.t('filesEmpty'), style: t.text(size: 12, color: t.muted)),
                ),
              // `.awr-filelist`: 6 px from the sides, the rows 2 px apart (8 px on a phone).
              Expanded(
                child: ListView.separated(
                  primary: false,
                  // `.awr-filelist`: 0 6 8, its rows 2 px apart (a narrow panel: the bar's 6 px
                  // margin above, 12 px at the end).
                  padding: EdgeInsets.fromLTRB(6, bar ? 6 : 0, 6, bar ? 12 : 8),
                  itemCount: files.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 2),
                  itemBuilder: (context, i) {
                    final f = files[i];
                    return _FileRow(
                      key: ValueKey('files-item-${f.path}'),
                      path: f.path,
                      size: formatBytes(f.size),
                      active: open == f.path,
                      onOpen: () => setState(() => _open = _open == f.path ? null : f.path),
                      onDownload: () => unawaited(widget.files.download(f.path)),
                      onDelete: widget.allowDelete
                          ? () => unawaited(widget.files.vfs.delete(f.path))
                          : null,
                    );
                  },
                ),
              ),
              // `.awr-filepreview`: under the list, half the panel at most.
              if (open != null)
                Container(
                  margin: const EdgeInsets.fromLTRB(8, 0, 8, 8),
                  constraints: BoxConstraints(
                    maxHeight: box.maxHeight.isFinite ? box.maxHeight * 0.5 : 320,
                  ),
                  decoration: BoxDecoration(
                    color: t.bg,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: t.border),
                  ),
                  clipBehavior: Clip.antiAlias,
                  child: SingleChildScrollView(
                    primary: false,
                    child: FilePreview(
                      key: ValueKey('files-preview-$open'),
                      files: widget.files,
                      path: open,
                      htmlScripts: widget.htmlScripts,
                      surfaceFactory: widget.surfaceFactory,
                      onOpenImage: widget.onOpenImage,
                      onClose: () => setState(() => _open = null),
                    ),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}

/// A row of the files panel (`.awr-filelist__item`): the file's icon, its path in the code font,
/// its size; download and delete at its end.
class _FileRow extends StatefulWidget {
  const _FileRow({
    super.key,
    required this.path,
    required this.size,
    required this.active,
    required this.onOpen,
    required this.onDownload,
    required this.onDelete,
  });
  final String path;
  final String size;
  final bool active;
  final VoidCallback onOpen;
  final VoidCallback onDownload;
  final VoidCallback? onDelete;

  @override
  State<_FileRow> createState() => _FileRowState();
}

class _FileRowState extends State<_FileRow> {
  var _hovered = false;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final bar = ChatPanelScope.barOf(context);
    final name = fileNameOf(widget.path);
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: Container(
        constraints: BoxConstraints(minHeight: bar ? minTarget : 0),
        decoration: BoxDecoration(
          color: widget.active || _hovered ? t.bg : null,
          borderRadius: BorderRadius.circular(8),
        ),
        child: Row(
          children: [
            Expanded(
              child: ChatPressable(
                key: ValueKey('files-row-${widget.path}'),
                onPressed: widget.onOpen,
                expanded: widget.active,
                builder: (context, state) => Container(
                  constraints: BoxConstraints(minHeight: bar ? minTarget : 0),
                  foregroundDecoration: chatFocusRing(t, state.focused, 8),
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                  child: Row(
                    children: [
                      AwrIcon(AwrIcons.file, size: 14, color: t.fg),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          widget.path,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: t.text(size: 12, mono: true),
                        ),
                      ),
                      const SizedBox(width: 6),
                      Text(widget.size, style: t.text(size: 11, color: t.muted)),
                    ],
                  ),
                ),
              ),
            ),
            SizedBox(width: bar ? 8 : 2),
            ChatIconButton(
              icon: AwrIcons.download,
              iconSize: 14,
              size: bar ? minTarget : null,
              tooltip: l.t('fileDownload', {'name': name}),
              onPressed: widget.onDownload,
            ),
            if (widget.onDelete != null) ...[
              SizedBox(width: bar ? 8 : 2),
              ChatIconButton(
                icon: AwrIcons.x,
                iconSize: 14,
                size: bar ? minTarget : null,
                tooltip: '${l.t('delete')} $name',
                onPressed: widget.onDelete,
              ),
            ],
          ],
        ),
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
