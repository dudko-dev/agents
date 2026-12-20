// A process that holds the migration's lock until told to let go (`dart run
// test/support/hold_lock.dart <old database> <stop file>`): prints `locked` when it has it.

import 'dart:io';

import 'package:dudko_agent_flutter/migration.dart';

Future<void> main(List<String> a) async {
  final lease = await MigrationLock.beside(a[0]).acquire();
  stdout.writeln('locked');
  while (!File(a[1]).existsSync()) {
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
  await lease.release();
}
