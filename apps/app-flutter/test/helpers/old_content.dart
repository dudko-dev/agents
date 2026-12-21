// What the old database held, as the releases before the storage ports wrote it: written through
// the stores of the time (a chat, the settings, a consent, a note, a lesson, a transcript) into a
// sembast [Database] that the caller opened - a file on a device (`old_database.dart`), an IndexedDB
// database in a browser (`test/web/storage_start_web_test.dart`).
// ignore_for_file: deprecated_member_use

import 'package:dudko_agent/dudko_agent.dart' show Skill, StoredMessage;
import 'package:dudko_agent_app/memory/facts.dart';
import 'package:dudko_agent_app/memory/store.dart';
import 'package:dudko_agent_app/privacy/consent.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:sembast/sembast.dart';

/// Write the old data into [db] (a chat `chat-1`, `maxIterations` 9, the model `own-server`, the
/// consent of Google, a note, a transcript, a lesson).
Future<void> writeOldContent(Database db) async {
  await ChatStore(db).save('chat-1', [
    {'id': 'msg-0', 'role': 'user', 'content': 'a question to keep'},
    {'id': 'msg-1', 'role': 'assistant', 'content': 'and its answer'},
  ], now: () => 2000);
  final settings = SettingsStore(SembastRecords.main(db));
  await settings.save(DemoSettings({'maxIterations': 9}));
  await settings.saveModel(
    const ModelChoice(id: 'own-server', ownServerUrl: 'http://localhost:11434/v1'),
  );
  await ConsentStore(SembastRecords.main(db)).grant(Recipient.provider('google', 'Google AI'));
  await FactsStore(SembastRecords.named(db, 'memory_facts')).add('I live in Lisbon', FactBy.person);
  await SembastContextStore(
    db,
  ).replace('chat-1', [StoredMessage(role: 'user', content: 'hi', ts: 1)]);
  await SembastSkillStore(
    db,
  ).save(Skill(name: 'a-lesson', description: 'Learnt.', content: 'Do this, then that.'));
}

/// One more chat in [db], as a launch that stayed on the old database would write it.
Future<void> writeOldChat(Database db, String id) => ChatStore(db).save(id, [
  {'id': 'msg-0', 'role': 'user', 'content': 'written on the old database'},
], now: () => 3000);
