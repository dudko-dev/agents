// What a run generated, in the answer (the React package's `Media.tsx`): `GeneratedMedia` - a
// picture a media tool made, read from the workspace and drawn inline (it opens in the viewer),
// with the line that names its reference pictures; audio through the HOST's player (this package
// plays nothing: no audio plugin is a dependency), else a chip with the path - and
// `AudioTranscript`, what an audio file said, folded (the web's `TranscriptBlock`; the Dart core
// has a `TranscriptBlock` of its own). Every string through `AgentLabels`, every colour from
// `AgentChatTheme`, sizes from the stylesheet's `.awr-media*` / `.awr-transcript*` rules.

import 'dart:async';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../files/named_files.dart';
import '../l10n/labels.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'files.dart';
import 'icons.dart';
import 'image_viewer.dart';
import 'parts.dart' show ChatDashedBorder;
import 'steps.dart' show ChatDisclosure;

/// Draws a generated audio file (a player of the host's): [bytes] typed as [mediaType] - the
/// generated file's own type, never what the file says it is.
typedef GeneratedAudioBuilder =
    Widget Function(BuildContext context, MediaView media, Uint8List bytes, String mediaType);

/// The largest a generated picture is drawn inline (`.awr-media__img`: `max-width: min(100%,
/// 360px); max-height: 360px`).
const double generatedImageMaxSize = 360;

/// A file a media tool wrote, read from the workspace: a picture inline (a tap opens it in the
/// viewer), audio through [audioBuilder]. A type the core does not generate, a file that is gone,
/// no workspace ([files] null) or audio without a player give a chip with the path.
class GeneratedMedia extends StatefulWidget {
  const GeneratedMedia({
    super.key,
    required this.media,
    this.files,
    this.audioBuilder,
    this.onOpenImage,
    this.onOpenFile,
    this.showReferences = true,
  });

  final MediaView media;

  /// The workspace the file is in. Without it: a chip.
  final WorkspaceFiles? files;

  /// A player for generated audio (none: a chip).
  final GeneratedAudioBuilder? audioBuilder;

  /// How a picture opens (default: the viewer, with this picture alone).
  final void Function(String path)? onOpenImage;

  /// What a tap on the chip does (none: the chip is not a button).
  final void Function(String path)? onOpenFile;

  /// The line under a picture that names the reference pictures it was made from
  /// (`mediaReferences`), or that its model took none (`mediaReferencesUnused`).
  final bool showReferences;

  @override
  State<GeneratedMedia> createState() => _GeneratedMediaState();
}

class _GeneratedMediaState extends State<GeneratedMedia> {
  Uint8List? _bytes;
  String? _read;

  /// The generated file's type as its family has it, without parameters; null: not shown.
  String? get _type {
    final family = mediaFamilyOf(widget.media.mediaType);
    if (family == null) return null;
    return widget.media.mediaType.toLowerCase().split(';').first.trim();
  }

  @override
  void initState() {
    super.initState();
    widget.files?.addListener(_changed);
    unawaited(_load());
  }

  @override
  void didUpdateWidget(GeneratedMedia old) {
    super.didUpdateWidget(old);
    if (old.files != widget.files) {
      old.files?.removeListener(_changed);
      widget.files?.addListener(_changed);
    }
    if (old.files != widget.files ||
        old.media.path != widget.media.path ||
        old.media.mediaType != widget.media.mediaType) {
      _read = null;
      unawaited(_load());
    }
  }

  @override
  void dispose() {
    widget.files?.removeListener(_changed);
    super.dispose();
  }

  /// The workspace changed: the file may have come, or gone.
  void _changed() {
    final files = widget.files;
    if (files == null) return;
    final here = files.exists(widget.media.path);
    if (here && _bytes == null) unawaited(_load(force: true));
    if (!here && _bytes != null && mounted) setState(() => _bytes = null);
  }

  Future<void> _load({bool force = false}) async {
    final files = widget.files;
    final path = widget.media.path;
    if (files == null || _type == null) return;
    if (!force && _read == path) return;
    _read = path;
    Uint8List? bytes;
    try {
      bytes = (await files.read(path))?.bytes;
    } catch (_) {
      bytes = null; // The chip stays.
    }
    if (!mounted || widget.media.path != path) return;
    setState(() => _bytes = bytes == null || bytes.isEmpty ? null : bytes);
  }

  void _open(Uint8List bytes, String type) {
    final path = widget.media.path;
    final open = widget.onOpenImage;
    if (open != null) return open(path);
    unawaited(
      showImageViewer(context, [
        ViewerImage(bytes: bytes, name: fileNameOf(path), mediaType: type),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final media = widget.media;
    final family = mediaFamilyOf(media.mediaType);
    final type = _type;
    final bytes = _bytes;
    if (bytes != null && type != null && family == 'image') {
      final picture = Semantics(
        button: true,
        image: true,
        label: l.t('mediaImage', {'path': media.path}),
        excludeSemantics: true,
        child: Tooltip(
          message: media.path,
          child: MouseRegion(
            cursor: SystemMouseCursors.click,
            child: GestureDetector(
              key: ValueKey('generated-media-${media.path}'),
              onTap: () => _open(bytes, type),
              // `.awr-media__img`: the picture's own size up to 360 px, 8 px corners, a border.
              child: ConstrainedBox(
                constraints: const BoxConstraints(
                  maxWidth: generatedImageMaxSize,
                  maxHeight: generatedImageMaxSize,
                ),
                child: DecoratedBox(
                  position: DecorationPosition.foreground,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: t.border),
                  ),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: Image.memory(bytes, fit: BoxFit.contain, gaplessPlayback: true),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      final refs = media.references;
      if (!widget.showReferences || refs == null || refs.paths.isEmpty) return picture;
      // Which pictures the image model was given - or that it was given none: a line under it.
      final names = refs.paths.map(fileNameOf).join(', ');
      return ConstrainedBox(
        // `.awr-media-refs`: a column 2 px apart, as wide as the picture (360 px at most).
        constraints: const BoxConstraints(maxWidth: generatedImageMaxSize),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            picture,
            const SizedBox(height: 2),
            Tooltip(
              message: refs.paths.join('\n'),
              child: Text(
                refs.used
                    ? l.t('mediaReferences', {'names': names})
                    : l.t('mediaReferencesUnused', {'names': names}),
                key: ValueKey('generated-media-refs-${media.path}'),
                // `.awr-media__refs` (11 px, muted), `--unused` in the warning colour.
                style: t.text(size: 11, color: refs.used ? t.muted : t.warn),
              ),
            ),
          ],
        ),
      );
    }
    if (bytes != null && type != null && family == 'audio' && widget.audioBuilder != null) {
      // `.awr-media--audio`: 320 px, the column's width at most.
      return ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 320),
        child: widget.audioBuilder!(context, media, bytes, type),
      );
    }
    final files = widget.files;
    final open = widget.onOpenFile;
    return FileChip(
      path: media.path,
      mediaType: media.mediaType,
      gone: files != null && !files.exists(media.path),
      onTap: open == null ? null : () => open(media.path),
    );
  }
}

/// What an audio file said, folded: "Transcript of memo.mp3" (the web's `TranscriptBlock`). The
/// text is the content of the person's file - shown as plain text and marked as such.
class AudioTranscript extends StatelessWidget {
  const AudioTranscript({super.key, required this.transcript, this.initiallyOpen = false});
  final TranscriptView transcript;
  final bool initiallyOpen;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final muted = t.text(size: 13, color: t.muted);
    // `.awr-transcript`: a dashed 1 px border, 8 px corners, 4 / 8 px inside, 13 px.
    return CustomPaint(
      foregroundPainter: ChatDashedBorder(color: t.border, radius: 8),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        child: ChatDisclosure(
          initiallyOpen: initiallyOpen,
          summary: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              AwrIcon(AwrIcons.file, size: 13, color: t.muted),
              const SizedBox(width: 4),
              Flexible(child: Text(l.t('transcriptOf', {'name': transcript.name}), style: muted)),
            ],
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              const SizedBox(height: 4),
              Text(l.t('transcriptNote'), style: t.text(size: 11, color: t.muted)),
              const SizedBox(height: 4),
              // `.awr-transcript__text`: a quote, 8 px in, a 2 px line on its side.
              Container(
                padding: const EdgeInsetsDirectional.only(start: 8),
                margin: const EdgeInsets.only(bottom: 2),
                decoration: BoxDecoration(
                  border: BorderDirectional(start: BorderSide(color: t.border, width: 2)),
                ),
                child: Text(transcript.text, style: t.text(size: 13, color: t.fg)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
