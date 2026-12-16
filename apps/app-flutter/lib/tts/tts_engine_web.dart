// A voice model on the web: onnxruntime-web's WebAssembly (MIT, Microsoft; the app's pinned
// version) in a module Web Worker of the demo's own - `web/ort/tts-worker.js`, put there with the
// runtime by `tool/ort_worker.mjs`, served from the demo's own origin and started only when the
// model first reads. The worker reads the ONNX parts from the Cache API and checks their SHA-256
// (and the runtime's) before sessions are made; the model's loop and the phonemes run here
// (`sayers.dart`, `g2p/`), its small files read from the cache and checked here. Stop, or a piece
// past its bound, ends the worker (the next piece starts it again).

import 'dart:async';
import 'dart:js_interop';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart' show AbortError, AbortSignal;
import 'package:web/web.dart' as web;

import '../search/device/catalog.dart';
import '../search/device/store_web.dart';
import '../speech/stt_engine.dart' show SttEngineError;
import '../speech/stt_engine_web.dart' show WorkerSessions;
import 'sayers.dart';
import 'tts_catalog.dart';
import 'tts_engine.dart';

/// The worker, relative to the page (the base href).
const ttsWorkerUrl = 'ort/tts-worker.js';

TtsEngine webTtsEngine(
  DeviceTtsModel model,
  CacheModelStore store,
  Future<G2pAssets> Function() assets,
) => _WebTtsEngine(model, store, assets);

class _WebTtsEngine implements TtsEngine {
  _WebTtsEngine(this.model, this.store, this.assets);
  final DeviceTtsModel model;
  final CacheModelStore store;
  final Future<G2pAssets> Function() assets;
  WorkerSessions? _sessions;
  Sayer? _sayer;
  Future<void>? _starting;
  final _small = <String, Uint8List>{};

  Future<Uint8List> _read(DeviceModelFile f) async {
    final key = fileKey(f);
    final had = _small[key];
    if (had != null) return had;
    final url = fileUrl(model, f);
    final cache = await web.window.caches.open(store.name).toDart;
    final res = await cache.match(url.toJS).toDart;
    if (res == null) throw const TtsEngineError('missing');
    final bytes = (await res.arrayBuffer().toDart).toDart.asUint8List();
    if (sha256.convert(bytes).toString() != f.sha256) {
      await store.delete(url);
      throw const TtsEngineError('missing');
    }
    return _small[key] = bytes;
  }

  Future<void> _start() async {
    final sessions = WorkerSessions(ttsWorkerUrl);
    _sessions = sessions;
    final parts = ttsParts(model);
    try {
      await sessions.load(store.name, {
        for (final MapEntry(:key, :value) in parts.entries)
          key: (url: fileUrl(model, value), sha256: value.sha256, data: null),
      });
    } on SttEngineError catch (e) {
      if (e.kind == 'missing') {
        for (final f in parts.values) {
          await store.delete(fileUrl(model, f));
        }
      }
      throw TtsEngineError(e.kind);
    }
    _sayer = await sayerOf(model, sessions, bytes: _read, assets: assets);
  }

  void _end() {
    _sessions?.terminate();
    _sessions = null;
    _sayer = null;
    _starting = null;
  }

  @override
  Future<SaidAudio> say(
    String text,
    String voice, {
    String? language,
    required AbortSignal signal,
  }) async {
    if (signal.aborted) throw signal.reason ?? AbortError();
    if (_sayer == null) {
      _starting ??= _start();
      try {
        await _starting;
      } catch (e) {
        _end();
        if (e is TtsEngineError) rethrow;
        throw const TtsEngineError('failed');
      }
    }
    final done = Completer<SaidAudio>();
    void stop(Object error) {
      if (done.isCompleted) return;
      _end();
      done.completeError(error);
    }

    final bound = Timer(sayBound(text.length), () => stop(const TtsEngineError('timeout')));
    final off = signal.addListener(() => stop(signal.reason ?? AbortError()));
    unawaited(
      _sayer!
          .say(text, voice, language: language)
          .then(
            (said) {
              if (!done.isCompleted) done.complete(said);
            },
            onError: (Object e) {
              if (done.isCompleted) return;
              if (signal.aborted) {
                done.completeError(signal.reason ?? AbortError());
              } else {
                _end();
                done.completeError(e is TtsEngineError ? e : const TtsEngineError('failed'));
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
