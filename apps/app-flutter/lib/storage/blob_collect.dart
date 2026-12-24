// The bytes of deleted files. A delete takes a file's reference off its blob and leaves the
// bytes; the store's `blobs.collect` removes what nothing refers to and nothing used in the last 24
// hours. So what a delete releases now goes at a start a day or more later, and a blob something
// refers to, or one just written that nothing refers to yet, is never removed: the store decides,
// this only asks. Pure Dart: no Flutter.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show StorageBackend, StorageNotice;

/// Calls `blobs.collect` on [backend] at a quiet moment: once, [afterStart] after it was made, and
/// [afterDelete] after something is deleted. A call that fails is left for the next one.
class BlobCollector {
  BlobCollector(
    this.backend, {
    Duration afterStart = const Duration(seconds: 10),
    this.afterDelete = const Duration(seconds: 30),
  }) {
    _notices = backend.notices.listen((n) {
      if (n.op == 'delete') _in(afterDelete);
    });
    _in(afterStart);
  }

  final StorageBackend backend;
  final Duration afterDelete;
  late final StreamSubscription<StorageNotice> _notices;
  Timer? _due;

  // One is waiting at a time, and a later delete does not put it off.
  void _in(Duration after) {
    _due ??= Timer(after, () {
      _due = null;
      unawaited(_collect());
    });
  }

  Future<void> _collect() async {
    try {
      await backend.call('blobs.collect', const {});
    } catch (_) {
      // Closed, busy, or full: the next start asks again.
    }
  }

  void dispose() {
    _due?.cancel();
    unawaited(_notices.cancel());
  }
}
