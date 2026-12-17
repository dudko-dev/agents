// Pictures ON THIS DEVICE as the demo uses them (the app's `deviceImageModel` and its LCM worker):
// the model's files - their state, the ONE download (only with the consent's yes), Stop, Delete -
// and a picture made by the app's own pipeline (`lcm.dart`) in a runtime of its own, started for
// the picture and let go once it is made, stopped, failed or past its bound (the memory it holds -
// about two gigabytes - is given back at once). The description goes to that runtime and nowhere
// else; the picture comes back as a provider's would (a PNG, `png.dart`).

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart'
    show AbortError, AbortSignal, ImageModel, ImageRequest;
import 'package:flutter/foundation.dart';

import '../ondevice/parts.dart';
import '../search/device/download.dart';
import '../search/device/model.dart';
import 'lcm.dart';
import 'picture_catalog.dart';
import 'png.dart';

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
};

/// A picture on this device that failed: what the model reads, plain words and the marker.
class DevicePictureError implements Exception {
  const DevicePictureError(this.why);
  final String why;
  @override
  String toString() => 'picture failed: ${deviceImageFailureText[why]} [device image $why]';
}

/// The model of pictures on the device: its files, and a picture at a time.
class DevicePicturesController extends DeviceFilesController {
  DevicePicturesController({
    this.model = lcmDreamshaper,
    required super.store,
    required super.fetch,
    required this.runtimeOf,
    this.bound = deviceImageBound,
    this.random,
  });

  @override
  final DeviceImageModel model;
  final PartsRuntime Function(DeviceImageModel model, ModelFileStore store) runtimeOf;
  final Duration bound;

  /// The uniform numbers the noise is drawn from (a test's seeded ones; else `Random`).
  final double Function()? random;

  PartsRuntime? _runtime;

  /// How far the picture being made is (the app's `DeviceImageProgress`): `(0, 0)` while the
  /// model is loaded, then `(done, total)` - the model's steps and its decoder -, null while none
  /// is made.
  final progress = ValueNotifier<(int, int)?>(null);

  /// Stops the picture being made (the chat's line's Stop, the app's `stopDeviceImage`); `stop`
  /// is the download's.
  VoidCallback? _stop;

  /// Stop the picture being made, and only it: its runtime is closed at once (its memory goes with
  /// it), the call fails as stopped - the model reads that the person stopped it - and the answer
  /// goes on. Nothing happens while no picture is made.
  void stopPicture() => _stop?.call();

  @override
  void closeEngine() {
    _runtime?.close();
    _runtime = null;
  }

  /// [prompt] as a 512 × 512 PNG. [signal] (the run's Stop, the core's time) and the bound stop
  /// the runtime at once.
  Future<Uint8List> paint(String prompt, AbortSignal signal) async {
    signal.throwIfAborted();
    // Chosen and gone: said at once, never a provider instead - and nothing started.
    if (!status.ready) throw const DevicePictureError('missing');
    if (_runtime != null) throw const DevicePictureError('failed');
    final runtime = _runtime = runtimeOf(model, await theStore());
    var timedOut = false;
    var stopped = false;
    _stop = () {
      stopped = true;
      if (identical(_runtime, runtime)) closeEngine();
    };
    final timer = Timer(bound, () {
      timedOut = true;
      if (identical(_runtime, runtime)) closeEngine();
    });
    final remove = signal.addListener(() {
      if (identical(_runtime, runtime)) closeEngine();
    });
    progress.value = (0, 0);
    try {
      final texts = await runtime.start();
      final tokenizer = ClipTokenizer.fromFiles(texts[lcmVocabPath]!, texts[lcmMergesPath]!);
      if (stopped) throw const DevicePictureError('stopped');
      progress.value = (0, Lcm.steps + 1);
      final picture = await paintLcm(
        runtime,
        tokenizer,
        prompt,
        random: random,
        signal: signal,
        onStep: (done, total) => progress.value = (done, total),
      );
      return encodePng(picture.rgb, picture.width, picture.height);
    } catch (e) {
      if (signal.aborted) throw signal.reason ?? AbortError();
      if (stopped) throw const DevicePictureError('stopped');
      if (timedOut) throw const DevicePictureError('timeout');
      if (e is PartsError && e.kind == 'missing') {
        lost();
        throw const DevicePictureError('missing');
      }
      throw const DevicePictureError('failed');
    } finally {
      timer.cancel();
      remove();
      _stop = null;
      progress.value = null;
      // Let go of the memory: the next picture starts the runtime again.
      if (identical(_runtime, runtime)) closeEngine();
    }
  }

  /// The core's image model (`media.imageModel`, `generate_image`'s default).
  ImageModel imageModel() => _DeviceImageModel(this);

  @override
  void dispose() {
    progress.dispose();
    super.dispose();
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
