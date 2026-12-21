// A second window of the app, as far as the old database's lock is concerned: a process that holds
// the migration lock beside the old database until told to let go (`dart run
// test/support/hold_lock.dart <old database> <stop file>`). Prints `locked` when it has it.

import 'dart:async';
import 'dart:io';

import 'package:dudko_agent_flutter/migration.dart';

Future<void> main(List<String> a) async {
  // Never outlives the test that started it, whatever became of that test.
  final guard = Timer(const Duration(minutes: 5), () => exit(2));
  final lease = await MigrationLock.beside(a[0]).acquire();
  stdout.writeln('locked');
  while (!File(a[1]).existsSync()) {
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
  await lease.release();
  guard.cancel();
  stdout.writeln('released');
}
