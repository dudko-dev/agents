// Downscale a picture on the device before it goes to a model - a port of agent-web-ui's
// `image-resize.ts`. Providers bill pictures by their pixel size and resize anything over
// ~1.15 MP / 1568 px on the long edge themselves: sending more only costs upload time. GIF and SVG
// go as they are. `imageSizeOf` (the size a file's header declares, nothing decoded) and
// `downscaleSize` are pure and held to the TypeScript by `test/composer_logic_test.dart`.

import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:image/image.dart' as img;

/// A picture's size in pixels, as its file declares it.
typedef ImageSize = ({int width, int height});

// JPEG markers that start a frame and carry its size (SOF0-15 but DHT, JPG and DAC).
const _sof = {0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf};

/// A picture's size read from its header - nothing decoded - for PNG, JPEG and WebP (by their
/// bytes, whatever the type says). Null for any other format or a header that does not add up.
ImageSize? imageSizeOf(Uint8List file) {
  Uint8List? read(int start, int length) =>
      start < 0 || start + length > file.length ? null : file.sublist(start, start + length);
  ImageSize? sized(int width, int height) =>
      width > 0 && height > 0 ? (width: width, height: height) : null;
  int u16be(Uint8List b, int i) => (b[i] << 8) | b[i + 1];
  int u32be(Uint8List b, int i) => u16be(b, i) * 0x10000 + u16be(b, i + 2);
  String ascii(Uint8List b, int i, int n) => String.fromCharCodes(b.sublist(i, i + n));
  final head = read(0, 30);
  if (head == null) return null;
  // PNG: the signature, then IHDR - always the first chunk.
  if (ascii(head, 1, 3) == 'PNG' && head[0] == 0x89 && ascii(head, 12, 4) == 'IHDR') {
    return sized(u32be(head, 16), u32be(head, 20));
  }
  // WebP: RIFF … WEBP, then its first chunk - lossy (VP8), lossless (VP8L) or extended (VP8X).
  if (ascii(head, 0, 4) == 'RIFF' && ascii(head, 8, 4) == 'WEBP') {
    final chunk = ascii(head, 12, 4);
    int u16le(int i) => head[i] | (head[i + 1] << 8);
    int u24le(int i) => u16le(i) | (head[i + 2] << 16);
    if (chunk == 'VP8X') return sized(u24le(24) + 1, u24le(27) + 1);
    if (chunk == 'VP8L' && head[20] == 0x2f) {
      final bits = (u16le(21) | (u16le(23) << 16)) & 0xffffffff;
      return sized((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
    }
    if (chunk == 'VP8 ' && head[23] == 0x9d && head[24] == 0x01 && head[25] == 0x2a) {
      return sized(u16le(26) & 0x3fff, u16le(28) & 0x3fff);
    }
    return null;
  }
  // JPEG: walk the segments (EXIF, XMP, ICC… any number) to the frame header.
  if (head[0] == 0xff && head[1] == 0xd8) {
    var p = 2;
    for (var segments = 0; segments < 4096; segments++) {
      final m = read(p, 4);
      if (m == null || m[0] != 0xff) return null;
      final marker = m[1];
      if (marker == 0xff) {
        p += 1; // a fill byte
        continue;
      }
      if (marker == 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        p += 2; // a marker without a length
        continue;
      }
      if (marker == 0xd9 || marker == 0xda) return null; // image data before any frame
      final length = u16be(m, 2);
      if (length < 2) return null;
      if (_sof.contains(marker)) {
        final frame = read(p + 4, 5);
        return frame == null ? null : sized(u16be(frame, 3), u16be(frame, 1));
      }
      p += 2 + length;
    }
  }
  return null;
}

/// JavaScript's `Math.round` (half up, also for negatives).
int _jsRound(double v) => (v + 0.5).floor();

/// The size a picture of [width] × [height] is drawn at: within [maxDimension] on its long edge
/// and [maxPixels] in all, never larger than it is. Null: it fits as it is.
ImageSize? downscaleSize(
  int width,
  int height, {
  int maxDimension = 1568,
  int maxPixels = 1150000,
}) {
  final scale = [
    1.0,
    maxDimension / math.max(width, height),
    math.sqrt(maxPixels / math.max(1, width * height)),
  ].reduce(math.min);
  if (scale >= 1) return null;
  return (
    width: math.max(1, _jsRound(width * scale)),
    height: math.max(1, _jsRound(height * scale)),
  );
}

/// A downscaled picture: its bytes and media type.
typedef Downscaled = ({Uint8List bytes, String mediaType});

/// The picture, smaller when it is larger than the limits; the original otherwise (also when it
/// cannot be decoded, or the smaller one is not smaller in bytes). PNG stays PNG (screenshots stay
/// lossless so their text stays readable), everything else goes to JPEG at [quality] (0..1). WebP
/// is written as PNG: the device has no WebP encoder.
Future<Downscaled> downscaleImage(
  Uint8List file,
  String mediaType, {
  int maxDimension = 1568,
  int maxPixels = 1150000,
  double quality = 0.9,
}) async {
  final original = (bytes: file, mediaType: mediaType);
  if (!mediaType.startsWith('image/') || mediaType == 'image/gif' || mediaType == 'image/svg+xml') {
    return original;
  }
  ImageSize? size = imageSizeOf(file);
  ui.Codec? codec;
  try {
    if (size == null) {
      final probe = await ui.instantiateImageCodec(file);
      final frame = await probe.getNextFrame();
      size = (width: frame.image.width, height: frame.image.height);
      frame.image.dispose();
      probe.dispose();
    }
    final target = downscaleSize(
      size.width,
      size.height,
      maxDimension: maxDimension,
      maxPixels: maxPixels,
    );
    if (target == null) return original;
    codec = await ui.instantiateImageCodec(
      file,
      targetWidth: target.width,
      targetHeight: target.height,
    );
    final frame = await codec.getNextFrame();
    final picture = frame.image;
    try {
      final lossless = mediaType == 'image/png' || mediaType == 'image/webp';
      Uint8List out;
      String type;
      if (lossless) {
        final data = await picture.toByteData(format: ui.ImageByteFormat.png);
        if (data == null) return original;
        out = data.buffer.asUint8List();
        type = 'image/png';
      } else {
        final rgba = await picture.toByteData(format: ui.ImageByteFormat.rawRgba);
        if (rgba == null) return original;
        final image = img.Image.fromBytes(
          width: picture.width,
          height: picture.height,
          bytes: rgba.buffer,
          numChannels: 4,
        );
        out = img.encodeJpg(image, quality: (quality * 100).round());
        type = 'image/jpeg';
      }
      return out.length < file.length ? (bytes: out, mediaType: type) : original;
    } finally {
      picture.dispose();
    }
  } catch (_) {
    return original; // a format the device can't decode: send it as it is
  } finally {
    codec?.dispose();
  }
}
