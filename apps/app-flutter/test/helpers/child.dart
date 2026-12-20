// A process of this package run by `dart run` (a second window of the app, as far as the files go),
// its lines of output waited for.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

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
    final child = Child._(await Process.start('dart', ['run', script, ...args]));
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
  final r = await Process.run('dart', ['run', 'test/support/try_lock.dart', old, '$ms']);
  if (r.exitCode != 0) throw StateError('try_lock failed: ${r.stdout} ${r.stderr}');
  return (r.stdout as String).trim();
}
