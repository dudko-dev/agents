// Which ONNX Runtime execution provider a model's part is opened on first, off the web - and the
// CPU whenever that provider does not load, does not take the graph or fails a run. Automatic, no
// setting: accelerated where it helps and Microsoft's library of the platform carries it, the CPU
// otherwise. Only what the official binaries the app already pins carry (no new binary):
//
// - iOS / macOS: CoreML (in the NuGet package's xcframework and osx-arm64 dylib), as an ML Program
//   on the CPU and the GPU - never the Neural Engine, which computes in float16 only.
// - Android: XNNPACK (in the Maven AAR), float32 kernels on the CPU's SIMD in ORT's own threads.
//   Not NNAPI: deprecated since Android 15, ORT's NNAPI EP refuses dynamic shapes, and its
//   accelerators drop to the slow `nnapi-reference` CPU or to float16 per vendor driver.
// - Linux / Windows: the CPU. Windows' DirectML is not used: its runtime (Microsoft.AI.DirectML)
//   is under Microsoft's proprietary licence terms (use solely on Windows / Xbox, distribution
//   only inside the app, data collection that cannot all be turned off, no reverse engineering,
//   binding arbitration), and Microsoft publishes no DirectML build of ORT after 1.24.4 (the app
//   pins 1.31.1); Linux's GPU builds (CUDA) are hundreds of megabytes.
//
// Per model: multilingual-e5-small and the Decisions role's mDeBERTa XNLI each have two sets of
// weights at the same pinned commit (`deviceEmbeddingModelFor`, `deviceDecisionModelFor`): on iOS /
// macOS their float16 graphs, on CoreML (CPU and GPU; their inputs' dimensions free - the batch
// and the text's length vary), everywhere else their 8-bit ones on the CPU (XNNPACK is the CPU
// too: a larger file for nothing). mDeBERTa's float16 weights answer as the float32 model does,
// not as the 8-bit ones: they carry a threshold of their own, measured by the app (0.995; the
// 8-bit weights' 0.7). The 8-bit graphs and LCM's UNet are dynamically quantized int8
// (MatMulInteger, ConvInteger, DynamicQuantizeLinear), which neither CoreML nor XNNPACK (nor
// NNAPI) takes - accelerating them would only split the graph around the CPU's kernels - so they
// stay on the CPU everywhere.
// LCM's text encoder runs once per picture (the CPU). LCM's VAE decoder is float32 convolutions
// (about a fifth of a picture's time on a computer's CPU): CoreML / XNNPACK, its free dimensions
// fixed to the one shape the painter runs (a 64 × 64 latent). SANA-Sprint (computers only) stays
// on the CPU: its encoder is 4-bit (MatMulNBits, which CoreML does not take) and its 1.2 GB
// float16 transformer has not been seen to compile under CoreML.

import '../pictures/lcm.dart' show Lcm;
import '../pictures/picture_catalog.dart' show lcmDreamshaper;
import '../decisions/decision_catalog.dart' show mdebertaXnli;
import '../search/device/catalog.dart' show e5Small;
import '../search/device/ort_ffi.dart' show OrtProvider;
import 'parts.dart' show OrtPartsModel;

/// CoreML as an ML Program on the CPU and the GPU (float32; no Neural Engine).
const coreMlProvider = OrtProvider(
  'CoreML',
  options: {'ModelFormat': 'MLProgram', 'MLComputeUnits': 'CPUAndGPU'},
);

/// XNNPACK in the session's own thread pool.
const xnnpackProvider = OrtProvider('XNNPACK');

/// LCM's VAE decoder's free dimensions, as the painter runs it (`lcm.dart`).
const lcmVaeDimensions = {
  'batch_size': 1,
  'num_channels_latent': Lcm.channels,
  'height_latent': Lcm.latent,
  'width_latent': Lcm.latent,
};

/// The provider [model]'s [part] is opened on first on [os] (`Platform.operatingSystem`), or null:
/// the CPU only. [weights]: the part's (`q8` but e5's and mDeBERTa's float16 graphs - the model's
/// `weights`).
OrtProvider? acceleratorFor({
  required String os,
  required String model,
  required String part,
  String weights = 'q8',
}) {
  if (model == e5Small.id || model == mdebertaXnli.id) {
    final apple = os == 'ios' || os == 'macos';
    return part == 'model' && weights == 'fp16' && apple ? coreMlProvider : null;
  }
  if (model != lcmDreamshaper.id || part != 'vae') return null;
  final base = switch (os) {
    'ios' || 'macos' => coreMlProvider,
    'android' => xnnpackProvider,
    _ => null,
  };
  if (base == null) return null;
  return OrtProvider(base.name, options: base.options, dimensions: lcmVaeDimensions);
}

/// The provider each of [model]'s parts is opened on first on [os] (null: the CPU only) - by the
/// model's own weights (`parts_native.dart` hands this to the runtime's isolate).
Map<String, OrtProvider?> acceleratorsOf(OrtPartsModel model, String os) => {
  for (final part in model.parts.keys)
    part: acceleratorFor(os: os, model: model.id, part: part, weights: model.weights),
};

/// [open] on [accelerator] first and, when that throws (the library does not carry it, it
/// cannot take the graph), on the CPU (`open(null)`); [onFallback] hears why. What the CPU throws
/// is the caller's, as before.
({S session, OrtProvider? provider}) openWithFallback<S>(
  OrtProvider? accelerator,
  S Function(OrtProvider? provider) open, {
  void Function(OrtProvider provider, Object error)? onFallback,
}) {
  if (accelerator != null) {
    try {
      return (session: open(accelerator), provider: accelerator);
    } catch (e) {
      onFallback?.call(accelerator, e);
    }
  }
  return (session: open(null), provider: null);
}

/// [run] [part]; when it throws and [part] is one of [accelerated], [reopenOnCpu] opens it on the
/// CPU (it leaves [accelerated] for good) and the run is made once more there. A part on the CPU
/// throws as before.
Future<T> runWithFallback<T>(
  Set<String> accelerated,
  String part,
  Future<T> Function() run, {
  required void Function() reopenOnCpu,
}) async {
  try {
    return await run();
  } catch (_) {
    if (!accelerated.remove(part)) rethrow;
    reopenOnCpu();
    return run();
  }
}
