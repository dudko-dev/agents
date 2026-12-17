import '../../app/i18n.dart';
import 'catalog.dart';
import 'download.dart';
import 'engine.dart';
import 'engine_web.dart';
import 'store_web.dart';

/// The model's files (the Cache API).
Future<ModelFileStore> openDeviceModelStore() async => CacheModelStore();

ModelFetch deviceModelFetch() => browserModelFetch();

E5Engine deviceEngine(DeviceEmbeddingModel model, ModelFileStore store) =>
    webEngine(model, store as CacheModelStore);

/// The web build, as the catalogues pick weights by it.
String deviceSystem() => 'web';

/// Search by meaning's model in the web build: its 8-bit weights (onnxruntime-web's CPU).
DeviceEmbeddingModel deviceEmbeddingModelHere() => deviceEmbeddingModelFor('web');

/// The web build carries onnxruntime-web's WebAssembly (`web/ort/`, loaded on first use).
bool deviceRuntimeOffered() => true;

/// The runtime's part of the consent (the app's words): onnxruntime-web from this site, its size
/// as `tool/ort_worker.mjs` writes it (the gzipped WebAssembly, the bundle and the worker).
String get deviceRuntimeNote =>
    tr('fl.od.runtimeWeb', {'size': formatModelSize(ortWebRuntimeBytes)});

/// What `web/ort/` holds, in bytes - `tool/ort_worker.mjs` fails when its files are more than 1 %
/// away from this, so the consent never says a stale size.
const ortWebRuntimeBytes = 3773891;

/// Where the files are kept, as the consent says it (the app's words).
String get deviceKeptWhere => tr('fl.od.keptWeb');
