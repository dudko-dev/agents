// The on-device embedding model off the web: an isolate of its own (never the UI's) that checks
// the model's files against their pinned SHA-256, reads the tokenizer (`tokenizer.dart`), opens
// an ONNX Runtime session on the CPU (`ort_ffi.dart`) and turns batches of texts into vectors
// (padding, mean pooling over the attention mask, unit length - `catalog.dart`). A file that is
// not its pinned self is deleted and the model reported missing.

import 'dart:async';
import 'dart:convert';
<<<<<<< HEAD
import 'dart:ffi' show Abi, DynamicLibrary, Pointer, Void;
=======
import 'dart:ffi' show Pointer, Void;
>>>>>>> origin/main
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'catalog.dart';
import 'engine.dart';
import 'ort_ffi.dart';
import 'store_native.dart';
import 'tokenizer.dart';

/// Where the app keeps ONNX Runtime's library: next to the executable on Windows, in the bundle's
<<<<<<< HEAD
/// `lib/` on Linux, the APK's native libraries on Android (by name), the app's `Frameworks/` on
/// macOS (`tool/ort_apple.sh`), linked into the app itself on iOS ([ortInProcess]). Null: not
/// offered here.
String? ortLibraryPath() {
  final override = Platform.environment['DUDKO_ORT_LIBRARY'];
  if (override != null && override.isNotEmpty) return override;
  return ortLibraryPathFor(os: Platform.operatingSystem, executable: Platform.resolvedExecutable);
}

/// [ortLibraryPath] for the system [os] and the running [executable].
String? ortLibraryPathFor({required String os, required String executable}) {
  final exe = File(executable).parent.path;
  return switch (os) {
    'linux' => p.join(exe, 'lib', 'libonnxruntime.so'),
    'windows' => p.join(exe, 'onnxruntime.dll'),
    'android' => 'libonnxruntime.so',
    'macos' => p.normalize(p.join(exe, '..', 'Frameworks', 'libonnxruntime.dylib')),
    'ios' => ortInProcess,
    _ => null,
  };
}

/// Whether this build can run the model: the runtime is offered on this platform and present -
/// on macOS on Apple silicon only (Microsoft ships no x86_64 macOS library of this version). Never
/// loads it (the library is opened only by the engine, telemetry off first).
=======
/// `lib/` on Linux, the APK's native libraries on Android (by name). Null: not offered here (iOS
/// and macOS are not yet - no official binary of it could be pinned for them).
String? ortLibraryPath() {
  final override = Platform.environment['DUDKO_ORT_LIBRARY'];
  if (override != null && override.isNotEmpty) return override;
  final exe = File(Platform.resolvedExecutable).parent.path;
  if (Platform.isLinux) return p.join(exe, 'lib', 'libonnxruntime.so');
  if (Platform.isWindows) return p.join(exe, 'onnxruntime.dll');
  if (Platform.isAndroid) return 'libonnxruntime.so';
  return null;
}

/// Whether this build can run the model: the runtime is offered on this platform and present.
>>>>>>> origin/main
bool deviceRuntimeHere() {
  final path = ortLibraryPath();
  if (path == null) return false;
  if (Platform.isAndroid) return true;
<<<<<<< HEAD
  if (path == ortInProcess) return DynamicLibrary.process().providesSymbol('OrtGetApiBase');
  if (Platform.isMacOS && Abi.current() != Abi.macosArm64) return false;
=======
>>>>>>> origin/main
  return File(path).existsSync();
}

/// The engine of [model], its files in [store].
E5Engine nativeEngine(DeviceEmbeddingModel model, FileModelStore store) =>
    _NativeEngine(model, store);

class _NativeEngine implements E5Engine {
  _NativeEngine(this.model, this.store);
  final DeviceEmbeddingModel model;
  final FileModelStore store;
  Isolate? _isolate;
  SendPort? _to;
  ReceivePort? _from;
  Future<void>? _starting;
  var _next = 0;
  final _waiting = <int, Completer<List<List<double>>>>{};

  Future<void> _start() async {
    final from = ReceivePort();
    _from = from;
    final ready = Completer<SendPort>();
    from.listen((Object? message) {
      if (message == null) {
        // The isolate ended.
        if (!ready.isCompleted) ready.completeError(const E5EngineError('failed'));
        _fail('failed');
        return;
      }
      if (message is SendPort) {
        ready.complete(message);
        return;
      }
      if (message is! Map) return;
      if (message['op'] == 'dead') {
        final kind = message['kind'] as String? ?? 'failed';
        if (!ready.isCompleted) ready.completeError(E5EngineError(kind));
        _fail(kind);
        return;
      }
      final c = _waiting.remove(message['id']);
      if (c == null) return;
      final error = message['error'];
      if (error is String) {
        c.completeError(E5EngineError(error));
      } else {
        c.complete([
          for (final v in message['vectors'] as List) [for (final x in v as Float64List) x],
        ]);
      }
    });
    final lib = ortLibraryPath();
    if (lib == null) throw const E5EngineError('failed');
    final files = {
      for (final f in model.files) f.path: (path: store.pathOf(modelFileUrl(model, f.path)), f: f),
    };
    final tok = files[e5TokenizerPath]!;
    final onnx = files[e5OnnxPath]!;
    _isolate = await Isolate.spawn(
      _engineMain,
      (from.sendPort, lib, tok.path, tok.f.sha256, onnx.path, onnx.f.sha256, model.dimensions),
      errorsAreFatal: true,
      onExit: from.sendPort,
    );
    _to = await ready.future;
  }

  void _fail(String kind) {
    for (final c in _waiting.values) {
      c.completeError(E5EngineError(kind));
    }
    _waiting.clear();
    _isolate = null;
    _to = null;
    _from?.close();
    _from = null;
    _starting = null;
    if (kind == 'missing') unawaited(deleteBroken(model, store));
  }

  @override
  Future<List<List<double>>> embed(List<String> inputs) async {
    if (_to == null) {
      _starting ??= _start();
      try {
        await _starting;
      } catch (e) {
        _starting = null;
        rethrow;
      }
    }
    final id = _next++;
    final c = Completer<List<List<double>>>();
    _waiting[id] = c;
    _to!.send({'id': id, 'texts': inputs});
    return c.future;
  }

  @override
  void close() {
    _isolate?.kill(priority: Isolate.immediate);
    _fail('failed');
  }
}

/// A file the engine found not to be its pinned self: deleted, so the model reads as not here.
Future<void> deleteBroken(DeviceEmbeddingModel model, FileModelStore store) async {
  for (final f in model.files) {
    final path = store.pathOf(modelFileUrl(model, f.path));
    try {
      if (await _sha256Of(path) != f.sha256) await File(path).delete();
    } catch (_) {}
  }
}

Future<String> _sha256Of(String path) async =>
    (await sha256.bind(File(path).openRead()).first).toString();

void _engineMain((SendPort, String, String, String, String, String, int) args) async {
  final (out, lib, tokPath, tokSha, onnxPath, onnxSha, dims) = args;
  final E5Tokenizer tokenizer;
  final OrtLibrary ort;
  final Pointer<Void> env;
  final Pointer<Void> session;
  final List<String> inputNames;
  try {
    // The files as pinned, or nothing runs.
    if (!File(tokPath).existsSync() || !File(onnxPath).existsSync()) {
      out.send({'op': 'dead', 'kind': 'missing'});
      return;
    }
    final tokBytes = await File(tokPath).readAsBytes();
    if (sha256.convert(tokBytes).toString() != tokSha || await _sha256Of(onnxPath) != onnxSha) {
      out.send({'op': 'dead', 'kind': 'missing'});
      return;
    }
    tokenizer = E5Tokenizer.fromJson(jsonDecode(utf8.decode(tokBytes)) as Map<String, Object?>);
    ort = OrtLibrary.open(lib);
    env = ort.createEnv();
    session = ort.createSession(env, onnxPath, threads: _threads());
    inputNames = ort.inputNames(session);
    if (!inputNames.contains('input_ids') ||
        !ort.outputNames(session).contains('last_hidden_state')) {
      out.send({'op': 'dead', 'kind': 'failed'});
      return;
    }
  } catch (_) {
    out.send({'op': 'dead', 'kind': 'failed'});
    return;
  }
  final inbox = ReceivePort();
  out.send(inbox.sendPort);
  await for (final message in inbox) {
    if (message is! Map) continue;
    final id = message['id'];
    try {
      final texts = (message['texts'] as List).cast<String>();
      final batch = padBatch([for (final t in texts) tokenizer.encode(t)], padId: e5PadId);
      final inputs = <String, Int64List>{
        for (final name in inputNames)
          name: switch (name) {
            'input_ids' => batch.ids,
            'attention_mask' => batch.mask,
            _ => Int64List(batch.ids.length), // token_type_ids: all zero
          },
      };
      final r = ort.run(
        session,
        inputs: inputs,
        rows: batch.rows,
        columns: batch.columns,
        output: 'last_hidden_state',
      );
      if (r.shape.length != 3 || r.shape[2] != dims) throw OrtError('another size');
      final vectors = meanPool(
        r.values,
        batch.mask,
        rows: batch.rows,
        columns: batch.columns,
        dims: dims,
      );
      out.send({
        'id': id,
        'vectors': [for (final v in vectors) Float64List.fromList(v)],
      });
    } catch (_) {
      out.send({'id': id, 'error': 'failed'});
    }
  }
}

/// Threads for the model: half the cores, 1 to 4 - the device stays usable while it works.
int _threads() {
  final n = Platform.numberOfProcessors ~/ 2;
  return n < 1 ? 1 : (n > 4 ? 4 : n);
}
