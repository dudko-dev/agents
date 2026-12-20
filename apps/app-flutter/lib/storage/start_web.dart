// The web's start: the sembast database, as it has always been (the web has no backend of the
// storage ports yet: stage 2 of the storage work). Nothing of SQLite or of the migration is
// reached from here.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show openAgentDatabase;

import 'app_storage.dart';
import 'start_types.dart';

Future<StorageStart> startStorage({
  required String databaseName,
  StorageStartOptions options = const StorageStartOptions(),
}) async => StorageStart(SembastStorage(await openAgentDatabase(name: databaseName)));
