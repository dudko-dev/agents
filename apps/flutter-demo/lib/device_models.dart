// Models ON this device, as the demo offers them where it has a native engine (Android, iOS,
// macOS, Linux, Windows): a short list of small GGUF models, each pinned by its repository
// revision, its SHA-256 and its size, and "a file on this device". This file is pure Dart - no
// engine, no `dart:io` - so the picker (`device_models_panel.dart`) is tested with a scripted
// runtime; the engine and the disk are behind [DeviceModelHost] (`engines/llama_runtime.dart`).

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';

/// A model the demo offers to download.
class DeviceModelSpec {
  const DeviceModelSpec({
    required this.id,
    required this.name,
    required this.licence,
    required this.licenceUrl,
    required this.repository,
    required this.revision,
    required this.file,
    required this.sha256,
    required this.bytes,
  });

  /// The demo's own name for it: the model id of the runtime, and its folder on the disk.
  final String id;
  final String name;

  /// The MODEL's licence, as its card says (SPDX), and where to read it.
  final String licence;
  final String licenceUrl;

  /// Hugging Face: `<owner>/<repo>`, the commit the file is taken from, the file.
  final String repository;
  final String revision;
  final String file;

  /// The file's SHA-256 (hex) and its exact size: the download is refused when either differs.
  final String sha256;
  final int bytes;

  /// The address: a revision, never a branch - what it serves cannot change.
  Uri get url =>
      Uri.parse('https://$deviceModelHost/$repository/resolve/$revision/$file');
}

/// The host every offered model is downloaded from.
const deviceModelHost = 'huggingface.co';

/// The hosts a model download may talk to, and no other: the hub, and its file CDN the hub
/// redirects to (a subdomain of hf.co that differs by region).
const deviceModelHosts = <String>{deviceModelHost, '*.hf.co'};

/// What the demo offers. Each licence was read on the model's card; each hash and size is the
/// hub's own record of that file at that revision (the README has the table).
const curatedDeviceModels = <DeviceModelSpec>[
  DeviceModelSpec(
    id: 'smollm2-360m-instruct-q8',
    name: 'SmolLM2 360M Instruct',
    licence: 'Apache-2.0',
    licenceUrl:
        'https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct-GGUF',
    repository: 'HuggingFaceTB/SmolLM2-360M-Instruct-GGUF',
    revision: '593b5a2e04c8f3e4ee880263f93e0bd2901ad47f',
    file: 'smollm2-360m-instruct-q8_0.gguf',
    sha256: '48ab3034d0dd401fbc721eb1df3217902fee7dab9078992d66431f09b7750201',
    bytes: 386404992,
  ),
  DeviceModelSpec(
    id: 'qwen2.5-1.5b-instruct-q4',
    name: 'Qwen2.5 1.5B Instruct',
    licence: 'Apache-2.0',
    licenceUrl: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/blob/main/LICENSE',
    repository: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF',
    revision: '91cad51170dc346986eccefdc2dd33a9da36ead9',
    file: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    sha256: '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e',
    bytes: 1117320736,
  ),
  DeviceModelSpec(
    id: 'phi-4-mini-instruct-q4',
    name: 'Phi-4 mini Instruct',
    licence: 'MIT',
    licenceUrl: 'https://huggingface.co/microsoft/Phi-4-mini-instruct/blob/main/LICENSE',
    repository: 'unsloth/Phi-4-mini-instruct-GGUF',
    revision: '78eb92a46fc37e6b524df991ed9aca9bc6aa7b80',
    file: 'Phi-4-mini-instruct-Q4_K_M.gguf',
    sha256: '88c00229914083cd112853aab84ed51b87bdf6b9ce42f532d8c85c7c63b1730a',
    bytes: 2491874272,
  ),
];

/// A size as a person reads it: "386 MB", "1.1 GB" (decimal units, as the hub shows them).
String formatModelBytes(int bytes) {
  const mb = 1000 * 1000;
  if (bytes >= 1000 * mb)
    return '${(bytes / (1000 * mb)).toStringAsFixed(1)} GB';
  if (bytes >= mb) return '${(bytes / mb).round()} MB';
  return '${(bytes / 1000).ceil()} kB';
}

/// How much of an offered model is on the disk.
enum DeviceModelPresence { none, partial, ready }

class DeviceModelOnDisk {
  const DeviceModelOnDisk(this.presence, [this.bytes = 0]);
  static const none = DeviceModelOnDisk(DeviceModelPresence.none);
  final DeviceModelPresence presence;
  final int bytes;
}

/// The engine and the disk, as the picker needs them. The native one is
/// `engines/llama_runtime.dart`'s; a test gives its own.
abstract class DeviceModelHost {
  /// Loads a model by its id: an offered model's [DeviceModelSpec.id], or the path of a file.
  OnDeviceRuntime get runtime;

  /// What is on the disk of an offered model.
  Future<DeviceModelOnDisk> lookup(DeviceModelSpec spec);

  /// The person agreed to download [spec]: its NEXT load may fetch it. Without this a load takes
  /// only what is already on the disk and makes no request at all.
  void allowDownload(DeviceModelSpec spec);

  /// Removes everything of [spec] from the disk (the file, a part of it).
  Future<void> delete(DeviceModelSpec spec);

  /// The system's file picker: the path of the file the person chose, or null.
  Future<String?> pickFile();
}

/// The picker's state: the offered models, what is on the disk, the one being loaded or loaded
/// (one at a time - the engine holds one model), and the person's own file.
class DeviceModels extends ChangeNotifier {
  DeviceModels({required this.host, this.models = curatedDeviceModels}) {
    final runtime = host.runtime;
    final base = createOnDeviceEngine(runtime);
    device = LocalModelController<OnDeviceLanguageModel>(
      models.isEmpty ? '' : models.first.id,
      LocalModelEngine<OnDeviceLanguageModel>(
        // The model being built is kept, so that Stop reaches its download (below).
        create: (id, ctx) async => _building = await base.create(id, ctx),
        warmUp: base.warmUp,
        unload: base.unload,
        supported: base.supported,
        unsupportedMessage: base.unsupportedMessage,
        contextWindowOf: base.contextWindowOf,
      ),
    )..addListener(notifyListeners);
  }

  final DeviceModelHost host;
  final List<DeviceModelSpec> models;

  /// The model in memory and its load. Its `modelId` is the model the picker is on.
  late final LocalModelController<OnDeviceLanguageModel> device;

  OnDeviceLanguageModel? _building;
  final _disk = <String, DeviceModelOnDisk>{};
  String? _ownFile;
  String? _stopped;
  String? _problem;
  bool _disposed = false;

  /// What is on the disk of an offered model (after [refresh]).
  DeviceModelOnDisk onDisk(DeviceModelSpec spec) =>
      _disk[spec.id] ?? DeviceModelOnDisk.none;

  /// Everything the offered models take on the disk, parts included.
  int get totalBytes => _disk.values.fold(0, (sum, d) => sum + d.bytes);

  /// The person's own file (its path), once chosen.
  String? get ownFile => _ownFile;

  /// The id the picker is on: an offered model's, or the own file's path.
  String get currentId => device.modelId;

  DeviceModelSpec? specOf(String id) {
    for (final m in models) {
      if (m.id == id) return m;
    }
    return null;
  }

  /// A short name of the model the picker is on (the chat's model chip).
  String? get currentName {
    final id = currentId;
    final spec = specOf(id);
    if (spec != null) return spec.name;
    return id.isEmpty ? null : modelFileName(id);
  }

  /// The id whose download the person stopped last (its part is kept).
  String? get stoppedId => _stopped;

  /// A problem that is not the load's own (a file that is not a GGUF, a delete that failed).
  String? get problem => _problem;

  bool loadingId(String id) => device.loading && currentId == id;
  bool readyId(String id) => device.ready && currentId == id;
  String? errorOf(String id) => currentId == id ? device.error : null;

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  /// Reads the disk again.
  Future<void> refresh() async {
    for (final spec in models) {
      try {
        _disk[spec.id] = await host.lookup(spec);
      } catch (_) {
        _disk[spec.id] = DeviceModelOnDisk.none;
      }
    }
    _changed();
  }

  /// Loads [id] - an offered model's, or the own file's path. [download]: the person agreed, on
  /// the consent, to fetch it (an offered model only); without it nothing is requested. One load
  /// at a time: a call while another model loads does nothing.
  Future<void> load(String id, {bool download = false}) async {
    if (device.loading) return;
    final spec = specOf(id);
    if (download && spec != null) host.allowDownload(spec);
    _stopped = null;
    _problem = null;
    device.modelId = id;
    await device.load();
    _building = null;
    await refresh();
  }

  /// Stops the load in flight: the download is aborted (its part stays for the next try).
  Future<void> stop() async {
    if (!device.loading) return;
    final id = currentId;
    final building = _building;
    _building = null;
    await device.unload();
    // The controller only forgets a load in flight; this aborts the download itself.
    await building?.unload();
    if (specOf(id) != null) _stopped = id;
    await refresh();
  }

  /// Frees the loaded model's memory.
  Future<void> unload() => device.unload();

  /// Deletes an offered model from the disk - unloaded, or its load stopped, first.
  Future<void> delete(DeviceModelSpec spec) async {
    _problem = null;
    if (loadingId(spec.id)) {
      await stop();
    } else if (device.loadedModelId == spec.id) {
      await device.unload();
    }
    if (_stopped == spec.id) _stopped = null;
    try {
      await host.delete(spec);
    } catch (err) {
      _problem = errorMessage(err);
    }
    await refresh();
  }

  /// Opens the system's picker for the person's own GGUF file and puts the picker on it.
  /// Nothing is loaded yet.
  Future<void> chooseFile() async {
    if (device.loading) return;
    _problem = null;
    final String? path;
    try {
      path = await host.pickFile();
    } catch (err) {
      _problem = errorMessage(err);
      _changed();
      return;
    }
    if (path == null) return;
    if (!path.toLowerCase().endsWith('.gguf')) {
      _problem = notGgufProblem;
      _changed();
      return;
    }
    _ownFile = path;
    device.modelId = path;
    _changed();
  }

  @override
  void dispose() {
    _disposed = true;
    device.dispose();
    super.dispose();
  }
}

/// [DeviceModels.problem] when the chosen file is not a `.gguf` (the panel words it).
const notGgufProblem = 'not-gguf';

/// The last segment of a path, whichever separator the platform writes.
String modelFileName(String path) {
  final cut = path.lastIndexOf(RegExp(r'[/\\]'));
  return cut < 0 ? path : path.substring(cut + 1);
}
