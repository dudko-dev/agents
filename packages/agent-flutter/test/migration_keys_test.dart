// One key rule for the migration and for the live stores: the id a migrated record has is the id
// the live store gives the same key (`keyOf`, the contract's `legacyId`), so a migrated chat, run,
// lesson, file or setting is found by the lookup the live store makes - and nothing is found twice.
// The keys are the contract's own fixture (`fixtures/legacy/ids.json`: made by code written apart
// from every store).

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/id_cases.dart';
import 'helpers/legacy_db.dart';
import 'helpers/migration_fixture.dart';
import 'helpers/sqlite_backend.dart';

RunSnapshot _run(String id, String session) => RunSnapshot(
  runId: id,
  startedAt: 1,
  status: 'executing',
  goal: 'g',
  sessionId: session,
  plan: const Plan(
    thought: 't',
    steps: [PlanStep(id: 's1', description: 'One')],
  ),
  remaining: const [PlanStep(id: 's1', description: 'One')],
  trace: const [],
  done: const [],
  findings: const [],
  usage: const Usage(inputTokens: 1),
  iterations: 0,
  revisions: 0,
  toolCalls: 0,
  applied: 0,
  attempt: 1,
);

Matcher _legacyKeyOf(IdCase c) => c.legacyKey == null ? isNull : equals(c.legacyKey);

void main() {
  final cases = idCases();
  // An empty key is a key the contract has a rule for; sembast may or may not take one.
  late Moved moved;
  late SqliteBackend live;
  late LegacyDb legacy;
  final stored = <String>{};

  setUpAll(() async {
    legacy = await LegacyDb.create();
    for (final c in cases) {
      try {
        await legacy.put('chats', c.key, {
          'id': c.key,
          'title': 'chat',
          'createdAt': 1,
          'updatedAt': 2,
          'messages': [
            {'id': 'msg-0', 'role': 'user', 'content': 'hello'},
          ],
        });
        await legacy.put('memory', c.key, {
          'messages': [
            {'role': 'user', 'content': 'one'},
            {'role': 'assistant', 'content': 'two'},
          ],
        });
        await legacy.put('skills', c.key, {'name': c.key, 'description': 'd', 'content': 'c'});
        await legacy.put('runs', c.key, _run(c.key, c.key.isEmpty ? 'a-session' : c.key).toJson());
        await legacy.put('files', 'ns:${c.key}', {
          'path': c.key,
          'content': 'body',
          'encoding': 'utf8',
          'mimeType': 'text/plain',
          'size': 4,
          'updatedAt': 1,
        });
        await legacy.put('user_skills', c.key, {'name': c.key});
        await legacy.put('memory_facts', c.key, {'id': c.key, 'text': 't'});
        await legacy.put('model_listings', c.key, {'k': 1});
        await legacy.put('_main', c.key, {'k': 2});
        stored.add(c.key);
      } catch (e) {
        // sembast refused the key: the old database cannot hold it either.
        expect(c.key.isEmpty, isTrue, reason: 'only the empty key: $e');
      }
    }
    await legacy.closeWriter();
    final db = await legacy.openForReading();
    final backend = SqliteBackend.open();
    moved = Moved(legacy, db, backend);
    expectOk(await moved.migrate());

    // The same keys written by the live stores.
    live = SqliteBackend.open();
    for (final c in cases.where((c) => stored.contains(c.key))) {
      await PortChatStore(live).save(c.key, [
        {'id': 'msg-0', 'role': 'user', 'content': 'hello'},
      ], now: () => 2);
      await PortContextStore(
        live,
      ).replace(c.key, const [StoredMessage(role: 'user', content: 'one')]);
      if (skillNameRe.hasMatch(c.key)) {
        await PortSkillStore(live).save(Skill(name: c.key, description: 'd', content: 'c'));
      }
      await PortRunStore(live).persistence.onRunStart!(
        _run(c.key, c.key.isEmpty ? 'a-session' : c.key),
      );
      await PortVfsStore(live).put(
        'ns:${c.key}',
        VirtualFile(
          path: c.key,
          content: 'body',
          encoding: 'utf8',
          mimeType: 'text/plain',
          size: 4,
          updatedAt: 1,
        ),
      );
    }
  });

  tearDownAll(() async {
    await moved.db.close();
    await moved.backend.dispose();
    await live.dispose();
    await legacy.dispose();
  });

  test('the fixture is read whole and the old database holds nearly every key of it', () {
    expect(cases.length, greaterThan(15));
    expect(stored.length, greaterThanOrEqualTo(cases.length - 1));
  });

  for (final c in cases) {
    group(c.note, () {
      bool held() => stored.contains(c.key);

      test('a chat', () async {
        if (!held()) return;
        final head = await moved.call('chats.get', {'id': c.id});
        expect(head['id'], c.id);
        expect(head['legacyKey'], _legacyKeyOf(c));
        final liveHead = answerOf(await live.call('chats.get', {'id': c.id}));
        expect(liveHead['id'], head['id'], reason: 'the live store holds it under the same id');
        expect(liveHead['legacyKey'], head['legacyKey']);
        // The live store finds the migrated chat by the key it was given.
        final read = await PortChatStore(moved.backend).get(c.key);
        expect(read!.id, c.key);
        expect(read.title, 'chat');
      });

      test('a session', () async {
        if (!held()) return;
        final items = await moved.call('session.read', {'sessionId': c.id});
        expect(items['items'], hasLength(2));
        final liveItems = await live.call('session.read', {'sessionId': c.id}) as Map;
        expect(liveItems['items'], hasLength(1), reason: 'the live store used the same id');
        final loaded = await PortContextStore(moved.backend).load(c.key);
        expect([for (final m in loaded) m.content], ['one', 'two']);
      });

      test('a lesson of the notebook', () async {
        if (!held()) return;
        final row = await moved.call('lessons.get', {'id': c.id});
        expect(row['id'], c.id);
        expect(row['legacyKey'], _legacyKeyOf(c));
        if (skillNameRe.hasMatch(c.key)) {
          // A name the live store takes: it holds it under the same id.
          final liveRow = answerOf(await live.call('lessons.get', {'id': c.id}));
          expect(liveRow['id'], row['id']);
          expect(liveRow['legacyKey'], row['legacyKey']);
        }
      });

      test('a run and its session', () async {
        if (!held()) return;
        final run = await moved.call('runs.get', {'runId': c.id});
        expect(run['runId'], c.id);
        expect(run['legacyKey'], _legacyKeyOf(c));
        final liveRun = answerOf(await live.call('runs.get', {'runId': c.id}));
        expect(run['sessionId'], liveRun['sessionId'], reason: 'the session is a key too');
        expect((await PortRunStore(moved.backend).load(c.key))!.runId, c.key);
      });

      test('a file path', () async {
        if (!held()) return;
        final file = await moved.call('files.get', {'ns': 'ns', 'path': c.id});
        expect(file['path'], c.id);
        expect(file['legacyKey'], _legacyKeyOf(c));
        final liveFile = answerOf(await live.call('files.get', {'ns': 'ns', 'path': c.id}));
        expect(liveFile['path'], file['path']);
        expect(liveFile['legacyKey'], file['legacyKey']);
        final read = await PortVfsStore(moved.backend).get('ns:${c.key}');
        expect(read!.path, c.key);
        expect(read.content, 'body');
      });

      test('a user skill, a fact, a listing, a main setting', () async {
        if (!held()) return;
        for (final (op, args) in [
          ('skills.get', {'id': c.id}),
          ('memory.get', {'id': c.id}),
          ('kv.get', {'ns': 'model_listings', 'key': c.id}),
          ('kv.get', {'ns': 'main', 'key': c.id}),
        ]) {
          final row = await moved.call(op, args);
          expect(row['legacyKey'], _legacyKeyOf(c), reason: op);
          expect(row['json'], isNotNull, reason: op);
        }
      });
    });
  }
}

Map<String, Object?> answerOf(Object? v) => (v! as Map).cast<String, Object?>();
