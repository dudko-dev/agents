// The session lock and the relay in a BROWSER (Flutter web): what the browser core uses - the
// Web Locks API (`navigator.locks`) and `BroadcastChannel` - with the same lock and channel names
// and the same message shapes, so a Flutter web tab and a tab of the TypeScript core on one origin
// with one database name see each other's runs. A closed or crashed tab's locks are freed by the
// browser.

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:web/web.dart' as web;

/// This tab, on the page's Web Locks and BroadcastChannel (either absent: that part is off).
SyncTab webSyncTab({String? id}) {
  final hasLocks = (web.window.navigator as JSObject).has('locks');
  final hasChannel = web.window.has('BroadcastChannel');
  return SyncTab(
    id: id,
    locks: hasLocks ? WebSessionLock() : null,
    channels: hasChannel ? WebSyncChannel.new : null,
  );
}

/// Web Locks: an exclusive lock held until [SessionHold.release].
class WebSessionLock implements SessionLock {
  web.LockManager get _locks => web.window.navigator.locks;

  Future<SessionHold?> _request(String name, web.LockOptions options) {
    final got = Completer<SessionHold?>();
    final free = Completer<void>();
    late final Future<void> settled;
    JSAny? granted(web.Lock? lock) {
      if (lock == null) {
        got.complete(null);
        return null;
      }
      // Held until `release`: the lock goes back when this promise settles.
      got.complete(
        _WebHold(name, () {
          if (!free.isCompleted) free.complete();
          return settled;
        }),
      );
      return free.future.toJS;
    }

    settled = _locks
        .request(name, options, granted.toJS)
        .toDart
        .then<void>(
          (_) {},
          onError: (Object err) {
            if (!got.isCompleted) got.completeError(err);
          },
        );
    return got.future;
  }

  @override
  Future<SessionHold?> tryAcquire(String name) =>
      _request(name, web.LockOptions(mode: 'exclusive', ifAvailable: true));

  @override
  Future<SessionHold> acquire(String name, {AbortSignal? signal}) async {
    if (signal?.aborted == true) throw signal!.reason ?? AbortError();
    final controller = web.AbortController();
    final remove = signal?.addListener(() => controller.abort());
    try {
      final hold = await _request(
        name,
        web.LockOptions(mode: 'exclusive', signal: controller.signal),
      );
      return hold!;
    } catch (err) {
      if (signal?.aborted == true) throw signal!.reason ?? AbortError();
      rethrow;
    } finally {
      remove?.call();
    }
  }

  @override
  Future<bool?> heldExclusively(String name) async {
    try {
      final state = await _locks.query().toDart;
      for (final l in state.held.toDart) {
        if (l.name == name && l.mode != 'shared') return true;
      }
      return false;
    } catch (_) {
      return null;
    }
  }
}

class _WebHold implements SessionHold {
  _WebHold(this.name, this._release);
  @override
  final String name;
  final Future<void> Function() _release;
  Future<void>? _released;
  @override
  Future<void> release() => _released ??= _release();
}

/// A `BroadcastChannel`: what crosses is a structured clone of plain JSON.
class WebSyncChannel implements SyncChannel {
  WebSyncChannel(String name) : _channel = web.BroadcastChannel(name);
  final web.BroadcastChannel _channel;

  @override
  void post(Object? message) => _channel.postMessage(message.jsify());

  @override
  set onMessage(void Function(Object? data)? handler) {
    _channel.onmessage = handler == null
        ? null
        : ((web.MessageEvent e) => handler(_plain(e.data.dartify()))).toJS;
  }

  @override
  void close() => _channel.close();
}

// What `dartify` gives, as the JSON values the rest of `sync/` reads: string keys, whole numbers
// as `int` (a JS number arrives as a `double` on WebAssembly).
Object? _plain(Object? v) {
  if (v is Map) return {for (final e in v.entries) '${e.key}': _plain(e.value)};
  if (v is List) return [for (final x in v) _plain(x)];
  if (v is double && v.isFinite && v == v.truncateToDouble() && v.abs() <= 9007199254740991) {
    return v.toInt();
  }
  return v;
}

/// The platform's tab: this page's.
Future<SyncTab> platformSyncTab(String dbName) async => _tab ??= webSyncTab();
SyncTab? _tab;
