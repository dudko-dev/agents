// A speech model on the web: onnxruntime-web's WebAssembly (MIT, Microsoft; the app's pinned
// version) in a module Web Worker of the demo's own - `web/ort/stt-worker.js`, put there with the
// runtime by `tool/ort_worker.mjs`, served from the demo's own origin and started only when the
// model first runs. The worker reads the model's ONNX parts ([DeviceSpeechModel.parts], with their
// weights kept apart, if any) from the Cache API and checks their SHA-256 (and the runtime's)
// before sessions are made, and keeps the tensors between runs; the model's loop runs here
// (`asr.dart`, `nemo_asr.dart`), its small files read from the cache and checked here. Stop,
// or a run past its bound, ends the worker (the next dictation starts it again).

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart' show AbortError, AbortSignal;
import 'package:web/web.dart' as web;

import '../search/device/catalog.dart';
import '../search/device/store_web.dart';
import 'asr.dart';
import 'stt_catalog.dart';
import 'stt_engine.dart';
import 'stt_worker_parts.dart';

/// The worker, relative to the page (the base href).
const sttWorkerUrl = 'ort/stt-worker.js';

SttEngine webSttEngine(DeviceSpeechModel model, CacheModelStore store) =>
    _WebSttEngine(model, store);

class _WebSttEngine implements SttEngine {
  _WebSttEngine(this.model, this.store);
  final DeviceSpeechModel model;
  final CacheModelStore store;
  WorkerSessions? _sessions;
  Transcribe? _transcribe;
  Future<void>? _starting;

  Future<Uint8List> _small(String path) async {
    final url = modelFileUrl(model, path);
    final cache = await web.window.caches.open(store.name).toDart;
    final res = await cache.match(url.toJS).toDart;
    if (res == null) throw const SttEngineError('missing');
    final bytes = (await res.arrayBuffer().toDart).toDart.asUint8List();
    if (sha256.convert(bytes).toString() != model.file(path).sha256) {
      await store.delete(url);
      throw const SttEngineError('missing');
    }
    return bytes;
  }

  Future<void> _start() async {
    final texts = {for (final path in model.texts) path: await _small(path)};
    final sessions = WorkerSessions();
    _sessions = sessions;
    try {
      await sessions.load(store.name, workerParts(model));
    } on SttEngineError catch (e) {
      if (e.kind == 'missing') {
        for (final path in [...model.parts.values, ...model.externalData.values]) {
          await store.delete(modelFileUrl(model, path));
        }
      }
      rethrow;
    }
    _transcribe = transcriberOf(model, sessions, texts);
  }

  void _end() {
    _sessions?.terminate();
    _sessions = null;
    _transcribe = null;
    _starting = null;
  }

  @override
  Future<String> transcribe(
    Float32List samples, {
    String? language,
    required AbortSignal signal,
  }) async {
    if (signal.aborted) throw signal.reason ?? AbortError();
    if (_transcribe == null) {
      _starting ??= _start();
      try {
        await _starting;
      } catch (e) {
        _end();
        if (e is SttEngineError) rethrow;
        throw const SttEngineError('failed');
      }
    }
    final done = Completer<String>();
    void stop(Object error) {
      if (done.isCompleted) return;
      _end();
      done.completeError(error);
    }

    final bound = Timer(
      transcribeBound(model, samples.length / 16000),
      () => stop(const SttEngineError('timeout')),
    );
    final off = signal.addListener(() => stop(signal.reason ?? AbortError()));
    unawaited(
      _transcribe!(samples, language: language, signal: signal).then(
        (text) {
          if (!done.isCompleted) done.complete(text);
        },
        onError: (Object e) {
          if (done.isCompleted) return;
          if (signal.aborted) {
            done.completeError(signal.reason ?? AbortError());
          } else {
            _end();
            done.completeError(e is SttEngineError ? e : const SttEngineError('failed'));
          }
        },
      ),
    );
    try {
      return await done.future;
    } finally {
      bound.cancel();
      off();
    }
  }

  @override
  void close() => _end();
}

/// [SttSessions] in a worker of the demo's (at [url], relative to the page): each run a message,
/// each answer its outputs. The reading-aloud models' worker is the same protocol
/// (`tts_engine_web.dart`).
class WorkerSessions implements SttSessions {
  final web.Worker _worker;
  final _waiting = <int, Completer<Map<String, SttTensor>>>{};
  final _ready = Completer<void>();
  var _next = 0;
  var _dead = false;

  WorkerSessions([String url = sttWorkerUrl])
    : _worker = web.Worker(url.toJS, web.WorkerOptions(type: 'module')) {
    _worker.onmessage = ((web.MessageEvent event) {
      final m = event.data;
      if (m == null || !m.isA<JSObject>()) return;
      m as JSObject;
      String? str(String k) => (m.getProperty<JSAny?>(k.toJS) as JSString?)?.toDart;
      switch (str('op')) {
        case 'ready':
          if (!_ready.isCompleted) _ready.complete();
        case 'dead':
          _fail(SttEngineError(str('kind') ?? 'failed'));
        case 'ok':
          final id = (m.getProperty<JSAny?>('id'.toJS) as JSNumber).toDartInt;
          final out = <String, SttTensor>{};
          for (final o in (m.getProperty<JSAny?>('outputs'.toJS) as JSArray<JSObject>).toDart) {
            final name = (o.getProperty<JSAny?>('name'.toJS) as JSString).toDart;
            final dims = [
              for (final d in (o.getProperty<JSAny?>('dims'.toJS) as JSArray<JSNumber>).toDart)
                d.toDartInt,
            ];
            final type = (o.getProperty<JSAny?>('type'.toJS) as JSString?)?.toDart;
            final data = o.getProperty<JSAny?>('data'.toJS);
            out[name] = type == 'int64'
                ? SttTensor('int64', dims, (data as JSInt32Array).toDart)
                : SttTensor('float32', dims, (data as JSFloat32Array).toDart);
          }
          _waiting.remove(id)?.complete(out);
        case 'error':
          final id = (m.getProperty<JSAny?>('id'.toJS) as JSNumber).toDartInt;
          _waiting.remove(id)?.completeError(const SttEngineError('failed'));
      }
    }).toJS;
    _worker.onerror = ((web.Event _) => _fail(const SttEngineError('failed'))).toJS;
  }

  void _fail(SttEngineError e) {
    if (!_ready.isCompleted) _ready.completeError(e);
    for (final c in _waiting.values) {
      c.completeError(e);
    }
    _waiting.clear();
    terminate();
  }

  void terminate() {
    _dead = true;
    _worker.terminate();
  }

  Future<void> load(String cache, Map<String, WorkerPart> parts) {
    final p = JSObject();
    parts.forEach((part, f) {
      final o = JSObject()
        ..setProperty('url'.toJS, f.url.toJS)
        ..setProperty('sha256'.toJS, f.sha256.toJS);
      final data = f.data;
      if (data != null) {
        o.setProperty(
          'data'.toJS,
          JSObject()
            ..setProperty('url'.toJS, data.url.toJS)
            ..setProperty('sha256'.toJS, data.sha256.toJS)
            ..setProperty('path'.toJS, data.path.toJS),
        );
      }
      p.setProperty(part.toJS, o);
    });
    _worker.postMessage(
      JSObject()
        ..setProperty('op'.toJS, 'load'.toJS)
        ..setProperty('cache'.toJS, cache.toJS)
        ..setProperty('parts'.toJS, p),
    );
    return _ready.future;
  }

  @override
  Future<Map<String, SttTensor>> run(
    String part,
    Map<String, SttFeed> feeds, {
    List<String> fetch = const [],
    Map<String, String> keep = const {},
  }) {
    if (_dead) return Future.error(const SttEngineError('failed'));
    final id = _next++;
    final c = Completer<Map<String, SttTensor>>();
    _waiting[id] = c;
    final list = <JSObject>[];
    feeds.forEach((name, feed) {
      final o = JSObject()..setProperty('name'.toJS, name.toJS);
      switch (feed) {
        case FeedKept(name: final kept):
          o.setProperty('kept'.toJS, kept.toJS);
        case FeedTensor(:final tensor):
          o
            ..setProperty('type'.toJS, tensor.type.toJS)
            ..setProperty('dims'.toJS, [for (final d in tensor.shape) d.toJS].toJS)
            ..setProperty('data'.toJS, switch (tensor.data) {
              final Float32List f => f.toJS,
              final Int32List i => i.toJS,
              final Uint8List b => b.toJS,
              _ => throw ArgumentError('a tensor of ${tensor.type}'),
            });
      }
      list.add(o);
    });
    _worker.postMessage(
      JSObject()
        ..setProperty('op'.toJS, 'run'.toJS)
        ..setProperty('id'.toJS, id.toJS)
        ..setProperty('part'.toJS, part.toJS)
        ..setProperty('feeds'.toJS, list.toJS)
        ..setProperty('fetch'.toJS, [for (final f in fetch) f.toJS].toJS)
        ..setProperty(
          'keep'.toJS,
          [
            for (final MapEntry(:key, :value) in keep.entries) [key.toJS, value.toJS].toJS,
          ].toJS,
        ),
    );
    return c.future;
  }

  @override
  Future<void> clear() async {
    if (_dead) return;
    _worker.postMessage(JSObject()..setProperty('op'.toJS, 'clear'.toJS));
  }
}
