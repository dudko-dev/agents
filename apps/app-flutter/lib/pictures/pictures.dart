// Pictures ON THIS DEVICE as the app uses them (the app's `deviceImageModel` and its workers): the
// models of pictures this platform runs (`picture_catalog.dart`'s `pictureFit`), each with its
// files - their state, the ONE download (only with the consent's yes), Stop, Delete - and a
// picture at a time, made where that model runs here:
//
// - LCM-Dreamshaper: the app's own pipeline (`lcm.dart`) in a runtime of its own (an isolate over
//   ONNX Runtime off the web, onnxruntime-web's WebAssembly in a worker on the web);
// - SANA-Sprint off the web: the app's own pipeline (`sana.dart`), each of its three stages in a
//   runtime of its own, started for the stage and let go before the next;
// - Janus-Pro, FLUX.2 klein and SANA-Sprint on the web: the web app's own code in the picture
//   worker on WebGPU ([GpuPictures], `gpu_web.dart`).
//
// The runtime is let go once the picture is made, stopped, failed or past its bound: the memory
// it holds - gigabytes - is given back (off the web when the step it is on ends,
// `ondevice/engine_isolate.dart`). The description goes to that runtime and nowhere else; the
// picture comes back as a provider's would (a PNG, `png.dart`).

import 'dart:async';
import 'dart:math' as math;

import 'package:dudko_agent/dudko_agent.dart'
    show AbortController, AbortError, AbortSignal, ImageModel, ImageRequest;
import 'package:flutter/foundation.dart';

import '../ondevice/parts.dart';
import '../search/device/download.dart';
import '../search/device/model.dart';
import 'lcm.dart';
import 'picture_catalog.dart';
import 'png.dart';
import 'sana.dart';

/// How long a picture on this device may take before it is stopped (the app's `IMAGE_BOUND_MS`).
const deviceImageBound = Duration(minutes: 15);

/// The core's media time for a picture on this device: the bound and a minute (the app's
/// `IMAGE_BOUND_MS + 60_000`), so that the bound - with its own words - comes first.
const deviceImageTimeoutMs = 15 * 60 * 1000 + 60 * 1000;

/// Why a picture on this device failed, as one word (`[device image <word>]`): the app's.
const deviceImageFailureText = {
  'stopped': 'the person stopped the picture while it was made (do not make it again unless asked)',
  'missing': 'the model of pictures is not on this device (it can be downloaded in Settings)',
  'timeout': 'the model of pictures on this device took too long and was stopped',
  'failed':
      'the model of pictures on this device could not run (the device may be short of memory)',
  'no-gpu': 'the graphics chip here cannot run the model of pictures (WebGPU)',
};

/// A picture on this device that failed: what the model reads, plain words and the marker.
class DevicePictureError implements Exception {
  const DevicePictureError(this.why);
  final String why;
  @override
  String toString() => 'picture failed: ${deviceImageFailureText[why]} [device image $why]';
}

/// The web build's picture worker: a picture of a WebGPU model, each stage in a worker of its own
/// (ended after it), the web app's own code inside. [signal] ends the worker at once. Throws
/// [PartsError] (`missing`, `failed`, `no-gpu`).
abstract interface class GpuPictures {
  Future<LcmPicture> paint(
    DeviceImageModel model,
    String prompt, {
    required AbortSignal signal,
    void Function(int done, int total)? onStep,
  });
}

/// The tokens of several texts by SANA's tokenizer (its `tokenizer.json` bytes) - off the UI
/// isolate where there is one.
typedef SanaTokenize = Future<List<List<int>>> Function(Uint8List json, List<String> texts);

/// The rows of SANA's 4-bit embedding table, read from the files kept here.
typedef SanaRowsOf = SanaRows Function(DeviceImageModel model, ModelFileStore store);

/// One model of pictures on the device: its files, and a picture at a time.
class DevicePicturesController extends DeviceFilesController {
  DevicePicturesController({
    this.model = lcmDreamshaper,
    required super.store,
    required super.fetch,
    required this.runtimeOf,
    this.gpu,
    this.rowsOf,
    this.tokenize,
    this.bound = deviceImageBound,
    this.random,
  });

  @override
  final DeviceImageModel model;

  /// A runtime of ONNX parts (the whole model, or one stage of it).
  final PartsRuntime Function(OrtPartsModel model, ModelFileStore store) runtimeOf;

  /// The web build's picture worker (null off the web).
  final GpuPictures? gpu;

  /// SANA-Sprint's table and tokenizer off the web.
  final SanaRowsOf? rowsOf;
  final SanaTokenize? tokenize;
  final Duration bound;

  /// The uniform numbers the noise is drawn from (a test's seeded ones; else `Random`).
  final double Function()? random;

  PartsRuntime? _runtime;

  /// The picture being made: aborted, it ends its runtime (or the web build's worker) at once.
  AbortController? _picture;

  /// How far the picture being made is (the app's `DeviceImageProgress`): `(0, 0)` while the
  /// model is loaded, then `(done, total)` - the model's steps (a stage at a time for one made in
  /// stages) and its decoder -, null while none is made.
  final progress = ValueNotifier<(int, int)?>(null);

  /// Stops the picture being made (the chat's line's Stop, the app's `stopDeviceImage`); `stop`
  /// is the download's.
  VoidCallback? _stop;

  /// Stop the picture being made, and only it: its runtime is closed at once (and releases its
  /// memory), the call fails as stopped - the model reads that the person stopped it - and the
  /// answer goes on. Nothing happens while no picture is made.
  void stopPicture() => _stop?.call();

  @override
  void closeEngine() {
    _runtime?.close();
    _runtime = null;
    _picture?.abort();
  }

  /// [prompt] as a PNG of [DeviceImageModel.size] a side. [signal] (the run's Stop, the core's
  /// time) and the bound stop the runtime at once.
  Future<Uint8List> paint(String prompt, AbortSignal signal) async {
    signal.throwIfAborted();
    // Chosen and gone: said at once, never a provider instead - and nothing started.
    if (!status.ready) throw const DevicePictureError('missing');
    if (_picture != null) throw const DevicePictureError('failed');
    final stop = _picture = AbortController();
    var timedOut = false;
    var stopped = false;
    _stop = () {
      stopped = true;
      if (identical(_picture, stop)) closeEngine();
    };
    final timer = Timer(bound, () {
      timedOut = true;
      if (identical(_picture, stop)) closeEngine();
    });
    final remove = signal.addListener(() {
      if (identical(_picture, stop)) closeEngine();
    });
    progress.value = (0, 0);
    try {
      final picture = await _paint(prompt, stop.signal);
      return encodePng(picture.rgb, picture.width, picture.height);
    } catch (e) {
      if (signal.aborted) throw signal.reason ?? AbortError();
      if (stopped) throw const DevicePictureError('stopped');
      if (timedOut) throw const DevicePictureError('timeout');
      if (e is PartsError && e.kind == 'missing') {
        lost();
        throw const DevicePictureError('missing');
      }
      if (e is PartsError && e.kind == 'no-gpu') throw const DevicePictureError('no-gpu');
      throw const DevicePictureError('failed');
    } finally {
      timer.cancel();
      remove();
      _stop = null;
      progress.value = null;
      // Let go of the memory: the next picture starts the runtime again.
      if (identical(_picture, stop)) {
        closeEngine();
        _picture = null;
      }
    }
  }

  void _step(int done, int total) => progress.value = (done, total);

  Future<LcmPicture> _paint(String prompt, AbortSignal stop) async {
    final store = await theStore();
    final random = this.random ?? math.Random().nextDouble;
    final gpu = this.gpu;
    if (gpu != null && model.webgpu) {
      return gpu.paint(model, prompt, signal: stop, onStep: _step);
    }
    switch (model.painter) {
      case Painter.lcm:
        final runtime = _start(model, store, stop);
        final texts = await runtime.start();
        final tokenizer = ClipTokenizer.fromFiles(texts[lcmVocabPath]!, texts[lcmMergesPath]!);
        stop.throwIfAborted();
        progress.value = (0, Lcm.steps + 1);
        return paintLcm(runtime, tokenizer, prompt, random: random, signal: stop, onStep: _step);
      case Painter.sana when rowsOf != null && tokenize != null:
        return _paintSana(prompt, store, stop, random);
      default:
        // Not run on this platform (`pictureFit`): never offered here.
        throw const PartsError('failed');
    }
  }

  PartsRuntime _start(OrtPartsModel m, ModelFileStore store, AbortSignal stop) {
    stop.throwIfAborted();
    _runtime?.close();
    return _runtime = runtimeOf(m, store);
  }

  /// A stage done: its runtime let go (once) before the next starts.
  void _end(PartsRuntime r) {
    if (identical(_runtime, r)) _runtime = null;
    r.close();
  }

  /// SANA-Sprint, a stage at a time: each stage's runtime let go before the next starts.
  Future<LcmPicture> _paintSana(
    String prompt,
    ModelFileStore store,
    AbortSignal stop,
    double Function() random,
  ) async {
    const total = 4;
    final encoder = _start(sanaStage(model, 'encoder'), store, stop);
    final texts = await encoder.start();
    stop.throwIfAborted();
    _step(0, total);
    final ids = await tokenize!(texts[sanaTokenizerPath]!, sanaTexts(prompt));
    stop.throwIfAborted();
    final caption = await sanaEncode(encoder, sanaIds(ids[0], ids[1]), rowsOf!(model, store));
    _end(encoder);
    _step(1, total);
    final transformer = _start(sanaStage(model, 'transformer'), store, stop);
    await transformer.start();
    final latents = await sanaDenoise(
      transformer,
      caption,
      random: random,
      signal: stop,
      onStep: (done, _) => _step(1 + done, total),
    );
    _end(transformer);
    final vae = _start(sanaStage(model, 'vae'), store, stop);
    await vae.start();
    final picture = await sanaDecode(vae, latents);
    _end(vae);
    _step(total, total);
    return picture;
  }

  /// The core's image model (`media.imageModel`, `generate_image`'s default).
  ImageModel imageModel() => _DeviceImageModel(this);

  @override
  void dispose() {
    progress.dispose();
    super.dispose();
  }
}

/// The models of pictures in the picker: every one the app has, a controller for each that runs
/// here, and why the others do not.
class DevicePictures {
  DevicePictures(this.controllers, {this.platform = const PicturePlatform(web: false)});

  /// One model only (a test, or a build with one).
  DevicePictures.only(DevicePicturesController c, {PicturePlatform? platform})
    : controllers = {c.model.id: c},
      platform = platform ?? const PicturePlatform(web: false, desktop: true);

  DevicePictures.of({
    required this.platform,
    required Future<ModelFileStore> Function() store,
    required ModelFetch fetch,
    required PartsRuntime Function(OrtPartsModel model, ModelFileStore store) runtimeOf,
    GpuPictures? gpu,
    SanaRowsOf? rowsOf,
    SanaTokenize? tokenize,
  }) : controllers = {
         for (final m in picturesHere(platform))
           m.id: DevicePicturesController(
             model: m,
             store: store,
             fetch: fetch,
             runtimeOf: runtimeOf,
             gpu: gpu,
             rowsOf: rowsOf,
             tokenize: tokenize,
           ),
       };

  /// The models that run here, by id, in the app's order.
  final Map<String, DevicePicturesController> controllers;
  final PicturePlatform platform;

  /// The controller of [id] while it runs here, else the first that does (LCM-Dreamshaper's,
  /// where it runs).
  DevicePicturesController of(String id) =>
      controllers[id] ?? controllers[defaultDeviceImageModel.id] ?? controllers.values.first;

  /// Why [m] is not offered here (null: it is) - one of [pictureFit]'s words, or `absent` for a
  /// model this build left out.
  String? whyNot(DeviceImageModel m) =>
      controllers.containsKey(m.id) ? null : (pictureFit(m, platform) ?? 'absent');

  void dispose() {
    for (final c in controllers.values) {
      c.dispose();
    }
  }
}

class _DeviceImageModel implements ImageModel {
  _DeviceImageModel(this.device);
  final DevicePicturesController device;

  @override
  String get provider => 'device';

  @override
  String get modelId => device.model.id;

  /// No reference pictures: the model makes a picture from words only.
  @override
  bool? get supportsFileInputs => false;

  /// One square picture: a size or an aspect ratio asked for is not taken (the agent's
  /// instruction says so - the Dart core passes no warning back).
  @override
  Future<Uint8List> generate(ImageRequest request, AbortSignal signal) async {
    final prompt = request.prompt.trim();
    if (prompt.isEmpty) {
      throw ArgumentError('a picture on this device needs a description');
    }
    return device.paint(prompt, signal);
  }
}
