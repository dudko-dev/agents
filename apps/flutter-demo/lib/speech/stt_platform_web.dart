import '../search/device/download.dart';
import '../search/device/store_web.dart';
import 'stt_catalog.dart';
import 'stt_engine.dart';
import 'stt_engine_web.dart';

SttEngine deviceSttEngine(DeviceSpeechModel model, ModelFileStore store) =>
    webSttEngine(model, store as CacheModelStore);
