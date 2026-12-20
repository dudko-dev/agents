// One backend the app's stores hold for the whole life of the app, over a backend that can be
// replaced (the database emptied by "Delete everything on this device" is closed, its files
// removed and a new one opened). A store keeps what it learnt of a backend by the backend's
// identity (the chat list's `seen` state), so what they hold must not change when the database
// does. Pure Dart: no Flutter, no SQLite.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show StorageBackend, StorageNotice;

class SwappableBackend implements StorageBackend {
  SwappableBackend(StorageBackend first) : _current = first {
    _listen(first);
  }

  StorageBackend _current;
  StreamSubscription<StorageNotice>? _sub;
  final _notices = StreamController<StorageNotice>.broadcast(sync: true);

  /// While a backend is being replaced a call waits for the new one.
  Completer<void>? _swapping;
  bool _closed = false;

  /// The backend under this one now.
  StorageBackend get current => _current;

  void _listen(StorageBackend backend) {
    unawaited(_sub?.cancel());
    _sub = backend.notices.listen(_notices.add);
  }

  @override
  Stream<StorageNotice> get notices => _notices.stream;

  @override
  Future<Object?> call(String op, Map<String, Object?> args) async {
    while (true) {
      final wait = _swapping;
      if (wait == null) break;
      await wait.future;
    }
    if (_closed) throw StateError('the storage is closed');
    return _current.call(op, args);
  }

  /// Replace the backend: [replace] is given the one that is going (to close it and whatever
  /// else it does) and returns the new one. Calls that come meanwhile wait for it. When [replace]
  /// throws, nothing is replaced and the calls go on to the one that was.
  Future<void> swap(Future<StorageBackend> Function(StorageBackend old) replace) async {
    if (_closed) throw StateError('the storage is closed');
    final done = Completer<void>();
    _swapping = done;
    try {
      final next = await replace(_current);
      _current = next;
      _listen(next);
    } finally {
      _swapping = null;
      done.complete();
    }
  }

  @override
  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    await _sub?.cancel();
    await _current.close();
    await _notices.close();
  }
}
