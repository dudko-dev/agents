// What each store of the old database becomes in the new one, read back through the ports the way
// the live stores read it: a chat as a chat, a file as a file, a setting as a setting - and what the
// ports have no place for carried whole, so that nothing the old database held is dropped.

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/migration.dart';
import 'package:dudko_agent_flutter/src/store/migration/message_ids.dart' show generatedMessageId;
import 'package:dudko_agent_flutter/src/store/port_util.dart' show readAllPages;
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/timestamp.dart';
import 'package:sembast/blob.dart';

import 'helpers/migration_fixture.dart';
import 'helpers/sqlite_backend.dart';

RunSnapshot _snapshot(String id, {required String status, required bool steps, String? session}) =>
    RunSnapshot(
      runId: id,
      startedAt: 5,
      status: status,
      goal: 'g',
      sessionId: session ?? 'chat-1',
      plan: const Plan(
        thought: 't',
        steps: [PlanStep(id: 's1', description: 'One')],
      ),
      remaining: steps ? const [PlanStep(id: 's1', description: 'One')] : const [],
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

void main() {
  group('the whole app database', () {
    test('every store is moved and reads back as it was', () async {
      final m = await Moved.make(seedApp);
      final report = await m.migrate();
      expectOk(report);
      expect([for (final s in report.stores) s.store], [...Legacy.known, 'extra']);
      expect(report['chats']!.records, 2);
      expect(report['files']!.records, 2);
      expect(report['_main']!.records, 4);
      expect(report['search_vectors']!.migrated, 3);
      expect(report['extra']!.carried, 1);
      // Every old store has a place saved, and the whole move is marked.
      for (final name in stateNames) {
        final state = await m.call('importState.get', {'store': name});
        expect(state['done'], isTrue, reason: name);
      }
      expect(await isMigrationComplete(m.backend), isTrue);
    });

    test('an empty database is a move that is done', () async {
      final m = await Moved.make((_) async {});
      final report = await m.migrate();
      expectOk(report);
      expect(report.stores.every((s) => s.records == 0), isTrue);
      expect(await isMigrationComplete(m.backend), isTrue);
    });

    test(
      'a store of the old database that the ports do not model is carried, not dropped',
      () async {
        final m = await Moved.make((l) async {
          await l.put('extra', 'k', {
            'x': 1,
            'y': [1, 2.5, null, 'z'],
          });
          await l.put('extra', 7, 'a number key');
          await l.put('extra', 'when', Timestamp.fromMillisecondsSinceEpoch(1000));
          await l.put('extra', 'blob', Blob(Uint8List.fromList([1, 2, 3])));
          await l.put('extra', 'a\u0007b', 'a control character in the key');
        });
        final report = await m.migrate();
        expectOk(report);
        expect(report['extra']!.carried, 5);
        Future<Json> get(String key) => m.call('kv.get', {'ns': 'sembast.extra', 'key': key});
        expect((await get('value:s:k'))['json'], {
          'x': 1,
          'y': [1, 2.5, null, 'z'],
        });
        expect((await get('value:i:7'))['json'], 'a number key');
        expect((await get('value:s:when'))['json'], {'@Timestamp': '1970-01-01T00:00:01.000Z'});
        expect((await get('value:s:blob'))['json'], {'@Blob': 'AQID'});
        final odd = await get('value:s:a%07b');
        expect(odd['json'], 'a control character in the key');
        expect(odd['legacyKey'], 'value:s:a\u0007b');
      },
    );
  });

  group('chats', () {
    test('a chat keeps its header and its messages, in order', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      final head = await m.call('chats.get', {'id': 'chat-1'});
      expect(head['title'], 'Greetings');
      expect(head['createdAt'], 1000);
      expect(head['contentAt'], 2000, reason: 'the old `updatedAt` is when the content changed');
      expect(head['usage'], {'inputTokens': 5, 'outputTokens': 7});
      expect(head['source'], 'https://gateway.example');
      expect(head['legacyKey'], isNull);
      final rows = await m.backend.messageRows('chat-1');
      expect([for (final r in rows) r['msgId']], ['msg-0', 'msg-1']);
      expect([for (final r in rows) r['ord']], [1, 2]);
      expect((rows[1]['json'] as Map)['content'], 'hi there');
      expect((rows[0]['json'] as Map)['startedAt'], 1000);
      // The newest chat is first, as in the old store.
      final list = await readAllPages(m.backend, 'chats.list');
      expect([for (final h in list) h['id']], ['chat-2', 'chat-1']);
    });

    test('the live store reads a migrated chat as the chat it was', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      final chat = await PortChatStore(m.backend).get('chat-1');
      expect(chat!.title, 'Greetings');
      expect(chat.createdAt, 1000);
      expect(chat.updatedAt, 2000);
      expect(chat.totalUsage, {'inputTokens': 5, 'outputTokens': 7});
      expect(chat.source, 'https://gateway.example');
      expect([for (final x in chat.messages) x['id']], ['msg-0', 'msg-1']);
      expect([for (final x in chat.messages) x['content']], ['hello', 'hi there']);
    });

    test('the title stays what it was: a rename is not undone by deriving it again', () async {
      final m = await Moved.make((l) async {
        await l.put('chats', 'c', {
          'id': 'c',
          'title': 'My own title',
          'createdAt': 1,
          'updatedAt': 2,
          'messages': [
            {'id': 'a', 'role': 'user', 'content': 'something quite different'},
          ],
        });
      });
      await m.migrate();
      expect((await m.call('chats.get', {'id': 'c'}))['title'], 'My own title');
    });

    test(
      'a message with no id gets the one the contract gives (made from the chat and place)',
      () async {
        final m = await Moved.make((l) async {
          await l.put('chats', 'chat-a', {
            'id': 'chat-a',
            'messages': [
              {'role': 'user', 'content': 'no id'},
              {'id': 'kept', 'role': 'assistant', 'content': 'has one'},
              {'role': 'user', 'content': 'no id either'},
            ],
          });
        });
        final report = await m.migrate();
        final rows = await m.backend.messageRows('chat-a');
        // Computed apart from the migration: SHA-256 of "<chat>\n<index>", base32, lower case.
        expect(
          [for (final r in rows) r['msgId']],
          [
            'legacy-z4glzcsznuc7nyofhewespl2r23hhogdx2e37jea4zy3brdncqcq',
            'kept',
            'legacy-r63m7dwrxg6zy2ipopxixcopkmmxijym2ypexvmf36wj5e3uwpuq',
          ],
        );
        expect((rows[0]['json'] as Map)['id'], rows[0]['msgId']);
        expect(notesAbout(report, 'had no id'), isNotEmpty);
      },
    );

    test(
      'a chat of a key with a character that is not text for the ports is still its chat',
      () async {
        final m = await Moved.make((l) async {
          await l.put('chats', 'é 日本', {
            'id': 'é 日本',
            'messages': [
              {'role': 'user', 'content': 'x'},
              {'role': 'user', 'content': 'y'},
              {'role': 'user', 'content': 'z'},
              {'role': 'user', 'content': 'w'},
            ],
          });
        });
        await m.migrate();
        final rows = await m.backend.messageRows('é 日本');
        expect(rows[3]['msgId'], 'legacy-jvjhfn5hzymokcml45qhrbherktimthkckomwy5fgtvnq7zxrtoa');
      },
    );

    test(
      'an id with a control character or none is its encoding, and the original is kept',
      () async {
        final m = await Moved.make((l) async {
          await l.put('chats', 'c', {
            'id': 'c',
            'messages': [
              {'id': 'a\tb', 'role': 'user', 'content': 'tab'},
              {'id': '', 'role': 'user', 'content': 'empty'},
              {'id': '100%', 'role': 'user', 'content': 'percent: a legal id, as it is'},
            ],
          });
        });
        final report = await m.migrate();
        expectOk(report);
        final rows = await m.backend.messageRows('c');
        expect([for (final r in rows) r['msgId']], ['a%09b', '%', '100%']);
        expect([for (final r in rows) r['legacyKey']], ['a\tb', '', null]);
        // The live store hands the original id back.
        final chat = await PortChatStore(m.backend).get('c');
        expect([for (final x in chat!.messages) x['id']], ['a\tb', '', '100%']);
        expect(notesAbout(report, 'control character'), isNotEmpty);
      },
    );

    test('a repeated id: the first keeps it, each later one takes the smallest free ~k', () async {
      final m = await Moved.make((l) async {
        await l.put('chats', 'c', {
          'id': 'c',
          'messages': [
            for (final id in ['x', 'x', 'x~2', 'x', 'y', 'y'])
              {'id': id, 'role': 'user', 'content': id},
          ],
        });
      });
      final report = await m.migrate();
      final rows = await m.backend.messageRows('c');
      // `x~2` is one of the ids the chat has, so the second `x` skips it.
      expect([for (final r in rows) r['msgId']], ['x', 'x~3', 'x~2', 'x~4', 'y', 'y~2']);
      // Nothing dropped: all six messages, each with its own words.
      expect(
        [for (final r in rows) (r['json'] as Map)['content']],
        ['x', 'x', 'x~2', 'x', 'y', 'y'],
      );
      expect(notesAbout(report, 'repeated'), isNotEmpty);
    });

    test('a repeated id with a control character keeps the original beside the chat', () async {
      final m = await Moved.make((l) async {
        await l.put('chats', 'c', {
          'id': 'c',
          'messages': [
            {'id': 'a\tb', 'content': '1'},
            {'id': 'a\tb', 'content': '2'},
          ],
        });
      });
      final report = await m.migrate();
      expectOk(report);
      final rows = await m.backend.messageRows('c');
      expect([for (final r in rows) r['msgId']], ['a%09b', 'a%09b~2']);
      // The first row says its key; the second is not the encoding of one, so the chat's leftover
      // says it.
      expect([for (final r in rows) r['legacyKey']], ['a\tb', null]);
      final left = await m.call('kv.get', {'ns': 'sembast.chats', 'key': 'leftover:s:c'});
      expect(left['json'], {
        '@ids': [
          {'index': 1, 'id': 'a\tb'},
        ],
      });
      // Why it is not on the row: a row's legacy key must be the one its id is the encoding of, and
      // the store refuses any other (the reference backup reader sets it on the `~2` row too, which
      // no store can take).
      await expectLater(
        m.backend.call('messages.put', {
          'chatId': 'c',
          'msgId': 'a%09b~2',
          'ord': 2,
          'json': {'id': 'a%09b~2'},
          'contentAt': 1,
          'legacyKey': 'a\tb',
        }),
        throwsA(isA<Object>().having((e) => '$e', 'message', contains('invalid_argument'))),
      );
    });

    test(
      'the id of a message with none is made from the chat\'s own id field, else its key',
      () async {
        final m = await Moved.make((l) async {
          await l.put('chats', 'key-1', {
            'id': 'record-id',
            'messages': [
              {'content': 'a'},
              {'content': 'b'},
            ],
          });
          await l.put('chats', 'key-2', {
            'messages': [
              {'content': 'a'},
            ],
          });
          await l.put('chats', 'key-3', {
            'id': '',
            'messages': [
              {'content': 'a'},
            ],
          });
        });
        expectOk(await m.migrate());
        Future<List<Object?>> ids(String chat) async => [
          for (final r in await m.backend.messageRows(chat)) r['msgId'],
        ];
        expect(await ids('key-1'), [
          generatedMessageId('record-id', 0),
          generatedMessageId('record-id', 1),
        ]);
        expect(await ids('key-2'), [generatedMessageId('key-2', 0)]);
        expect(await ids('key-3'), [generatedMessageId('key-3', 0)], reason: 'an empty id is none');
        // Pinned: the ids the contract's reference gives (`generatedMessageId`).
        expect(generatedMessageId('record-id', 0), isNot(generatedMessageId('key-1', 0)));
      },
    );

    test(
      'a field that is null is not one that is missing: the null is kept, each default is told',
      () async {
        final m = await Moved.make((l) async {
          await l.put('chats', 'nulls', {
            'id': 'nulls',
            'title': null,
            'createdAt': null,
            'updatedAt': 5,
            'totalUsage': null,
            'source': null,
            'messages': null,
          });
          await l.put('chats', 'missing', {'id': 'missing', 'updatedAt': 5});
        });
        final report = await m.migrate();
        expectOk(report);
        final left =
            (await m.call('kv.get', {'ns': 'sembast.chats', 'key': 'leftover:s:nulls'}))['json']
                as Map;
        expect(left['@nulls'], ['totalUsage', 'source', 'messages']);
        expect(left.containsKey('title'), isTrue, reason: 'title: null stays, as it was');
        expect(left['title'], isNull);
        expect(left.containsKey('createdAt'), isTrue);
        // The one that has no such fields has nothing beside it.
        expect(await m.raw('kv.get', {'ns': 'sembast.chats', 'key': 'leftover:s:missing'}), isNull);
        for (final chat in ['nulls', 'missing']) {
          final head = await m.call('chats.get', {'id': chat});
          expect(head['title'], 'New chat');
          expect(head['createdAt'], 0);
          expect(head['contentAt'], 5);
          expect(
            notesAbout(report, 'no title: given "New chat" ($chat)'),
            isNotEmpty,
            reason: chat,
          );
          expect(
            notesAbout(report, 'no usable createdAt: given 0 ($chat)'),
            isNotEmpty,
            reason: chat,
          );
        }
        expect(notesAbout(report, 'no usable updatedAt'), isEmpty);
      },
    );

    test('a message that was followed from another window is kept', () async {
      final m = await Moved.make((l) async {
        await l.put('chats', 'c', {
          'id': 'c',
          'messages': [
            {'id': 'own', 'role': 'user', 'content': 'mine'},
            {'id': 'theirs', 'role': 'user', 'content': 'followed', 'remote': true},
          ],
        });
      });
      final report = await m.migrate();
      expectOk(report);
      final rows = await m.backend.messageRows('c');
      expect([for (final r in rows) r['msgId']], ['own', 'theirs']);
      expect((rows[1]['json'] as Map)['remote'], true);
    });

    test('what the ports have no place for stays beside the chat', () async {
      final m = await Moved.make((l) async {
        await l.put('chats', 'c', {
          'id': 'c',
          'title': 5,
          'createdAt': 1.5,
          'updatedAt': -3,
          'pinned': true,
          'messages': [
            {'id': 'a', 'content': 'ok'},
            'not a message',
            {'content': 'no id', 'id': 42},
          ],
        });
      });
      final report = await m.migrate();
      expectOk(report);
      final head = await m.call('chats.get', {'id': 'c'});
      expect(head['title'], 'New chat');
      expect(head['createdAt'], 0);
      expect(head['contentAt'], 0);
      final left =
          (await m.call('kv.get', {'ns': 'sembast.chats', 'key': 'leftover:s:c'}))['json'] as Map;
      expect(left['title'], 5);
      expect(left['createdAt'], 1.5);
      expect(left['updatedAt'], -3);
      expect(left['pinned'], true);
      expect(left['@messages'], [
        {'index': 1, 'value': 'not a message'},
      ]);
      expect(left['@ids'], [
        {'index': 2, 'id': 42},
      ]);
      expect((await m.backend.messageRows('c')).length, 2);
      expect(notesAbout(report, 'pinned'), isNotEmpty);
    });

    test('a record that is not a chat is carried whole', () async {
      final m = await Moved.make((l) async {
        await l.put('chats', 'weird', 'just text');
      });
      final report = await m.migrate();
      expectOk(report);
      expect(report['chats']!.carried, 1);
      final row = await m.call('kv.get', {'ns': 'sembast.chats', 'key': 'value:s:weird'});
      expect(row['json'], 'just text');
    });

    test('a long chat crosses the pages of a listing', () async {
      final m = await Moved.make((l) async {
        await l.put('chats', 'long', {
          'id': 'long',
          'messages': [
            for (var i = 0; i < 1200; i++) {'id': 'm$i', 'content': 'text $i'},
          ],
        });
      });
      final report = await m.migrate();
      expectOk(report);
      final rows = await readAllPages(m.backend, 'messages.list', {'chatId': 'long'});
      expect(rows.length, 1200);
      expect(rows.last['msgId'], 'm1199');
    });

    test('a chat that is already there is made the old one: no message of another stays', () async {
      final m = await Moved.make(seedApp);
      // A half-done earlier try, or anything else: a chat of the same id with other messages.
      await m.backend.call('chats.put', {
        'id': 'chat-1',
        'title': 'Old try',
        'createdAt': 1,
        'contentAt': 9999,
      });
      await m.backend.call('messages.put', {
        'chatId': 'chat-1',
        'msgId': 'stray',
        'ord': 1,
        'json': {'id': 'stray'},
        'contentAt': 9999,
      });
      final report = await m.migrate();
      expectOk(report);
      final rows = await m.backend.messageRows('chat-1');
      expect([for (final r in rows) r['msgId']], ['msg-0', 'msg-1']);
      expect((await m.call('chats.get', {'id': 'chat-1'}))['title'], 'Greetings');
    });
  });

  group('memory (sessions)', () {
    test('the transcript of a session is moved as it is, with what the reader skips', () async {
      final m = await Moved.make((l) async {
        await l.put('memory', 'chat-1', {
          'messages': [
            {'role': 'user', 'content': 'a', 'ts': 1, 'extra': 'kept'},
            {'role': 'tool'},
            'a string',
          ],
          'note': 'beside',
        });
      });
      final report = await m.migrate();
      expectOk(report);
      final items = await readAllPages(m.backend, 'session.read', {'sessionId': 'chat-1'});
      expect([for (final i in items) i['seq']], [1, 2, 3]);
      expect(items[0]['json'], {'role': 'user', 'content': 'a', 'ts': 1, 'extra': 'kept'});
      expect(items[1]['json'], {'role': 'tool'});
      expect(items[2]['json'], 'a string');
      final left = await m.call('kv.get', {'ns': 'sembast.memory', 'key': 'leftover:s:chat-1'});
      expect(left['json'], {'note': 'beside'});
    });

    test('the live store loads a migrated session', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      final loaded = await PortContextStore(m.backend).load('chat-1');
      expect([for (final x in loaded) x.content], ['hello', 'hi there']);
      expect([for (final x in loaded) x.ts], [1000, 1001]);
    });

    test('a large session goes in calls of a bounded size, and reads back whole', () async {
      final m = await Moved.make((l) async {
        await l.put('memory', 'big', {
          'messages': [
            for (var i = 0; i < 5; i++) {'role': 'user', 'content': '$i' * 600000},
          ],
        });
      });
      final report = await m.migrate();
      expectOk(report);
      final writes = [
        for (final c in m.backend.log)
          if (c.op == 'session.replace' || c.op == 'session.append') c.op,
      ];
      expect(writes.first, 'session.replace');
      expect(writes.where((o) => o == 'session.replace').length, 1);
      expect(writes.length, greaterThan(2));
      final items = await readAllPages(m.backend, 'session.read', {'sessionId': 'big'});
      expect(items.length, 5);
      expect(((items[4]['json'] as Map)['content'] as String).length, 600000);
    });

    test('a session of no messages is moved, and says nothing', () async {
      final m = await Moved.make((l) async {
        await l.put('memory', 'empty', {'messages': []});
      });
      final report = await m.migrate();
      expectOk(report);
      expect(await readAllPages(m.backend, 'session.read', {'sessionId': 'empty'}), isEmpty);
    });
  });

  group('the notebook, user skills, facts', () {
    test('a lesson of the notebook is a lesson, the live store lists it', () async {
      final m = await Moved.make((l) async {
        await l.put('skills', 'notes', {
          'name': 'notes',
          'description': 'Keep notes',
          'content': 'Write them down.',
          'origin': {'kind': 'learned', 'at': 5},
        });
      });
      expectOk(await m.migrate());
      final row = await m.call('lessons.get', {'id': 'notes'});
      expect(row['json'], {
        'name': 'notes',
        'description': 'Keep notes',
        'content': 'Write them down.',
        'origin': {'kind': 'learned', 'at': 5},
      });
      final skills = await PortSkillStore(m.backend).list();
      expect([for (final s in skills) s.name], ['notes']);
    });

    test('a user skill and a fact are moved as they are', () async {
      final m = await Moved.make(seedApp);
      expectOk(await m.migrate());
      final skill = await m.call('skills.get', {'id': 'review'});
      expect((skill['json'] as Map)['files'], [
        {'path': 'a.md', 'content': 'A'},
      ]);
      final fact = await m.call('memory.get', {'id': 'fact-1'});
      expect(fact['json'], {'id': 'fact-1', 'text': 'Likes tea', 'at': 5, 'by': 'user'});
      // They are not in the notebook: the notebook is the old `skills` store, alone.
      final lessons = await readAllPages(m.backend, 'lessons.list');
      expect([for (final l in lessons) l['id']], ['notes']);
      expect(await m.raw('lessons.get', {'id': 'review'}), isNull);
    });
  });

  group('runs', () {
    test('a run that was cut short is resumable, one that finished is not', () async {
      final m = await Moved.make((l) async {
        await l.put('runs', 'run-1', _snapshot('run-1', status: 'executing', steps: true).toJson());
        await l.put(
          'runs',
          'run-2',
          _snapshot('run-2', status: 'complete', steps: false, session: 'chat-2').toJson(),
        );
        await l.put('runs', 'run-3', _snapshot('run-3', status: 'stopped', steps: false).toJson());
      });
      expectOk(await m.migrate());
      final one = await m.call('runs.get', {'runId': 'run-1'});
      expect(one['status'], 'executing');
      expect(one['resumable'], isTrue);
      expect(one['sessionId'], 'chat-1');
      expect((one['snapshot'] as Map)['goal'], 'g');
      expect((await m.call('runs.get', {'runId': 'run-2'}))['resumable'], isFalse);
      // Nothing left to do is not resumable, whatever the status says.
      expect((await m.call('runs.get', {'runId': 'run-3'}))['resumable'], isFalse);
      // The live store offers what the old one did.
      final open = await PortRunStore(m.backend).interrupted();
      expect([for (final s in open) s.runId], ['run-1']);
      expect((await PortRunStore(m.backend).load('run-2'))!.status, 'complete');
    });

    test('a run is resumable as the core resumes it: an Orchestrator run with no steps is', () async {
      RunSnapshot orchestrated(String id, {int? attempt}) {
        final base = _snapshot(id, status: 'executing', steps: false);
        return RunSnapshot(
          runId: base.runId,
          startedAt: base.startedAt,
          status: base.status,
          goal: base.goal,
          sessionId: base.sessionId,
          plan: base.plan,
          remaining: const [],
          trace: const [],
          done: const [],
          findings: const [],
          usage: base.usage,
          iterations: 0,
          revisions: 0,
          toolCalls: 0,
          applied: 0,
          attempt: attempt,
          orchestrator: const {
            'graph': {'nodes': []},
            'definition': {},
            'visits': [],
          },
        );
      }

      final m = await Moved.make((l) async {
        await l.put('runs', 'orch', orchestrated('orch', attempt: 1).toJson());
        await l.put('runs', 'orch-fresh', orchestrated('orch-fresh').toJson());
        // An attempt that is not a whole number from 1: the resume refuses it, so it is not offered.
        await l.put('runs', 'orch-zero', orchestrated('orch-zero', attempt: 0).toJson());
        final zero = _snapshot('zero', status: 'executing', steps: true).toJson()..['attempt'] = 0;
        await l.put('runs', 'zero', zero);
      });
      expectOk(await m.migrate());
      expect((await m.call('runs.get', {'runId': 'orch'}))['resumable'], isTrue);
      expect((await m.call('runs.get', {'runId': 'orch-fresh'}))['resumable'], isTrue);
      expect((await m.call('runs.get', {'runId': 'orch-zero'}))['resumable'], isFalse);
      expect((await m.call('runs.get', {'runId': 'zero'}))['resumable'], isFalse);
      // The live store offers the same two.
      final open = await PortRunStore(m.backend).interrupted();
      expect([for (final s in open) s.runId]..sort(), ['orch', 'orch-fresh']);
    });

    test('a run is what the live reader makes of it: no session is the default session', () async {
      final m = await Moved.make((l) async {
        final json = _snapshot('r', status: 'executing', steps: true).toJson()..remove('sessionId');
        await l.put('runs', 'r', json);
        // No status: the live reader throws on it, so the run was never one that could be loaded.
        final bare = _snapshot('s', status: 'executing', steps: true).toJson()..remove('status');
        await l.put('runs', 's', bare);
      });
      final report = await m.migrate();
      expectOk(report);
      final r = await m.call('runs.get', {'runId': 'r'});
      expect(r['sessionId'], 'default', reason: 'what `RunSnapshot.fromJson` gives');
      expect(r['resumable'], isTrue);
      expect((await PortRunStore(m.backend).load('r'))!.sessionId, 'default');
      final s = await m.call('runs.get', {'runId': 's'});
      expect(s['status'], 'unknown');
      expect(s['resumable'], isFalse);
      expect(notesAbout(report, 'cannot read this run'), isNotEmpty);
      expect(
        await PortRunStore(m.backend).load('s'),
        isNull,
        reason: 'the live reader skips it too',
      );
    });

    test('a record that is no run is carried; one with no status is "unknown"', () async {
      final m = await Moved.make((l) async {
        await l.put('runs', 'text', 'not a run');
        await l.put('runs', 'bare', {'goal': 'g'});
      });
      final report = await m.migrate();
      expectOk(report);
      expect(report['runs']!.carried, 1);
      expect(report['runs']!.migrated, 1);
      final bare = await m.call('runs.get', {'runId': 'bare'});
      expect(bare['status'], 'unknown');
      expect(bare['resumable'], isFalse);
      expect(bare['sessionId'], isNull);
      expect(bare['snapshot'], {'goal': 'g'});
      expect(
        (await m.call('kv.get', {'ns': 'sembast.runs', 'key': 'value:s:text'}))['json'],
        'not a run',
      );
    });
  });

  group('files', () {
    test('a text file, a small binary file and a large one', () async {
      final big = bytesOf(2500000, 3);
      final m = await Moved.make((l) async {
        await l.put('files', 'workspace:/notes.txt', {
          'path': '/notes.txt',
          'content': 'héllo',
          'encoding': 'utf8',
          'mimeType': 'text/plain',
          'size': 6,
          'updatedAt': 555,
        });
        await l.put('files', 'workspace:/small.png', {
          'path': '/small.png',
          'content': base64Encode([1, 2, 3, 4]),
          'encoding': 'base64',
          'mimeType': 'image/png',
          'size': 4,
          'updatedAt': 556,
        });
        await l.put('files', 'workspace:/big.bin', {
          'path': '/big.bin',
          'content': base64Encode(big),
          'encoding': 'base64',
          'mimeType': 'application/octet-stream',
          'size': big.length,
          'updatedAt': 557,
        });
      });
      final report = await m.migrate();
      expectOk(report);
      final store = PortVfsStore(m.backend);
      final text = await store.get('workspace:/notes.txt');
      expect(text!.content, 'héllo');
      expect(text.mimeType, 'text/plain');
      expect(text.encoding, 'utf8');
      final small = await store.get('workspace:/small.png');
      expect(small!.bytes, [1, 2, 3, 4]);
      expect(small.mimeType, 'image/png');
      final large = await store.get('workspace:/big.bin');
      expect(large!.bytes, big);
      // The large one is a blob of the store: three parts, one entry naming it.
      final head = await m.call('files.get', {'ns': 'workspace', 'path': '/big.bin'});
      expect(head['sha256'], sha(big));
      expect(head['inline'], isNull);
      expect(m.backend.argsOf('blobs.putPart').length, 3);
      expect(report['files']!.migrated, 3);
    });

    test('a file with no mime type gets the one its name says', () async {
      final m = await Moved.make((l) async {
        await l.put('files', 'workspace:/page.html', {'path': '/page.html', 'content': '<p/>'});
      });
      expectOk(await m.migrate());
      final f = await PortVfsStore(m.backend).get('workspace:/page.html');
      expect(f!.mimeType, 'text/html');
    });

    test('the time of a file, which the ports do not hold, stays beside it', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      final left = await m.call('kv.get', {
        'ns': 'sembast.files',
        'key': 'leftover:s:workspace:/notes.txt',
      });
      expect(left['json'], {'updatedAt': 555});
    });

    test('a file whose base64 has no padding is moved as a file, and opens', () async {
      final big = bytesOf(70000, 5);
      final m = await Moved.make((l) async {
        Future<void> put(String path, String content, int size) =>
            l.put('files', 'workspace:$path', {
              'path': path,
              'content': content,
              'encoding': 'base64',
              'mimeType': 'application/octet-stream',
              'size': size,
              'updatedAt': 555,
            });
        await put('/hello.bin', 'aGVsbG8', 5);
        await put('/lines.bin', 'aGVs\nbG8=\n', 5);
        await put('/url.bin', '-_8', 2);
        await put('/big.bin', base64Encode(big).replaceAll('=', ''), big.length);
        await put('/broken.bin', 'aGVsbG8!', 5);
        await put('/short.bin', 'a', 1);
      });
      final report = await m.migrate();
      expectOk(report);
      expect(report['files']!.migrated, 4);
      expect(report['files']!.carried, 2);
      final store = PortVfsStore(m.backend);
      expect((await store.get('workspace:/hello.bin'))!.bytes, utf8.encode('hello'));
      expect((await store.get('workspace:/lines.bin'))!.bytes, utf8.encode('hello'));
      expect((await store.get('workspace:/url.bin'))!.bytes, [251, 255]);
      expect((await store.get('workspace:/big.bin'))!.bytes, big);
      expect(await store.get('workspace:/broken.bin'), isNull);
      expect(await store.get('workspace:/short.bin'), isNull);
      // Nothing of a moved file's own words is left over to be carried beside it.
      final left = await m.call('kv.get', {
        'ns': 'sembast.files',
        'key': 'leftover:s:workspace:/hello.bin',
      });
      expect(left['json'], {'updatedAt': 555});
      final broken = await m.call('kv.get', {
        'ns': 'sembast.files',
        'key': 'value:s:workspace:/broken.bin',
      });
      expect((broken['json'] as Map)['content'], 'aGVsbG8!');
    });

    test('a key with no namespace, or a record that is no file, is carried whole', () async {
      final m = await Moved.make((l) async {
        await l.put('files', 'no-namespace', {'path': 'no-namespace', 'content': 'x'});
        await l.put('files', 'ws:/broken', {
          'path': '/broken',
          'content': '!!!',
          'encoding': 'base64',
        });
        await l.put('files', 'ws:/nothing', {'path': '/nothing'});
      });
      final report = await m.migrate();
      expectOk(report);
      expect(report['files']!.carried, 3);
      expect(report['files']!.migrated, 0);
      expect(
        (await m.call('kv.get', {'ns': 'sembast.files', 'key': 'value:s:no-namespace'}))['json'],
        {'path': 'no-namespace', 'content': 'x'},
      );
    });

    test('a file of more than the inline limit and a file of exactly it', () async {
      final exact = bytesOf(65536);
      final over = bytesOf(65537);
      final m = await Moved.make((l) async {
        await l.put('files', 'ws:/exact', {
          'path': '/exact',
          'content': base64Encode(exact),
          'encoding': 'base64',
        });
        await l.put('files', 'ws:/over', {
          'path': '/over',
          'content': base64Encode(over),
          'encoding': 'base64',
        });
      });
      expectOk(await m.migrate());
      expect((await m.call('files.get', {'ns': 'ws', 'path': '/exact'}))['sha256'], isNull);
      expect((await m.call('files.get', {'ns': 'ws', 'path': '/over'}))['sha256'], sha(over));
    });
  });

  group('settings: model_listings and the main store', () {
    test('every record is a setting of its namespace, as it was', () async {
      final m = await Moved.make(seedApp);
      expectOk(await m.migrate());
      final listing = await m.call('kv.get', {'ns': 'model_listings', 'key': 'openai'});
      expect(listing['json'], {
        'provider': 'openai',
        'at': 7,
        'models': ['a', 'b'],
      });
      final roles = await m.call('kv.get', {'ns': 'model_listings', 'key': '_roles'});
      expect((roles['json'] as Map)['planner'], {'provider': 'openai', 'id': 'a'});
      for (final e in {
        'settings': {'theme': 'dark', 'language': 'en'},
        'model': {'provider': 'openai', 'id': 'a'},
        'consent': {'at': 9, 'version': 1},
        'lastBackup': 1234,
      }.entries) {
        expect((await m.call('kv.get', {'ns': 'main', 'key': e.key}))['json'], e.value);
      }
    });

    test('a number key of the main store is carried, not mistaken for a setting', () async {
      final m = await Moved.make((l) async {
        await l.put('_main', 5, 'five');
        await l.put('_main', 'settings', {'a': 1});
      });
      final report = await m.migrate();
      expectOk(report);
      expect(report['_main']!.migrated, 1);
      expect(report['_main']!.carried, 1);
      expect((await m.call('kv.get', {'ns': 'sembast._main', 'key': 'value:i:5'}))['json'], 'five');
    });
  });

  group('search vectors', () {
    test('the model and its vectors', () async {
      final m = await Moved.make(seedApp);
      expectOk(await m.migrate());
      expect((await m.call('vectors.model', {}))['model'], 'embed-1');
      final items = await readAllPages(m.backend, 'vectors.list');
      expect([for (final v in items) v['textHash']], ['aaa', 'bbb']);
      expect(items[0]['dim'], 2);
      expect(items[0]['vec'], base64Encode([0, 0, 128, 63, 0, 0, 0, 64]));
    });

    test('a value that is no vector is carried, the old reader skipped it', () async {
      final m = await Moved.make((l) async {
        await l.put('search_vectors', 'model', 'embed-1');
        await l.put('search_vectors', 'v:ok', base64Encode([0, 0, 128, 63]));
        await l.put('search_vectors', 'v:odd', base64Encode([1, 2, 3]));
        await l.put('search_vectors', 'v:text', 'not base64!');
        await l.put('search_vectors', 'v:num', 5);
        await l.put('search_vectors', 'stray', 'x');
      });
      final report = await m.migrate();
      expectOk(report);
      expect(report['search_vectors']!.migrated, 2, reason: 'the model, one vector');
      expect(report['search_vectors']!.carried, 4);
      final kept = await readAllPages(m.backend, 'kv.list', {'ns': 'sembast.search_vectors'});
      expect(
        [for (final k in kept) k['key']],
        ['value:s:stray', 'value:s:v:num', 'value:s:v:odd', 'value:s:v:text'],
      );
    });

    test('vectors with no model named are carried: the ports hold none without one', () async {
      final m = await Moved.make((l) async {
        await l.put('search_vectors', 'v:a', base64Encode([0, 0, 128, 63]));
      });
      final report = await m.migrate();
      expectOk(report);
      expect(report['search_vectors']!.carried, 1);
      expect((await m.call('vectors.model', {}))['model'], isNull);
    });

    test(
      'another model in the new store: its vectors stay, the old ones stay in sembast',
      () async {
        final m = await Moved.make(seedApp);
        await m.backend.call('vectors.setModel', {'model': 'newer'});
        await m.backend.call('vectors.put', {
          'model': 'newer',
          'items': [
            {
              'textHash': 'zzz',
              'dim': 1,
              'vec': base64Encode([0, 0, 0, 0]),
            },
          ],
        });
        final report = await m.migrate();
        expectOk(report);
        final s = report['search_vectors']!;
        expect(s.kept, 3);
        expect(s.migrated, 0);
        expect(s.notes.where((n) => n.contains('another model')), isNotEmpty);
        expect((await m.call('vectors.model', {}))['model'], 'newer');
        expect(
          [for (final v in await readAllPages(m.backend, 'vectors.list')) v['textHash']],
          ['zzz'],
        );
      },
    );
  });

  group('a store the ports do not model: carried whole, under a name the settings port takes', () {
    test('the name of a namespace holds no colon, no control character, and at most 256', () {
      expect(carryNamespace('extra'), 'sembast.extra');
      expect(carryNamespace('a:b'), 'sembast.a%3Ab');
      expect(carryNamespace('50%'), 'sembast.50%25');
      expect(carryNamespace('x\ny'), 'sembast.x%0Ay');
      expect(carryNamespace('caf\u00e9'), 'sembast.caf\u00e9');
      final long = carryNamespace('s' * 400);
      expect(long.runes.length, 256);
      expect(long, isNot(carryNamespace('${'s' * 399}t')), reason: 'a cut name is told apart');
      // The hash is of the name's UTF-8 bytes (not of its UTF-16 units): fixed, so that two
      // implementations of the rule agree.
      expect(carryNamespace('\u00e9' * 300), 'sembast.${'\u00e9' * 230}%~7250b66610f8b7db');
      expect(carryNamespace('\u{1F600}' * 300), 'sembast.${'\u{1F600}' * 230}%~3a49cf350579afd4');
      for (final name in ['a:b', 'x\ny', '50%', 's' * 400, '\u{1F600}' * 300]) {
        final ns = carryNamespace(name);
        expect(ns.contains(':'), isFalse, reason: name);
        expect(ns.runes.length, lessThanOrEqualTo(256), reason: name);
        expect(ns.runes.any((c) => c < 0x20), isFalse, reason: name);
      }
    });

    test('stores of the old database with such names are moved, each in its own', () async {
      final names = ['plugin:cache', 'tab\there', 'x' * 400, 'y' * 400];
      final m = await Moved.make((l) async {
        for (final n in names) {
          await l.put(n, 'k', {'store': n});
        }
      });
      final report = await m.migrate();
      expectOk(report);
      for (final n in names) {
        expect(report[n]!.carried, 1, reason: n);
        final row = await m.call('kv.get', {'ns': carryNamespace(n), 'key': 'value:s:k'});
        expect(row['json'], {'store': n}, reason: n);
      }
      expect({for (final n in names) carryNamespace(n)}.length, names.length);
    });
  });

  group('stores the host named itself (`storeNames`)', () {
    test(
      'a store with a name of the host\'s is moved from it, and reported as the app\'s',
      () async {
        final m = await Moved.make((l) async {
          await l.put('my_chats', 'c1', {
            'id': 'c1',
            'title': 'Mine',
            'createdAt': 1,
            'updatedAt': 2,
            'messages': [
              {'id': 'a', 'role': 'user', 'content': 'x'},
            ],
          });
          await l.put('my_runs', 'r1', _snapshot('r1', status: 'executing', steps: true).toJson());
          await l.put('extra', 'k', 1);
        });
        final report = await m.migrate(
          options: const MigrationOptions(storeNames: {'chats': 'my_chats', 'runs': 'my_runs'}),
        );
        expectOk(report);
        expect(report['chats']!.records, 1);
        expect(report['runs']!.records, 1);
        expect(report['my_chats'], isNull, reason: 'it is the app\'s chats, whatever it is called');
        expect((await m.call('chats.get', {'id': 'c1'}))['title'], 'Mine');
        expect((await m.call('runs.get', {'runId': 'r1'}))['resumable'], isTrue);
        expect((await m.call('importState.get', {'store': 'sembast:chats'}))['done'], isTrue);
        expect(await m.raw('importState.get', {'store': 'sembast:my_chats'}), isNull);
        // Without the names, the same database is two stores of the kind the ports do not model.
        final other = SqliteBackend.open();
        addTearDown(other.dispose);
        final plain = await migrateFromSembast(legacy: m.db, backend: other);
        expect(plain['my_chats']!.carried, 1);
        expect(plain['chats']!.records, 0);
      },
    );

    test('a name that cannot be is refused, before anything is read', () async {
      final m = await Moved.make(seedApp);
      Future<void> refused(Map<String, String> names) => expectLater(
        m.migrate(options: MigrationOptions(storeNames: names)),
        throwsArgumentError,
        reason: '$names',
      );
      await refused({'nothing': 'x'});
      await refused({'_main': 'other'});
      await refused({'chats': ''});
      await refused({'chats': 'files'});
      await refused({'chats': 'x', 'runs': 'x'});
      // A store of the database that has the name of one the migration knows, which was moved
      // away from it: it would share that store's place.
      await refused({'chats': 'my_chats'});
      expect(await isMigrationComplete(m.backend), isFalse);
    });
  });

  group('the new store is the one the live stores read', () {
    test('a chat migrated and a chat saved by the live store look the same to a reader', () async {
      final m = await Moved.make(seedApp);
      await m.migrate();
      final live = PortChatStore(m.backend);
      await live.save('live-1', [
        {'id': 'msg-0', 'role': 'user', 'content': 'hello'},
      ], now: () => 5000);
      final list = await live.list();
      expect([for (final c in list) c.id], ['live-1', 'chat-2', 'chat-1']);
    });
  });
}
