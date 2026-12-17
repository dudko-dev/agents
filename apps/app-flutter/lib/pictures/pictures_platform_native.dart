// Pictures on this device off the web: a computer or a phone or tablet (`pictureFit`), no picture
// worker (WebGPU is the web build's), SANA-Sprint's 4-bit table read a row at a time from the
// files kept here (checked whole by the stage's runtime before a row is read) and its tokenizer run
// in an isolate of its own (a 34 MB vocabulary, never on the UI's).

import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import '../search/device/catalog.dart';
import '../search/device/download.dart';
import '../search/device/store_native.dart';
import 'gemma_tokenizer.dart';
import 'picture_catalog.dart';
import 'pictures.dart';
import 'sana.dart';

Future<PicturePlatform> picturePlatform() async => PicturePlatform(
  web: false,
  desktop: Platform.isMacOS || Platform.isLinux || Platform.isWindows,
);

GpuPictures? deviceGpuPictures() => null;

SanaRows nativeSanaRows(DeviceImageModel model, ModelFileStore store) {
  final s = store as FileModelStore;
  String pathOf(String path) => s.pathOf(fileUrl(model, model.file(path)));
  Future<Uint8List> read(String path, int at, int length) async {
    final f = await File(pathOf(path)).open();
    try {
      await f.setPosition(at);
      final bytes = await f.read(length);
      if (bytes.length != length) throw const FormatException('not its table');
      return bytes;
    } finally {
      await f.close();
    }
  }

  return (id) async => (
    q: await read(sanaTablePath, id * Sana.rowBytes, Sana.rowBytes),
    scales: await read(sanaScalesPath, id * Sana.scaleBytes, Sana.scaleBytes),
  );
}

SanaRowsOf? deviceSanaRows() => nativeSanaRows;

SanaTokenize? deviceSanaTokenize() =>
    (json, texts) => Isolate.run(() {
      final tokenizer = GemmaTokenizer.fromBytes(json);
      return [for (final t in texts) tokenizer.encode(t)];
    });
