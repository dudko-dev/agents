// The Web Locks API as a function: a lock held while a body runs, in one tab at a time across every
// tab, window and worker of the origin; the browser frees a closed or crashed tab's locks.
//
// What it is for: a section no two tabs may be in together (the move of an older store's data, a
// session's run) - the contract's operations never need it (a call is one IndexedDB transaction).
import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:web/web.dart';

/// Whether this context has Web Locks (a secure context of a browser that has them).
bool webLocksAvailable() {
  if (!globalContext.has('navigator')) return false;
  final nav = globalContext.getProperty<JSObject>('navigator'.toJS);
  return nav.has('locks');
}

/// Runs [body] holding the lock [name] and answers what it answers; the lock is released when it
/// finishes, by an error too. An exclusive lock (the default) is held by one holder; a [shared]
/// one by any number, never beside an exclusive one.
///
/// With [ifAvailable], a lock someone else holds is not waited for: [body] does not run and the
/// answer is null (so is the answer of a body that answers null: tell them apart by what the body
/// returns, e.g. a record).
Future<T?> withWebLock<T>(
  String name,
  Future<T> Function() body, {
  bool ifAvailable = false,
  bool shared = false,
}) {
  final result = Completer<T?>();
  // What the body answered (or failed with) is kept until the browser has taken the lock back: the
  // answer of this function is "done and released", never "done, the lock still held".
  T? value;
  Object? failure;
  StackTrace? failureTrace;
  JSAny? granted(Lock? lock) {
    if (lock == null) return null;
    return (() async {
      try {
        value = await body();
      } catch (e, s) {
        failure = e;
        failureTrace = s;
      }
    })().toJS;
  }

  void settle() {
    if (result.isCompleted) return;
    final e = failure;
    if (e != null) {
      result.completeError(e, failureTrace);
    } else {
      result.complete(value);
    }
  }

  try {
    window.navigator.locks
        .request(
          name,
          LockOptions(mode: shared ? 'shared' : 'exclusive', ifAvailable: ifAvailable),
          granted.toJS,
        )
        .toDart
        .then<void>(
          (_) => settle(),
          onError: (Object e) {
            if (!result.isCompleted) result.completeError(e);
          },
        );
  } catch (e) {
    if (!result.isCompleted) result.completeError(e);
  }
  return result.future;
}
