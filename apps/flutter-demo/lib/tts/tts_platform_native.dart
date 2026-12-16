import '../search/device/download.dart';
import '../search/device/store_native.dart';
import 'tts_catalog.dart';
import 'tts_engine.dart';
import 'tts_engine_native.dart';

TtsEngine deviceTtsEngine(
  DeviceTtsModel model,
  ModelFileStore store,
  Future<G2pAssets> Function() assets,
) => nativeTtsEngine(model, store as FileModelStore, assets);
