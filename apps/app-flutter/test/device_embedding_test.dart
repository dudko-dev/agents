// Search by meaning ON THIS DEVICE (`lib/search/device/`): the download's guards - a security
// boundary, a `guard:` test per guard (mutation-checked) - the model's state, the embedder the
// index uses (local: nothing sent, nothing counted) and the native store's layout.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortSignal;
import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/search/device/download.dart';
import 'package:dudko_agent_app/search/device/engine.dart';
import 'package:dudko_agent_app/search/device/model.dart';
import 'package:dudko_agent_app/search/device/store_native.dart';
import 'package:dudko_agent_app/search/embed.dart';
import 'package:dudko_agent_app/search/index.dart';
import 'package:dudko_agent_app/search/vectors.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'semantic_test.dart' as s;

const _rev = '761b726dd34fb83930e26aab4e9ac3899aa1fa78';

Uint8List _bytes(String text) => Uint8List.fromList(utf8.encode(text));

final _contents = {
  'config.json': _bytes('{"hidden_size":384}'),
  'tokenizer.json': _bytes('{"model":{"type":"Unigram"}}' * 20),
  'onnx/model_quantized.onnx': Uint8List.fromList(List.generate(5000, (i) => i * 7 % 256)),
};

DeviceEmbeddingModel testModel({
  String repo = 'Xenova/multilingual-e5-small',
  String rev = _rev,
  List<String> replaces = const [],
}) => DeviceEmbeddingModel(
  id: 'multilingual-e5-small',
  replaces: replaces,
  label: 'multilingual-e5-small',
  repo: repo,
  revision: rev,
  license: 'MIT',
  licenseUrl: 'https://huggingface.co/intfloat/multilingual-e5-small',
  licenseHolder: 'intfloat/multilingual-e5-small',
  dimensions: 384,
  files: [
    for (final e in _contents.entries)
      DeviceModelFile(e.key, e.value.length, sha256.convert(e.value).toString()),
  ],
);

/// The test files' list (paths, sizes, SHA-256), for a test model of another kind.
List<DeviceModelFile> testFiles() => [
  for (final e in _contents.entries)
    DeviceModelFile(e.key, e.value.length, sha256.convert(e.value).toString()),
];

DownloadConsent _yes(DeviceEmbeddingModel m) => DownloadConsent(m.id, m.bytes);

/// Files kept in memory, by address.
class MemoryStore implements ModelFileStore {
  final files = <String, Uint8List>{};
  @override
  Future<int?> sizeOf(String url) async => files[url]?.length;
  @override
  Future<ModelFileSink> create(String url) async => _Sink(this, url);
  @override
  Future<List<String>> keys() async => files.keys.toList();
  @override
  Future<void> delete(String url) async => files.remove(url);
}

class _Sink implements ModelFileSink {
  _Sink(this.store, this.url);
  final MemoryStore store;
  final String url;
  final _b = BytesBuilder();
  @override
  Future<void> add(Uint8List bytes) async => _b.add(bytes);
  @override
  Future<void> commit() async => store.files[url] = _b.takeBytes();
  @override
  Future<void> discard() async => _b.clear();
}

/// Hugging Face as a script: each address answers a redirect to its CDN, the CDN the file.
class Hub {
  Hub(this.model);
  final DeviceModel model;
  final asked = <Uri>[];

  /// Overrides per file path: what its CDN answer is.
  final serve = <String, Uint8List>{};
  String cdn = 'https://cas-bridge.xethub.hf.co';
  int status = 200;
  String? redirectTo;

  /// Bytes read so far (the guard stops reading past the size).
  var read = 0;

  /// Called before each chunk of a file (to stop half-way).
  void Function(String path, int chunk)? onChunk;

  Future<FetchAnswer> fetch(Uri url, AbortSignal signal) async {
    asked.add(url);
    final hub = '$modelHost/${model.repo}/resolve/${model.revision}/';
    if (url.toString().startsWith(hub)) {
      final path = url.toString().substring(hub.length);
      return FetchAnswer(
        status: 302,
        url: url,
        location: redirectTo ?? '$cdn/files/$path?sig=x',
        body: const Stream.empty(),
      );
    }
    final path = url.path.replaceFirst('/files/', '');
    final bytes = serve[path] ?? _contents[path]!;
    Stream<List<int>> body() async* {
      for (var at = 0, n = 0; at < bytes.length; at += 1000, n++) {
        onChunk?.call(path, n);
        if (signal.aborted) return;
        final chunk = bytes.sublist(at, at + 1000 > bytes.length ? bytes.length : at + 1000);
        read += chunk.length;
        yield chunk;
      }
    }

    return FetchAnswer(status: status, url: url, body: body());
  }
}

Future<String?> _refusal(Future<void> f) =>
    f.then((_) => null, onError: (Object e) => e is DownloadRefused ? e.reason : '$e');

void main() {
  group('the download (download.dart)', () {
    late DeviceEmbeddingModel model;
    late Hub hub;
    late MemoryStore store;
    setUp(() {
      model = testModel();
      hub = Hub(model);
      store = MemoryStore();
    });
    Future<void> run({DownloadConsent? consent, AbortSignal? signal, DeviceEmbeddingModel? m}) =>
        downloadDeviceModel(
          m ?? model,
          consent: consent,
          fetch: hub.fetch,
          store: store,
          signal: signal ?? AbortSignal.never(),
        );

    test('whole: every file kept under its address, checked', () async {
      final seen = <(int, int)>[];
      await downloadDeviceModel(
        model,
        consent: _yes(model),
        fetch: hub.fetch,
        store: store,
        signal: AbortSignal.never(),
        onProgress: (a, b) => seen.add((a, b)),
      );
      for (final f in model.files) {
        expect(store.files[modelFileUrl(model, f.path)], _contents[f.path]);
      }
      expect(await modelKept(model, store), isTrue);
      expect(seen.first, (0, model.bytes));
      expect(seen.last, (model.bytes, model.bytes));
    });

    test('guard: no consent, no request', () async {
      expect(await _refusal(run()), 'consent');
      expect(hub.asked, isEmpty);
    });

    test('guard: a consent to another size or another model, no request', () async {
      expect(await _refusal(run(consent: DownloadConsent(model.id, model.bytes - 1))), 'consent');
      expect(await _refusal(run(consent: DownloadConsent('other', model.bytes))), 'consent');
      expect(hub.asked, isEmpty);
      expect(
        consentHolds(e5Small, const DownloadConsent('multilingual-e5-small', 135392016)),
        isTrue,
      );
    });

    test(
      'guard: an address that is not the model\'s own shape stops it all before a request',
      () async {
        for (final bad in [
          testModel(rev: 'main'),
          testModel(rev: _rev.substring(1)),
          testModel(repo: 'Xenova/../evil'),
          testModel(repo: 'no-owner'),
        ]) {
          expect(
            await _refusal(run(m: bad, consent: _yes(bad))),
            'address',
            reason: bad.repo,
          );
        }
        expect(hub.asked, isEmpty);
      },
    );

    test('guard: isModelFileUrl - https, huggingface.co, the repo at a commit, a plain path', () {
      final url = modelFileUrl(model, 'config.json');
      expect(isModelFileUrl(model, url), isTrue);
      for (final bad in [
        url.replaceFirst('https:', 'http:'),
        url.replaceFirst('huggingface.co', 'huggingface.co.evil.com'),
        url.replaceFirst('huggingface.co', 'huggingface.co:8443'),
        url.replaceFirst('https://', 'https://user@'),
        '$url?download=1',
        '$url#x',
        modelFileUrl(model, 'other.json'),
        url.replaceFirst('/resolve/', '/blob/'),
      ]) {
        expect(isModelFileUrl(model, bad), isFalse, reason: bad);
      }
      final dotted = DeviceEmbeddingModel(
        id: model.id,
        label: model.label,
        repo: model.repo,
        revision: model.revision,
        license: model.license,
        licenseUrl: model.licenseUrl,
        licenseHolder: model.licenseHolder,
        dimensions: 384,
        files: const [DeviceModelFile('../x.json', 1, 'aa')],
      );
      expect(isModelFileUrl(dotted, modelFileUrl(dotted, '../x.json')), isFalse);
    });

    test('guard: a redirect off Hugging Face is never followed', () async {
      hub.redirectTo = 'https://evil.example/model.onnx';
      expect(await _refusal(run(consent: _yes(model))), 'landed');
      expect(hub.asked.where((u) => u.host == 'evil.example'), isEmpty);
      expect(store.files, isEmpty);
    });

    test('guard: a redirect to the CDN over plain http is refused', () async {
      hub.cdn = 'http://cas-bridge.xethub.hf.co';
      expect(await _refusal(run(consent: _yes(model))), 'landed');
      expect(hub.asked.where((u) => u.scheme == 'http'), isEmpty);
    });

    test('guard: landedOnHub - huggingface.co, hf.co and *.hf.co over https only', () {
      for (final ok in [
        'https://huggingface.co/x',
        'https://hf.co/x',
        'https://cdn-lfs.hf.co/x',
        'https://cas-bridge.xethub.hf.co/x?sig=1',
      ]) {
        expect(landedOnHub(Uri.parse(ok)), isTrue, reason: ok);
      }
      for (final bad in [
        'http://cdn-lfs.hf.co/x',
        'https://evilhf.co/x',
        'https://hf.co.evil.com/x',
        'https://cdn-lfs.hf.co:444/x',
        'https://u:p@cdn-lfs.hf.co/x',
        'https://huggingface.com/x',
      ]) {
        expect(landedOnHub(Uri.parse(bad)), isFalse, reason: bad);
      }
    });

    test('guard: an answer that came from elsewhere (the browser followed) is refused', () async {
      Future<FetchAnswer> fetch(Uri url, AbortSignal signal) async => FetchAnswer(
        status: 200,
        url: Uri.parse('https://evil.example/x'),
        body: Stream.value(_contents['config.json']!),
      );
      final r = await _refusal(
        downloadDeviceModel(
          model,
          consent: _yes(model),
          fetch: fetch,
          store: store,
          signal: AbortSignal.never(),
        ),
      );
      expect(r, 'landed');
      expect(store.files, isEmpty);
    });

    test('guard: redirects without end are refused', () async {
      var asked = 0;
      Future<FetchAnswer> fetch(Uri url, AbortSignal signal) async {
        asked++;
        return FetchAnswer(
          status: 302,
          url: url,
          location: 'https://cdn-lfs.hf.co/again',
          body: const Stream.empty(),
        );
      }

      final r = await _refusal(
        downloadDeviceModel(
          model,
          consent: _yes(model),
          fetch: fetch,
          store: store,
          signal: AbortSignal.never(),
        ),
      );
      expect(r, 'status');
      // The first answer and at most maxRedirects more: never followed further.
      expect(asked, maxRedirects + 1);
    });

    test('guard: an answer that is not 200 keeps nothing', () async {
      for (final status in [404, 206, 204, 500]) {
        hub.status = status;
        expect(await _refusal(run(consent: _yes(model))), 'status', reason: '$status');
        expect(store.files, isEmpty);
      }
    });

    test('guard: more bytes than listed - refused the moment they pass it', () async {
      final big = Uint8List(50000);
      hub.serve['onnx/model_quantized.onnx'] = big;
      expect(await _refusal(run(consent: _yes(model))), 'size');
      // Read no further than the listed size and one chunk past it.
      final listed = model.file('onnx/model_quantized.onnx').bytes;
      final others = model.bytes - listed;
      expect(hub.read, lessThanOrEqualTo(others + listed + 1000));
      expect(store.files.containsKey(modelFileUrl(model, 'onnx/model_quantized.onnx')), isFalse);
    });

    test('guard: fewer bytes than listed are refused', () async {
      hub.serve['config.json'] = _contents['config.json']!.sublist(1);
      expect(await _refusal(run(consent: _yes(model))), 'size');
      expect(store.files.containsKey(modelFileUrl(model, 'config.json')), isFalse);
    });

    test('guard: the right size with another SHA-256 is refused, nothing of it kept', () async {
      final wrong = Uint8List.fromList(_contents['tokenizer.json']!)..[3] ^= 1;
      hub.serve['tokenizer.json'] = wrong;
      expect(await _refusal(run(consent: _yes(model))), 'hash');
      expect(store.files.containsKey(modelFileUrl(model, 'tokenizer.json')), isFalse);
      // The file before it, whole and checked, is kept.
      expect(store.files.containsKey(modelFileUrl(model, 'config.json')), isTrue);
    });

    test('guard: Stop half-way keeps the whole files only; again goes on from there', () async {
      final stop = AbortController();
      hub.onChunk = (path, n) {
        if (path == 'onnx/model_quantized.onnx' && n == 2) stop.abort();
      };
      await expectLater(
        run(consent: _yes(model), signal: stop.signal),
        throwsA(isA<DownloadStopped>()),
      );
      expect(store.files.keys.map((u) => u.split('/').last), ['config.json', 'tokenizer.json']);
      hub
        ..onChunk = null
        ..asked.clear();
      await run(consent: _yes(model));
      expect(await modelKept(model, store), isTrue);
      // Only the file that was not whole was asked for again.
      expect(hub.asked.first.toString(), modelFileUrl(model, 'onnx/model_quantized.onnx'));
    });

    test('guard: another revision kept is deleted first', () async {
      final old = '$modelHost/${model.repo}/resolve/${'0' * 40}/onnx/model_quantized.onnx';
      store.files[old] = Uint8List(3);
      store.files['$modelHost/other/repo/resolve/${'1' * 40}/x'] = Uint8List(1);
      await run(consent: _yes(model));
      expect(store.files.containsKey(old), isFalse);
      expect(store.files.containsKey('$modelHost/other/repo/resolve/${'1' * 40}/x'), isTrue);
    });

    test('guard: new weights delete only the weights they replace, at their commit', () async {
      final m = testModel(replaces: ['onnx/model_8bit.onnx', 'config.json']);
      final replaced = modelFileUrl(m, 'onnx/model_8bit.onnx');
      final kept = [
        // The same path at another commit is another revision's (deleted as one, not as this).
        '$modelHost/other/repo/resolve/$_rev/onnx/model_8bit.onnx',
        modelFileUrl(m, 'onnx/model_other.onnx'),
      ];
      store.files[replaced] = Uint8List(3);
      for (final k in kept) {
        store.files[k] = Uint8List(1);
      }
      // One of its own files, kept from before, is never deleted as "replaced".
      store.files[modelFileUrl(m, 'config.json')] = _contents['config.json']!;
      await run(m: m, consent: _yes(m));
      expect(store.files.containsKey(replaced), isFalse);
      for (final k in kept) {
        expect(store.files.containsKey(k), isTrue, reason: k);
      }
      expect(hub.asked, isNot(contains(Uri.parse(modelFileUrl(m, 'config.json')))));
      expect(await modelKept(m, store), isTrue);
      // Without a consent nothing is deleted either.
      store.files[replaced] = Uint8List(3);
      expect(await _refusal(run(m: m)), 'consent');
      expect(store.files.containsKey(replaced), isTrue);
    });

    test('guard: the float16 weights need their own consent, at their own size', () {
      expect(
        consentHolds(e5SmallFp16, const DownloadConsent('multilingual-e5-small', 135392016)),
        isFalse,
      );
      expect(
        consentHolds(e5SmallFp16, const DownloadConsent('multilingual-e5-small', 252420563)),
        isTrue,
      );
      expect(consentHolds(e5Small, DownloadConsent(e5Small.id, e5SmallFp16.bytes)), isFalse);
    });

    test('guard: the float16 weights only where CoreML runs them, the 8-bit ones elsewhere', () {
      expect(deviceEmbeddingModelFor('ios'), same(e5SmallFp16));
      expect(deviceEmbeddingModelFor('macos'), same(e5SmallFp16));
      for (final os in ['android', 'linux', 'windows', 'web', 'fuchsia']) {
        expect(deviceEmbeddingModelFor(os), same(e5Small), reason: os);
      }
    });

    test('delete: every file of the model, whatever its revision', () async {
      await run(consent: _yes(model));
      store.files['$modelHost/${model.repo}/resolve/${'0' * 40}/x'] = Uint8List(1);
      await deleteModel(model, store);
      expect(store.files, isEmpty);
    });

    test('the app\'s catalogue: four files at the pinned commit, 129.1 MB', () {
      expect(e5Small.files.map((f) => f.path), [
        'config.json',
        'tokenizer_config.json',
        'tokenizer.json',
        'onnx/model_quantized.onnx',
      ]);
      for (final f in e5Small.files) {
        expect(isModelFileUrl(e5Small, modelFileUrl(e5Small, f.path)), isTrue);
        expect(f.sha256, matches(RegExp(r'^[0-9a-f]{64}$')));
      }
      expect(e5Small.replaces, isEmpty);
    });

    test('the float16 weights: the same model, files and commit, the graph in their place', () {
      final m = e5SmallFp16;
      expect(
        (m.id, m.repo, m.revision, m.license, m.dimensions),
        (e5Small.id, e5Small.repo, e5Small.revision, e5Small.license, e5Small.dimensions),
      );
      expect(m.files.map((f) => f.path), [
        'config.json',
        'tokenizer_config.json',
        'tokenizer.json',
        'onnx/model_fp16.onnx',
      ]);
      for (var i = 0; i < 3; i++) {
        expect(m.files[i].sha256, e5Small.files[i].sha256);
        expect(m.files[i].bytes, e5Small.files[i].bytes);
      }
      expect(m.file(m.onnxPath).bytes, 235336732);
      expect(
        m.file(m.onnxPath).sha256,
        '0e0fe349c99ea21c6f3aa273af21f7fb753c1e1174ef1647032029c2be3251c3',
      );
      expect((m.weights, e5Small.weights, e5Small.onnxPath), ('fp16', 'q8', e5OnnxPath));
      expect(m.replaces, [e5OnnxPath]);
      for (final f in m.files) {
        expect(isModelFileUrl(m, modelFileUrl(m, f.path)), isTrue);
      }
      expect(deviceEmbeddingKey(m), isNot(deviceEmbeddingKey(e5Small)));
      expect(semanticFloor(deviceEmbeddingKey(m)), semanticFloor(deviceEmbeddingKey(e5Small)));
    });
  });

  group('the transport off the web', () {
    test('no redirect followed, nothing of the person sent', () async {
      final seen = <http.BaseRequest>[];
      final client = MockClient.streaming((request, _) async {
        seen.add(request);
        return http.StreamedResponse(
          const Stream.empty(),
          302,
          headers: {'location': 'https://cdn-lfs.hf.co/x'},
        );
      });
      final a = await httpModelFetch(client)(
        Uri.parse(modelFileUrl(e5Small, 'config.json')),
        AbortSignal.never(),
      );
      expect(a.status, 302);
      expect(a.location, 'https://cdn-lfs.hf.co/x');
      expect(seen.single.followRedirects, isFalse);
      expect(seen.single.headers.keys.map((k) => k.toLowerCase()), isNot(contains('cookie')));
      expect(seen.single.headers.keys.map((k) => k.toLowerCase()), isNot(contains('referer')));
      await a.cancel?.call();
    });

    test('the native store: by address, written whole or not at all', () async {
      final dir = await Directory.systemTemp.createTemp('device-models');
      try {
        final store = FileModelStore(dir);
        final url = modelFileUrl(e5Small, 'onnx/model_quantized.onnx');
        expect(
          store.pathOf(url),
          '${dir.path}/huggingface.co/Xenova/multilingual-e5-small/resolve/$_rev/onnx/model_quantized.onnx',
        );
        expect(() => store.pathOf('https://evil.example/x'), throwsArgumentError);
        expect(() => store.pathOf('http://huggingface.co/x'), throwsArgumentError);
        // A separator hidden in a segment (decoded: an absolute path, or `..`) never leaves the
        // store's folder.
        for (final bad in [
          'https://huggingface.co/a/%2Fetc%2Fpasswd',
          'https://huggingface.co/a/..%2F..%2Fb',
          'https://huggingface.co/a/..%5C..%5Cb',
          'https://huggingface.co/a//b',
        ]) {
          expect(() => store.pathOf(bad), throwsArgumentError, reason: bad);
        }
        final sink = await store.create(url);
        await sink.add(Uint8List(10));
        expect(await store.sizeOf(url), isNull);
        expect(await store.keys(), isEmpty);
        await sink.discard();
        final again = await store.create(url);
        await again.add(Uint8List(10));
        await again.commit();
        expect(await store.sizeOf(url), 10);
        expect(await store.keys(), [url]);
        await store.delete(url);
        expect(await store.sizeOf(url), isNull);
      } finally {
        await dir.delete(recursive: true);
      }
    });
  });

  group('the model\'s state (model.dart)', () {
    test('missing → downloading → ready → deleted; stopped; refused', () async {
      final model = testModel();
      final hub = Hub(model);
      final store = MemoryStore();
      final c = DeviceModelController(
        model: model,
        store: () async => store,
        fetch: hub.fetch,
        engineOf: (_, _) => throw UnimplementedError(),
      );
      await c.refresh();
      expect(c.status.phase, 'missing');
      final phases = <String>[];
      c.addListener(() => phases.add(c.status.phase));
      await c.download(_yes(model));
      expect(c.status.phase, 'ready');
      expect(phases, contains('downloading'));
      await c.delete();
      expect(c.status.phase, 'missing');
      expect(store.files, isEmpty);
      hub.onChunk = (path, n) {
        if (path == 'tokenizer.json') c.stop();
      };
      await c.download(_yes(model));
      expect(c.status.phase, 'stopped');
      hub.onChunk = null;
      await c.download(DownloadConsent(model.id, 1));
      expect(c.status.phase, 'failed');
      expect(c.status.refused, 'consent');
      c.dispose();
    });
  });

  group('the embedder (the app\'s deviceEmbedder)', () {
    test(
      'local; prefixed pieces in batches of 8; a text the mean of its pieces; 0 tokens',
      () async {
        final calls = <List<String>>[];
        final e = DeviceEmbedder(
          key: deviceEmbeddingKey(e5Small),
          run: (inputs) async {
            calls.add(inputs);
            return [
              for (final i in inputs) i.contains('first') ? [1.0, 0.0] : [0.0, 1.0],
            ];
          },
        );
        expect(e, isA<LocalEmbedder>());
        expect(e.maxPerCall, 8);
        final long =
            '${List.filled(150, 'first').join(' ')} ${List.filled(150, 'second').join(' ')}';
        final texts = [long, for (var i = 0; i < 9; i++) 'text $i'];
        final r = await e.embed(texts, 'document', AbortSignal.never());
        expect(r.tokens, 0);
        expect(r.vectors.length, texts.length);
        expect(calls.every((c) => c.length <= 8), isTrue);
        expect(calls.expand((c) => c).every((i) => i.startsWith('passage: ')), isTrue);
        // The long text came in two pieces, its vector their mean.
        expect(r.vectors.first[0], closeTo(0.70710678, 1e-6));
        expect(r.vectors.first[1], closeTo(0.70710678, 1e-6));
        final q = await e.embed(['x'], 'query', AbortSignal.never());
        expect(q.vectors.single, [0.0, 1.0]);
        expect(calls.last, ['query: x']);
      },
    );

    test('a failure is device-missing or device-failed', () async {
      Future<String> kind(Object error) => DeviceEmbedder(key: 'k', run: (_) async => throw error)
          .embed(['a'], 'document', AbortSignal.never())
          .then((_) => '', onError: (Object e) => (e as EmbedError).kind);
      expect(await kind(const E5EngineError('missing')), 'device-missing');
      expect(await kind(const E5EngineError('failed')), 'device-failed');
      expect(await kind(StateError('x')), 'device-failed');
      expect(embedFailureKinds, containsAll(['device-missing', 'device-failed']));
    });

    test('the index: no per-minute bound, nothing counted as sent, no query charged', () async {
      final src = s.Sources();
      for (var i = 0; i < 30; i++) {
        src.put('/many/$i.md', 'Note $i about the garden.');
      }
      final waits = <Duration>[];
      final index = LocalSearchIndex(src.sources, sleep: (d) async => waits.add(d));
      final e = _LocalFake();
      await index.setSemantic(e);
      await s.until(index, (p) => p.state == 'done');
      expect(waits, isEmpty);
      expect(index.progress.value.sentTokens, 0);
      var charged = 0;
      await index.searchFiles('garden', onUsage: (t) => charged += t);
      expect(e.queries, 1);
      expect(charged, 0);
      expect(semanticFloor(deviceEmbeddingKey(e5Small)), 0.8);
    });
  });
}

class _LocalFake extends s.FakeEmbedder implements LocalEmbedder {
  _LocalFake() : super(key: 'device|multilingual-e5-small@$_rev|384', maxPerCall: 1);
}
