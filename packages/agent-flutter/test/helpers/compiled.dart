// A script of the tests run as another process (a second window of the app, as far as the files
// go), compiled once per test file and started from that. `dart run` compiles anew at each start, a
// dozen seconds of processor: on a loaded machine a test that starts two ran out of its time.
//
// Only for a script with no native library: one that opens SQLite needs `dart run` for it.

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
final _compiled = <String, Future<String>>{};

/// [script] compiled to kernel: what [dartExecutable] is started with.
Future<String> compiled(String script) => _compiled[script] ??= () async {
  final dir = _dir ??= Directory.systemTemp.createTempSync('agent-flutter-child-');
  final out = p.join(dir.path, '${p.basenameWithoutExtension(script)}.dill');
  final r = await Process.run(dartExecutable, ['compile', 'kernel', script, '-o', out]);
  if (r.exitCode != 0) throw StateError('cannot compile $script: ${r.stdout} ${r.stderr}');
  return out;
}();

/// Remove what was compiled: `tearDownAll` of a file that calls [compiled].
void deleteCompiled() {
  _dir?.deleteSync(recursive: true);
  _dir = null;
  _compiled.clear();
}
