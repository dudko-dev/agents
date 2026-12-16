// What the web engine hands its worker to load (`tool/ort/stt-worker.js`): each ONNX part of a
// speech model by its pinned address and SHA-256, and a graph's weights kept apart with the name the
// graph gives them (the file's own name: onnxruntime-web looks them up by it). Plain Dart, so the
// tests read it off the web.

import '../search/device/catalog.dart';
import 'stt_catalog.dart';

typedef WorkerPart = ({
  String url,
  String sha256,
  ({String url, String sha256, String path})? data,
});

Map<String, WorkerPart> workerParts(DeviceSpeechModel model) => {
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
