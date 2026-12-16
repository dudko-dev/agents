// What the web runtime hands the app's worker to load (`tool/ort/stt-worker.js`): each ONNX part of
// a model by its pinned address and SHA-256, and a graph's weights kept apart with the name the
// graph gives them. Plain Dart, so the tests read it off the web.

import '../search/device/catalog.dart';
import '../speech/stt_worker_parts.dart' show WorkerPart;
import 'parts.dart';

Map<String, WorkerPart> partsForWorker(OrtPartsModel model) => {
  for (final MapEntry(key: part, value: path) in model.parts.entries)
    part: (
      url: modelFileUrl(model, path),
      sha256: model.file(path).sha256,
      data: switch (model.externalData[path]) {
        null => null,
        final data => (
          url: modelFileUrl(model, data),
          sha256: model.file(data).sha256,
          path: data.split('/').last,
        ),
      },
    ),
};
