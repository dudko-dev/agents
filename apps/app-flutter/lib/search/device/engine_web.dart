// The on-device embedding model on the web: onnxruntime-web's WebAssembly (MIT, Microsoft; npm
// `onnxruntime-web`, the app's pinned version) in a module Web Worker of the demo's own -
// `web/ort/e5-worker.js`, put there with the runtime by `tool/ort_worker.mjs` and served from the
// demo's own origin, loaded only when the model first runs (never part of the page's start). The
// worker reads the model from the Cache API and checks its SHA-256 (and the runtime's) before a
// session is made; the tokenizer runs here (`tokenizer.dart`, its file checked the same way), the
// inference in the worker, the pooling here (`catalog.dart`).

import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:web/web.dart' as web;

import 'catalog.dart';
import 'engine.dart';
import 'store_web.dart';
import 'tokenizer.dart';

/// The worker, relative to the page (the base href).
const e5WorkerUrl = 'ort/e5-worker.js';

/// The engine of [model], its files in [store].
E5Engine webEngine(DeviceEmbeddingModel model, CacheModelStore store) => _WebEngine(model, store);

class _WebEngine implements E5Engine {
  _WebEngine(this.model, this.store);
  final DeviceEmbeddingModel model;
  final CacheModelStore store;
  web.Worker? _worker;
  E5Tokenizer? _tokenizer;
  Future<void>? _starting;
  var _next = 0;
  final _waiting = <int, Completer<({Float32List data, List<int> dims})>>{};
  Completer<void>? _ready;

  Future<void> _start() async {
    final tokUrl = modelFileUrl(model, e5TokenizerPath);
    final cache = await web.window.caches.open(store.name).toDart;
    final res = await cache.match(tokUrl.toJS).toDart;
    if (res == null) throw const E5EngineError('missing');
    final bytes = (await res.arrayBuffer().toDart).toDart.asUint8List();
    if (sha256.convert(bytes).toString() != model.file(e5TokenizerPath).sha256) {
      await store.delete(tokUrl);
      throw const E5EngineError('missing');
    }
    _tokenizer = E5Tokenizer.fromJson(jsonDecode(utf8.decode(bytes)) as Map<String, Object?>);
    final worker = web.Worker(e5WorkerUrl.toJS, web.WorkerOptions(type: 'module'));
    _worker = worker;
    final ready = Completer<void>();
    _ready = ready;
    worker.onmessage = ((web.MessageEvent event) {
      final m = event.data;
      if (m == null || !m.isA<JSObject>()) return;
      m as JSObject;
      final op = (m.getProperty<JSAny?>('op'.toJS) as JSString?)?.toDart;
      switch (op) {
        case 'ready':
          if (!ready.isCompleted) ready.complete();
        case 'dead':
          final kind = (m.getProperty<JSAny?>('kind'.toJS) as JSString?)?.toDart ?? 'failed';
          if (!ready.isCompleted) ready.completeError(E5EngineError(kind));
          _fail(kind);
        case 'ok':
          final id = (m.getProperty<JSAny?>('id'.toJS) as JSNumber).toDartInt;
          final data = (m.getProperty<JSAny?>('data'.toJS) as JSFloat32Array).toDart;
          final dims = [
            for (final d in (m.getProperty<JSAny?>('dims'.toJS) as JSArray<JSNumber>).toDart)
              d.toDartInt,
          ];
          _waiting.remove(id)?.complete((data: data, dims: dims));
        case 'error':
          final id = (m.getProperty<JSAny?>('id'.toJS) as JSNumber).toDartInt;
          _waiting.remove(id)?.completeError(const E5EngineError('failed'));
      }
    }).toJS;
    worker.onerror = ((web.Event _) {
      if (!ready.isCompleted) ready.completeError(const E5EngineError('failed'));
      _fail('failed');
    }).toJS;
    final onnx = model.file(model.onnxPath);
    worker.postMessage(
      {
        'op': 'load',
        'cache': store.name,
        'url': modelFileUrl(model, model.onnxPath),
        'sha256': onnx.sha256,
      }.jsify(),
    );
    await ready.future;
  }

  void _fail(String kind) {
    for (final c in _waiting.values) {
      c.completeError(E5EngineError(kind));
    }
    _waiting.clear();
    _worker?.terminate();
    _worker = null;
    _starting = null;
    _ready = null;
    if (kind == 'missing') unawaited(store.delete(modelFileUrl(model, model.onnxPath)));
  }

  @override
  Future<List<List<double>>> embed(List<String> inputs) async {
    if (_worker == null || _ready?.isCompleted != true) {
      _starting ??= _start();
      try {
        await _starting;
      } catch (e) {
        _fail(e is E5EngineError ? e.kind : 'failed');
        rethrow;
      }
    }
    final batch = padBatch([for (final t in inputs) _tokenizer!.encode(t)], padId: e5PadId);
    final ids = Int32List(batch.ids.length);
    final mask = Uint8List(batch.mask.length);
    for (var i = 0; i < ids.length; i++) {
      ids[i] = batch.ids[i];
      mask[i] = batch.mask[i];
    }
    final id = _next++;
    final c = Completer<({Float32List data, List<int> dims})>();
    _waiting[id] = c;
    final message = JSObject()
      ..setProperty('op'.toJS, 'run'.toJS)
      ..setProperty('id'.toJS, id.toJS)
      ..setProperty('ids'.toJS, ids.toJS)
      ..setProperty('mask'.toJS, mask.toJS)
      ..setProperty('rows'.toJS, batch.rows.toJS)
      ..setProperty('columns'.toJS, batch.columns.toJS);
    _worker!.postMessage(message);
    final out = await c.future;
    if (out.dims.length != 3 || out.dims[2] != model.dimensions) {
      throw const E5EngineError('failed');
    }
    return meanPool(
      out.data,
      batch.mask,
      rows: batch.rows,
      columns: batch.columns,
      dims: model.dimensions,
    );
  }

  @override
  void close() => _fail('failed');
}
