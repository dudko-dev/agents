// Where the app keeps what it keeps: the chats, the agent's memory and notebook, the workspace, the
// search vectors, and the app's own records (settings, consents, model listings, skills, notes).
//
// Two places, one interface:
//
// - [PortStorage]: the storage ports (`dudko_agent_store`), over the backend the platform brought -
//   SQLite on a device (`start_io.dart`). What every launch of a device uses once its old database
//   is moved (`dudko_agent_flutter/migration.dart`).
// - [SembastStorage]: the sembast database the app has always had (deprecated, removed with
//   sembast): the web, which has no backend of the ports yet, and a launch of a device whose
//   migration did not finish (the old data is where it was, and the new store is not written).
//
// The rule that keeps the two apart (README, "Storage"): the app writes the new stores only once
// the migration is complete, and writes sembast only until then - never both in one launch.

// The sembast stores are deprecated: they are what a launch without the ports uses.
// ignore_for_file: deprecated_member_use

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show ContextStore, SkillStore, VfsStore;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:sembast/sembast.dart';
import 'package:sembast/utils/database_utils.dart' show getNonEmptyStoreNames;

import '../search/semantic.dart';
import 'port_chat.dart';
import 'port_vectors.dart';
import 'records.dart';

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
  /// device".
  Future<void> deleteEverything();

  /// Close what is open (the app never does: its end closes it; a test does).
  Future<void> close();
}

/// The storage ports.
class PortStorage extends AppStorage {
  /// [backend] is the one every store here is over. [erase] makes it empty (a backend that can:
  /// `start_io.dart` closes the database, removes its files and opens a new one) - the contract
  /// has no call that removes what it cannot list (a session of a chat that is gone, a namespace
  /// of what a migration carried).
  PortStorage(this.backend, {required Future<void> Function() erase}) : _erase = erase;

  final StorageBackend backend;
  final Future<void> Function() _erase;
  final _lock = ChangeLock();

  @override
  late final PortChatStore chats = PortChatStore(backend);

  @override
  late final context = PortContextStore(backend);

  @override
  late final notebook = PortSkillStore(backend);

  @override
  late final files = PortVfsStore(backend);

  @override
  late final vectors = PortVectorStore(backend);

  @override
  late final settings = KvRecords(backend, 'main', _lock);

  @override
  late final listings = KvRecords(backend, 'model_listings', _lock);

  @override
  late final skills = PortRecords(backend, 'skills', _lock);

  @override
  late final facts = PortRecords(backend, 'memory', _lock);

  @override
  bool get onPorts => true;

  @override
  Future<void> putChat(ChatRecord record) async {
    await putChatRecord(backend, record);
    // What this store read of the chat is not what is there now: read again.
    await chats.get(record.id);
  }

  @override
  Future<void> deleteEverything() async {
    // What this store knows of the chats it saw goes first; then the whole database.
    await chats.clear();
    await _erase();
  }

  @override
  Future<void> close() => backend.close();
}

/// The sembast database.
class SembastStorage extends AppStorage {
  /// [alsoErase] removes what else the app keeps for this launch's sake (the new store of a device
  /// whose migration did not finish: a part of the old data may be in it).
  SembastStorage(this.db, {Future<void> Function()? alsoErase}) : _alsoErase = alsoErase;

  final Database db;
  final Future<void> Function()? _alsoErase;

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
  Future<void> deleteEverything() async {
    for (final name in getNonEmptyStoreNames(db).toList()) {
      await StoreRef<Object, Object?>(name).drop(db);
    }
    await _alsoErase?.call();
  }

  @override
  Future<void> close() => db.close();
}
