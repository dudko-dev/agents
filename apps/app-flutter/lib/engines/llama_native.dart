// Off the web: the demo's model on the device is llama.cpp, through llamadart. This is the one
// file of the app that names llamadart's binding - and so the one that needs its native
// libraries; the web build takes `llama_stub.dart` instead (`llama.dart`).

import 'package:dudko_agent_flutter_llamadart/dudko_agent_flutter_llamadart.dart';
import 'package:file_picker/file_picker.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../device_models.dart';
import 'device_memory.dart' as memory;
import 'llama_licences.dart';
import 'llama_runtime.dart';

/// The native engine's host: the models under the app's support directory, llamadart's engine,
/// the system's file picker for the person's own GGUF.
DeviceModelHost? nativeDeviceHost() => LlamaDeviceHost(
  binding: const LlamadartBinding(),
  root: () async => p.join((await getApplicationSupportDirectory()).path, deviceModelsFolder),
  pickFile: () async {
    // Any file: a phone's picker has no filter for `.gguf`. The picker checks the name.
    final picked = await FilePicker.pickFiles();
    return picked.isEmpty ? null : picked.first.path;
  },
);

/// This device's memory, for the picker's order and its "too big" marks (`device_memory.dart`).
DeviceMemory? nativeDeviceMemory() => memory.nativeDeviceMemory();

/// The engine's licences in the app's licence page (MIT asks for the notice to ship).
void registerEngineLicences() => registerLlamaLicences();
