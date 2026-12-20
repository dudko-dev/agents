// One key rule for every keyed record the stores on the storage ports write: the id a backend
// holds is `legacyId` of the key the host uses (a chat's id, a session's, a run's, a lesson's, a
// file's path), and the key itself is kept as `legacyKey` where the two differ and read back from
// there. The keys are the contract's own fixture (`fixtures/legacy/ids.json`: made by code written
// apart from every store), the same one a migration of an older store is held to - so the live
// stores and the migration cannot disagree on the id of a key.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/sqlite_backend.dart';

class _Case {
  _Case(this.note, this.key, this.id);
  final String note;
  final String key;
  final String id;

  String? get legacyKey => id == key ? null : key;
}

String _parts(Object? parts) {
  final out = StringBuffer();
  for (final piece in parts! as List<Object?>) {
    final p = piece! as List<Object?>;
    out.write((p[0]! as String) * (p[1]! as int));
  }
  return out.toString();
}

List<_Case> _cases() {
  final file = File('../agent-protocol/storage/fixtures/legacy/ids.json');
  final doc = jsonDecode(file.readAsStringSync()) as Map<String, Object?>;
  return [
    for (final c in (doc['cases']! as List<Object?>).cast<Map<String, Object?>>())
      _Case(
        c['note']! as String,
        c['keyParts'] != null ? _parts(c['keyParts']) : c['key']! as String,
        c['idParts'] != null ? _parts(c['idParts']) : c['id']! as String,
      ),
  ];
}

RunSnapshot _run(String id, {required String session}) => RunSnapshot(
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

Matcher _legacyKeyOf(_Case c) => c.legacyKey == null ? isNull : equals(c.legacyKey);

void main() {
  late SqliteBackend backend;
  setUp(() => backend = SqliteBackend.open());
  tearDown(() => backend.dispose());

  final cases = _cases();
  test('the fixture is read whole', () => expect(cases.length, greaterThan(15)));

  group('a chat id', () {
    for (final c in cases) {
      test(c.note, () async {
        final store = PortChatStore(backend);
        final saved = await store.save(c.key, [
          {'id': 'msg-0', 'role': 'user', 'content': 'Q'},
        ], now: () => 1);
        expect(saved.id, c.key, reason: 'answered under the key it was saved for');
        Future<Map<Object?, Object?>> header() async =>
            await backend.call('chats.get', {'id': c.id}) as Map<Object?, Object?>;
        expect((await header())['id'], c.id);
        expect((await header())['legacyKey'], _legacyKeyOf(c));
        // Saved again, the header keeps the key.
        await store.save(c.key, [
          {'id': 'msg-0', 'role': 'user', 'content': 'Q'},
          {'id': 'msg-1', 'role': 'assistant', 'content': 'A'},
        ], now: () => 2);
        expect((await header())['legacyKey'], _legacyKeyOf(c));
        final read = await store.get(c.key);
        expect(read!.id, c.key);
        expect(read.messages, hasLength(2));
        expect([for (final r in await store.list()) r.id], [c.key]);
        await store.rename(c.key, 'Named');
        expect((await store.list()).single.title, 'Named');
        // A second instance of the app finds the chat by the same key, with nothing known of it.
        final other = SqliteBackend.open(dir: backend.dir);
        addTearDown(other.close);
        expect((await PortChatStore(other).get(c.key))!.messages, hasLength(2));
        await store.delete(c.key);
        expect(await store.get(c.key), isNull);
        expect(await store.list(), isEmpty);
      });
    }
  });

  group('a message id', () {
    for (final c in cases) {
      test(c.note, () async {
        // What a migration of an older store writes: a message under the id of its key, with the key
        // kept. The store reads it back by the key, as the chat's own messages are read.
        await backend.call('chats.put', {'id': 'c', 'title': 't', 'createdAt': 1, 'contentAt': 1});
        await backend.call('messages.put', {
          'chatId': 'c',
          'msgId': c.id,
          'ord': 1,
          'json': {'role': 'user', 'content': 'old'},
          'contentAt': 1,
          'legacyKey': ?c.legacyKey,
        });
        final read = await PortChatStore(backend).get('c');
        expect([for (final m in read!.messages) m['id']], [c.key]);
      });
    }
  });

  group('a session id', () {
    for (final c in cases) {
      test(c.note, () async {
        final store = PortContextStore(backend);
        await store.append(c.key, const StoredMessage(role: 'user', content: 'hello'));
        await store.append(c.key, const StoredMessage(role: 'assistant', content: 'hi'));
        expect([for (final m in await store.load(c.key)) m.content], ['hello', 'hi']);
        final stored = await backend.call('session.read', {'sessionId': c.id}) as Map;
        expect(stored['items'], hasLength(2), reason: 'under the id the contract holds');
        await store.replace(c.key, const [StoredMessage(role: 'user', content: 'again')]);
        expect([for (final m in await store.load(c.key)) m.content], ['again']);
        await store.clear(c.key);
        expect(await store.load(c.key), isEmpty);
      });
    }
  });

  group('a run id and its session id', () {
    for (final c in cases) {
      test(c.note, () async {
        final store = PortRunStore(backend);
        // (An empty session id is "no session": the empty key is the run's only.)
        final session = c.key.isEmpty ? 'a-session' : c.key;
        final sessionId = c.key.isEmpty ? 'a-session' : c.id;
        await store.persistence.onRunStart!(_run(c.key, session: session));
        final stored = await backend.call('runs.get', {'runId': c.id}) as Map;
        expect(stored['runId'], c.id);
        expect(stored['legacyKey'], _legacyKeyOf(c));
        expect(stored['sessionId'], sessionId, reason: 'the session is a key too');
        expect((await store.load(c.key))!.runId, c.key);
        final found = await store.interrupted(sessionId: session);
        expect([for (final s in found) s.runId], [c.key]);
        expect(found.single.sessionId, session);
        await store.delete(c.key);
        expect(await store.load(c.key), isNull);
        expect(await store.interrupted(), isEmpty);
      });
    }
  });

  group('a lesson name', () {
    for (final c in cases) {
      test(c.note, () async {
        final store = PortSkillStore(backend);
        final skill = Skill(name: c.key, description: 'd', content: 'c');
        if (!skillNameRe.hasMatch(c.key)) {
          // Not a name a skill can have: refused before the backend, as the sembast store did.
          expect(() => store.save(skill), throwsArgumentError);
          expect(await store.remove(c.key), isFalse);
          expect(await store.list(), isEmpty);
          return;
        }
        await store.save(skill);
        final stored = await backend.call('lessons.get', {'id': c.id}) as Map;
        expect(stored['id'], c.id);
        expect(stored['legacyKey'], _legacyKeyOf(c));
        expect([for (final s in await store.list()) s.name], [c.key]);
        expect(await store.remove(c.key), isTrue);
        expect(await store.list(), isEmpty);
      });
    }
  });

  group('a file path', () {
    VirtualFile file(String path, String content) => VirtualFile(
      path: path,
      content: content,
      encoding: 'utf8',
      mimeType: 'text/plain',
      size: utf8.encode(content).length,
      updatedAt: 1,
    );

    for (final c in cases) {
      test(c.note, () async {
        final store = PortVfsStore(backend);
        await store.put('ns:${c.key}', file(c.key, 'body'));
        final stored = await backend.call('files.get', {'ns': 'ns', 'path': c.id}) as Map;
        expect(stored['path'], c.id);
        expect(stored['legacyKey'], _legacyKeyOf(c));
        final read = await store.get('ns:${c.key}');
        expect(read!.path, c.key);
        expect(read.content, 'body');
        expect([for (final f in await store.all('ns:')) f.path], [c.key]);
        await store.delete('ns:${c.key}');
        expect(await store.get('ns:${c.key}'), isNull);
        expect(await store.all('ns:'), isEmpty);
      });
    }

    test('a percent sign is encoded: /50%.txt is /50%25.txt, and comes back as it was', () async {
      final store = PortVfsStore(backend);
      await store.put('ns:/50%.txt', file('/50%.txt', 'half'));
      expect(await backend.call('files.get', {'ns': 'ns', 'path': '/50%.txt'}), isNull);
      final stored = await backend.call('files.get', {'ns': 'ns', 'path': '/50%25.txt'}) as Map;
      expect(stored['legacyKey'], '/50%.txt');
      expect((await store.get('ns:/50%.txt'))!.path, '/50%.txt');
    });

    test('a prefix finds the files under it, whatever the characters of the prefix', () async {
      final store = PortVfsStore(backend);
      await store.put('ns:/50%/a.txt', file('/50%/a.txt', 'a'));
      await store.put('ns:/50%/b.txt', file('/50%/b.txt', 'b'));
      await store.put('ns:/60%/c.txt', file('/60%/c.txt', 'c'));
      await store.put('ns:/tab\t/d.txt', file('/tab\t/d.txt', 'd'));
      expect([for (final f in await store.all('ns:/50%/')) f.path], ['/50%/a.txt', '/50%/b.txt']);
      expect([for (final f in await store.all('ns:/tab\t')) f.path], ['/tab\t/d.txt']);
      expect(await store.all('ns:/50%/a.txt/none'), isEmpty);
    });
  });
}
