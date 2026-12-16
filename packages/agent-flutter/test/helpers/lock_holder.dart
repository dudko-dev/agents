// A second INSTANCE of the app for `test/file_sync_test.dart`: a plain Dart process on the file
// platform (no Flutter), started by the test, killed by it.
//
//   lock_holder.dart <dir> hold <name>         take the lock, say "held" (or "busy"), keep it until
//                                              a line "release" (or until killed)
//   lock_holder.dart <dir> try <name>          say "held" or "busy", then let go
//   lock_holder.dart <dir> post <channel> <n>  post n messages {"i": k}, say "posted"
//                                              once they are all on disk, and exit

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/src/sync/file_sync.dart';

Future<void> main(List<String> args) async {
  final tab = fileSyncTab(Directory(args[0]));
  switch (args[1]) {
    case 'hold':
      final hold = await tab.locks!.tryAcquire(args[2]);
      stdout.writeln(hold == null ? 'busy' : 'held');
      if (hold == null) exit(0);
      await for (final line in stdin.transform(utf8.decoder).transform(const LineSplitter())) {
        if (line == 'release') {
          await hold.release();
          stdout.writeln('released');
          exit(0);
        }
      }
    case 'try':
      final hold = await tab.locks!.tryAcquire(args[2]);
      stdout.writeln(hold == null ? 'busy' : 'held');
      await hold?.release();
      exit(0);
    case 'post':
      final hub = tab.hubOf(args[2])!;
      for (var i = 0; i < int.parse(args[3]); i += 1) {
        hub.post({'i': i});
      }
      // A post returns before its file is written: wait for the files, not for a guessed time (a
      // fixed 300 ms lost messages on a CI runner where each fsync took tens of milliseconds).
      await flushFileSync();
      stdout.writeln('posted');
      await stdout.flush();
      exit(0);
  }
}
