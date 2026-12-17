// The web build's pictures on the graphics chip: the picture worker (`web/pictures/`, the web app's
// own `flux.ts` / `sana.ts` and transformers.js on onnxruntime-web's WebGPU build, bundled by
// `tool/picture_worker.mjs`), started only for a picture. A model of stages runs each stage in a
// worker OF ITS OWN, terminated once the stage is done (onnxruntime's WebGPU backend gives the
// graphics memory of a session back only with its worker): the prompt in, a tensor between
// stages, the picture's RGB out. Janus-Pro is one stage. The worker reads the model's files from
// the Cache API (`deviceModelCache`) - only those [pictureWorkerSpec] names, each checked against
// its SHA-256 - and fetches nothing else but its own runtime from this site. Stop terminates it.

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;
import 'package:web/web.dart' as web;

import '../ondevice/parts.dart';
import '../search/device/store_web.dart' show deviceModelCache;
import 'lcm.dart' show LcmPicture;
import 'picture_catalog.dart';
import 'picture_worker_spec.dart';
import 'pictures.dart';

class WebGpuPictures implements GpuPictures {
  WebGpuPictures({this.url = pictureWorkerUrl, this.cache = deviceModelCache});
  final String url;
  final String cache;

  @override
  Future<LcmPicture> paint(
    DeviceImageModel model,
    String prompt, {
    required AbortSignal signal,
    void Function(int done, int total)? onStep,
  }) async {
    final spec = pictureWorkerSpec(model);
    final stages = pictureStages(model);
    JSArrayBuffer? tensor;
    for (var i = 0; i < stages.length; i++) {
      // Janus' image tokens as they come; a model of stages, a stage at a time.
      final out = await _stage(spec, stages[i], prompt, tensor, signal, (done, total) {
        if (stages.length == 1) onStep?.call(done, total);
      });
      if (stages.length > 1) onStep?.call(i + 1, stages.length);
      final rgb = out.getProperty<JSUint8Array?>('rgb'.toJS);
      if (rgb != null) {
        final width = (out.getProperty<JSNumber>('width'.toJS)).toDartInt;
        final height = (out.getProperty<JSNumber>('height'.toJS)).toDartInt;
        final bytes = rgb.toDart;
        if (width != model.size || height != model.size || bytes.length != width * height * 3) {
          throw const PartsError('failed');
        }
        return LcmPicture(bytes, width, height);
      }
      tensor = out.getProperty<JSArrayBuffer?>('tensor'.toJS);
      if (tensor == null) throw const PartsError('failed');
    }
    throw const PartsError('failed');
  }

  Future<JSObject> _stage(
    String spec,
    String stage,
    String prompt,
    JSArrayBuffer? tensor,
    AbortSignal signal,
    void Function(int done, int total) onStep,
  ) {
    signal.throwIfAborted();
    final worker = web.Worker(url.toJS, web.WorkerOptions(type: 'module'));
    final done = Completer<JSObject>();
    void end(Object error) {
      worker.terminate();
      if (!done.isCompleted) done.completeError(error);
    }

    final remove = signal.addListener(() => end(const PartsError('failed')));
    worker.onmessage = ((web.MessageEvent event) {
      final m = event.data;
      if (m == null || !m.isA<JSObject>()) return;
      m as JSObject;
      final op = (m.getProperty<JSAny?>('op'.toJS) as JSString?)?.toDart;
      switch (op) {
        case 'progress':
          onStep(
            (m.getProperty<JSNumber>('done'.toJS)).toDartInt,
            (m.getProperty<JSNumber>('total'.toJS)).toDartInt,
          );
        case 'ok':
          worker.terminate();
          if (!done.isCompleted) done.complete(m);
        case 'dead':
          end(PartsError((m.getProperty<JSAny?>('kind'.toJS) as JSString?)?.toDart ?? 'failed'));
      }
    }).toJS;
    worker.onerror = ((web.Event _) => end(const PartsError('failed'))).toJS;
    final message = JSObject()
      ..setProperty('op'.toJS, 'paint'.toJS)
      ..setProperty('spec'.toJS, spec.toJS)
      ..setProperty('cache'.toJS, cache.toJS)
      ..setProperty('stage'.toJS, stage.toJS)
      ..setProperty('prompt'.toJS, prompt.toJS);
    if (tensor != null) {
      message.setProperty('tensor'.toJS, tensor);
      worker.postMessage(message, [tensor].toJS);
    } else {
      worker.postMessage(message);
    }
    return done.future.whenComplete(remove);
  }
}
