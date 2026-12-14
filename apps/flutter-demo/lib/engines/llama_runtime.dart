// ENGINE ADAPTER (the demo's, not the package's): a model on the device through llama.cpp -
// `dudko_agent_flutter_llamadart`'s runtime - as the picker's `DeviceModelHost`: where the offered
// models are kept, what a download may do, what is on the disk, and the person's own file.
//
// THE DOWNLOAD POLICY IS HERE, and it is a security boundary (each line has a test named
// `guard: …` in `test/llama_runtime_test.dart`, mutation-checked):
//   - a download happens only for an OFFERED model, and only on the load that follows the
//     person's consent (`allowDownload`, used once) - any other load makes no request at all;
//   - only the hosts of `deviceModelHosts` (the hub and its CDN), the first address and every
//     redirect;
//   - at most the model's own recorded size, not a byte more;
//   - the file's SHA-256 must be the recorded one before the engine ever sees it;
//   - every file under `<the app's support directory>/models/<the model's id>`;
//   - the person's own file is a path on the device: an address is never fetched for it.
// The engine package does the checking (`downloadModel`); this file only hands it the policy.
//
// Nothing here touches llamadart: the engine is behind `LlamaBinding`, so the tests run it with a
// fake one. `llama_native.dart` gives the real binding.

import 'dart:ffi' show Abi;
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter_llamadart/dudko_agent_flutter_llamadart.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p;

import '../device_models.dart';

/// The folder of the models under the app's support directory.
const deviceModelsFolder = 'models';

/// What a download of [spec] may do, with the models kept under [root].
ModelDownloadPolicy deviceModelPolicy(DeviceModelSpec spec, String root) => ModelDownloadPolicy(
  directory: p.join(root, spec.id),
  maxBytes: spec.bytes,
  allowedHosts: deviceModelHosts,
);

/// The processors llamadart has a llama.cpp build for (64-bit ARM and x86 only).
bool llamaAbiSupported([Abi? abi]) => const {
  Abi.androidArm64,
  Abi.androidX64,
  Abi.iosArm64,
  Abi.iosX64,
  Abi.macosArm64,
  Abi.macosX64,
  Abi.linuxArm64,
  Abi.linuxX64,
  Abi.windowsArm64,
  Abi.windowsX64,
}.contains(abi ?? Abi.current());

/// A load that would have to fetch a model the person has not agreed to download.
class ModelNotOnDeviceError extends NamedError {
  @override
  String get name => 'ModelNotOnDeviceError';
  @override
  String get message => 'This model is not on this device yet: download it first.';
}

/// The client of a load without consent: it never makes a request.
class _NoRequests extends http.BaseClient {
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) => throw ModelNotOnDeviceError();
}

class LlamaDeviceHost implements DeviceModelHost {
  LlamaDeviceHost({
    required this.binding,
    required this.root,
    this.models = curatedDeviceModels,
    this.httpClient,
    this.settings = const LlamaRuntimeSettings(),
    Future<String?> Function()? pickFile,
    bool? supported,
  }) : _pickFile = pickFile,
       _supported = supported;

  /// The engine (llamadart in the app, a fake in the tests).
  final LlamaBinding binding;

  /// Where the models are kept: `<the app's support directory>/models`.
  final Future<String> Function() root;
  final List<DeviceModelSpec> models;

  /// The HTTP client of a download (the engine package's own by default; a test gives a script).
  final http.Client Function()? httpClient;
  final LlamaRuntimeSettings settings;
  final Future<String?> Function()? _pickFile;
  final bool? _supported;
  final _allowed = <String>{};

  bool get supported => _supported ?? (llamaPlatformSupported() && llamaAbiSupported());

  @override
  late final OnDeviceRuntime runtime = _DemoLlamaRuntime(this);

  DeviceModelSpec? _specOf(String id) {
    for (final m in models) {
      if (m.id == id) return m;
    }
    return null;
  }

  @override
  void allowDownload(DeviceModelSpec spec) => _allowed.add(spec.id);

  Future<OnDeviceSession> _load(String modelId, OnDeviceLoadOptions options) async {
    final spec = _specOf(modelId);
    if (spec == null) {
      // The person's own file: no download policy, so an address is refused by the engine
      // package and only a path on the device loads.
      return LlamaOnDeviceRuntime(
        binding: binding,
        settings: settings,
        supported: supported,
      ).load(modelId, options);
    }
    // The consent is for one load: the next one asks again.
    final agreed = _allowed.remove(spec.id);
    return LlamaOnDeviceRuntime(
      binding: binding,
      models: {spec.id: LlamaModelSource.url(spec.url, sha256: spec.sha256)},
      download: deviceModelPolicy(spec, await root()),
      settings: settings,
      httpClient: agreed ? httpClient : _NoRequests.new,
      supported: supported,
    ).load(spec.id, options);
  }

  @override
  Future<DeviceModelOnDisk> lookup(DeviceModelSpec spec) async {
    final dir = Directory(deviceModelPolicy(spec, await root()).directory);
    if (!await dir.exists()) return DeviceModelOnDisk.none;
    var whole = 0;
    var part = 0;
    var hasWhole = false;
    await for (final entry in dir.list(followLinks: false)) {
      if (entry is! File) continue;
      final name = p.basename(entry.path);
      // Beside a model: its checksum mark, and a stopped download's part with its validator.
      if (name.endsWith('.sha256') || name.endsWith('.part.json')) continue;
      final size = await entry.length();
      if (name.endsWith('.part')) {
        part += size;
      } else {
        hasWhole = true;
        whole += size;
      }
    }
    if (hasWhole) return DeviceModelOnDisk(DeviceModelPresence.ready, whole + part);
    if (part > 0) return DeviceModelOnDisk(DeviceModelPresence.partial, part);
    return DeviceModelOnDisk.none;
  }

  @override
  Future<void> delete(DeviceModelSpec spec) async {
    // Only an offered model's own folder: its id is the demo's constant, never an input.
    if (_specOf(spec.id) == null) return;
    final dir = Directory(deviceModelPolicy(spec, await root()).directory);
    if (await dir.exists()) await dir.delete(recursive: true);
  }

  @override
  Future<String?> pickFile() async => _pickFile?.call();
}

class _DemoLlamaRuntime extends OnDeviceRuntime {
  _DemoLlamaRuntime(this._host);
  final LlamaDeviceHost _host;

  @override
  String get name => 'llamadart';

  @override
  bool get supported => _host.supported;

  @override
  String get unsupportedMessage =>
      'This device has no llama.cpp engine: it runs on 64-bit Android, iOS, macOS, Linux and '
      'Windows.';

  // A device without an engine is refused by the engine package's runtime (it is given
  // `supported` below), not a second time here.
  @override
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options) =>
      _host._load(modelId, options);
}
