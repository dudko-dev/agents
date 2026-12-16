// Pictures on this device FOR REAL: the pinned LCM-Dreamshaper v7 files through ONNX Runtime's
// native library in an isolate (`parts_native.dart`) and the Dart port of the app's pipeline, on
// the app's prompt and seeded generator. Skipped unless DUDKO_ORT_LIBRARY names the library and
// DUDKO_MODEL_ROOT a folder holding the model as the app keeps it
// (`huggingface.co/<repo>/resolve/<commit>/...`). The picture is held to what the app's own
// pipeline made of the same prompt and numbers (`test/fixtures/lcm_run.json`, a 16 × 16 thumbnail,
// `tool/gen_device_extras.mjs --model --lcm`); DUDKO_PICTURE_OUT, when set, gets the PNG.
@TestOn('vm')
library;

import 'dart:convert';
import 'dart:io';

import 'package:archive/archive.dart' show ZLibDecoder;
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/ondevice/parts_native.dart';
import 'package:dudko_agent_app/pictures/pictures.dart';
import 'package:dudko_agent_app/search/device/store_native.dart';
import 'package:flutter_test/flutter_test.dart';

import 'device_pictures_test.dart' show mulberry32;

void main() {
  final lib = Platform.environment['DUDKO_ORT_LIBRARY'];
  final root = Platform.environment['DUDKO_MODEL_ROOT'];
  final skip = lib == null || root == null
      ? 'needs DUDKO_ORT_LIBRARY and DUDKO_MODEL_ROOT (a real model and runtime)'
      : null;

  test(
    'the app\'s prompt and numbers make the app\'s picture',
    () async {
      final f =
          jsonDecode(File('test/fixtures/lcm_run.json').readAsStringSync()) as Map<String, Object?>;
      final store = FileModelStore(Directory(root!));
      final device = DevicePicturesController(
        store: () async => store,
        fetch: (_, _) => throw StateError('nothing is downloaded here'),
        runtimeOf: (m, s) => nativePartsRuntime(m, s as FileModelStore),
        random: mulberry32(f['seed'] as int),
      );
      await device.refresh();
      expect(device.status.ready, isTrue);
      final watch = Stopwatch()..start();
      device.progress.addListener(() {
        // ignore: avoid_print
        print('${device.progress.value} at ${watch.elapsedMilliseconds} ms');
      });
      final png = await device.imageModel().generate(
        ImageRequest(prompt: f['prompt'] as String),
        AbortController().signal,
      );
      // ignore: avoid_print
      print('${png.length} bytes in ${watch.elapsedMilliseconds} ms');
      final out = Platform.environment['DUDKO_PICTURE_OUT'];
      if (out != null) File(out).writeAsBytesSync(png);
      // The rows back out of the PNG: IDAT is the third chunk's data here (IHDR, IDAT, IEND).
      final idatAt = 8 + 12 + 13;
      final length = png.buffer.asByteData(png.offsetInBytes).getUint32(idatAt);
      final rows = const ZLibDecoder().decodeBytes(png.sublist(idatAt + 8, idatAt + 8 + length));
      const size = 512, cell = 32;
      final thumb = <int>[];
      for (var y = 0; y < 16; y++) {
        for (var x = 0; x < 16; x++) {
          for (var c = 0; c < 3; c++) {
            var sum = 0;
            for (var dy = 0; dy < cell; dy++) {
              for (var dx = 0; dx < cell; dx++) {
                sum += rows[(y * cell + dy) * (size * 3 + 1) + 1 + (x * cell + dx) * 3 + c];
              }
            }
            thumb.add((sum / (cell * cell)).round());
          }
        }
      }
      final want = (f['thumb'] as List).cast<int>();
      var diff = 0;
      for (var i = 0; i < want.length; i++) {
        diff += (thumb[i] - want[i]).abs();
      }
      // ignore: avoid_print
      print('mean difference from the app\'s picture: ${diff / want.length} of 255');
      expect(diff / want.length, lessThan(4));
      device.dispose();
    },
    skip: skip,
    timeout: const Timeout(Duration(minutes: 20)),
  );
}
