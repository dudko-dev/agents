// The image viewer (`ImageViewer` of the React package): a picture over the chat, in the app -
// fitted to the screen, the others of its answer one arrow, key or swipe away ("2 of 5"), zoomed by
// a pinch, a double tap or "Full size" and panned, downloaded (the platform's save dialog) or
// shared (the platform's share sheet). A modal dialog: Escape, the close button or the backdrop
// close it. The picture is only ever drawn from its bytes - nothing is opened elsewhere.

import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:share_plus/share_plus.dart';

import '../l10n/labels.dart';
import '../theme/theme.dart';
import 'parts.dart';

/// A picture the viewer shows: its bytes, its name (the dialog's label, the download's name).
class ViewerImage {
  const ViewerImage({required this.bytes, required this.name, this.mediaType = 'image/png'});
  final Uint8List bytes;
  final String name;
  final String mediaType;
}

/// What the viewer does with a picture: save it, share it (defaults: the platform's).
typedef ViewerImageAction = Future<void> Function(ViewerImage image);

Future<void> _saveImage(ViewerImage image) async {
  await FilePicker.saveFile(fileName: image.name, bytes: image.bytes, mimeType: image.mediaType);
}

Future<void> _shareImage(ViewerImage image) async {
  await SharePlus.instance.share(
    ShareParams(
      files: [XFile.fromData(image.bytes, mimeType: image.mediaType, name: image.name)],
      fileNameOverrides: [image.name],
    ),
  );
}

/// The viewer.
class ImageViewer extends StatefulWidget {
  const ImageViewer({
    super.key,
    required this.images,
    this.index = 0,
    this.onIndex,
    this.onClose,
    this.onDownload,
    this.onShare,
    this.showShare = true,
  });

  /// The pictures of one answer, in the order they are shown.
  final List<ViewerImage> images;
  final int index;
  final ValueChanged<int>? onIndex;
  final VoidCallback? onClose;

  /// Download / share (defaults: the platform's save dialog and share sheet).
  final ViewerImageAction? onDownload;
  final ViewerImageAction? onShare;
  final bool showShare;

  @override
  State<ImageViewer> createState() => _ImageViewerState();
}

class _ImageViewerState extends State<ImageViewer> {
  late int _at = widget.index.clamp(0, widget.images.length - 1);
  late final _pages = PageController(initialPage: _at);
  final _zoom = TransformationController();
  final _focus = FocusNode();
  bool _zoomed = false;

  @override
  void initState() {
    super.initState();
    _zoom.addListener(() {
      final z = _zoom.value.getMaxScaleOnAxis() > 1.01;
      if (z != _zoomed) setState(() => _zoomed = z);
    });
  }

  @override
  void dispose() {
    _pages.dispose();
    _zoom.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _go(int step) {
    final n = widget.images.length;
    if (n < 2) return;
    final to = (_at + step + n) % n;
    _zoom.value = Matrix4.identity();
    _pages.jumpToPage(to);
  }

  void _toggleZoom([Offset? at]) {
    if (_zoomed) {
      _zoom.value = Matrix4.identity();
    } else {
      final size = context.size ?? const Size(400, 400);
      final p = at ?? size.center(Offset.zero);
      _zoom.value = Matrix4.identity()
        ..translateByDouble(-p.dx, -p.dy, 0, 1)
        ..scaleByDouble(2, 2, 1, 1);
    }
  }

  void _close() => (widget.onClose ?? () => Navigator.of(context).maybePop())();

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final n = widget.images.length;
    final image = widget.images[_at];
    const fg = Color(0xffffffff);
    Widget button(IconData icon, String tip, VoidCallback? onPressed, {Key? key}) => IconButton(
      key: key,
      icon: Icon(icon),
      tooltip: tip,
      color: fg,
      disabledColor: fg.withValues(alpha: 0.4),
      constraints: const BoxConstraints(minWidth: minTarget, minHeight: minTarget),
      onPressed: onPressed,
    );
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.escape): _close,
        const SingleActivator(LogicalKeyboardKey.arrowLeft): () => _go(-1),
        const SingleActivator(LogicalKeyboardKey.arrowRight): () => _go(1),
      },
      child: Focus(
        focusNode: _focus,
        autofocus: true,
        child: Semantics(
          scopesRoute: true,
          namesRoute: true,
          explicitChildNodes: true,
          label: image.name,
          child: ColoredBox(
            color: const Color(0xf0000000),
            child: SafeArea(
              child: Column(
                children: [
                  Row(
                    children: [
                      SizedBox(width: t.gap(8)),
                      Expanded(
                        child: Text(
                          n > 1
                              ? '${image.name} · ${l.t('imageCount', {'index': _at + 1, 'total': n})}'
                              : image.name,
                          key: const ValueKey('viewer-title'),
                          overflow: TextOverflow.ellipsis,
                          style: t.text(color: fg, weight: FontWeight.w600),
                        ),
                      ),
                      button(
                        _zoomed ? Icons.zoom_out_map : Icons.zoom_in,
                        l.t('imageZoom'),
                        () => _toggleZoom(),
                        key: const ValueKey('viewer-zoom'),
                      ),
                      button(
                        Icons.download_outlined,
                        l.t('fileDownload', {'name': image.name}),
                        () => unawaited((widget.onDownload ?? _saveImage)(image)),
                        key: const ValueKey('viewer-download'),
                      ),
                      if (widget.showShare)
                        button(
                          Icons.share_outlined,
                          l.t('imageShare', {'name': image.name}),
                          () => unawaited((widget.onShare ?? _shareImage)(image)),
                          key: const ValueKey('viewer-share'),
                        ),
                      button(
                        Icons.close,
                        l.t('close'),
                        _close,
                        key: const ValueKey('viewer-close'),
                      ),
                    ],
                  ),
                  Expanded(
                    child: Stack(
                      children: [
                        PageView.builder(
                          controller: _pages,
                          itemCount: n,
                          // A zoomed picture pans; the pages turn only at its own size.
                          physics: _zoomed ? const NeverScrollableScrollPhysics() : null,
                          onPageChanged: (i) {
                            _zoom.value = Matrix4.identity();
                            setState(() => _at = i);
                            widget.onIndex?.call(i);
                          },
                          itemBuilder: (context, i) => GestureDetector(
                            onDoubleTapDown: (d) => _toggleZoom(d.localPosition),
                            onDoubleTap: () {},
                            child: InteractiveViewer(
                              transformationController: i == _at ? _zoom : null,
                              minScale: 1,
                              maxScale: 8,
                              child: Center(
                                child: Semantics(
                                  image: true,
                                  label: widget.images[i].name,
                                  child: Image.memory(
                                    widget.images[i].bytes,
                                    key: ValueKey('viewer-image-$i'),
                                    fit: BoxFit.contain,
                                    gaplessPlayback: true,
                                    errorBuilder: (_, _, _) => Icon(
                                      Icons.broken_image_outlined,
                                      color: fg.withValues(alpha: 0.6),
                                      size: 48,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                        if (n > 1) ...[
                          Align(
                            alignment: AlignmentDirectional.centerStart,
                            child: button(
                              Icons.chevron_left,
                              l.t('imagePrevious'),
                              () => _go(-1),
                              key: const ValueKey('viewer-prev'),
                            ),
                          ),
                          Align(
                            alignment: AlignmentDirectional.centerEnd,
                            child: button(
                              Icons.chevron_right,
                              l.t('imageNext'),
                              () => _go(1),
                              key: const ValueKey('viewer-next'),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Open [ImageViewer] over the chat at [index] of [images].
Future<void> showImageViewer(
  BuildContext context,
  List<ViewerImage> images, {
  int index = 0,
  ViewerImageAction? onDownload,
  ViewerImageAction? onShare,
}) {
  if (images.isEmpty) return Future.value();
  final theme = AgentChatTheme.of(context);
  final labels = AgentLabels.of(context);
  return showGeneralDialog<void>(
    context: context,
    barrierDismissible: true,
    barrierLabel: labels.t('close'),
    barrierColor: const Color(0x00000000),
    pageBuilder: (ctx, _, _) => AgentChatThemeScope(
      theme: theme,
      child: AgentLabelsScope(
        labels: labels,
        child: Material(
          type: MaterialType.transparency,
          child: ImageViewer(
            images: images,
            index: index,
            onDownload: onDownload,
            onShare: onShare,
          ),
        ),
      ),
    ),
  );
}
