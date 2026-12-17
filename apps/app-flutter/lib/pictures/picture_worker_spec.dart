// What the web build's picture worker (`tool/pictures/picture-worker.ts`, built into
// `web/pictures/` by `tool/picture_worker.mjs`) is handed for a model: its files by their pinned
// address, size and SHA-256 - the ONLY files it reads, each checked before it is used -, its parts
// and their shards, and how transformers.js loads it (Janus-Pro's `dtype` and devices). Plain Dart,
// so the tests read it off the web.

import 'dart:convert';

import '../search/device/catalog.dart';
import 'picture_catalog.dart';

/// The worker, next to the page.
const pictureWorkerUrl = 'pictures/picture-worker.js';

/// What `web/pictures/` serves for the first picture of a WebGPU model (the worker with
/// transformers.js and onnxruntime-web's WebGPU build, and that build's WebAssembly gzipped), in
/// bytes - `tool/picture_worker.mjs` fails when it is more than 1 % away, so the consent never says
/// a stale size.
const pictureGpuRuntimeBytes = 7178706;

/// The stages of a model run in stages, each in a worker of its own; Janus-Pro is one.
List<String> pictureStages(DeviceImageModel m) =>
    m.painter == Painter.janus ? const ['whole'] : const ['encode', 'denoise', 'decode'];

/// The model as the worker reads it (JSON).
String pictureWorkerSpec(DeviceImageModel m) => jsonEncode({
  'id': m.id,
  'painter': m.painter.name,
  'repo': m.repo,
  'revision': m.revision,
  'f16': m.f16,
  'files': [
    for (final f in m.files)
      {'path': f.path, 'url': fileUrl(m, f), 'bytes': f.bytes, 'sha256': f.sha256},
  ],
  'parts': m.parts,
  'partData': m.partData,
  'dtype': m.dtype,
  'sessions': m.sessions,
});
