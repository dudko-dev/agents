// The demo's wiring of the native model engine (`lib/engines/llama_runtime.dart`): the download
// policy it hands the engine package, what is on the disk, the person's own file. A fake engine
// and a scripted HTTP client: no model file, no native code, no network.
//
// The tests named `guard: …` are the security boundary; each was mutation-checked (the line of
// the policy removed or widened → that test fails).

import 'dart:async';
import 'dart:convert';
import 'dart:ffi' show Abi;
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/device_models.dart';
import 'package:dudko_agent_app/engines/llama_runtime.dart';
import 'package:dudko_agent_flutter_llamadart/dudko_agent_flutter_llamadart.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:path/path.dart' as p;

class FakeModel extends LlamaBindingModel {
  bool disposed = false;
  @override
  int? get contextSize => 2048;
  @override
  Stream<LlamaBindingChunk> generate(LlamaBindingRequest request) =>
      Stream.value(const LlamaBindingChunk(text: 'hi', finishReason: 'stop'));
  @override
  Future<void> dispose() async => disposed = true;
}

class FakeBinding extends LlamaBinding {
  final paths = <String>[];
  @override
  Future<LlamaBindingModel> load(String path, LlamaLoadParams params) async {
    paths.add(path);
    return FakeModel();
  }
}

final _bytes = utf8.encode('GGUF' * 64);
final _sha = sha256.convert(_bytes).toString();

DeviceModelSpec _spec({String? sha, int? bytes}) => DeviceModelSpec(
  id: 'tiny',
  name: 'Tiny',
  licence: 'MIT',
  licenceUrl: 'https://huggingface.co/acme/tiny',
  repository: 'acme/tiny',
  revision: '0123456789abcdef0123456789abcdef01234567',
  file: 'tiny.gguf',
  sha256: sha ?? _sha,
  bytes: bytes ?? _bytes.length,
  family: 'tiny',
);

/// A hub that answers the model's address with a redirect to its CDN, as the real one does.
class Hub {
  Hub({this.cdn = 'https://us.aws.cdn.hf.co/blob/tiny', List<int>? body, this.announce = true})
    : body = body ?? _bytes;
  final String cdn;
  final List<int> body;
  final bool announce;
  final requests = <Uri>[];

  http.Client client() => MockClient.streaming((request, _) async {
    requests.add(request.url);
    if (request.url.host == 'huggingface.co') {
      return http.StreamedResponse(const Stream.empty(), 302, headers: {'location': cdn});
    }
    return http.StreamedResponse(
      Stream.value(body),
      200,
      contentLength: announce ? body.length : null,
    );
  });
}

void main() {
  late Directory tmp;
  late FakeBinding binding;

  setUp(() async {
    tmp = await Directory.systemTemp.createTemp('demo-models-');
    binding = FakeBinding();
  });
  tearDown(() => tmp.delete(recursive: true));

  LlamaDeviceHost host(DeviceModelSpec spec, Hub hub) => LlamaDeviceHost(
    binding: binding,
    root: () async => tmp.path,
    models: [spec],
    httpClient: hub.client,
    supported: true,
  );

  Future<OnDeviceSession> load(LlamaDeviceHost h, String id) =>
      h.runtime.load(id, const OnDeviceLoadOptions());

  test('after the consent: fetched, checked, kept under the model\'s folder, loaded', () async {
    final spec = _spec();
    final hub = Hub();
    final h = host(spec, hub);
    expect((await h.lookup(spec)).presence, DeviceModelPresence.none);
    h.allowDownload(spec);
    final progress = <double>[];
    final session = await h.runtime.load(
      spec.id,
      OnDeviceLoadOptions(onProgress: (r) => progress.add(r.progress)),
    );
    expect(hub.requests.map((u) => u.host), ['huggingface.co', 'us.aws.cdn.hf.co']);
    expect(hub.requests.first, spec.url);
    expect(binding.paths, hasLength(1));
    expect(p.isWithin(p.join(tmp.path, 'tiny'), binding.paths.single), isTrue);
    expect(await File(binding.paths.single).readAsBytes(), _bytes);
    expect(progress.last, 1);
    expect(session.contextWindowTokens, 2048);
    final disk = await h.lookup(spec);
    expect(disk.presence, DeviceModelPresence.ready);
    expect(disk.bytes, _bytes.length);

    // On the disk now: the next load needs no consent and makes no request.
    hub.requests.clear();
    await load(h, spec.id);
    expect(hub.requests, isEmpty);
    expect(binding.paths, hasLength(2));

    await h.delete(spec);
    expect((await h.lookup(spec)).presence, DeviceModelPresence.none);
    expect(await Directory(p.join(tmp.path, 'tiny')).exists(), isFalse);
  });

  test('guard: without the consent a load makes no request at all', () async {
    final spec = _spec();
    final hub = Hub();
    final h = host(spec, hub);
    await expectLater(load(h, spec.id), throwsA(isA<ModelNotOnDeviceError>()));
    expect(hub.requests, isEmpty);
    expect(binding.paths, isEmpty);
  });

  test('guard: the consent is for one load - a file damaged later is not fetched again', () async {
    final spec = _spec();
    final hub = Hub();
    final h = host(spec, hub);
    h.allowDownload(spec);
    await load(h, spec.id);
    // Another file under the model's name, and no record of its checksum.
    final file = File(binding.paths.single);
    await file.writeAsString('not the model');
    await File('${file.path}.sha256').delete();
    hub.requests.clear();
    binding.paths.clear();
    await expectLater(load(h, spec.id), throwsA(isA<ModelNotOnDeviceError>()));
    expect(hub.requests, isEmpty, reason: 'the first consent does not cover a second download');
    expect(binding.paths, isEmpty, reason: 'the damaged file never reaches the engine');
  });

  test('guard: only the hub and its CDN - a redirect to another host is refused', () async {
    final spec = _spec();
    for (final cdn in [
      'https://models.example.com/tiny.gguf',
      'https://hf.co.example.com/tiny.gguf',
      'https://nothuggingface.co/tiny.gguf',
    ]) {
      final hub = Hub(cdn: cdn);
      final h = host(spec, hub);
      h.allowDownload(spec);
      await expectLater(
        load(h, spec.id),
        throwsA(isA<ModelDownloadError>().having((e) => e.code, 'code', 'host_not_allowed')),
        reason: cdn,
      );
      expect(hub.requests.map((u) => u.host), ['huggingface.co'], reason: 'the redirect unvisited');
      expect(binding.paths, isEmpty);
    }
    expect(deviceModelPolicy(spec, tmp.path).allowedHosts, {'huggingface.co', '*.hf.co'});
  });

  test('guard: not a byte over the model\'s recorded size - announced or not', () async {
    final big = [..._bytes, 0];
    for (final announce in [true, false]) {
      final spec = _spec(sha: sha256.convert(big).toString());
      final hub = Hub(body: big, announce: announce);
      final h = host(spec, hub);
      h.allowDownload(spec);
      await expectLater(
        load(h, spec.id),
        throwsA(isA<ModelDownloadError>().having((e) => e.code, 'code', 'too_large')),
        reason: 'announce: $announce',
      );
      expect(binding.paths, isEmpty);
      expect((await h.lookup(spec)).presence, DeviceModelPresence.none, reason: 'nothing kept');
    }
    for (final spec in curatedDeviceModels) {
      expect(deviceModelPolicy(spec, tmp.path).maxBytes, spec.bytes, reason: spec.id);
    }
  });

  test('guard: a file with another SHA-256 never reaches the engine and is not kept', () async {
    final spec = _spec(sha: 'a' * 64);
    final hub = Hub();
    final h = host(spec, hub);
    h.allowDownload(spec);
    await expectLater(
      load(h, spec.id),
      throwsA(isA<ModelDownloadError>().having((e) => e.code, 'code', 'checksum_mismatch')),
    );
    expect(binding.paths, isEmpty);
    expect((await h.lookup(spec)).presence, DeviceModelPresence.none);
  });

  test('guard: the person\'s own file is a path - an address is never fetched for it', () async {
    final spec = _spec();
    final hub = Hub();
    final h = host(spec, hub);
    // Even right after a consent for an offered model.
    h.allowDownload(spec);
    await expectLater(
      load(h, 'https://huggingface.co/acme/other/resolve/main/other.gguf'),
      throwsA(isA<ModelDownloadError>()),
    );
    expect(hub.requests, isEmpty);
    expect(binding.paths, isEmpty);

    final own = File(p.join(tmp.path, 'mine.gguf'));
    await own.writeAsBytes(_bytes);
    await load(h, own.path);
    expect(binding.paths, [own.path]);
    expect(hub.requests, isEmpty);
  });

  test('guard: every file of a model is under <root>/<its id>', () async {
    final spec = _spec();
    final policy = deviceModelPolicy(spec, tmp.path);
    expect(policy.directory, p.join(tmp.path, 'tiny'));
    final ids = curatedDeviceModels.map((m) => m.id).toSet();
    expect(ids, hasLength(curatedDeviceModels.length), reason: 'a folder per model');
    for (final id in ids) {
      expect(RegExp(r'^[a-z0-9][a-z0-9.-]*$').hasMatch(id), isTrue, reason: id);
      expect(id.contains('..'), isFalse, reason: id);
    }
  });

  test('a stopped download keeps its part, and delete removes it', () async {
    final spec = _spec();
    final h = host(spec, Hub());
    final dir = Directory(p.join(tmp.path, 'tiny'));
    await dir.create(recursive: true);
    await File(p.join(dir.path, 'abc-tiny.gguf.part')).writeAsBytes(_bytes.sublist(0, 100));
    await File(p.join(dir.path, 'abc-tiny.gguf.part.json')).writeAsString('{}');
    final disk = await h.lookup(spec);
    expect(disk.presence, DeviceModelPresence.partial);
    expect(disk.bytes, 100);
    await h.delete(spec);
    expect(await dir.exists(), isFalse);
  });

  test('guard: delete touches only an offered model\'s folder', () async {
    final h = host(_spec(), Hub());
    final other = Directory(p.join(tmp.path, 'keep'));
    await other.create();
    await h.delete(
      const DeviceModelSpec(
        id: 'keep',
        name: 'x',
        licence: 'MIT',
        licenceUrl: '',
        repository: 'a/b',
        revision: 'r',
        file: 'f',
        sha256: '',
        bytes: 1,
        family: 'x',
      ),
    );
    expect(await other.exists(), isTrue);
  });

  test('guard: a device the engine has no build for never reaches it', () async {
    final h = LlamaDeviceHost(binding: binding, root: () async => tmp.path, supported: false);
    expect(h.runtime.supported, isFalse);
    // An offered model and a file of the person's own alike.
    for (final id in [curatedDeviceModels.first.id, '${tmp.path}/mine.gguf']) {
      await expectLater(
        h.runtime.load(id, const OnDeviceLoadOptions()),
        throwsA(isA<UnsupportedError>()),
        reason: id,
      );
    }
    expect(binding.paths, isEmpty);
    expect(llamaAbiSupported(Abi.androidArm64), isTrue);
    expect(llamaAbiSupported(Abi.linuxX64), isTrue);
    expect(llamaAbiSupported(Abi.androidArm), isFalse, reason: '32-bit ARM has no llama.cpp build');
    expect(llamaAbiSupported(Abi.androidIA32), isFalse);
  });

  test('the offered models: pinned by revision, hash and size, from the hub, licence named', () {
    expect(curatedDeviceModels, isNotEmpty);
    for (final m in curatedDeviceModels) {
      expect(m.url.scheme, 'https', reason: m.id);
      expect(m.url.host, 'huggingface.co', reason: m.id);
      expect(hostAllowed(m.url.host, deviceModelHosts), isTrue);
      expect(RegExp(r'^[0-9a-f]{40}$').hasMatch(m.revision), isTrue, reason: 'a commit: ${m.id}');
      expect(m.url.path, '/${m.repository}/resolve/${m.revision}/${m.file}');
      expect(RegExp(r'^[0-9a-f]{64}$').hasMatch(m.sha256), isTrue, reason: m.id);
      // About 4B parameters and up (README): at 4 bits a weight that is 2 GB and more. A smaller
      // model did not call a tool through the agent's loop, and the demo does not offer one.
      expect(m.bytes, greaterThan(2 * 1000 * 1000 * 1000), reason: m.id);
      expect(m.file.endsWith('.gguf'), isTrue);
      expect(m.file, contains('Q4_K_M'), reason: m.id);
      // Any licence, named as the card names it, with a page to read it on (the consent links it).
      expect(m.licence.trim(), isNotEmpty, reason: m.id);
      expect(Uri.parse(m.licenceUrl).scheme, 'https', reason: m.id);
      // The id is the model's folder: a plain name.
      expect(RegExp(r'^[a-z0-9]+(-[a-z0-9]+)*$').hasMatch(m.id), isTrue, reason: m.id);
    }
    expect(curatedDeviceModels.map((m) => m.sha256).toSet(), hasLength(curatedDeviceModels.length));
  });

  test('the offered models: each ran in CI or comes in through a smaller one of its family', () {
    final byId = {for (final m in curatedDeviceModels) m.id: m};
    // What flutter-on-device.yml's runner holds (14 GB of disk, 16 GB of memory): a model it ran.
    const runnerBytes = 8 * 1000 * 1000 * 1000;
    final families = <String>{};
    for (final m in curatedDeviceModels) {
      final via = m.checkedVia;
      if (via == null) {
        expect(m.bytes, lessThan(runnerBytes), reason: '${m.id} ran on the runner');
        families.add(m.family);
        continue;
      }
      final checked = byId[via];
      expect(checked, isNotNull, reason: '${m.id} comes in through a model that is offered');
      expect(checked!.checkedVia, isNull, reason: '${m.id}: through one that ran itself');
      expect(checked.family, m.family, reason: '${m.id}: the same template and tool-call format');
      expect(checked.bytes, lessThan(m.bytes), reason: '${m.id}: a SMALLER one of its family');
    }
    for (final m in curatedDeviceModels) {
      expect(families, contains(m.family), reason: '${m.id}: its family ran in CI');
    }
    // The default of flutter-on-device.yml's "Real tool call" is one of them.
    final workflow = File('../../.github/workflows/flutter-on-device.yml').readAsStringSync();
    final pinned = RegExp(r'TOOL_MODEL_SHA256: ([0-9a-f]{64})').firstMatch(workflow)!.group(1);
    expect(
      curatedDeviceModels.where((m) => m.sha256 == pinned && m.checkedVia == null),
      hasLength(1),
    );
  });
}
