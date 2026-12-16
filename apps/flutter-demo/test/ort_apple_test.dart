// ONNX Runtime for iOS and macOS (tool/ort_apple.sh, run by Runner's "ONNX Runtime" build phase):
// Microsoft's NuGet package only, pinned by size and SHA-256, every file it hands Xcode checked
// against its own pin. A `guard:` test per line; with DUDKO_ORT_NUPKG naming the real package,
// the whole path runs too.
@TestOn('linux || mac-os')
library;

import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_demo/search/device/engine_native.dart';
import 'package:dudko_agent_demo/search/device/ort_ffi.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

const _script = 'tool/ort_apple.sh';
const _nupkgName = 'microsoft.ml.onnxruntime.1.31.1.nupkg';

String _pin(String name) {
  final m = RegExp('^$name=(.+)\$', multiLine: true).firstMatch(File(_script).readAsStringSync());
  if (m == null) throw StateError('no $name in $_script');
  return m.group(1)!.replaceAll('"', '');
}

Future<ProcessResult> _run(Directory cache, List<String> args, {bool offline = true}) =>
    Process.run(
      'bash',
      [_script, ...args],
      environment: {'DUDKO_ORT_CACHE': cache.path, if (offline) 'DUDKO_ORT_OFFLINE': '1'},
    );

Future<String> _sha(String path) async => sha256.convert(await File(path).readAsBytes()).toString();

void main() {
  late Directory tmp;
  late Directory cache;
  setUp(() async {
    tmp = await Directory.systemTemp.createTemp('ort-apple');
    cache = Directory(p.join(tmp.path, 'cache'));
  });
  tearDown(() => tmp.delete(recursive: true));

  test('guard: the package comes from api.nuget.org over https only, by its pinned version', () {
    final s = File(_script).readAsStringSync();
    expect(
      s,
      contains(
        'NUPKG_URL="https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/'
        r'${ORT_VERSION}/microsoft.ml.onnxruntime.${ORT_VERSION}.nupkg"',
      ),
    );
    expect(_pin('ORT_VERSION'), '1.31.1');
    expect(s, contains("--proto '=https' --proto-redir '=https'"));
  });

  test('guard: the pins are those of Microsoft.ML.OnnxRuntime 1.31.1', () {
    expect(_pin('NUPKG_SIZE'), '159626394');
    expect(
      _pin('NUPKG_SHA256'),
      '6871ccbc97f3d5bdb4095a1dcec33aa78d56f6ed8de5980ef5fa1d9f2e7c679a',
    );
    expect(_pin('XCF_SHA256'), 'd871ff5f3fa0beef014d5baff965ac6ba5c2724d37b2de2d738d8bc78fcca3a4');
    expect(
      _pin('IOS_DEVICE_SHA256'),
      'cbf2b79f184d429f0bc628448264be2da2fa3fd92a656681cf522b5c3f1c6ed1',
    );
    expect(
      _pin('IOS_SIM_SHA256'),
      'd51b1dc93d499b1cceac2238739eebf3539a9e6f370d21f4608d115dc48a422e',
    );
    expect(
      _pin('MACOS_SHA256'),
      '2685dc296147c47b0dbd8e0615547b12fc0c445d158d1f374cbd0705d9626fdc',
    );
  });

  test('guard: no package and no download: the build fails', () async {
    final r = await _run(cache, ['macos', p.join(tmp.path, 'out', 'libonnxruntime.dylib')]);
    expect(r.exitCode, isNot(0));
    expect(r.stderr, contains('downloading is off'));
    expect(File(p.join(tmp.path, 'out', 'libonnxruntime.dylib')).existsSync(), isFalse);
  });

  test('guard: a cached package that is not its pinned self is deleted, never read', () async {
    await cache.create(recursive: true);
    final fake = File(p.join(cache.path, _nupkgName));
    await fake.writeAsString('not the package');
    final r = await _run(cache, ['ios', 'iphoneos', p.join(tmp.path, 'libonnxruntime.a')]);
    expect(r.exitCode, isNot(0));
    expect(r.stderr, contains('is not the pinned package'));
    expect(fake.existsSync(), isFalse);
    expect(File(p.join(tmp.path, 'libonnxruntime.a')).existsSync(), isFalse);
  });

  test('guard: a cached library that is not its pinned self is not used', () async {
    for (final (name, args) in [
      ('iphoneos-libonnxruntime.a', ['ios', 'iphoneos', p.join(tmp.path, 'a')]),
      ('iphonesimulator-libonnxruntime.a', ['ios', 'iphonesimulator', p.join(tmp.path, 'b')]),
      ('libonnxruntime.dylib', ['macos', p.join(tmp.path, 'c')]),
    ]) {
      final planted = File(p.join(cache.path, '1.31.1', name));
      await planted.create(recursive: true);
      await planted.writeAsString('planted');
      final r = await _run(cache, args);
      expect(r.exitCode, isNot(0), reason: name);
      expect(File(args.last).existsSync(), isFalse, reason: name);
      expect(planted.existsSync(), isFalse, reason: name);
    }
  });

  test('guard: a cached package of the right size but other bytes is deleted', () async {
    await cache.create(recursive: true);
    final fake = File(p.join(cache.path, _nupkgName));
    final raf = await fake.open(mode: FileMode.write);
    await raf.truncate(int.parse(_pin('NUPKG_SIZE')));
    await raf.close();
    final r = await _run(cache, ['macos', p.join(tmp.path, 'libonnxruntime.dylib')]);
    expect(r.exitCode, isNot(0));
    expect(r.stderr, contains('is not the pinned package'));
    expect(fake.existsSync(), isFalse);
  });

  test('guard: an output already there that is not its pinned self is not kept', () async {
    final out = File(p.join(tmp.path, 'libonnxruntime.a'));
    await out.writeAsString('stale');
    final r = await _run(cache, ['ios', 'iphoneos', out.path]);
    expect(r.exitCode, isNot(0));
  });

  test('guard: only the two iOS platforms and macOS', () async {
    for (final (args, says) in [
      (['ios', 'watchos', p.join(tmp.path, 'x')], "no library for the platform 'watchos'"),
      (['ios', 'iphoneos'], 'usage'),
      (['macos'], 'usage'),
      (['tvos', p.join(tmp.path, 'x')], 'usage'),
      (<String>[], 'usage'),
    ]) {
      final r = await _run(cache, args);
      expect(r.exitCode, isNot(0), reason: '$args');
      expect(r.stderr, contains(says), reason: '$args');
    }
  });

  test('where the library is on each system', () {
    String? at(String os) => ortLibraryPathFor(os: os, executable: '/app/Contents/MacOS/Runner');
    expect(at('macos'), '/app/Contents/Frameworks/libonnxruntime.dylib');
    expect(at('ios'), ortInProcess);
    expect(at('linux'), '/app/Contents/MacOS/lib/libonnxruntime.so');
    expect(at('windows'), p.join('/app/Contents/MacOS', 'onnxruntime.dll'));
    expect(at('android'), 'libonnxruntime.so');
    expect(at('fuchsia'), isNull);
  });

  final nupkg = Platform.environment['DUDKO_ORT_NUPKG'];
  test(
    'the real package: each platform gets its pinned file, and again from the cache',
    () async {
      await cache.create(recursive: true);
      await Link(p.join(cache.path, _nupkgName)).create(nupkg!);
      final outs = {
        p.join(tmp.path, 'device.a'): ['ios', 'iphoneos'],
        p.join(tmp.path, 'sim.a'): ['ios', 'iphonesimulator'],
        p.join(tmp.path, 'Frameworks', 'libonnxruntime.dylib'): ['macos'],
      };
      final want = {
        'device.a': _pin('IOS_DEVICE_SHA256'),
        'sim.a': _pin('IOS_SIM_SHA256'),
        'libonnxruntime.dylib': _pin('MACOS_SHA256'),
      };
      for (final round in [1, 2]) {
        for (final e in outs.entries) {
          final r = await _run(cache, [...e.value, e.key]);
          expect(r.exitCode, 0, reason: '$round ${e.value} ${r.stderr}');
          expect(await _sha(e.key), want[p.basename(e.key)], reason: '$round ${e.value}');
        }
      }
    },
    skip: nupkg == null ? 'needs DUDKO_ORT_NUPKG (the real package)' : null,
    timeout: const Timeout(Duration(minutes: 3)),
  );
}
