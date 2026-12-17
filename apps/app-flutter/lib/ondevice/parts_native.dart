// A model's ONNX parts off the web: an isolate of its own (never the UI's) that checks every file
// of the model against its pinned SHA-256, opens its parts as ONNX Runtime sessions - on the CPU,
// or first on the execution provider `accelerator.dart` picks for a part, the CPU when that one
// does not open or fails a run (`ort_ffi.dart`, the library opened with its telemetry off first; a
// graph's weights read from beside it, where the store keeps them) - and runs what the loop hands
// it. [PartsRuntime.close] kills the isolate at once. A file that is not its pinned self is
// deleted and the model reported missing.

import 'dart:async';
import 'dart:ffi' show Pointer, Void;
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';

import '../search/device/catalog.dart';
import '../search/device/engine_native.dart' show deleteBroken, ortLibraryPath;
import '../search/device/ort_ffi.dart';
import '../search/device/store_native.dart';
import '../speech/asr.dart';
import '../speech/stt_engine_native.dart' show NativeSttSessions;
import 'accelerator.dart';
import 'parts.dart';

PartsRuntime nativePartsRuntime(OrtPartsModel model, FileModelStore store) =>
    _NativeParts(model, store);

class _NativeParts extends PartsRuntime {
  _NativeParts(this.model, this.store);
  final OrtPartsModel model;
  final FileModelStore store;
  Isolate? _isolate;
  SendPort? _to;
  ReceivePort? _from;
  var _next = 0;
  final _waiting = <int, Completer<Map<String, SttTensor>>>{};
  Completer<Map<String, Uint8List>>? _ready;

  @override
  Future<Map<String, Uint8List>> start() async {
    final ready = _ready = Completer<Map<String, Uint8List>>();
    final from = ReceivePort();
    _from = from;
    from.listen((Object? message) {
      if (message == null) {
        _fail('failed');
        return;
      }
      if (message is! Map) return;
      switch (message['op']) {
        case 'ready':
          final to = message['port'] as SendPort;
          _to = to;
          final texts = <String, Uint8List>{
            for (final MapEntry(:key, :value) in (message['texts'] as Map).entries)
              key as String: (value as TransferableTypedData).materialize().asUint8List(),
          };
          if (!ready.isCompleted) ready.complete(texts);
        case 'dead':
          _fail(message['kind'] as String? ?? 'failed');
        case 'ok':
          final out = <String, SttTensor>{
            for (final o in message['outputs'] as List)
              (o as List)[0] as String: SttTensor(
                o[1] as String,
                (o[2] as List).cast<int>(),
                o[1] == 'int64'
                    ? (o[3] as TransferableTypedData).materialize().asInt32List()
                    : (o[3] as TransferableTypedData).materialize().asFloat32List(),
              ),
          };
          _waiting.remove(message['id'])?.complete(out);
        case 'error':
          _waiting.remove(message['id'])?.completeError(const PartsError('failed'));
      }
    });
    final lib = ortLibraryPath();
    if (lib == null) throw const PartsError('failed');
    // Each file at its own address (a file of another repository at its own commit).
    final files = <String, (String, String)>{
      for (final f in model.files) f.path: (store.pathOf(fileUrl(model, f)), f.sha256),
    };
    _isolate = await Isolate.spawn(
      _partsMain,
      (
        from.sendPort,
        lib,
        files,
        model.parts,
        model.texts,
        acceleratorsOf(model, Platform.operatingSystem),
      ),
      errorsAreFatal: true,
      onExit: from.sendPort,
    );
    return ready.future;
  }

  void _fail(String kind) {
    final ready = _ready;
    if (ready != null && !ready.isCompleted) ready.completeError(PartsError(kind));
    for (final c in _waiting.values) {
      c.completeError(PartsError(kind));
    }
    _waiting.clear();
    _isolate?.kill(priority: Isolate.immediate);
    _isolate = null;
    _to = null;
    _from?.close();
    _from = null;
    if (kind == 'missing') unawaited(deleteBroken(model, store));
  }

  @override
  Future<Map<String, SttTensor>> run(
    String part,
    Map<String, SttFeed> feeds, {
    List<String> fetch = const [],
    Map<String, String> keep = const {},
  }) {
    final to = _to;
    if (to == null) return Future.error(const PartsError('failed'));
    if (keep.isNotEmpty) return Future.error(ArgumentError('nothing is kept here'));
    final id = _next++;
    final c = Completer<Map<String, SttTensor>>();
    _waiting[id] = c;
    to.send({
      'id': id,
      'part': part,
      'feeds': [
        for (final MapEntry(:key, :value) in feeds.entries)
          switch (value) {
            FeedTensor(:final tensor) => [
              key,
              tensor.type,
              tensor.shape,
              TransferableTypedData.fromList([tensor.data]),
            ],
            FeedKept() => throw ArgumentError('nothing is kept here'),
          },
      ],
      'fetch': fetch,
    });
    return c.future;
  }

  @override
  Future<void> clear() async {}

  @override
  void close() => _fail('failed');
}

Future<String> _sha256Of(String path) async =>
    (await sha256.bind(File(path).openRead()).first).toString();

/// Threads for the model: half the cores, 1 to 4 - the device stays usable while it works.
int _threads() {
  final n = Platform.numberOfProcessors ~/ 2;
  return n < 1 ? 1 : (n > 4 ? 4 : n);
}

void _partsMain(
  (
    SendPort,
    String,
    Map<String, (String, String)>,
    Map<String, String>,
    List<String>,
    Map<String, OrtProvider?>,
  )
  args,
) async {
  final (out, lib, files, parts, texts, accelerators) = args;
  final NativeSttSessions sessions;
  final OrtLibrary ort;
  final Pointer<Void> env;
  // The parts open on an accelerator: a run that fails there is run again on the CPU.
  final accelerated = <String>{};
  final small = <String, TransferableTypedData>{};
  try {
    // Every file as pinned, or nothing runs.
    for (final MapEntry(key: name, value: (path, sum)) in files.entries) {
      if (!File(path).existsSync()) {
        out.send({'op': 'dead', 'kind': 'missing'});
        return;
      }
      final bytes = texts.contains(name) ? await File(path).readAsBytes() : null;
      final got = bytes != null ? sha256.convert(bytes).toString() : await _sha256Of(path);
      if (got != sum) {
        out.send({'op': 'dead', 'kind': 'missing'});
        return;
      }
      if (bytes != null) small[name] = TransferableTypedData.fromList([bytes]);
    }
    ort = OrtLibrary.open(lib);
    env = ort.createEnv();
    // ONNX Runtime reads a graph's external weights from beside it, by the name the graph gives:
    // the store keeps each file at its pinned address's path, so they sit together.
    final opened = <String, Pointer<Void>>{};
    for (final MapEntry(key: part, value: path) in parts.entries) {
      final got = openWithFallback(
        accelerators[part],
        (provider) =>
            ort.createSession(env, files[path]!.$1, threads: _threads(), provider: provider),
      );
      opened[part] = got.session;
      if (got.provider != null) accelerated.add(part);
    }
    sessions = NativeSttSessions(ort, opened);
  } catch (_) {
    out.send({'op': 'dead', 'kind': 'failed'});
    return;
  }
  final inbox = ReceivePort();
  out.send({'op': 'ready', 'port': inbox.sendPort, 'texts': small});
  await for (final message in inbox) {
    if (message is! Map) continue;
    final id = message['id'];
    try {
      final feeds = <String, SttFeed>{
        for (final f in message['feeds'] as List)
          (f as List)[0] as String: FeedTensor(
            SttTensor(
              f[1] as String,
              (f[2] as List).cast<int>(),
              _typed(f[1] as String, (f[3] as TransferableTypedData).materialize()),
            ),
          ),
      };
      final part = message['part'] as String;
      final fetch = (message['fetch'] as List).cast<String>();
      final got = await runWithFallback(
        accelerated,
        part,
        () => sessions.run(part, feeds, fetch: fetch),
        reopenOnCpu: () {
          ort.releaseSession(sessions.parts[part]!);
          sessions.parts[part] = ort.createSession(
            env,
            files[parts[part]!]!.$1,
            threads: _threads(),
          );
        },
      );
      out.send({
        'op': 'ok',
        'id': id,
        'outputs': [
          for (final MapEntry(:key, :value) in got.entries)
            [
              key,
              value.type,
              value.shape,
              TransferableTypedData.fromList([value.data]),
            ],
        ],
      });
    } catch (_) {
      out.send({'op': 'error', 'id': id});
    }
  }
}

TypedData _typed(String type, ByteBuffer b) => switch (type) {
  'float32' => b.asFloat32List(),
  'int64' || 'int32' => b.asInt32List(),
  'bool' => b.asUint8List(),
  _ => throw OrtError('a tensor of $type'),
};
