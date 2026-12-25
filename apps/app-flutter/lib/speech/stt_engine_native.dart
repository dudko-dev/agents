// A speech model off the web: an isolate of its own (never the UI's) that checks every file of the
// model against its pinned SHA-256, opens its ONNX parts ([DeviceSpeechModel.parts]: each graph's
// weights apart, if any, beside it as pinned) as ONNX Runtime sessions on the CPU (`ort_ffi.dart`,
// the library opened with its telemetry off first) and runs the model's loop there (`asr.dart`,
// `nemo_asr.dart`). Stop, or a run past its bound, closes the isolate: it stops before its next
// run, releases its sessions and ends (`engine_isolate.dart`); the next dictation starts another. A
// file that is not its pinned self is deleted and the model reported missing.

import 'dart:async';
import 'dart:ffi' show Pointer, Void;
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortError, AbortSignal;

import '../ondevice/engine_isolate.dart';
import '../search/device/catalog.dart';
import '../search/device/engine_native.dart' show deleteBroken, ortLibraryPath;
import '../search/device/ort_ffi.dart';
import '../search/device/store_native.dart';
import 'asr.dart';
import 'stt_catalog.dart';
import 'stt_engine.dart';

SttEngine nativeSttEngine(DeviceSpeechModel model, FileModelStore store) =>
    _NativeSttEngine(model, store);

class _NativeSttEngine implements SttEngine {
  _NativeSttEngine(this.model, this.store);
  final DeviceSpeechModel model;
  final FileModelStore store;
  EngineIsolate? _engine;
  Completer<void>? _ready;
  Future<void>? _starting;
  var _next = 0;
  final _waiting = <int, Completer<String>>{};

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
      final text = message['text'];
      if (text is String) {
        c.complete(text);
      } else {
        c.completeError(const SttEngineError('failed'));
      }
    });
    _engine = engine;
    final lib = ortLibraryPath();
    if (lib == null) throw const SttEngineError('failed');
    final files = {
      for (final f in model.files)
        f.path: (path: store.pathOf(modelFileUrl(model, f.path)), sha256: f.sha256),
    };
    await engine.spawn(_sttMain, (out) => (out, lib, model.id, files));
    await ready.future;
  }

  void _fail(String kind) {
    final ready = _ready;
    if (ready != null && !ready.isCompleted) ready.completeError(SttEngineError(kind));
    for (final c in _waiting.values) {
      c.completeError(SttEngineError(kind));
    }
    _waiting.clear();
    _engine?.close();
    _engine = null;
    _starting = null;
    if (kind == 'missing') unawaited(deleteBroken(model, store));
  }

  @override
  Future<String> transcribe(
    Float32List samples, {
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
    final c = Completer<String>();
    _waiting[id] = c;
    // A stop, or a run past its bound, closes the isolate: its loop ends before its next run.
    void stop(Object error) {
      if (_waiting.remove(id) == null) return;
      _fail('failed');
      c.completeError(error);
    }

    final bound = Timer(
      transcribeBound(model, samples.length / 16000),
      () => stop(const SttEngineError('timeout')),
    );
    final off = signal.addListener(() => stop(signal.reason ?? AbortError()));
    _engine!.send({
      'id': id,
      'samples': TransferableTypedData.fromList([samples]),
      'language': language,
    });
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

/// The sessions of one model in the isolate: its encoder and decoder, and ORT's values it keeps.
class NativeSttSessions implements SttSessions {
  NativeSttSessions(this.ort, this.parts, {this.before});
  final OrtLibrary ort;

  /// Awaited before every run: a loop's way out (`EngineInbox.heard`).
  final Future<void> Function()? before;
  final Map<String, Pointer<Void>> parts;
  final _kept = <String, Pointer<Void>>{};

  @override
  Future<Map<String, SttTensor>> run(
    String part,
    Map<String, SttFeed> feeds, {
    List<String> fetch = const [],
    Map<String, String> keep = const {},
  }) async {
    await before?.call();
    final session = parts[part];
    if (session == null) throw OrtError('no $part');
    final made = <Pointer<Void>>[];
    final inputs = <String, Pointer<Void>>{};
    try {
      for (final MapEntry(:key, :value) in feeds.entries) {
        switch (value) {
          case FeedTensor(:final tensor):
            final data = tensor.type == 'int64' && tensor.data is Int32List
                ? Int64List.fromList(tensor.data as Int32List)
                : tensor.data;
            final v = ort.tensor(tensor.type, tensor.shape, data);
            made.add(v);
            inputs[key] = v;
          case FeedKept(:final name):
            inputs[key] = _kept[name] ?? (throw OrtError('nothing kept as $name'));
        }
      }
      final names = [...fetch, ...keep.keys.where((k) => !fetch.contains(k))];
      final values = ort.runValues(session, inputs, names);
      final out = <String, SttTensor>{};
      final release = <Pointer<Void>>[];
      for (var i = 0; i < names.length; i++) {
        final name = names[i];
        final value = values[i];
        if (fetch.contains(name)) {
          final r = ort.readTensor(value);
          out[name] = SttTensor(r.values is Float32List ? 'float32' : 'int64', r.shape, r.values);
        }
        final as = keep[name];
        if (as != null) {
          final old = _kept[as];
          _kept[as] = value;
          // A value fed in this run may be the one replaced: let it go after the run.
          if (old != null && old != value) release.add(old);
        } else {
          release.add(value);
        }
      }
      for (final v in release) {
        ort.releaseValue(v);
      }
      return out;
    } finally {
      for (final v in made) {
        ort.releaseValue(v);
      }
    }
  }

  @override
  Future<void> clear() async {
    for (final v in _kept.values) {
      ort.releaseValue(v);
    }
    _kept.clear();
  }
}

Future<String> _sha256Of(String path) async =>
    (await sha256.bind(File(path).openRead()).first).toString();

void _sttMain(
  (SendPort, String, String, Map<String, ({String path, String sha256})>) args,
) => serveEngine(args.$1, (inbox) async {
  final (out, lib, modelId, files) = args;
  final Transcribe transcribe;
  try {
    final model = deviceSpeechModels.firstWhere((m) => m.id == modelId);
    // Every file as pinned, or nothing runs.
    final bytes = <String, Uint8List>{};
    for (final MapEntry(key: name, value: f) in files.entries) {
      if (!File(f.path).existsSync()) {
        out.send({'op': 'dead', 'kind': 'missing'});
        return null;
      }
      // The small files are read once (and hashed from those bytes); the graphs and their weights
      // hashed as streams.
      final small = model.texts.contains(name);
      final b = small ? await File(f.path).readAsBytes() : null;
      final got = b != null ? sha256.convert(b).toString() : await _sha256Of(f.path);
      if (got != f.sha256) {
        out.send({'op': 'dead', 'kind': 'missing'});
        return null;
      }
      if (b != null) bytes[name] = b;
    }
    final ort = OrtLibrary.open(lib);
    final env = ort.createEnv();
    final threads = Platform.numberOfProcessors ~/ 2 < 1
        ? 1
        : (Platform.numberOfProcessors ~/ 2 > 4 ? 4 : Platform.numberOfProcessors ~/ 2);
    // ONNX Runtime reads a graph's external weights from beside it, by the name the graph gives:
    // the store keeps each file at its pinned address's path, so they sit together.
    final sessions = NativeSttSessions(ort, {
      for (final MapEntry(key: part, value: path) in model.parts.entries)
        part: ort.createSession(env, files[path]!.path, threads: threads),
    }, before: inbox.heard);
    transcribe = transcriberOf(model, sessions, bytes);
  } catch (_) {
    out.send({'op': 'dead', 'kind': 'failed'});
    return null;
  }
  out.send({'op': 'ready'});
  return (message) async {
    final id = message['id'];
    try {
      final samples = (message['samples'] as TransferableTypedData).materialize().asFloat32List();
      final text = await transcribe(
        samples,
        language: message['language'] as String?,
        // Stop is the isolate's close, heard before the next run: nothing aborts in here.
        signal: AbortController().signal,
      );
      out.send({'id': id, 'text': text});
    } catch (_) {
      out.send({'id': id, 'error': 'failed'});
    }
  };
});
