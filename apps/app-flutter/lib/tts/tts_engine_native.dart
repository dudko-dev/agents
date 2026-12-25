// A voice model off the web: an isolate of its own (never the UI's) that checks every file of the
// model against its pinned SHA-256 (the phonemes' data too), opens its ONNX parts as ONNX Runtime
// sessions on the CPU (`ort_ffi.dart`, the library opened with its telemetry off first) and runs
// the model's loop there (`sayers.dart`), the phonemes made there as well. Stop, or a piece past
// its bound, closes the isolate: it stops before its next run, releases its sessions and ends
// (`engine_isolate.dart`); the next piece starts another. A file that is not its pinned self is
// deleted and the model reported missing.

import 'dart:async';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart' show AbortError, AbortSignal;

import '../ondevice/engine_isolate.dart';
import '../search/device/catalog.dart';
import '../search/device/engine_native.dart' show deleteBroken, ortLibraryPath;
import '../search/device/ort_ffi.dart';
import '../search/device/store_native.dart';
import '../speech/stt_engine_native.dart' show NativeSttSessions;
import 'sayers.dart';
import 'tts_catalog.dart';
import 'tts_engine.dart';

TtsEngine nativeTtsEngine(
  DeviceTtsModel model,
  FileModelStore store,
  Future<G2pAssets> Function() assets,
) => _NativeTtsEngine(model, store, assets);

class _NativeTtsEngine implements TtsEngine {
  _NativeTtsEngine(this.model, this.store, this.assets);
  final DeviceTtsModel model;
  final FileModelStore store;
  final Future<G2pAssets> Function() assets;
  EngineIsolate? _engine;
  Completer<void>? _ready;
  Future<void>? _starting;
  var _next = 0;
  final _waiting = <int, Completer<SaidAudio>>{};

  Future<void> _start() async {
    final ready = _ready = Completer<void>();
    // Closed while starting: the error is the caller's, at the await below.
    ready.future.ignore();
    final engine = EngineIsolate((Object? message) {
      if (message == null) {
        _fail('failed');
        return;
      }
      if (message is! Map) return;
      if (message['op'] == 'ready') {
        if (!ready.isCompleted) ready.complete();
        return;
      }
      if (message['op'] == 'dead') {
        _fail(message['kind'] as String? ?? 'failed');
        return;
      }
      final c = _waiting.remove(message['id']);
      if (c == null) return;
      final audio = message['audio'];
      if (audio is TransferableTypedData) {
        c.complete(SaidAudio(audio.materialize().asFloat32List(), message['rate'] as int));
      } else {
        c.completeError(const TtsEngineError('failed'));
      }
    });
    _engine = engine;
    final lib = ortLibraryPath();
    if (lib == null) throw const TtsEngineError('failed');
    final a = await assets();
    final files = {
      for (final f in model.files)
        fileKey(f): (path: store.pathOf(fileUrl(model, f)), sha256: f.sha256),
    };
    await engine.spawn(
      _ttsMain,
      (out) => (
        out,
        lib,
        model.id,
        files,
        TransferableTypedData.fromList([a.rules]),
        TransferableTypedData.fromList([a.tagger]),
      ),
    );
    await ready.future;
  }

  void _fail(String kind) {
    final ready = _ready;
    if (ready != null && !ready.isCompleted) ready.completeError(TtsEngineError(kind));
    for (final c in _waiting.values) {
      c.completeError(TtsEngineError(kind));
    }
    _waiting.clear();
    _engine?.close();
    _engine = null;
    _starting = null;
    if (kind == 'missing') unawaited(deleteBroken(model, store));
  }

  @override
  Future<SaidAudio> say(
    String text,
    String voice, {
    String? language,
    required AbortSignal signal,
  }) async {
    if (signal.aborted) throw signal.reason ?? AbortError();
    if (_engine == null || !(_ready?.isCompleted ?? false)) {
      _starting ??= _start();
      try {
        await _starting;
      } catch (e) {
        _starting = null;
        rethrow;
      }
    }
    final id = _next++;
    final c = Completer<SaidAudio>();
    _waiting[id] = c;
    void stop(Object error) {
      if (_waiting.remove(id) == null) return;
      _fail('failed');
      c.completeError(error);
    }

    final bound = Timer(sayBound(text.length), () => stop(const TtsEngineError('timeout')));
    final off = signal.addListener(() => stop(signal.reason ?? AbortError()));
    _engine!.send({'id': id, 'text': text, 'voice': voice, 'language': language});
    try {
      return await c.future;
    } finally {
      bound.cancel();
      off();
    }
  }

  @override
  void close() => _fail('failed');
}

Future<String> _sha256Of(String path) async =>
    (await sha256.bind(File(path).openRead()).first).toString();

void _ttsMain(
  (
    SendPort,
    String,
    String,
    Map<String, ({String path, String sha256})>,
    TransferableTypedData,
    TransferableTypedData,
  )
  args,
) => serveEngine(args.$1, (inbox) async {
  final (out, lib, modelId, files, rules, tagger) = args;
  final Sayer sayer;
  try {
    final model = deviceTtsModels.firstWhere((m) => m.id == modelId);
    // Every file as pinned, or nothing runs.
    final bytes = <String, Uint8List>{};
    for (final MapEntry(key: key, value: f) in files.entries) {
      if (!File(f.path).existsSync()) {
        out.send({'op': 'dead', 'kind': 'missing'});
        return null;
      }
      final small = !key.endsWith('.onnx');
      final b = small ? await File(f.path).readAsBytes() : null;
      final got = b != null ? sha256.convert(b).toString() : await _sha256Of(f.path);
      if (got != f.sha256) {
        out.send({'op': 'dead', 'kind': 'missing'});
        return null;
      }
      if (b != null) bytes[key] = b;
    }
    final ort = OrtLibrary.open(lib);
    final env = ort.createEnv();
    final cpus = Platform.numberOfProcessors ~/ 2;
    final threads = cpus < 1 ? 1 : (cpus > 4 ? 4 : cpus);
    final sessions = NativeSttSessions(ort, {
      for (final MapEntry(:key, :value) in ttsParts(model).entries)
        key: ort.createSession(env, files[fileKey(value)]!.path, threads: threads),
    }, before: inbox.heard);
    final assets = (
      rules: rules.materialize().asUint8List(),
      tagger: tagger.materialize().asUint8List(),
    );
    sayer = await sayerOf(
      model,
      sessions,
      bytes: (DeviceModelFile f) async => bytes[fileKey(f)] ?? (throw StateError('no file')),
      assets: () async => assets,
    );
  } catch (_) {
    out.send({'op': 'dead', 'kind': 'failed'});
    return null;
  }
  out.send({'op': 'ready'});
  return (message) async {
    final id = message['id'];
    try {
      final said = await sayer.say(
        message['text'] as String,
        message['voice'] as String,
        language: message['language'] as String?,
      );
      out.send({
        'id': id,
        'audio': TransferableTypedData.fromList([said.audio]),
        'rate': said.rate,
      });
    } catch (_) {
      out.send({'id': id, 'error': 'failed'});
    }
  };
});
