// Closing an engine FREES its model, on Microsoft's library of this machine: ONNX Runtime's
// sessions are objects on the library's heap, which an isolate's end does not free. Models made
// here (a weight of tens of megabytes), opened, run and closed over and over: the process's memory
// must not grow by the model each time. Run by `ort_accelerator_real_test.dart` (DUDKO_ORT_LIBRARY).

import 'dart:convert';
import 'dart:ffi';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_app/ondevice/engine_isolate.dart';
import 'package:dudko_agent_app/ondevice/parts.dart';
import 'package:dudko_agent_app/ondevice/parts_native.dart';
import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/search/device/engine_native.dart';
import 'package:dudko_agent_app/search/device/ort_ffi.dart';
import 'package:dudko_agent_app/search/device/store_native.dart';
import 'package:dudko_agent_app/speech/asr.dart';
import 'package:dudko_agent_app/speech/stt_engine_native.dart' show NativeSttSessions;
import 'package:flutter_test/flutter_test.dart';

// Just enough of ONNX's protobuf to write a model.
class _Pb {
  final _b = BytesBuilder();
  void _varint(int v) {
    while (v >= 0x80) {
      _b.addByte((v & 0x7f) | 0x80);
      v >>= 7;
    }
    _b.addByte(v);
  }

  void number(int field, int v) {
    _varint(field << 3);
    _varint(v);
  }

  void bytes(int field, List<int> v) {
    _varint((field << 3) | 2);
    _varint(v.length);
    _b.add(v);
  }

  void text(int field, String s) => bytes(field, utf8.encode(s));
  Uint8List done() => _b.toBytes();
}

const _float32 = 1;
const _int64 = 7;

Uint8List _value(String name, int type, List<Object> dims) {
  final shape = _Pb();
  for (final d in dims) {
    shape.bytes(1, (d is int ? (_Pb()..number(1, d)) : (_Pb()..text(2, d as String))).done());
  }
  final tensor = _Pb()
    ..number(1, type)
    ..bytes(2, shape.done());
  final value = _Pb()
    ..text(1, name)
    ..bytes(2, (_Pb()..bytes(1, tensor.done())).done());
  return value.done();
}

/// A model of `nodes` (op, inputs, output) over one float weight `w` of `rows × columns`.
Uint8List _model(
  int rows,
  int columns,
  List<(String, List<String>, String)> nodes,
  List<Uint8List> inputs,
  Uint8List output,
) {
  final weight = _Pb()
    ..number(1, rows)
    ..number(1, columns)
    ..number(2, _float32)
    ..text(8, 'w')
    ..bytes(9, Uint8List(rows * columns * 4));
  final graph = _Pb();
  for (final (op, from, to) in nodes) {
    final node = _Pb();
    for (final name in from) {
      node.text(1, name);
    }
    node
      ..text(2, to)
      ..text(4, op);
    graph.bytes(1, node.done());
  }
  graph
    ..text(2, 'g')
    ..bytes(5, weight.done());
  for (final i in inputs) {
    graph.bytes(11, i);
  }
  graph.bytes(12, output);
  final model = _Pb()
    ..number(1, 8)
    ..bytes(7, graph.done())
    ..bytes(8, (_Pb()..number(2, 13)).done());
  return model.done();
}

/// `y = x · w · … · w` ([depth] times): `w` [n]×[n], `x` [rows]×[n].
Uint8List _chain({required int n, int rows = 1, int depth = 1}) => _model(
  n,
  n,
  [
    for (var i = 0; i < depth; i++)
      ('MatMul', [i == 0 ? 'x' : 'h${i - 1}', 'w'], i == depth - 1 ? 'y' : 'h$i'),
  ],
  [
    _value('x', _float32, [rows, n]),
  ],
  _value('y', _float32, [rows, n]),
);

/// A parts model of one file, `m.onnx`.
class _OneGraph extends DeviceModel implements OrtPartsModel {
  _OneGraph(Uint8List graph)
    : super(
        id: 'release-test',
        label: 'release-test',
        repo: 'test/release',
        revision: '0000000000000000000000000000000000000000',
        license: 'MIT',
        licenseUrl: '',
        licenseHolder: 'test',
        files: [DeviceModelFile('m.onnx', graph.length, sha256.convert(graph).toString())],
      );

  @override
  Map<String, String> get parts => const {'m': 'm.onnx'};
  @override
  Map<String, String> get externalData => const {};
  @override
  List<String> get texts => const [];
}

void _put(FileModelStore store, DeviceModel model, String path, Uint8List bytes) {
  final file = File(store.pathOf(fileUrl(model, model.file(path))));
  file.parent.createSync(recursive: true);
  file.writeAsBytesSync(bytes);
}

const _mb = 1 << 20;

/// [cycle] once to warm up, then [cycles] times more: the memory held after them is under two and a
/// half models above what it was (a session kept each time would be [cycles] models and more).
///
/// The models are over 32 MB: blocks that size glibc always maps on their own and gives back when
/// freed. Smaller ones it keeps in an arena per thread, which reads as growth that is not held.
Future<void> _staysFlat(
  String what,
  int model,
  Future<void> Function(int i) cycle, {
  int cycles = 6,
}) async {
  await cycle(0);
  await Future<void>.delayed(const Duration(milliseconds: 500));
  final before = ProcessInfo.currentRss;
  final seen = <int>[];
  for (var i = 1; i <= cycles; i++) {
    await cycle(i);
    await Future<void>.delayed(const Duration(milliseconds: 300));
    seen.add((ProcessInfo.currentRss - before) ~/ _mb);
  }
  // The release follows the close: a moment for the last one.
  final limit = model * 5 ~/ 2;
  for (var i = 0; i < 100 && ProcessInfo.currentRss - before > limit; i++) {
    await Future<void>.delayed(const Duration(milliseconds: 100));
  }
  final grown = ProcessInfo.currentRss - before;
  // ignore: avoid_print
  print('$what (model ${model ~/ _mb} MB): memory above the first cycle, MB, by cycle: $seen');
  expect(grown, lessThan(limit), reason: '$what: ${grown ~/ _mb} MB kept after $cycles cycles');
}

SttFeed _x(int rows, int n) => FeedTensor(SttTensor('float32', [rows, n], Float32List(rows * n)));

/// An engine of one session whose job runs it for ever, saying `ran` after each run; with
/// `listens` false it gives no turn to hear a close (only a kill ends it).
void _looping((SendPort, String, String, bool) args) => serveEngine(args.$1, (inbox) async {
  final (out, lib, path, listens) = args;
  final ort = OrtLibrary.open(lib);
  final sessions = NativeSttSessions(ort, {
    'm': ort.createSession(ort.createEnv(), path),
  }, before: listens ? inbox.heard : null);
  out.send({'op': 'ready'});
  return (job) async {
    while (true) {
      await sessions.run('m', {'x': _x(1, job['n'] as int)}, fetch: const ['y']);
      out.send({'op': 'ran'});
    }
  };
});

void releaseTests(String? lib) {
  final skip = lib == null ? 'needs DUDKO_ORT_LIBRARY' : null;
  // 4096² floats: a 64 MB weight (ONNX Runtime keeps a packed copy for MatMul too).
  const n = 4096;
  const size = n * n * 4;

  group('closing frees the model', () {
    late Directory dir;
    late FileModelStore store;
    setUp(() {
      dir = Directory.systemTemp.createTempSync('ort-release');
      store = FileModelStore(dir);
    });
    tearDown(() => dir.deleteSync(recursive: true));

    (_OneGraph, int) graph(Uint8List bytes) {
      final model = _OneGraph(bytes);
      _put(store, model, 'm.onnx', bytes);
      return (model, bytes.length);
    }

    test(
      'a parts runtime: open, run, close',
      () async {
        final (model, _) = graph(_chain(n: n));
        await _staysFlat('parts: open, run, close', size, (_) async {
          final runtime = nativePartsRuntime(model, store);
          await runtime.start();
          final out = await runtime.run('m', {'x': _x(1, n)}, fetch: const ['y']);
          expect(out['y']!.shape, [1, n]);
          runtime.close();
        });
      },
      skip: skip,
      timeout: const Timeout(Duration(minutes: 3)),
    );

    test(
      'a parts runtime closed while it loads: nothing is lost, the start fails',
      () async {
        final (model, _) = graph(_chain(n: n));
        const after = [0, 5, 15, 30, 50, 80, 120];
        await _staysFlat('parts: closed while loading', size, (i) async {
          final runtime = nativePartsRuntime(model, store);
          final started = runtime.start().then((_) => true, onError: (Object _) => false);
          await Future<void>.delayed(Duration(milliseconds: after[i]));
          runtime.close();
          // Closed before it was ready: the start fails (never hangs). Ready first: it succeeded.
          await started.timeout(const Duration(seconds: 30));
          // The load goes on to its end before it is released.
          await Future<void>.delayed(const Duration(milliseconds: 700));
        });
      },
      skip: skip,
      timeout: const Timeout(Duration(minutes: 3)),
    );

    test(
      'a parts runtime closed during a run: the run fails at once, the session is released after '
      'it, never under it',
      () async {
        // 24 products of 256×4096 by 4096×4096 (some 200 billion operations): a run far longer
        // than the wait before the close.
        final (model, _) = graph(_chain(n: n, rows: 256, depth: 24));
        await _staysFlat('parts: closed during a run', size, (_) async {
          final runtime = nativePartsRuntime(model, store);
          await runtime.start();
          final run = runtime.run('m', {'x': _x(256, n)}, fetch: const ['y']);
          final failed = expectLater(run, throwsA(isA<PartsError>()));
          await Future<void>.delayed(const Duration(milliseconds: 50));
          runtime.close();
          await failed;
          // The run goes on to its end, and then the session is released.
          await Future<void>.delayed(const Duration(seconds: 3));
        }, cycles: 4);
      },
      skip: skip,
      timeout: const Timeout(Duration(minutes: 5)),
    );

    test(
      'search by meaning: open, embed, close',
      () async {
        const dims = 64, vocabulary = 1 << 18;
        const weight = vocabulary * dims * 4;
        final tokenizer = utf8.encode(
          jsonEncode({
            'model': {
              'type': 'Unigram',
              'unk_id': 3,
              'vocab': [
                for (final piece in ['<s>', '<pad>', '</s>', '<unk>', '▁a']) [piece, -1.0],
              ],
            },
          }),
        );
        // Each token's row of `w`: last_hidden_state [batch, tokens, dims].
        final onnx = _model(
          vocabulary,
          dims,
          [
            ('Gather', ['w', 'input_ids'], 'last_hidden_state'),
          ],
          [
            _value('input_ids', _int64, ['batch', 'tokens']),
            _value('attention_mask', _int64, ['batch', 'tokens']),
          ],
          _value('last_hidden_state', _float32, ['batch', 'tokens', dims]),
        );
        final model = DeviceEmbeddingModel(
          id: 'release-test-e5',
          label: 'release-test-e5',
          repo: 'test/release-e5',
          revision: '0000000000000000000000000000000000000000',
          license: 'MIT',
          licenseUrl: '',
          licenseHolder: 'test',
          dimensions: dims,
          onnxPath: 'onnx/model.onnx',
          files: [
            DeviceModelFile(
              'tokenizer.json',
              tokenizer.length,
              sha256.convert(tokenizer).toString(),
            ),
            DeviceModelFile('onnx/model.onnx', onnx.length, sha256.convert(onnx).toString()),
          ],
        );
        _put(store, model, 'tokenizer.json', tokenizer);
        _put(store, model, 'onnx/model.onnx', onnx);
        await _staysFlat('search: open, embed, close', weight, (_) async {
          final engine = nativeEngine(model, store);
          final vectors = await engine.embed(const ['a a', 'a']);
          expect(vectors.first, hasLength(dims));
          engine.close();
        });
      },
      skip: skip,
      timeout: const Timeout(Duration(minutes: 3)),
    );

    String file(Uint8List bytes) => (File('${dir.path}/loop.onnx')..writeAsBytesSync(bytes)).path;

    /// An engine on [_looping], closed after its first run.
    Future<void> loop(String path, {required bool listens, required Duration grace}) async {
      late final EngineIsolate engine;
      engine = EngineIsolate((message) {
        if (message is Map && message['op'] == 'ready') engine.send({'n': n});
        if (message is Map && message['op'] == 'ran') engine.close();
      }, grace: grace);
      await engine.spawn(_looping, (out) => (out, lib!, path, listens));
      await engine.ended.timeout(const Duration(seconds: 30));
    }

    test(
      'a loop of runs ends before its next run once closed, and releases',
      () async {
        final path = file(_chain(n: n));
        await _staysFlat(
          'a loop of runs, closed',
          size,
          // A grace past the test's wait: only the close, heard, can end it.
          (_) => loop(path, listens: true, grace: const Duration(hours: 1)),
        );
      },
      skip: skip,
      timeout: const Timeout(Duration(minutes: 3)),
    );

    test(
      'an isolate that never hears the close is killed after the grace, and the finalizers '
      'release its sessions',
      () async {
        final path = file(_chain(n: n));
        await _staysFlat(
          'a loop that never listens, killed',
          size,
          (_) => loop(path, listens: false, grace: const Duration(milliseconds: 200)),
        );
      },
      skip: skip,
      timeout: const Timeout(Duration(minutes: 3)),
    );

    test('a released session is refused, and released once', () {
      final ort = OrtLibrary.open(lib!);
      final env = ort.createEnv();
      final session = ort.createSession(env, file(_chain(n: 8)));
      expect(ort.inputNames(session), ['x']);
      ort.releaseSession(session);
      ort.releaseSession(session);
      expect(() => ort.inputNames(session), throwsA(isA<OrtError>()));
      expect(() => ort.runValues(session, const {}, const ['y']), throwsA(isA<OrtError>()));
      expect(
        () => ort.run(session, inputs: const {}, rows: 1, columns: 1, output: 'y'),
        throwsA(isA<OrtError>()),
      );
      ort.releaseEnv(env);
      ort.releaseEnv(env);
      expect(session, isNot(nullptr));
    }, skip: skip);
  });
}
