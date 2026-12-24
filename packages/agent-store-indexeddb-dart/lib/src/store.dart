// The public store: the engine ([StoreCore]) behind the ports, with the notices of its commits told
// to the other tabs on a BroadcastChannel.
import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:math';

import 'package:dudko_agent_store/ports.dart';
import 'package:web/web.dart';

import 'core.dart';
import 'detached.dart';
import 'full.dart';
import 'idb.dart' as idb;

/// A change another tab or window told this one of (see [IndexedDbStorage.remoteNotices]).
final class RemoteNotice {
  const RemoteNotice(this.from, this.notice);

  /// The instance that wrote it (an id of that [IndexedDbStorage], not of a person).
  final String from;
  final StorageNotice notice;
}

/// Whether a database is there, as far as the browser can say.
enum Existence {
  /// The browser's list of databases has it.
  yes,

  /// The browser listed its databases and it is not among them.
  no,

  /// The browser cannot list them (`indexedDB.databases()` is missing in Firefox before 126, the ESR
  /// 115, or failed), so the answer is not "no". The way to find out is to open it and look at what
  /// is in it; what must not be done is to take it for absent.
  unknown,
}

/// The store: an IndexedDB database behind the ports.
///
/// Many tabs, windows and instances may open one database: a call is one transaction, and
/// IndexedDB runs the writers of overlapping stores one after the other. What one writes the
/// others hear of on [remoteNotices] (kind, operation, key: never a value).
final class IndexedDbStorage implements StorageBackend {
  IndexedDbStorage._(this._core, this.databaseName, this.instanceId, this._channel) {
    _core.onNotices = _committed;
    _core.onDetached = _gone;
    final ch = _channel;
    if (ch != null) {
      ch.onmessage = ((MessageEvent e) => _heard(e.data)).toJS;
    }
  }

  /// Opens (creating) the database [databaseName]. A database of a newer schema than this code is
  /// `schema_too_new`; a database whose data this code cannot tell the schema of, `store_unusable`.
  ///
  /// [broadcast] says whether this instance tells other tabs of its commits and hears theirs (on a
  /// BroadcastChannel named `dudko-agent-store:<databaseName>`); [clock] is the clock of
  /// `updatedAt` and of the blob grace (milliseconds; tests set their own).
  ///
  /// [onBlocked] is told when the opening has to wait because a tab of an OLDER release holds the
  /// database open and does not close it (it ignores `versionchange`): the host says "close the
  /// other windows of the app". It is a signal, not a failure: the opening is not given a time limit
  /// and goes through the moment that tab lets go. It is only ever told when this code has to
  /// upgrade the database, which the current schema (version 1) never does; it is here for the
  /// release that does.
  ///
  /// [idbVersion] is for tests: the IndexedDB version to open at, above the schema's.
  ///
  /// [scrubAfter] is how long after the opening the store blanks what old tombstones still hold
  /// ([scrubTombstones]), so that it is not in the way of the first screen; null for not at all.
  static Future<IndexedDbStorage> open(
    String databaseName, {
    int Function()? clock,
    bool broadcast = true,
    String? instanceId,
    void Function()? onBlocked,
    int? idbVersion,
    Duration? scrubAfter = const Duration(seconds: 3),
  }) async {
    final core = await StoreCore.open(
      databaseName,
      StoreOptions(clock: clock, onBlocked: onBlocked, idbVersion: idbVersion),
    );
    final store = IndexedDbStorage._(
      core,
      databaseName,
      instanceId ?? _newInstanceId(),
      broadcast ? _openChannel(databaseName) : null,
    );
    if (scrubAfter != null) {
      // A store that was closed, taken away or full meanwhile: the next opening goes on.
      store._scrub = Timer(
        scrubAfter,
        () => store.scrubTombstones().then<void>((_) {}, onError: (Object _) {}),
      );
    }
    return store;
  }

  /// Rows one transaction of the scrub looks at: what reads of the app wait behind.
  static const int _scrubBatch = 100;

  /// Blanks what tombstones still hold - rows deleted before a delete blanked them, or by an older
  /// build open beside this one - with `tombstones.scrub`, a batch a transaction and a turn of the
  /// event loop between them. Answers how many rows it blanked. [open] runs it once, after
  /// `scrubAfter`; stopped anywhere, the next run does what is left. It writes rows, so a full
  /// store refuses it (`quota_exceeded`): it is not made again removing only, as a delete is.
  Future<int> scrubTombstones() async {
    var blanked = 0;
    String? cursor;
    while (!_closed) {
      final r =
          await _core.call('tombstones.scrub', {'limit': _scrubBatch, 'cursor': ?cursor})
              as Map<String, Object?>;
      blanked += (r['scrubbed']! as num).toInt();
      cursor = r['next'] as String?;
      if (cursor == null) break;
      await Future<void>.delayed(Duration.zero);
    }
    return blanked;
  }

  /// Deletes the database [databaseName] and everything in it. Every connection to it, in any tab,
  /// closes (the instances of this page are refused from then on); the answer comes when the
  /// browser has deleted it. [blocked] is told if something keeps it waiting.
  static Future<void> deleteDatabase(String databaseName, {void Function()? blocked}) async {
    dropAllMarks(databaseName);
    await idb.deleteDatabase(databaseName, blocked: blocked);
    dropAllMarks(databaseName);
  }

  /// Whether a database named [databaseName] exists, by the browser's list of databases
  /// (`indexedDB.databases()`). A browser that cannot list them (Firefox before 126, the ESR 115)
  /// answers [Existence.unknown], never [Existence.no]: a caller that has to decide on "it is not
  /// there" (a fresh install) opens it and looks at what is in it instead.
  static Future<Existence> exists(String databaseName) async {
    try {
      return await idb.versionOf(databaseName) != null ? Existence.yes : Existence.no;
    } catch (_) {
      // No list (idb.DatabaseListUnavailable), or no IndexedDB at all: nothing was seen.
      return Existence.unknown;
    }
  }

  final StoreCore _core;
  final BroadcastChannel? _channel;

  /// The IndexedDB database's name.
  final String databaseName;

  /// This instance's id on the channel: what [RemoteNotice.from] names in other instances.
  final String instanceId;

  final StreamController<StoreDetached> _detached = StreamController.broadcast();
  final StreamController<StorageNotice> _own = StreamController.broadcast(sync: true);
  final StreamController<RemoteNotice> _remote = StreamController.broadcast(sync: true);
  bool _closed = false;
  Timer? _scrub;

  static String _newInstanceId() {
    final r = Random();
    return '${DateTime.now().microsecondsSinceEpoch.toRadixString(36)}-'
        '${r.nextInt(1 << 30).toRadixString(36)}';
  }

  static BroadcastChannel? _openChannel(String databaseName) {
    if (!globalContext.has('BroadcastChannel')) return null;
    return BroadcastChannel('dudko-agent-store:$databaseName');
  }

  void _gone(StoreDetached d) {
    if (_closed) return;
    _detached.add(d);
  }

  void _committed(List<StorageNotice> notices) {
    if (_closed) return;
    for (final n in notices) {
      _own.add(n);
    }
    final ch = _channel;
    if (ch == null) return;
    try {
      ch.postMessage(
        {
          'v': 1,
          'from': instanceId,
          'notices': [for (final n in notices) n.toJson()],
        }.jsify(),
      );
    } catch (_) {
      // A closed channel: nobody to tell.
    }
  }

  void _heard(JSAny? data) {
    if (_closed) return;
    final m = data.dartify();
    if (m is! Map || m['v'] != 1 || m['from'] is! String || m['notices'] is! List) return;
    final from = m['from'] as String;
    if (from == instanceId) return;
    for (final raw in m['notices'] as List) {
      if (raw is! Map || raw['kind'] is! String || raw['op'] is! String) continue;
      _remote.add(
        RemoteNotice(
          from,
          StorageNotice(
            raw['kind'] as String,
            raw['op'] as String,
            key: raw['key'] as String?,
            namespace: raw['namespace'] as String?,
          ),
        ),
      );
    }
  }

  /// Told once when the database is taken from under this instance: another tab or window is
  /// upgrading it (a newer release), or deleting it ("Delete everything"), the browser closed the
  /// connection, or a write found a newer schema in it. The instance's connection is closed and
  /// every call after fails with [StoreDetached.code]. A host shows its reload screen on this at
  /// once, instead of failing on the next save.
  ///
  /// A broadcast stream: a listener added after the event does not get it, and reads [detached].
  Stream<StoreDetached> get onDetached => _detached.stream;

  /// Why this instance cannot be used any more, or null while it can. Set the moment
  /// [onDetached] fires.
  StoreDetached? get detached => _core.detached;

  /// The changes this instance committed, one per notice of a call that wrote.
  @override
  Stream<StorageNotice> get notices => _own.stream;

  /// The changes other instances committed (other tabs and windows of the origin, and other
  /// instances in this page), as they were told on the channel.
  Stream<RemoteNotice> get remoteNotices => _remote.stream;

  @override
  Future<Object?> call(String op, Map<String, Object?> args) {
    if (_closed) return Future.error(StateError('the storage is closed'));
    return _core.call(op, args);
  }

  @override
  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    _scrub?.cancel();
    _channel?.close();
    await _core.close();
    await _own.close();
    await _remote.close();
    await _detached.close();
  }
}
