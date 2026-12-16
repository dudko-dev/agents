import '../search/device/download.dart';
import '../search/device/store_native.dart';
import 'parts.dart';
import 'parts_native.dart';

PartsRuntime devicePartsRuntime(OrtPartsModel model, ModelFileStore store) =>
    nativePartsRuntime(model, store as FileModelStore);
