// Models ON this device, as this app offers them where it has a native engine (Android, iOS,
// macOS, Linux, Windows): a short list of GGUF models, each pinned by its repository
// revision, its SHA-256 and its size, and "a file on this device". This file is pure Dart - no
// engine, no `dart:io` - so the picker (`device_models_panel.dart`) is tested with a scripted
// runtime; the engine and the disk are behind [DeviceModelHost] (`engines/llama_runtime.dart`).

import 'dart:async';
import 'dart:math' show Random;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';

/// A model this app offers to download.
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
    required this.family,
    this.checkedVia,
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

  /// The family: one chat template and one way of writing a tool call (e.g. `qwen3`).
  final String family;

  /// Null: `flutter-on-device.yml` ran THIS file through the agent's loop and saw it call a tool.
  /// Otherwise the id of the smaller model of the same [family] it ran instead: a model too big
  /// for the runner comes in through it (the README says which is which).
  final String? checkedVia;

  /// The address: a revision, never a branch - what it serves cannot change.
  Uri get url => Uri.parse('https://$deviceModelHost/$repository/resolve/$revision/$file');
}

/// The host every offered model is downloaded from.
const deviceModelHost = 'huggingface.co';

/// The hosts a model download may talk to, and no other: the hub, and its file CDN the hub
/// redirects to (a subdomain of hf.co that differs by region).
const deviceModelHosts = <String>{deviceModelHost, '*.hf.co'};

/// What this app offers: models of about 4B parameters and up, since a smaller one did not call
/// a tool through the agent's loop when it was measured. `flutter-on-device.yml` ("Real tool
/// call") ran ONE member of each family - the smallest of 4B and up its runner holds - and saw it
/// call a tool; a bigger member of a family that passed comes in through it ([checkedVia]: the
/// same chat template and the same tool-call format, more parameters). A family whose member did
/// not pass is not here. Each licence was read on the model's card; each hash and size is the
/// hub's own record of that file at that revision (the README has the table).
const curatedDeviceModels = <DeviceModelSpec>[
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
    family: 'phi-4-mini',
  ),
  DeviceModelSpec(
    id: 'qwen3-4b-instruct-2507-q4',
    name: 'Qwen3 4B Instruct 2507',
    licence: 'Apache-2.0',
    licenceUrl: 'https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/blob/main/LICENSE',
    repository: 'unsloth/Qwen3-4B-Instruct-2507-GGUF',
    revision: 'a06e946bb6b655725eafa393f4a9745d460374c9',
    file: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    sha256: '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597',
    bytes: 2497281120,
    family: 'qwen3-2507',
  ),
  DeviceModelSpec(
    id: 'qwen3-30b-a3b-instruct-2507-q4',
    name: 'Qwen3 30B-A3B Instruct 2507',
    licence: 'Apache-2.0',
    licenceUrl: 'https://huggingface.co/Qwen/Qwen3-30B-A3B-Instruct-2507/blob/main/LICENSE',
    repository: 'unsloth/Qwen3-30B-A3B-Instruct-2507-GGUF',
    revision: 'eea7b2be5805a5f151f8847ede8e5f9a9284bf77',
    file: 'Qwen3-30B-A3B-Instruct-2507-Q4_K_M.gguf',
    sha256: '6c997b8af17debdfb01d890214400ccbab00db6acc0ba8da5de1cc906c4774d0',
    bytes: 18556686752,
    family: 'qwen3-2507',
    checkedVia: 'qwen3-4b-instruct-2507-q4',
  ),
  DeviceModelSpec(
    id: 'gemma-3-4b-it-q4',
    name: 'Gemma 3 4B',
    licence: 'Gemma Terms of Use',
    licenceUrl: 'https://ai.google.dev/gemma/terms',
    repository: 'unsloth/gemma-3-4b-it-GGUF',
    revision: '5a3566e716d80f709ed7b79817eaf7733d2a1fce',
    file: 'gemma-3-4b-it-Q4_K_M.gguf',
    sha256: '04a43a22e8d2003deda5acc262f68ec1005fa76c735a9962a8c77042a74a7d19',
    bytes: 2489894016,
    family: 'gemma-3',
  ),
  DeviceModelSpec(
    id: 'gemma-3-12b-it-q4',
    name: 'Gemma 3 12B',
    licence: 'Gemma Terms of Use',
    licenceUrl: 'https://ai.google.dev/gemma/terms',
    repository: 'unsloth/gemma-3-12b-it-GGUF',
    revision: 'd15e4c7dc21dc55d56bf8549db57a71ad8a2a35d',
    file: 'gemma-3-12b-it-Q4_K_M.gguf',
    sha256: '15b8fd9d8672cd4240c178c217ca781409291f34e353d2e913b29c7602ceb3ff',
    bytes: 7300778336,
    family: 'gemma-3',
  ),
  DeviceModelSpec(
    id: 'gemma-3-27b-it-q4',
    name: 'Gemma 3 27B',
    licence: 'Gemma Terms of Use',
    licenceUrl: 'https://ai.google.dev/gemma/terms',
    repository: 'unsloth/gemma-3-27b-it-GGUF',
    revision: '7cd0121f2530b00e42c4df952d4cad4418c0b3c1',
    file: 'gemma-3-27b-it-Q4_K_M.gguf',
    sha256: 'f1b699659942c777bd3ec0bcb527d6ebf34ae14ca76e3af103d58d0c9cbdadee',
    bytes: 16546688736,
    family: 'gemma-3',
    checkedVia: 'gemma-3-12b-it-q4',
  ),
  DeviceModelSpec(
    id: 'qwen2-5-7b-instruct-q4',
    name: 'Qwen2.5 7B Instruct',
    licence: 'Apache-2.0',
    licenceUrl: 'https://huggingface.co/Qwen/Qwen2.5-7B-Instruct/blob/main/LICENSE',
    repository: 'bartowski/Qwen2.5-7B-Instruct-GGUF',
    revision: '8911e8a47f92bac19d6f5c64a2e2095bd2f7d031',
    file: 'Qwen2.5-7B-Instruct-Q4_K_M.gguf',
    sha256: '65b8fcd92af6b4fefa935c625d1ac27ea29dcb6ee14589c55a8f115ceaaa1423',
    bytes: 4683074240,
    family: 'qwen2.5',
  ),
  DeviceModelSpec(
    id: 'qwen2-5-14b-instruct-q4',
    name: 'Qwen2.5 14B Instruct',
    licence: 'Apache-2.0',
    licenceUrl: 'https://huggingface.co/Qwen/Qwen2.5-14B-Instruct/blob/main/LICENSE',
    repository: 'bartowski/Qwen2.5-14B-Instruct-GGUF',
    revision: '05244aa5d871c661c80082a15d3bce44714d068d',
    file: 'Qwen2.5-14B-Instruct-Q4_K_M.gguf',
    sha256: 'e47ad95dad6ff848b431053b375adb5d39321290ea2c638682577dafca87c008',
    bytes: 8988110976,
    family: 'qwen2.5',
    checkedVia: 'qwen2-5-7b-instruct-q4',
  ),
  DeviceModelSpec(
    id: 'qwen2-5-32b-instruct-q4',
    name: 'Qwen2.5 32B Instruct',
    licence: 'Apache-2.0',
    licenceUrl: 'https://huggingface.co/Qwen/Qwen2.5-32B-Instruct/blob/main/LICENSE',
    repository: 'bartowski/Qwen2.5-32B-Instruct-GGUF',
    revision: '2116cbb385b8ce3a4d28cf3bf1cd2039a55821a6',
    file: 'Qwen2.5-32B-Instruct-Q4_K_M.gguf',
    sha256: '2e5f6daea180dbc59f65a40641e94d3973b5dbaa32b3c0acf54647fa874e519e',
    bytes: 19851336576,
    family: 'qwen2.5',
    checkedVia: 'qwen2-5-7b-instruct-q4',
  ),
  DeviceModelSpec(
    id: 'llama-3-1-8b-instruct-q4',
    name: 'Llama 3.1 8B Instruct',
    licence: 'Llama 3.1 Community License',
    licenceUrl: 'https://www.llama.com/llama3_1/license/',
    repository: 'bartowski/Meta-Llama-3.1-8B-Instruct-GGUF',
    revision: 'bf5b95e96dac0462e2a09145ec66cae9a3f12067',
    file: 'Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf',
    sha256: '7b064f5842bf9532c91456deda288a1b672397a54fa729aa665952863033557c',
    bytes: 4920739232,
    family: 'llama-3.1',
  ),
  DeviceModelSpec(
    id: 'mistral-7b-instruct-v0-3-q4',
    name: 'Mistral 7B Instruct v0.3',
    licence: 'Apache-2.0',
    licenceUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
    repository: 'bartowski/Mistral-7B-Instruct-v0.3-GGUF',
    revision: '61fd4167fff3ab01ee1cfe0da183fa27a944db48',
    file: 'Mistral-7B-Instruct-v0.3-Q4_K_M.gguf',
    sha256: '1270d22c0fbb3d092fb725d4d96c457b7b687a5f5a715abe1e818da303e562b6',
    bytes: 4372812000,
    family: 'mistral-v0.3',
  ),
  DeviceModelSpec(
    id: 'ministral-8b-instruct-2410-q4',
    name: 'Ministral 8B Instruct 2410',
    licence: 'Mistral Research License',
    licenceUrl: 'https://mistral.ai/licenses/MRL-0.1.md',
    repository: 'bartowski/Ministral-8B-Instruct-2410-GGUF',
    revision: 'b4e2ea74eb4eecb178aa88d482c3126b34ad0157',
    file: 'Ministral-8B-Instruct-2410-Q4_K_M.gguf',
    sha256: 'bbe8d91c196491b1802b20aba121d2ef38945a8e6c6c6a8710bfd2ef393fe73f',
    bytes: 4911500096,
    family: 'ministral',
  ),
];

/// What kind of device the app runs on, as far as memory goes: a phone or tablet lets an app
/// have about half of its memory before the system ends it, a computer about three quarters.
enum DeviceKind { computer, phone }

/// One gibibyte: memory is counted in powers of two ("16 GB of RAM" is 16 GiB).
const _gib = 1024 * 1024 * 1024;

/// The device's memory: its total when the system said it ([totalBytes]), else the rule's
/// conservative guess for its kind ([assumedBytes]).
class DeviceMemory {
  const DeviceMemory({required this.kind, this.totalBytes});

  final DeviceKind kind;

  /// The total physical memory the system reports (null: it could not be read).
  final int? totalBytes;

  /// What the rule assumes when the system did not say: 4 GB for a phone or tablet, 8 GB for a
  /// computer - low on purpose, so that an unknown device is never told a model fits that may not.
  static const assumedPhoneBytes = 4 * _gib;
  static const assumedComputerBytes = 8 * _gib;

  int get assumedBytes =>
      totalBytes ?? (kind == DeviceKind.phone ? assumedPhoneBytes : assumedComputerBytes);

  /// The share of the memory a model may take: half on a phone or tablet, three quarters on a
  /// computer (the system, the app and the rest of what runs keep the remainder).
  int get usableBytes => kind == DeviceKind.phone ? assumedBytes ~/ 2 : assumedBytes * 3 ~/ 4;

  /// The total in whole GB, as a person reads it on the box.
  int get totalGb => (assumedBytes / _gib).round();
}

/// The memory a model takes once loaded: its weights (the file, about a fifth more for the
/// engine's buffers) and 1 GiB for the context of 4096 tokens llama.cpp is given and the rest.
int modelMemoryBytes(DeviceModelSpec spec) => spec.bytes + spec.bytes ~/ 5 + _gib;

/// The least memory a device of [kind] needs for [spec], in whole GB (rounded up).
int modelMinimumGb(DeviceModelSpec spec, DeviceKind kind) {
  final need = modelMemoryBytes(spec);
  final total = kind == DeviceKind.phone ? need * 2 : (need * 4 + 2) ~/ 3;
  return (total + _gib - 1) ~/ _gib;
}

/// Whether [spec] fits [memory]: what it takes against the share a model may have.
bool modelFits(DeviceModelSpec spec, DeviceMemory memory) =>
    modelMemoryBytes(spec) <= memory.usableBytes;

/// The offered models in the order this device should see them: those that fit first, the
/// biggest first (more parameters, better answers), then those too big, the smallest first.
/// None is dropped: a model too big is listed and marked. Without [memory], the order given.
List<DeviceModelSpec> orderByFit(List<DeviceModelSpec> models, DeviceMemory? memory) {
  if (memory == null) return List.unmodifiable(models);
  final fit = [
    for (final m in models)
      if (modelFits(m, memory)) m,
  ]..sort((a, b) => b.bytes.compareTo(a.bytes));
  final big = [
    for (final m in models)
      if (!modelFits(m, memory)) m,
  ]..sort((a, b) => a.bytes.compareTo(b.bytes));
  return List.unmodifiable([...fit, ...big]);
}

/// A size as a person reads it: "386 MB", "1.1 GB" (decimal units, as the hub shows them).
String formatModelBytes(int bytes) {
  const mb = 1000 * 1000;
  if (bytes >= 1000 * mb) return '${(bytes / (1000 * mb)).toStringAsFixed(1)} GB';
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
class DeviceModelPicker extends ChangeNotifier {
  DeviceModelPicker({
    required this.host,
    List<DeviceModelSpec> models = curatedDeviceModels,
    this.memory,
    this.check,
  }) : models = orderByFit(models, memory) {
    final runtime = host.runtime;
    final base = createOnDeviceEngine(runtime);
    device = LocalModelController<OnDeviceLanguageModel>(
      this.models.isEmpty ? '' : this.models.first.id,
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

  /// The offered models in this device's order ([orderByFit]): those that fit its memory first.
  final List<DeviceModelSpec> models;

  /// This device's memory (null: not known - every model is listed in the given order, unmarked).
  final DeviceMemory? memory;

  /// Whether [spec] fits this device's memory (null: the memory is not known).
  bool? fits(DeviceModelSpec spec) {
    final m = memory;
    return m == null ? null : modelFits(spec, m);
  }

  /// The self-check after an offered model's first load on this device (null: none).
  final DeviceModelCheck? check;

  /// The model in memory and its load. Its `modelId` is the model the picker is on.
  late final LocalModelController<OnDeviceLanguageModel> device;

  OnDeviceLanguageModel? _building;
  final _disk = <String, DeviceModelOnDisk>{};
  String? _ownFile;
  String? _stopped;
  String? _problem;
  bool _disposed = false;
  Map<String, bool>? _checks;
  String? _checking;

  /// The id whose self-check runs now (one at a time, right after its load).
  String? get checkingId => _checking;

  /// What the self-check found for [spec] on this device: true, false, or null (not run yet).
  bool? checkPassed(DeviceModelSpec spec) => _checks?[spec.id];

  /// What is on the disk of an offered model (after [refresh]).
  DeviceModelOnDisk onDisk(DeviceModelSpec spec) => _disk[spec.id] ?? DeviceModelOnDisk.none;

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
    final check = this.check;
    if (check != null && _checks == null) {
      try {
        _checks = Map.of(await check.store.read());
      } catch (_) {
        _checks = {};
      }
    }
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
    if (spec != null) await _selfCheck(spec);
  }

  /// The first time an offered model is loaded here: one tool call through the agent's loop, on
  /// the device and offline ([DeviceModelCheck]). Its answer is kept per model; a failure is said
  /// on the model's row and blocks nothing. A check the person cut short (an unload, another
  /// load) is not kept, so it runs again next time.
  Future<void> _selfCheck(DeviceModelSpec spec) async {
    final check = this.check;
    final checks = _checks;
    final model = device.model;
    if (check == null || checks == null || checks.containsKey(spec.id)) return;
    if (!device.ready || device.loadedModelId != spec.id || model == null) return;
    _checking = spec.id;
    _changed();
    bool passed;
    try {
      passed = await check.run(model);
    } catch (_) {
      passed = false;
    }
    _checking = null;
    if (_disposed) return;
    if (device.ready && device.loadedModelId == spec.id) {
      checks[spec.id] = passed;
      try {
        await check.store.write(spec.id, passed);
      } catch (_) {
        // Kept for this run of the app; the next start checks again.
      }
    }
    _changed();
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

/// Where the self-check's answers are kept on this device: model id → passed.
abstract class DeviceModelCheckStore {
  Future<Map<String, bool>> read();
  Future<void> write(String id, bool passed);
}

/// A store that forgets when the app closes (tests, and a host with no disk).
class MemoryDeviceModelCheckStore implements DeviceModelCheckStore {
  final entries = <String, bool>{};
  @override
  Future<Map<String, bool>> read() async => Map.of(entries);
  @override
  Future<void> write(String id, bool passed) async => entries[id] = passed;
}

/// The self-check of an offered model on this device: [run] answers whether the model drove a
/// tool through the agent's loop ([deviceModelToolCheck] by default); [store] keeps the answer.
class DeviceModelCheck {
  const DeviceModelCheck({required this.store, this.run = deviceModelToolCheck});
  final DeviceModelCheckStore store;
  final Future<bool> Function(LanguageModel model) run;
}

/// One prompted tool call through the agent's loop, as `flutter-on-device.yml` checks a model in
/// CI, on the model already loaded: a question only a trivial tool can answer (a code made at
/// random here), no other tool, nothing on the network. Passed when the model's text became a
/// call, the call ran and came back - the mechanics, never the wording of the answer.
Future<bool> deviceModelToolCheck(LanguageModel model) async {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  final random = Random.secure();
  final code = 'TRK-${[for (var i = 0; i < 8; i += 1) alphabet[random.nextInt(32)]].join()}';
  var ran = 0;
  var ok = false;
  final agent = await createAgent(
    AgentConfig(
      model: model,
      // A short leash: a check that wanders ends as a failure, not as a phone busy for an hour.
      maxIterations: 3,
      maxStepsPerTask: 4,
      maxPlanSteps: 3,
      temperature: 0,
      chatTimeoutMs: 300000,
      tools: {
        'lookup_order': defineTool(
          description: 'Look up an order by its id: its status and its tracking code.',
          readOnly: true,
          inputSchema: const {
            'type': 'object',
            'properties': {
              'order_id': {'type': 'string', 'description': 'The order id, e.g. "B-7"'},
            },
            'required': ['order_id'],
          },
          execute: (input, options) async {
            ran += 1;
            return {'status': 'shipped', 'tracking_code': code};
          },
        ),
      },
    ),
  );
  final result = await agent.run(
    'What is the tracking code of order A-1042? Report it exactly.',
    RunOptions(
      onEvent: (event) {
        if (event is StepToolResultEvent && event.name == 'lookup_order' && event.ok) ok = true;
      },
    ),
  );
  return !result.stopped && ran > 0 && ok;
}

/// [DeviceModelPicker.problem] when the chosen file is not a `.gguf` (the panel words it).
const notGgufProblem = 'not-gguf';

/// The last segment of a path, whichever separator the platform writes.
String modelFileName(String path) {
  final cut = path.lastIndexOf(RegExp(r'[/\\]'));
  return cut < 0 ? path : path.substring(cut + 1);
}
