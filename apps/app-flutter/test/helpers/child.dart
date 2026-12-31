// A process of this package (a second window of the app, as far as the files go), its lines of
// output waited for.
//
// Its script is compiled once per run of the tests and started from that. `dart run` compiles anew
// each time, a dozen seconds of processor: on a loaded machine it took over a minute, and a test
// that started two of them ran out of its time.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

Directory? _compiledIn;
final _compiled = <String, Future<String>>{};

/// [script] compiled to kernel (a script of this kind uses no native library).
Future<String> _kernel(String script) => _compiled[script] ??= () async {
  final dir = _compiledIn ??= Directory.systemTemp.createTempSync('agent-app-child-');
  final out = p.join(dir.path, '${p.basenameWithoutExtension(script)}.dill');
  final r = await Process.run('dart', ['compile', 'kernel', script, '-o', out]);
  if (r.exitCode != 0) throw StateError('cannot compile $script: ${r.stdout} ${r.stderr}');
  return out;
}();

/// Remove what was compiled: `tearDownAll` of a file that starts a process.
void deleteCompiled() {
  _compiledIn?.deleteSync(recursive: true);
  _compiledIn = null;
  _compiled.clear();
}

class Child {
  Child._(this.process) {
    process.stdout.transform(utf8.decoder).transform(const LineSplitter()).listen((l) {
      lines.add(l);
      for (final w in [..._waiting]) {
        if (w.$1 == l) {
          _waiting.remove(w);
          w.$2.complete();
        }
      }
    });
    process.stderr.transform(utf8.decoder).listen(errors.write);
  }

  final Process process;
  final lines = <String>[];
  final errors = StringBuffer();
  final _waiting = <(String, Completer<void>)>[];

  static Future<Child> start(String script, List<String> args) async {
    final child = Child._(await Process.start('dart', [await _kernel(script), ...args]));
    // A test that fails leaves no process behind.
    addTearDown(() => child.process.kill());
    return child;
  }

  /// Wait for the line [line] (as soon as it was printed, or now if it has been).
  Future<void> saw(String line) {
    if (lines.contains(line)) return Future.value();
    final c = Completer<void>();
    _waiting.add((line, c));
    return c.future.timeout(
      const Duration(seconds: 120),
      onTimeout: () => throw StateError('no "$line" from the process; it said $lines, $errors'),
    );
  }

  Future<int> get exitCode => process.exitCode;
}

/// What `try_lock.dart` says about the lock beside [old]: `busy` or `got`.
Future<String> tryLock(String old, {int ms = 700}) async {
  final r = await Process.run('dart', [await _kernel('test/support/try_lock.dart'), old, '$ms']);
  if (r.exitCode != 0) throw StateError('try_lock failed: ${r.stdout} ${r.stderr}');
  return (r.stdout as String).trim();
}
