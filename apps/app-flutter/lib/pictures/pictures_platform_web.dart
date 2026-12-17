// Pictures on this device in the web build: what the browser's graphics chip offers (WebGPU, and
// `shader-f16` on its adapter - asked once at start, never a download), and the picture worker
// (`gpu_web.dart`). SANA-Sprint runs on WebGPU here, so neither its table nor its tokenizer is read
// by the app's own code.

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:web/web.dart' as web;

import 'gpu_web.dart';
import 'picture_catalog.dart';
import 'pictures.dart';

Future<PicturePlatform> picturePlatform() async {
  var gpu = false;
  var f16 = false;
  try {
    final navigator = web.window.navigator as JSObject;
    final g = navigator.getProperty<JSObject?>('gpu'.toJS);
    if (g != null) {
      final adapter = await g
          .callMethod<JSPromise<JSObject?>>('requestAdapter'.toJS)
          .toDart
          .timeout(const Duration(seconds: 2));
      if (adapter != null) {
        gpu = true;
        final features = adapter.getProperty<JSObject?>('features'.toJS);
        f16 = features?.callMethod<JSBoolean>('has'.toJS, 'shader-f16'.toJS).toDart ?? false;
      }
    }
  } catch (_) {}
  return PicturePlatform(web: true, webgpu: gpu, f16: f16);
}

GpuPictures? deviceGpuPictures() => WebGpuPictures();

SanaRowsOf? deviceSanaRows() => null;

SanaTokenize? deviceSanaTokenize() => null;
