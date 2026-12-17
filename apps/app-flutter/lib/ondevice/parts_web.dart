// A model's ONNX parts on the web: onnxruntime-web's WebAssembly (MIT, Microsoft; the app's pinned
// version) in the app's module worker (`web/ort/stt-worker.js`, the speech models' - it runs the
// parts it is handed, of the names its list allows), started only when the model first runs. The
// worker reads the parts (and a graph's weights kept apart) from the Cache API and checks their
// SHA-256 before a session is made; the small files are read and checked here. [PartsRuntime.close]
// terminates the worker.

import 'dart:js_interop';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:web/web.dart' as web;

import '../search/device/catalog.dart';
import '../search/device/store_web.dart';
import '../speech/asr.dart';
import '../speech/stt_engine.dart' show SttEngineError;
import '../speech/stt_engine_web.dart' show WorkerSessions;
import 'parts.dart';
import 'parts_worker.dart';

PartsRuntime webPartsRuntime(OrtPartsModel model, CacheModelStore store) => _WebParts(model, store);

class _WebParts extends PartsRuntime {
  _WebParts(this.model, this.store);
  final OrtPartsModel model;
  final CacheModelStore store;
  WorkerSessions? _sessions;

  Future<Uint8List> _small(String path) async {
    final url = fileUrl(model, model.file(path));
    final cache = await web.window.caches.open(store.name).toDart;
    final res = await cache.match(url.toJS).toDart;
    if (res == null) throw const PartsError('missing');
    final bytes = (await res.arrayBuffer().toDart).toDart.asUint8List();
    if (sha256.convert(bytes).toString() != model.file(path).sha256) {
      await store.delete(url);
      throw const PartsError('missing');
    }
    return bytes;
  }

  @override
  Future<Map<String, Uint8List>> start() async {
    final texts = {for (final path in model.texts) path: await _small(path)};
    final sessions = WorkerSessions();
    _sessions = sessions;
    try {
      await sessions.load(store.name, partsForWorker(model));
    } on SttEngineError catch (e) {
      close();
      if (e.kind == 'missing') {
        for (final path in [...model.parts.values, ...model.externalData.values]) {
          await store.delete(modelFileUrl(model, path));
        }
      }
      throw PartsError(e.kind);
    } catch (_) {
      close();
      throw const PartsError('failed');
    }
    return texts;
  }

  @override
  Future<Map<String, SttTensor>> run(
    String part,
    Map<String, SttFeed> feeds, {
    List<String> fetch = const [],
    Map<String, String> keep = const {},
  }) async {
    final s = _sessions;
    if (s == null) throw const PartsError('failed');
    try {
      return await s.run(part, feeds, fetch: fetch, keep: keep);
    } catch (_) {
      throw const PartsError('failed');
    }
  }

  @override
  Future<void> clear() async => _sessions?.clear();

  @override
  void close() {
    _sessions?.terminate();
    _sessions = null;
  }
}
