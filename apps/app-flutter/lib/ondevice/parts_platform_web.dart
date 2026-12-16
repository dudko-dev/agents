import '../search/device/download.dart';
import '../search/device/store_web.dart';
import 'parts.dart';
import 'parts_web.dart';

PartsRuntime devicePartsRuntime(OrtPartsModel model, ModelFileStore store) =>
    webPartsRuntime(model, store as CacheModelStore);
