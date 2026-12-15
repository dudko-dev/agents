// The in-memory platform of `sync/`: an "origin" in one Dart isolate whose tabs share one lock
// table and one set of broadcast channels. Tests run several tabs side by side with it (and kill
// one mid-run); a single-instance app (a phone) uses one tab of it: its runs of one session are
// still kept apart, nothing is relayed.

import 'dart:async';
import 'dart:convert';

import '../abort.dart';
import 'tab.dart';

/// Several tabs of one app in one isolate: their locks and their channels.
class MemorySyncOrigin {
  final Map<String, _LockEntry> _locks = {};
  final Map<String, Set<_MemoryChannel>> _channels = {};
  final Map<String, Set<_MemoryChannel>> _channelsByTab = {};

  /// A new tab of this origin. [broadcast] false: a tab without channels (nothing relayed).
  SyncTab tab({String? id, bool broadcast = true}) {
    final tabId = id ?? newSyncId();
    return SyncTab(
      id: tabId,
      locks: _MemoryLock(this, tabId),
      channels: broadcast ? (name) => _open(tabId, name) : null,
    );
  }

  /// The tab's process died (a closed or crashed tab, a killed app): its locks are freed, its
  /// queued requests dropped, its channels closed - as a browser does for a closed tab.
  void crash(SyncTab tab) {
    for (final entry in _locks.entries.toList()) {
      final e = entry.value;
      e.queue.removeWhere((w) {
        if (w.owner != tab.id) return false;
        if (!w.granted.isCompleted) w.granted.completeError(AbortError('the tab closed'));
        return true;
      });
      if (e.holder?.owner == tab.id) {
        e.holder = null;
        _grantNext(entry.key);
      }
    }
    tab.held.clear();
    for (final c in [...?_channelsByTab.remove(tab.id)]) {
      c.close();
    }
  }

  _MemoryChannel _open(String owner, String name) {
    final channel = _MemoryChannel(this, owner, name);
    (_channels[name] ??= {}).add(channel);
    (_channelsByTab[owner] ??= {}).add(channel);
    return channel;
  }

  void _deliver(_MemoryChannel from, Object? message) {
    // A structured clone: what crosses is a copy, as JSON.
    final String text;
    try {
      text = jsonEncode(message);
    } catch (_) {
      return;
    }
    for (final to in [...?_channels[from.name]]) {
      if (identical(to, from)) continue;
      // Asynchronous, in the order posted (zero timers run first in, first out).
      Timer.run(() => to._receive(jsonDecode(text)));
    }
  }

  void _grantNext(String name) {
    final e = _locks[name];
    if (e == null || e.holder != null) return;
    while (e.queue.isNotEmpty) {
      final w = e.queue.removeAt(0);
      if (w.granted.isCompleted) continue;
      final hold = _MemoryHold(this, name, w.owner);
      e.holder = hold;
      w.granted.complete(hold);
      return;
    }
    _locks.remove(name);
  }
}

class _LockEntry {
  _MemoryHold? holder;
  final List<({String owner, Completer<SessionHold> granted})> queue = [];
}

class _MemoryHold implements SessionHold {
  _MemoryHold(this._origin, this.name, this.owner);
  final MemorySyncOrigin _origin;
  @override
  final String name;
  final String owner;
  bool _released = false;

  @override
  Future<void> release() async {
    if (_released) return;
    _released = true;
    final e = _origin._locks[name];
    if (e == null || !identical(e.holder, this)) return;
    e.holder = null;
    _origin._grantNext(name);
  }
}

class _MemoryLock implements SessionLock {
  _MemoryLock(this._origin, this._owner);
  final MemorySyncOrigin _origin;
  final String _owner;

  @override
  Future<SessionHold?> tryAcquire(String name) async {
    final e = _origin._locks[name] ??= _LockEntry();
    if (e.holder != null || e.queue.isNotEmpty) return null;
    return e.holder = _MemoryHold(_origin, name, _owner);
  }

  @override
  Future<SessionHold> acquire(String name, {AbortSignal? signal}) {
    if (signal?.aborted == true) return Future.error(signal!.reason ?? AbortError());
    final e = _origin._locks[name] ??= _LockEntry();
    if (e.holder == null && e.queue.isEmpty) {
      return Future.value(e.holder = _MemoryHold(_origin, name, _owner));
    }
    final granted = Completer<SessionHold>();
    final waiter = (owner: _owner, granted: granted);
    e.queue.add(waiter);
    signal?.addListener(() {
      if (granted.isCompleted) return;
      e.queue.remove(waiter);
      granted.completeError(signal.reason ?? AbortError());
    });
    return granted.future;
  }

  @override
  Future<bool?> heldExclusively(String name) async => _origin._locks[name]?.holder != null;
}

class _MemoryChannel implements SyncChannel {
  _MemoryChannel(this._origin, this.owner, this.name);
  final MemorySyncOrigin _origin;
  final String owner;
  final String name;
  void Function(Object? data)? _handler;
  bool _closed = false;

  void _receive(Object? data) {
    if (_closed) return;
    _handler?.call(data);
  }

  @override
  void post(Object? message) {
    if (_closed) return;
    _origin._deliver(this, message);
  }

  @override
  set onMessage(void Function(Object? data)? handler) => _handler = handler;

  @override
  void close() {
    _closed = true;
    _handler = null;
    _origin._channels[name]?.remove(this);
    _origin._channelsByTab[owner]?.remove(this);
  }
}

/// A tab for an app that runs ONE instance of itself (a phone): its runs of one session are kept
/// apart in the process, nothing is relayed (there is nobody to relay to).
SyncTab singleInstanceSyncTab() => MemorySyncOrigin().tab(broadcast: false);
