// A script of the tests run as another process (a second window of the app, as far as the files
// go), compiled once per test file and started from that. `dart run` compiles anew at each start, a
// dozen seconds of processor: on a loaded machine a test that starts two ran out of its time.
//
// A script with a native library (SQLite), and any script started beside one, is run as
// `dart run <its kernel file>` ([compiledRun]), never as `dart run <script.dart>`. The latter
// copies the libraries to a directory of its own under the system's temporary one, writes their
// paths into `.dart_tool/native_assets.yaml` - one file for the whole package - and starts a VM
// that reads that file as it compiles the script. Another `dart run` of the package in between (test
// files run side by side) replaces the file: the script then has the other's paths, which are
// deleted as the other ends, and fails with "Failed to load dynamic library
// '/tmp/dart_native_assets_…/lib/libsqlite3.so'". Given a kernel file, `dart run` puts the paths of
// its own directory into what it runs, and that reads no shared file.

import 'dart:io';

import 'package:path/path.dart' as p;

/// The SDK's `dart`: the one of the Flutter that runs the tests, else the one on the path.
String get dartExecutable {
  final root = Platform.environment['FLUTTER_ROOT'];
  if (root != null) {
    final exe = File('$root/bin/cache/dart-sdk/bin/dart${Platform.isWindows ? '.exe' : ''}');
    if (exe.existsSync()) return exe.path;
  }
  return 'dart';
}

Directory? _dir;
Directory? _runDir;
final _compiled = <String, Future<String>>{};
final _compiledRun = <String, Future<String>>{};

Future<String> _kernel(String script, Directory dir) async {
  final out = p.join(dir.path, '${p.basenameWithoutExtension(script)}.dill');
  final r = await Process.run(dartExecutable, ['compile', 'kernel', script, '-o', out]);
  if (r.exitCode != 0) throw StateError('cannot compile $script: ${r.stdout} ${r.stderr}');
  return out;
}

/// [script], which needs no native library, compiled to kernel: what [dartExecutable] is started
/// with.
Future<String> compiled(String script) => _compiled[script] ??= _kernel(
  script,
  _dir ??= Directory.systemTemp.createTempSync('agent-flutter-child-'),
);

/// What [dartExecutable] is started with to run [script] with the package's native libraries,
/// before the script's own arguments.
Future<List<String>> compiledRun(String script) async => [
  'run',
  // Inside the package: `dart run` finds the build hooks from where the file is.
  await (_compiledRun[script] ??= _kernel(
    script,
    _runDir ??= Directory('.dart_tool').absolute.createTempSync('test-child-'),
  )),
];

/// Remove what was compiled: `tearDownAll` of a file that calls [compiled] or [compiledRun].
void deleteCompiled() {
  for (final dir in [_dir, _runDir]) {
    dir?.deleteSync(recursive: true);
  }
  _dir = _runDir = null;
  _compiled.clear();
  _compiledRun.clear();
}
