// `media.fitReference` made with `package:image` (pure Dart, MIT): the port of the browser
// core's `tools/media-fit.ts` (`fitReferenceImage`, `fitReferenceInWorker`). The browser decodes
// and encodes with its own codecs in a Web Worker; here the codecs are `package:image`'s and the
// work runs in another isolate on the Dart VM (`fitReferenceInIsolate`: `Isolate.run`). On the
// web there is no isolate to run it in: `fitReferenceInIsolate` runs it on the calling isolate,
// between awaits, and the time bound (`fitTimeoutMs`) still ends the WAIT for it.

import 'dart:typed_data';

import 'package:image/image.dart' as img;

import '../abort.dart';
import 'media_fit_runner_stub.dart' if (dart.library.io) 'media_fit_runner_io.dart' as runner;
import 'media_shared.dart';

const _qualities = [85, 72, 60];
const _step = 0.75;
const _sizes = 6;

({int width, int height}) _scaled(int width, int height, double scale) => (
  width: (width * scale).floor() < 1 ? 1 : (width * scale).floor(),
  height: (height * scale).floor() < 1 ? 1 : (height * scale).floor(),
);

/// The fit itself, with no isolate: decode (the EXIF orientation applied), scale the longer side
/// to `maxSide` - never stretched -, then a PNG kept as PNG when it fits, else JPEG down a quality
/// and size ladder. Null when the picture cannot be decoded or made small enough.
FittedReference? fitReferenceBytes(Uint8List bytes, String mediaType, int maxSide, int maxBytes) {
  if (maxSide <= 0 || maxBytes <= 0) return null;
  img.Image? decoded;
  try {
    decoded = switch (mediaType) {
      'image/png' => img.decodePng(bytes),
      'image/jpeg' => img.decodeJpg(bytes),
      'image/webp' => img.decodeWebP(bytes),
      _ => null,
    };
  } catch (_) {
    return null;
  }
  if (decoded == null) return null;
  var image = img.bakeOrientation(decoded);
  final longer = image.width > image.height ? image.width : image.height;
  var size = _scaled(image.width, image.height, longer > maxSide ? maxSide / longer : 1);
  if (size.width != image.width || size.height != image.height) {
    image = img.copyResize(
      image,
      width: size.width,
      height: size.height,
      interpolation: img.Interpolation.average,
    );
  }
  if (mediaType == 'image/png') {
    final png = img.encodePng(image);
    if (png.length <= maxBytes) return FittedReference(png, mediaType: 'image/png');
  }
  // JPEG has no alpha: on white, as the browser's canvas draws it.
  var flat = image.hasAlpha
      ? img.compositeImage(
          img.Image(width: image.width, height: image.height)..clear(img.ColorRgb8(255, 255, 255)),
          image,
        )
      : image;
  for (var step = 0; step < _sizes; step++) {
    for (final quality in _qualities) {
      final jpeg = img.encodeJpg(flat, quality: quality);
      if (jpeg.length <= maxBytes) return FittedReference(jpeg, mediaType: 'image/jpeg');
    }
    size = _scaled(flat.width, flat.height, _step);
    flat = img.copyResize(flat, width: size.width, height: size.height);
  }
  return null;
}

/// `fitReferenceImage`: the fit on the CALLING isolate. Encoding a large picture takes a long
/// while; a Flutter app gives `media.fitReference` [fitReferenceInIsolate] instead.
Future<FittedReference?> fitReferenceImage(
  ReferencePicture picture,
  ReferenceBounds bounds,
  AbortSignal signal,
) async {
  signal.throwIfAborted();
  return fitReferenceBytes(picture.bytes, picture.mediaType, bounds.maxSide, bounds.maxBytes);
}

/// `fitReferenceInIsolate` (the browser core's `fitReferenceInWorker`): the fit in a new isolate
/// on the Dart VM (`Isolate.run`; the bytes are copied in, the answer copied out), so the UI
/// isolate never waits on an encode; a stop or the time bound stops the wait at once (the isolate
/// ends with its work). On the web it runs on the calling isolate (there is no other).
Future<FittedReference?> fitReferenceInIsolate(
  ReferencePicture picture,
  ReferenceBounds bounds,
  AbortSignal signal,
) async {
  signal.throwIfAborted();
  final bytes = picture.bytes;
  final mediaType = picture.mediaType;
  final maxSide = bounds.maxSide;
  final maxBytes = bounds.maxBytes;
  final fitted = await raceAbort(
    runner.runFit(() {
      final f = fitReferenceBytes(bytes, mediaType, maxSide, maxBytes);
      return f == null ? null : (f.bytes, f.mediaType);
    }),
    signal,
  );
  return fitted == null ? null : FittedReference(fitted.$1, mediaType: fitted.$2);
}
