// The lock between the windows of a browser: a Web Lock (`navigator.locks`), exclusive, named after
// the old database. It is held until [HeldFile.release] and given back by the browser when the tab
// that holds it goes away - closed, crashed, killed - so nothing is ever left behind, and nothing
// has to be taken over.
//
// This is the lock of the move and of whatever must not run beside it (the start-up of a window,
// a "Delete everything"); it is not the lock of a run (`WebSessionLock`, which is the host's).

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:web/web.dart' as web;

import 'lock.dart';

String lockKey(String path) => path;

/// The name of the Web Lock for the old database [path].
String webLockName(String path) => 'dudko-agent:migrate:$path';

/// Whether this context has Web Locks (a secure context of a browser that has them).
bool webLocksAvailable() {
  final navigator = globalContext.getProperty<JSObject?>('navigator'.toJS);
  return navigator?.getProperty<JSAny?>('locks'.toJS) != null;
}

/// The Web Lock of [path], waited for until [deadline] (for as long as it takes when null).
/// [heartbeat] and [staleAfter] are for a file: a Web Lock needs neither.
Future<HeldFile> lockFile(
  String path,
  DateTime? deadline,
  Duration heartbeat,
  Duration staleAfter,
) async {
  if (!webLocksAvailable()) {
    throw UnsupportedError(
      'There are no Web Locks here (a secure context of a current browser has them): the old '
      'database is not moved without a lock between the windows of the app.',
    );
  }
  final controller = web.AbortController();
  var timedOut = false;
  Timer? timer;
  if (deadline != null) {
    final left = deadline.difference(DateTime.now());
    timer = Timer(left.isNegative ? Duration.zero : left, () {
      timedOut = true;
      controller.abort();
    });
  }
  final got = Completer<_Held>();
  final free = Completer<void>();
  late final Future<void> settled;
  JSAny? granted(web.Lock? lock) {
    timer?.cancel();
    got.complete(_Held(free, () => settled));
    // Held until `release`: the browser takes the lock back when this promise settles.
    return free.future.toJS;
  }

  settled = web.window.navigator.locks
      .request(
        webLockName(path),
        web.LockOptions(mode: 'exclusive', signal: controller.signal),
        granted.toJS,
      )
      .toDart
      .then<void>(
        (_) {},
        onError: (Object error) {
          timer?.cancel();
          if (got.isCompleted) return;
          got.completeError(
            timedOut ? TimeoutException('another migration holds the lock') : error,
          );
        },
      );
  return got.future;
}

HeldFile nothing() => _Nothing();

class _Held implements HeldFile {
  _Held(this._free, this._settled);

  final Completer<void> _free;
  final Future<void> Function() _settled;

  @override
  Future<void> release() async {
    if (!_free.isCompleted) _free.complete();
    await _settled();
  }
}

class _Nothing implements HeldFile {
  @override
  Future<void> release() async {}
}
