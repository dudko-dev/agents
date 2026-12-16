import '../search/device/download.dart';
import '../search/device/store_web.dart';
import 'tts_catalog.dart';
import 'tts_engine.dart';
import 'tts_engine_web.dart';

TtsEngine deviceTtsEngine(
  DeviceTtsModel model,
  ModelFileStore store,
  Future<G2pAssets> Function() assets,
) => webTtsEngine(model, store as CacheModelStore, assets);
