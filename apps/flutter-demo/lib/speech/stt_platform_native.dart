import '../search/device/download.dart';
import '../search/device/store_native.dart';
import 'stt_catalog.dart';
import 'stt_engine.dart';
import 'stt_engine_native.dart';

SttEngine deviceSttEngine(DeviceSpeechModel model, ModelFileStore store) =>
    nativeSttEngine(model, store as FileModelStore);
