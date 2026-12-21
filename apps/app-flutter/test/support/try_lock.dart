// Asks for the migration lock beside the old database, waiting at most <ms> milliseconds (`dart
// run test/support/try_lock.dart <old database> <ms>`): prints `busy` when another process holds
// it, `got` when it was free (and lets it go).

// ignore_for_file: avoid_print

import 'dart:async';

import 'package:dudko_agent_flutter/migration.dart';

Future<void> main(List<String> a) async {
  try {
    final lease = await MigrationLock.beside(
      a[0],
    ).acquire(timeout: Duration(milliseconds: int.parse(a[1])));
    await lease.release();
    print('got');
  } on TimeoutException {
    print('busy');
  }
}
