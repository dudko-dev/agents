import 'dart:io';

import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../../app/i18n.dart';
import 'catalog.dart';
import 'download.dart';
import 'engine.dart';
import 'engine_native.dart';
import 'store_native.dart';

/// The model's files (`device-models` in the app's support directory).
Future<ModelFileStore> openDeviceModelStore() async => FileModelStore(
  Directory(p.join((await getApplicationSupportDirectory()).path, 'device-models')),
);

ModelFetch deviceModelFetch() => httpModelFetch();

E5Engine deviceEngine(DeviceEmbeddingModel model, ModelFileStore store) =>
    nativeEngine(model, store as FileModelStore);

/// This system, as the catalogues pick weights by it (`Platform.operatingSystem`).
String deviceSystem() => Platform.operatingSystem;

/// Search by meaning's model on this system: its float16 weights where an accelerator computes
/// them on the GPU, the 8-bit ones elsewhere (`deviceEmbeddingModelFor`).
DeviceEmbeddingModel deviceEmbeddingModelHere() =>
    deviceEmbeddingModelFor(Platform.operatingSystem);

/// Whether this build runs the model here: ONNX Runtime's library is offered on this platform
/// (Android, iOS, Linux, macOS on Apple silicon, Windows) and present.
bool deviceRuntimeOffered() => deviceRuntimeHere();

/// The runtime's part of the consent: it comes with the app.
String get deviceRuntimeNote => tr('fl.od.runtimeApp');

/// Where the files are kept, as the consent says it.
String get deviceKeptWhere => tr('fl.od.keptApp');
