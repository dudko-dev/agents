// Where the app keeps what it keeps: the chats, the agent's memory and notebook, the workspace, the
// search vectors, and the app's own records (settings, consents, model listings, skills, notes).
//
// Two places, one interface:
//
// - [PortStorage]: the storage ports (`dudko_agent_store`), over the backend the platform brought -
//   SQLite on a device (`start_io.dart`), IndexedDB on the web (`start_web.dart`). What every
//   launch uses once its old database is moved (`dudko_agent_flutter/migration.dart`).
// - [SembastStorage]: the sembast database the app has always had (deprecated, removed with
//   sembast): a launch whose migration did not finish (the old data is where it was, and the new
//   store is not written), on a device or in a browser.
//
// The rule that keeps the two apart (README, "Storage"): the app writes the new stores only once
// the migration is complete, and writes sembast only until then - never both in one launch, and
// never sembast once the move is complete (`start_io.dart` opens the old database only when the
// move is not complete).

// The sembast stores are deprecated: they are what a launch without the ports uses.
// ignore_for_file: deprecated_member_use

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart'
    show ContextStore, SkillStore, VfsStore, VirtualFileSystem;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:sembast/sembast.dart';
import 'package:sembast/utils/database_utils.dart' show getNonEmptyStoreNames;

import '../search/index.dart';
import '../search/index_store.dart';
import '../search/semantic.dart';
import '../search/sources.dart';
import 'blob_collect.dart';
import 'deindexing.dart';
import 'port_chat.dart';
import 'full.dart';
import 'port_vectors.dart';
import 'records.dart';

/// "Delete everything" removed a part of what it was to: the app goes on with [next], tells the
/// person, and may try again.
class StorageEraseFailed implements Exception {
  StorageEraseFailed(this.next, this.cause);

  /// The storage to go on with.
  final AppStorage next;

  /// What could not be removed, as the system said it.
  final Object cause;

  @override
  String toString() => 'StorageEraseFailed: $cause';
}

/// "Delete everything" removed the files of the storage and no new ones would open: this storage
/// cannot be used any more. The app starts the storage again (its start screens ask the person).
class StorageLost implements Exception {
  StorageLost(this.cause);

  /// Why the new store could not be opened, as the store said it.
  final Object cause;

  @override
  String toString() => 'StorageLost: $cause';
}

abstract class AppStorage {
  /// The saved chats. One instance for the app's life (a new one is a new history to the chat).
  ChatHistory get chats;

  /// The agent's transcript per session.
  ContextStore get context;

  /// The agent's notebook (what it learnt).
  SkillStore get notebook;

  /// The workspace's files.
  VfsStore get files;

  /// "Search by meaning"'s vectors.
  VectorStore get vectors;

  /// Where "Search my files and chats" keeps its index between launches (null: in memory only).
  IndexStore? get searchIndex;

  /// The files of [files] and the chats as that search reads them.
  SearchSources searchSources(VirtualFileSystem files);

  /// The settings, the chosen model, the consents, when the last backup was made.
  Records get settings;

  /// The providers' model listings, and the person's choices among them.
  Records get listings;

  /// The person's own skills.
  Records get skills;

  /// The assistant's notes.
  Records get facts;

  /// Whether this is the storage ports (a device, the migration complete) and not sembast.
  bool get onPorts;

  /// A chat as a backup holds it, written as it is - its title and times kept, its messages
  /// exactly these (a chat of that id is replaced).
  Future<void> putChat(ChatRecord record);

  /// Every chat, with its messages (a listing has none).
  Future<List<ChatRecord>> allChats() async => [
    for (final head in await chats.list())
      if (head.loaded) head else (await chats.get(head.id)) ?? head,
  ];

  /// Everything the app keeps is gone: what the person asked for with "Delete everything on this
  /// device". Returns the storage the app goes on with: this one - or, on a launch that ran on the
  /// old database, the new store it lands on (empty, and marked complete, so the old data is never
  /// moved into it). Throws [StorageEraseFailed] when something could not be removed; its
  /// [StorageEraseFailed.next] is the storage to go on with all the same, and calling this again
  /// removes what is left.
  Future<AppStorage> deleteEverything();

  /// Close what is open (the app never does: its end closes it; a test does).
  Future<void> close();
}

/// The storage ports.
class PortStorage extends AppStorage {
  /// [backend] is the one every store here is over. [erase] makes it empty (a backend that can:
  /// `start_io.dart` removes the old database's files first, then closes the database, removes its
  /// files and opens a new one) - the contract has no call that removes what it cannot list (a
  /// session of a chat that is gone, a namespace of what a migration carried). It throws
  /// [StorageLost] when it left nothing open; any other failure means a store is open to go on
  /// with (when the old database's files could not be removed it is the one that was, untouched).
  PortStorage(this.backend, {required Future<void> Function() erase}) : _erase = erase;

  final StorageBackend backend;
  final Future<void> Function() _erase;
  final _lock = ChangeLock();

  /// What every store of the app is over: [backend], reporting a write the device refused for want
  /// of room (`full.dart`) whoever dropped the error, and taking the search index's copy of what
  /// is deleted or written over with it (`deindexing.dart`).
  late final StorageBackend _told = ToldBackend(DeindexingBackend(backend));

  @override
  late final PortChatStore chats = PortChatStore(_told);

  @override
  late final context = PortContextStore(_told);

  @override
  late final notebook = PortSkillStore(_told);

  @override
  late final files = PortVfsStore(_told);

  @override
  late final vectors = PortVectorStore(_told);

  @override
  late final IndexStore searchIndex = PortIndexStore(_told);

  @override
  SearchSources searchSources(VirtualFileSystem files) =>
      portSearchSources(backend: _told, chats: chats, files: files);

  @override
  late final settings = KvRecords(_told, 'main', _lock);

  @override
  late final listings = KvRecords(_told, 'model_listings', _lock);

  @override
  late final skills = PortRecords(_told, 'skills', _lock);

  @override
  late final facts = PortRecords(_told, 'memory', _lock);

  @override
  bool get onPorts => true;

  BlobCollector? _collector;

  /// The bytes of deleted files go from now on (`blob_collect.dart`). Asked for once the first
  /// screen is up.
  void collectBlobs() => _collector ??= BlobCollector(backend);

  @override
  Future<void> putChat(ChatRecord record) async {
    await putChatRecord(_told, record);
    // What this store read of the chat is not what is there now: read again.
    await chats.get(record.id);
  }

  /// True after [StorageLost]: its files are gone and nothing is open, until an erase makes a
  /// new store.
  bool _lost = false;

  @override
  Future<AppStorage> deleteEverything() async {
    // What this store knows of the chats it saw goes first; then the whole database. (A storage
    // that was lost has no store to ask: it is told what it knows after the new one is made.)
    final wasLost = _lost;
    if (!wasLost) await chats.clear();
    Object? failure;
    StackTrace? at;
    try {
      await _erase();
    } on StorageLost {
      _lost = true;
      rethrow;
    } catch (e, st) {
      failure = e;
      at = st;
    }
    _lost = false;
    if (wasLost) await chats.clear();
    if (failure != null) Error.throwWithStackTrace(StorageEraseFailed(this, failure), at!);
    return this;
  }

  @override
  Future<void> close() {
    _collector?.dispose();
    return backend.close();
  }
}

/// The sembast database.
class SembastStorage extends AppStorage {
  /// [land] is the way off the old database in a launch whose move did not finish
  /// (`start_io.dart`, `start_web.dart`): "Delete everything" there makes the new, empty store
  /// first, then closes this database (it is handed [land] to close), removes the old one, and the
  /// app goes on with the new store. Without it the stores are dropped.
  /// [onClose] lets go of what the launch holds besides the database (the move's lock).
  SembastStorage(
    this.db, {
    Future<AppStorage> Function(Future<void> Function() closeOld)? land,
    Future<void> Function()? onClose,
  }) : _land = land,
       _onClose = onClose;

  final Database db;
  final Future<AppStorage> Function(Future<void> Function() closeOld)? _land;
  final Future<void> Function()? _onClose;

  /// The store this one landed on, once "Delete everything" has (a second call goes on there).
  AppStorage? _landed;

  @override
  late final ChatStore chats = ChatStore(db);

  @override
  late final context = SembastContextStore(db);

  @override
  late final notebook = SembastSkillStore(db);

  @override
  late final files = SembastVfsStore(db);

  @override
  late final vectors = SembastVectorStore(db);

  @override
  IndexStore? get searchIndex => null;

  @override
  SearchSources searchSources(VirtualFileSystem files) =>
      listedSearchSources(chats: chats, files: files);

  @override
  late final settings = SembastRecords.main(db);

  @override
  late final listings = SembastRecords.named(db, 'model_listings');

  @override
  late final skills = SembastRecords.named(db, 'user_skills');

  @override
  late final facts = SembastRecords.named(db, 'memory_facts');

  @override
  bool get onPorts => false;

  @override
  Future<void> putChat(ChatRecord record) =>
      stringMapStoreFactory.store('chats').record(record.id).put(db, record.toJson());

  @override
  Future<List<ChatRecord>> allChats() => chats.list();

  @override
  Future<AppStorage> deleteEverything() async {
    final land = _land;
    if (land == null) {
      for (final name in getNonEmptyStoreNames(db).toList()) {
        await StoreRef<Object, Object?>(name).drop(db);
      }
      return this;
    }
    // On a device: this database is not emptied, it is left - the old file goes, and the app goes
    // on with the new store. (Emptying it and going on would write a file the next launch does
    // not read.)
    final landed = _landed;
    if (landed != null) return landed.deleteEverything();
    try {
      return _landed = await land(db.close);
    } on StorageEraseFailed catch (e) {
      _landed = e.next;
      rethrow;
    }
  }

  @override
  Future<void> close() async {
    await db.close();
    await _onClose?.call();
    await _landed?.close();
  }
}
