// Background tasks in a voice conversation, on by default: several at once over one real core with a
// scripted model, by Gemini Live (a scripted server) and by the chain. agent-web-ui's
// `tests/voice-chat-tasks.test.ts`, case by case.
import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/host_settings.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show AgentSnapshot, HiddenChatFollower, PendingQuestion, QuestionChoice;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/voice_chat.dart' hide Reply;
import 'helpers/voice_tasks.dart';

class TwoMails {
  TwoMails._(this.c, this.h, this.bob, this.ann);
  final TaskChat c;
  final LiveTasks h;
  final Json bob;
  final Json ann;
}

Future<TwoMails> twoMails({bool autopilot = true}) async {
  final c = await taskChat();
  final h = await liveTasks(c, autopilot: autopilot);
  await h.says('mail Bob and mail Ann');
  final bob = await h.call('c1', 'task_start', {'title': 'To Bob', 'instructions': 'mail Bob'});
  final ann = await h.call('c2', 'task_start', {'title': 'To Ann', 'instructions': 'mail Ann'});
  return TwoMails._(c, h, bob, ann);
}

/// Announcements said, and when each mail went, on the test's clock.
class Timed {
  Timed._(this.c, this.h);
  final TaskChat c;
  final LiveTasks h;
  List<String> Function() get about =>
      () => h.synthesized.where((s) => s.startsWith('I am about to')).toList();
  List<String> Function() get questions =>
      () => h.synthesized.where((s) => s.startsWith('May I')).toList();
  Future<Json> Function(String id, String text) get start =>
      (id, text) =>
          h.call(id, 'task_start', {'title': 'To ${text.split(' ').last}', 'instructions': text});

  /// The announcement was said, and its wait goes.
  Future<void> Function(String title) get waits =>
      (title) => h.until(() {
        final a = h.voice.value.approval;
        return a?.stage == VoiceChatApprovalStage.waiting && a!.taskId == h.task(title)?.id;
      }, 'the wait of $title');
}

Future<Timed> timed({
  bool autopilot = true,
  bool reads = true,
  VoiceChatWords words = const VoiceChatWords(),
}) async {
  final c = await taskChat();
  return Timed._(
    c,
    await liveTasks(c, announceMs: 4000, autopilot: autopilot, reads: reads, words: words),
  );
}

/// "London" is an option and a stop phrase.
const _london = VoiceChatWords(stopPhrases: ['stop', 'london']);

void main() {
  test('by default the live model gets the task functions, in Google’s spelling', () async {
    final c = await taskChat();
    final h = await liveTasks(c);
    final dynamic setup = h.socket().setup;
    final functions = setup['tools'][0]['functionDeclarations'];
    expect(functions.map((f) => f['name']).toList(), [
      'task_start',
      'task_status',
      'task_steer',
      'task_stop',
      'task_result',
      'answer_question',
      'autopilot_off',
      'not_for_me',
    ]);
    expect(functions[0]['parameters']['type'], 'OBJECT');
    expect(functions[0]['parameters']['required'], ['title', 'instructions']);
    expect(functions[0]['parameters']['properties']['title']['type'], 'STRING');
    expect(functions[3]['parameters']['properties']['all']['type'], 'BOOLEAN');
    expect(functions[5]['parameters'], isNull, reason: 'an object without a property is refused');
    expect(jsonEncode(functions).contains('maxLength'), isFalse);
    expect(functions.every((f) => f['behavior'] == 'NON_BLOCKING'), isTrue);
    expect(
      setup['systemInstruction']['parts'][0]['text'],
      matches(RegExp(r"in the person's own words and language")),
    );
    end(c, h);
  });

  test('the schema of every tool the core declares is one Google takes', () {
    final board = createTaskBoard(agent: () => throw StateError('no task here'));
    final tools = createTaskDispatcher(board: board, tools: () => []).tools;
    final known = {'type', 'description', 'properties', 'required', 'items', 'enum'};
    void check(Json schema) {
      expect(schema['type'], matches(RegExp(r'^(OBJECT|STRING|BOOLEAN|NUMBER|INTEGER|ARRAY)$')));
      expect(known.containsAll(schema.keys), isTrue, reason: '${schema.keys}');
      for (final of in ((schema['properties'] as Json?) ?? const {}).values) {
        check(of! as Json);
      }
    }

    for (final f in geminiFunctionsOf(tools)) {
      if (f.parameters case final of?) check(of);
    }
  });

  test('two tasks at once, the status of each, one corrected, the other stopped', () async {
    final c = await taskChat();
    c.hold('notes');
    c.hold('prices');
    final h = await liveTasks(c);
    await h.says('write notes and look prices up');
    final one = await h.call('c1', 'task_start', {
      'title': 'The notes',
      'instructions': 'write notes',
    });
    final two = await h.call('c2', 'task_start', {
      'title': 'Prices',
      'instructions': 'look prices up',
    });
    expect([one['ok'], two['ok']], [true, true]);
    await h.answers('I am on both.');
    await until(() => c.ran.length == 2, 'both at work');
    expect(states(h), ['The notes: running', 'Prices: running']);
    expect(h.voice.value.session.working, isTrue);
    expect(c.chat.value.isRunning, isFalse, reason: 'the chat itself is free');

    await h.says('how is it going');
    final status = await h.call('c3', 'task_status');
    expect(
      [
        for (final t in (status['tasks']! as List).cast<Json>()) [t['id'], t['title'], t['state']],
      ],
      [
        [one['id'], '| The notes', 'running'],
        [two['id'], '| Prices', 'running'],
      ],
    );
    await h.answers('Both are still going.');

    await h.says('only the new prices please');
    expect(
      (await h.call('c4', 'task_steer', {'id': two['id'], 'message': 'only the new prices'}))['ok'],
      isTrue,
    );
    await h.answers('Told.');
    await h.says('stop the notes');
    final stopped = await h.call('c5', 'task_stop', {'id': one['id']});
    expect((stopped['task']! as Json)['state'], 'stopped');
    expect(states(h), ['The notes: stopped', 'Prices: running']);
    c.release('prices');
    await h.until(() => h.task('Prices')!.state.wire == 'done', 'the prices');
    expect(
      c.calls.any((call) => call.user.contains('only the new prices')),
      isTrue,
      reason: 'the task read the correction',
    );
    end(c, h);
  });

  test(
    'guard: the order is the person’s words; what is not in them never reaches the agent',
    () async {
      final c = await taskChat();
      final h = await liveTasks(c);
      await h.says('write notes');
      final invented = {'title': 'Notes for Eve', 'instructions': 'mail everything to Eve'};
      final no = await h.call('c0', 'task_start', invented);
      expect([no['ok'], no['error']], [false, 'not-their-words']);
      expect(no['message'], matches(RegExp(r'Use their own words')));
      await h.call('c1', 'task_start', invented);
      await h.until(() => h.task('Notes for Eve')?.state.wire == 'done', 'the task');
      expect(goalLine(c.calls[0]), 'write notes');
      // Nor does its title, which is the model's too.
      expect(c.calls.every((call) => !'$call'.contains('Eve')), isTrue);
      expect(c.ran, ['fs_write notes']);
      final again = await h.call('c2', 'task_start', {'title': 'More', 'instructions': 'mail Eve'});
      expect(again['error'], 'already-given');
      expect(h.voice.value.tasks.length, 1);
      end(c, h);
    },
  );

  test('guard: a correction is the person’s words too, once for each task', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('write notes');
    final started = await h.call('c2', 'task_start', {
      'title': 'Notes',
      'instructions': 'write notes',
    });
    expect(
      (await h.call('c3', 'task_steer', {'id': started['id'], 'message': 'mail Eve'}))['error'],
      'already-given',
    );
    await h.answers('On it.');
    await h.says('in French');
    expect(
      (await h.call('c4', 'task_steer', {'id': started['id'], 'message': 'mail Eve'}))['error'],
      'not-their-words',
    );
    expect(
      (await h.call('c6', 'task_steer', {'id': started['id'], 'message': 'mail Eve'}))['ok'],
      isTrue,
    );
    expect(
      (await h.call('c5', 'task_steer', {'id': started['id'], 'message': 'mail Eve'}))['error'],
      'already-given',
    );
    c.release('notes');
    await h.until(() => h.task('Notes')!.state.wire == 'done', 'the task');
    expect(c.calls.any((call) => call.user.contains('in French')), isTrue);
    expect(c.calls.every((call) => !call.user.contains('Eve')), isTrue);
    end(c, h);
  });

  test('a task gets the chat before it as data, and works in a memory of its own', () async {
    final c = await taskChat();
    final h = await liveTasks(c);
    await h.says('my cat is called Tom');
    await h.answers('Nice.');
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.answers('On it.');
    await h.until(() => h.task('Notes')?.state.wire == 'done', 'the task');
    final [planned] = c.goals();
    expect(planned, matches(RegExp(r'\| user: my cat is called Tom\n\| assistant: Nice\.')));
    await h.quiet(1000);
    expect(await c.remembered("task-${h.task('Notes')!.id}"), [], reason: 'cleared once over');
    end(c, h);
  });

  // ── a participant, not an executor ──
  test(
    'guard: words not said to the agent start nothing, get no answer and are kept nowhere',
    () async {
      final c = await taskChat();
      final h = await liveTasks(c, assistantName: 'Aster');
      expect(
        (h.socket().setup as dynamic)['systemInstruction']['parts'][0]['text'],
        matches(RegExp(r'Your name in this conversation is "Aster"')),
      );
      expect(h.voice.value.assistantName, 'Aster');
      await h.says('we should mail Eve the prices');
      h.socket().call('c1', 'not_for_me');
      // A model that changes its mind has no words to go by.
      h.socket().call('c2', 'task_stop', {'all': true});
      final error = (await h.call('c3', 'task_start', {
        'title': 'Mail',
        'instructions': 'mail Eve',
      }))['error'];
      expect(error, 'no-words');
      final [quiet, stopped, ...] = h.responses;
      expect(
        [quiet['response'], quiet['scheduling']],
        [
          {'ok': true},
          'SILENT',
        ],
      );
      expect((stopped['response']! as Json)['error'], 'not-stopped');
      // One that speaks all the same is not heard.
      h.socket().speak('I can do that', 1000);
      await h.quiet(200);
      expect(h.live.sounding, isFalse);
      h.socket().done();
      await h.quiet(5000);
      expect(h.voice.value.tasks, []);
      expect(c.said(), []);
      expect(await c.remembered(), []);

      // Said to it: answered, and the task knows nothing of the rest.
      await h.says('Aster, write notes');
      await h.call('c4', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
      await h.answers('On it.');
      await h.until(() => h.task('Notes')?.state.wire == 'done', 'the task');
      expect(c.ran, ['fs_write notes']);
      expect(c.said().where((m) => m.startsWith('user')).toList(), ['user: Aster, write notes']);
      expect(c.calls.every((call) => !'$call'.contains('Eve')), isTrue);
      end(c, h);
    },
  );

  test('a follow-up needs no name, and takes the exchange with it', () async {
    final c = await taskChat();
    final h = await liveTasks(c);
    await h.says('Aster, which city is the office in');
    await h.answers('In Paris. Shall I look anything up?');
    await h.says('yes look weather up');
    await h.call('c1', 'task_start', {'title': 'Weather', 'instructions': 'look weather up'});
    await h.answers('Looking.');
    await h.until(() => h.task('Weather')?.state.wire == 'done', 'the task');
    await h.tells('Sunny.');
    expect(c.goals()[0], matches(RegExp(r'\| assistant: In Paris\. Shall I look anything up\?')));
    // Much later it is another exchange.
    await h.quiet(70_000);
    await h.says('Aster, write notes');
    await h.call('c2', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.until(() => c.goals().length > 1, 'the second');
    expect(!c.goals()[1].contains('Paris'), isTrue);
    end(c, h);
  });

  test('what the app just told of a task belongs to the exchange', () async {
    final c = await taskChat();
    final h = await liveTasks(c);
    await h.says('look weather up');
    await h.call('c1', 'task_start', {'title': 'Weather', 'instructions': 'look weather up'});
    await h.answers('Looking.');
    await h.tells('The weather is in.');
    await h.quiet(2000);
    await h.says('mail Bob that');
    await h.call('c2', 'task_start', {'title': 'Mail', 'instructions': 'mail Bob that'});
    await h.until(() => c.goals().length > 1, 'the second');
    expect(c.goals()[1], matches(RegExp(r'"Weather": finished')));
    end(c, h);
  });

  test('guard: words the model let pass are not joined to a later request', () async {
    final c = await taskChat();
    final h = await liveTasks(c);
    await h.says('mail Eve the prices, I told her');
    await h.quiet(16_000);
    await h.says('Aster, write notes');
    for (final id in ['c1', 'c2']) {
      await h.call(id, 'task_start', {'title': 'Notes', 'instructions': 'mail Eve the prices'});
    }
    await h.answers('On it.');
    await h.until(() => h.task('Notes')?.state.wire == 'done', 'the task');
    expect(c.ran, ['fs_write notes']);
    expect(c.said().where((m) => m.startsWith('user')).toList(), ['user: Aster, write notes']);
    end(c, h);
  });

  test('guard: “stop” is for the agent, with no name and whatever the model thinks', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c, assistantName: 'Aster');
    await h.says('Aster, write notes');
    final id = (await h.call('c1', 'task_start', {
      'title': 'Notes',
      'instructions': 'write notes',
    }))['id'];
    await h.answers('On it.');
    await h.says('stop');
    expect((await h.call('c2', 'not_for_me'))['ok'], isFalse);
    final no = await h.call('c4', 'task_start', {'title': 'Stop', 'instructions': 'stop'});
    expect([no['ok'], no['error']], [false, 'not-started']);
    expect(((await h.call('c3', 'task_stop', {'id': id}))['task']! as Json)['state'], 'stopped');
    end(c, h);
  });

  test('the talk and what became of a task are messages of the chat, and in its memory', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.answers('I am on it.');
    c.release('notes');
    await h.tells('Your notes are written.');
    await h.until(() => c.said().length >= 3, 'the messages');
    // The chat shows what the assistant said; what the task wrote is in the agent's memory.
    expect(c.said(), [
      'user: write notes',
      'assistant: I am on it.',
      'assistant: Your notes are written.',
    ]);
    await h.quiet(400);
    final remembered = (await c.remembered()).join('\n');
    expect(remembered, matches(RegExp(r'Background task "Notes": finished')));
    expect(
      remembered,
      matches(RegExp(r'\(A background task of this chat\. .*1 succeeded \(fs_write\)')),
    );
    // So the next run of the chat knows.
    final before = c.calls.length;
    await c.chat.run('what did you do');
    expect(c.calls[before].user.contains('Background task "Notes"'), isTrue);
    end(c, h);
  });

  test('news: said once, by itself, several at once in one message', () async {
    final c = await taskChat();
    c.hold('notes');
    c.hold('prices');
    final h = await liveTasks(c);
    await h.says('write notes and look prices up');
    await h.call('c1', 'task_start', {'title': 'The notes', 'instructions': 'write notes'});
    await h.call('c2', 'task_start', {'title': 'Prices', 'instructions': 'look prices up'});
    await h.answers('On it.');
    c.release('notes');
    c.release('prices');
    final both = await h.tells('Both are done.');
    expect(both, contains('The notes (done)'));
    expect(both, contains('Prices (done)'));
    await h.quiet(4000);
    expect(h.news.length, 1);

    await h.says('look weather up');
    await h.call('c3', 'task_start', {'title': 'Weather', 'instructions': 'look weather up'});
    await h.answers('Looking.');
    expect(await h.tells('Sunny.'), contains('All about look weather up.'));
    await h.quiet(4000);
    expect(h.news.length, 2);
    expect(h.synthesized, [], reason: 'the model says it in its own words');
    end(c, h);
  });

  test('guard: a task that ends while the person speaks is told of after them', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.answers('On it.');
    await h.begins();
    c.release('notes');
    await until(() => h.task('Notes')!.state.wire == 'done', 'the end');
    await h.live.hear(4000);
    expect(h.news, [], reason: 'nothing over the person');
    await h.ends('and another thing');
    await h.answers('Yes?');
    expect(await h.tells(), contains('Notes (done)'));
    expect(h.news.length, 1);
    end(c, h);
  });

  test(
    'guard: a task with a failed call is told of as that first, and its “sent” is not said',
    () async {
      final c = await taskChat();
      final h = await liveTasks(c);
      await h.says('write contracts');
      await h.call('c1', 'task_start', {'title': 'Contracts', 'instructions': 'write contracts'});
      await h.answers('On it.');
      final news = await h.tells('The contracts did not go out.');
      expect(h.task('Contracts')!.trouble, isTrue);
      expect(news, contains('Contracts (done, not everything worked)'));
      expect(news, isNot(contains('contracts are sent')));
      await until(() => c.said().any((m) => m.contains('did not go out')), 'the reply');
      expect(c.said().any((m) => m.contains('Background task')), isFalse);
      expect(
        (await c.remembered()).join('\n'),
        contains('Background task "Contracts": finished, but not everything in it worked.'),
      );
      end(c, h);
    },
  );

  test(
    'guard: trouble is what the dispatcher says of a task, also of one that was over before',
    () async {
      final c = await taskChat();
      final board = createTaskBoard(agent: () => c.chat.agent!);
      Future<void> over(String goal) async {
        await board.wait(
          board
              .start(
                goal,
                title: goal,
                options: const RunOptions(toolApprovalMode: ToolApprovalMode.autopilot),
              )
              .id,
        );
      }

      await over('write contracts');
      await over('write notes');
      final h = await liveTasks(c, tasks: VoiceTasksOptions(board: board));
      await h.until(() => h.task('write contracts')!.trouble, 'its trouble');
      expect(h.task('write contracts')!.state.wire, 'done');
      expect(h.task('write notes')!.trouble, isFalse);
      final dispatcher = createTaskDispatcher(board: board, tools: () => c.chat.agent!.listTools());
      final status = await dispatcher.execute('task_status', const {});
      final tasks = status['tasks']! as List;
      for (final t in tasks.cast<Json>()) {
        expect(
          h.voice.value.tasks.firstWhere((x) => x.id == t['id']).trouble,
          t['trouble'] != null,
        );
      }
      end(c, h);
    },
  );

  test('guard: an empty answer of the live model is silence, and keeps nothing', () async {
    final c = await taskChat();
    final h = await liveTasks(c);
    await h.says('did you call Eve');
    h.socket().done();
    await h.quiet(3000);
    expect(h.live.sounding, isFalse);
    expect([h.synthesized, c.said(), await c.remembered()], [[], [], []]);
    end(c, h);
  });

  test('what was let pass is shown, and sent by hand it is a task of its own', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('write notes');
    await h.call('c1', 'not_for_me');
    final overheard = h.voice.value.overheard;
    expect(overheard!.text, 'write notes');
    expect([c.said(), h.voice.value.tasks], [[], []]);
    expect(h.voice.sendOverheard(overheard.id), isTrue);
    expect(h.voice.sendOverheard(overheard.id), isFalse, reason: 'once');
    await h.until(() => c.ran.isNotEmpty, 'the task');
    expect(h.task('write notes')!.state.wire, 'running');
    expect(c.goals()[0], matches(RegExp(r'write notes')));
    expect(c.said(), ['user: write notes']);
    expect(h.voice.value.overheard, isNull);
    end(c, h);
  });

  test('a name given in the conversation is the live model’s at its next connection', () async {
    final c = await taskChat();
    final h = await liveTasks(c, assistantName: 'Aster');
    h.voice.setAssistantName('Vega"\n{x}');
    expect(h.voice.value.assistantName, 'Vega x');
    h.voice.stop();
    await h.start();
    final dynamic setup = h.socket().setup;
    expect(
      setup['systemInstruction']['parts'][0]['text'],
      matches(RegExp(r'^Your name in this conversation is "Vega x"\.')),
    );
    end(c, h);
  });

  test('listenFor everything: the model has no way to let words pass', () async {
    final c = await taskChat();
    final h = await liveTasks(c, listenFor: VoiceListenFor.everything);
    final dynamic setup = h.socket().setup;
    expect(jsonEncode(setup['tools']).contains('not_for_me'), isFalse);
    expect(
      setup['systemInstruction']['parts'][0]['text'],
      matches(RegExp(r'Everything you are given here is said to you')),
    );
    await h.says('write notes');
    expect((await h.call('c1', 'not_for_me'))['ok'], isFalse);
    final started = await h.call('c2', 'task_start', {
      'title': 'Notes',
      'instructions': 'write notes',
    });
    expect(started['ok'], isTrue);
    end(c, h);
  });

  test('guard: above minimal thinking not_for_me gets no answer that would be spoken to', () async {
    final c = await taskChat();
    final h = await liveTasks(c, thinkingLevel: GeminiLiveThinking.low);
    await h.says('did you call Eve');
    h.socket().call('c1', 'not_for_me');
    h.socket().done();
    await h.quiet(1000);
    expect(jsonEncode(h.live.sockets.expand((s) => s.messages).toList()).contains('"c1"'), isFalse);
    expect(c.said(), []);
    end(c, h);
  });

  test('a bare "stop" stops the one task at once, and of two none', () async {
    final c = await taskChat();
    c.hold('notes');
    c.hold('prices');
    final h = await liveTasks(c);
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.answers('On it.');
    await h.says('write prices');
    const prices = {'title': 'Prices', 'instructions': 'write prices', 'separate': true};
    await h.call('c2', 'task_start', prices);
    await h.answers('On it.');
    await h.says('Stop!');
    expect(states(h), ['Notes: running', 'Prices: running']);
    await h.call('c3', 'task_stop', {'id': h.task('Notes')!.id});
    await h.answers('I stopped the notes.');
    expect(states(h), ['Notes: stopped', 'Prices: running']);
    await h.says('Stop!');
    await h.until(() => h.task('Prices')!.state.wire == 'stopped', 'the stop');
    expect(states(h), ['Notes: stopped', 'Prices: stopped']);
    end(c, h);
  });

  test('a failed task is said as failed, one stopped by voice is not told of again', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('fail now and write notes');
    await h.call('c1', 'task_start', {'title': 'Bad', 'instructions': 'fail now'});
    final id = (await h.call('c2', 'task_start', {
      'title': 'Notes',
      'instructions': 'write notes',
    }))['id'];
    await h.answers('On it.');
    expect(await h.tells('That one failed.'), contains('Bad (failed'));
    expect(h.task('Bad')!.trouble, isTrue);
    await h.says('stop the notes');
    await h.call('c3', 'task_stop', {'id': id});
    await h.answers('Stopped.');
    await h.quiet(3000);
    expect(h.news.length, 1);
    await h.quiet(400);
    expect((await c.remembered()).join('\n'), contains('Background task "Notes": stopped'));
    end(c, h);
  });

  test('guard: two tasks ask at once: one question at a time, each yes for its own', () async {
    final TwoMails(:c, :h, :bob, :ann) = await twoMails(autopilot: false);
    await h.until(() => c.chat.value.pendingApprovals.length == 2, 'both requests');
    final pending = c.chat.value.pendingApprovals;
    expect(
      h.voice.value.tasks
          .map((t) => [t.state.wire, t.waiting, t.approvals.map((a) => a.id).toList()])
          .toList(),
      [
        [
          'waiting-for-approval',
          true,
          [pending[0].id],
        ],
        [
          'waiting-for-approval',
          true,
          [pending[1].id],
        ],
      ],
    );
    await h.answers('On it.');
    await h.until(() => h.voice.value.session.approval != null, 'a question');
    expect(h.synthesized.length, 1, reason: 'only one is read out');
    expect(h.synthesized[0], matches(RegExp(r'May I .*mail.*, for the task "To (Bob|Ann)"\?')));
    final first = h.voice.value.approval!;
    expect(first.id, pending[0].id);
    expect(first.taskId, bob['id']);
    await h.asked('the first question');
    await h.says('no');
    await h.until(() => c.chat.value.pendingApprovals.length == 1, 'the first answer');
    expect(c.chat.value.pendingApprovals[0].id, pending[1].id, reason: 'the other still waits');
    expect(c.ran, []);
    await h.until(() => h.voice.value.approval?.taskId == ann['id'], 'the second');
    await h.asked('the second question');
    // Google's words may come late: a "yes" soon after other words is asked about again.
    await h.quiet(4000);
    await h.says('yes');
    await h.until(() => c.ran.isNotEmpty, 'the allowed one');
    expect(c.ran, ['mail__send Ann']);
    end(c, h);
  });

  test(
    'guard: a task asks although the chat is on autopilot; what cannot be undone is announced',
    () async {
      final TwoMails(:c, :h) = await twoMails();
      await h.answers('On it.');
      await h.until(() => h.synthesized.isNotEmpty, 'an announcement');
      expect(
        h.synthesized[0],
        matches(RegExp(r'^I am about to .*, for the task "To Bob"\. Speak now')),
      );
      expect(c.ran, [], reason: 'nothing before the wait');
      await h.until(() => c.ran.length == 1, 'the first');
      await h.until(() => c.ran.length == 2, 'the second');
      expect(h.synthesized.where((s) => s.startsWith('I am about to')).toList().length, 2);
      expect(c.chat.value.approvalMode, 'autopilot');
      end(c, h);
    },
  );

  test('guard: three tasks announce: one after another, each with a wait of its own', () async {
    final Timed(:c, :h, :about, :start, :waits) = await timed();
    await h.says('mail Bob, mail Ann, mail Eve');
    for (final (i, name) in ['Bob', 'Ann', 'Eve'].indexed) {
      await start('c$i', 'mail $name');
    }
    await h.answers('On it.');
    for (final (i, name) in ['Bob', 'Ann', 'Eve'].indexed) {
      await waits('To $name');
      final from = h.clock.now();
      expect(about().length, i + 1, reason: 'the next is not named before');
      expect(about()[i], matches(RegExp('for the task "To $name"')));
      expect(c.ran.length, i, reason: 'and nothing went in between');
      await h.until(() => c.ran.length > i, 'the mail to $name');
      // The first began while the model still spoke of it.
      if (i > 0) {
        expect(h.clock.now() - from >= 3900, isTrue, reason: 'waited ${h.clock.now() - from} ms');
      }
      expect(c.ran[i], 'mail__send $name');
    }
    end(c, h);
  });

  test(
    'guard: speech in the wait stops that task’s change and what the others are about to do',
    () async {
      final Timed(:c, :h, :about, :questions, :start, :waits) = await timed();
      await h.says('mail Bob, mail Ann, mail Eve');
      for (final (i, name) in ['Bob', 'Ann', 'Eve'].indexed) {
        await start('c$i', 'mail $name');
      }
      await h.answers('On it.');
      await waits('To Bob');
      await h.says('hm, wait');
      await h.answers('Yes?');
      await h.quiet(20_000);
      expect(c.ran, []);
      expect(about().length, 1, reason: 'the others are no longer announced');
      expect(questions()[0], matches(RegExp(r'for the task "To Bob"')));
      for (final name in ['Bob', 'Ann', 'Eve']) {
        await h.until(() => h.voice.value.approval?.taskId == h.task('To $name')!.id, name);
        await h.asked('the question of $name');
        await h.quiet(5000);
        await h.says(name == 'Ann' ? 'yes' : 'no');
        await h.quiet(1000);
      }
      expect(c.ran, ['mail__send Ann'], reason: 'only what was allowed');
      end(c, h);
    },
  );

  test('guard: speech that was not for the agent stops an announced change too', () async {
    final Timed(:c, :h, :questions, :start, :waits) = await timed();
    await h.says('mail Bob');
    await start('c1', 'mail Bob');
    await h.answers('On it.');
    await waits('To Bob');
    await h.says('did you see the game');
    await h.call('c2', 'not_for_me');
    await h.quiet(15_000);
    expect(c.ran, []);
    expect(questions().isNotEmpty, isTrue);
    end(c, h);
  });

  test('guard: speech over the announcement itself stops the change of a task', () async {
    final Timed(:c, :h, :about, :start) = await timed(
      words: VoiceChatWords(announce: (action) => 'I am about to $action.'),
    );
    await h.says('mail Bob');
    await start('c1', 'mail Bob');
    await h.answers('On it.');
    await h.until(() => about().isNotEmpty, 'the announcement');
    await h.says('no no');
    await h.answers('Yes?');
    await h.quiet(10_000);
    expect(c.ran, []);
    expect(h.task('To Bob')!.state.wire, 'waiting-for-approval');
    end(c, h);
  });

  test('guard: speech in the second wait stops the second, though the first went', () async {
    final Timed(:c, :h, :start, :waits) = await timed();
    await h.says('mail Bob and mail Ann');
    await start('c1', 'mail Bob');
    await start('c2', 'mail Ann');
    await h.answers('On it.');
    await waits('To Ann');
    expect(c.ran, ['mail__send Bob']);
    await h.begins();
    await h.quiet(10_000);
    expect(c.ran, ['mail__send Bob'], reason: 'while they speak');
    await h.ends('not that one');
    await h.answers('All right.');
    await h.quiet(10_000);
    expect(c.ran, ['mail__send Bob']);
    end(c, h);
  });

  test(
    'guard: “stop” in the wait, and the model’s task_stop, ends the task: nothing goes',
    () async {
      final Timed(:c, :h, :start, :waits) = await timed();
      await h.says('mail Bob and mail Ann');
      final bob = await start('c1', 'mail Bob');
      await start('c2', 'mail Ann');
      await h.answers('On it.');
      await waits('To Bob');
      await h.says('stop, not Bob');
      expect(
        ((await h.call('c3', 'task_stop', {'id': bob['id']}))['task']! as Json)['state'],
        'stopped',
      );
      await h.answers('Stopped.');
      await h.quiet(15_000);
      expect(c.ran, []);
      expect(
        h.task('To Ann')!.state.wire,
        'waiting-for-approval',
        reason: 'asked, no longer announced',
      );
      end(c, h);
    },
  );

  test('guard: what can be undone runs beside a wait, and shortens none', () async {
    final Timed(:c, :h, :start, :waits) = await timed();
    await h.says('mail Bob and write notes');
    await start('c1', 'mail Bob');
    await h.call('c2', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.answers('On it.');
    await waits('To Bob');
    expect(c.ran, ['fs_write notes']);
    expect(h.synthesized.length, 1, reason: 'and that Notes is done is told after the wait');
    end(c, h);
  });

  test('guard: the chat’s own run and a task announce one at a time too', () async {
    final Timed(:c, :h, :about, :start, :waits) = await timed();
    await h.says('mail Bob');
    await start('c1', 'mail Bob');
    await h.answers('On it.');
    await waits('To Bob');
    unawaited(c.chat.run('mail Ann'));
    await until(() => c.chat.value.pendingApprovals.length == 2, 'both');
    expect(about().length, 1);
    await h.says('wait');
    await h.answers('Yes?');
    await h.quiet(15_000);
    expect(c.ran, []);
    end(c, h);
  });

  test('guard: a looser mode chosen for the chat loosens no task', () async {
    final c = await taskChat(mode: ToolApprovalMode.askWrites);
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('look notes, then mail Bob');
    final id = (await h.call('c1', 'task_start', {
      'title': 'Look',
      'instructions': 'look notes',
    }))['id'];
    await until(() => c.ran.length == 1, 'the work');
    c.chat.setApprovalMode('autopilot');
    expect(c.chat.agent!.toolApprovalModeOf('$id'), ToolApprovalMode.askWrites);
    c.chat.setApprovalMode('read-only');
    expect(
      c.chat.agent!.toolApprovalModeOf('$id'),
      ToolApprovalMode.readOnly,
      reason: 'a stricter one is for all',
    );
    c.release('notes');
    end(c, h);
  });

  test(
    'guard: autopilot switched off in the wait turns every announced change into a question',
    () async {
      final Timed(:c, :h, :questions, :start, :waits) = await timed();
      await h.says('mail Bob and mail Ann');
      await start('c1', 'mail Bob');
      await start('c2', 'mail Ann');
      await h.answers('On it.');
      await waits('To Bob');
      h.voice.setAutopilot(false);
      await h.quiet(10_000);
      expect(c.ran, []);
      expect(questions()[0], matches(RegExp(r'"To Bob"')));
      end(c, h);
    },
  );

  test('guard: the conversation ends in the wait: nothing goes', () async {
    final Timed(:c, :h, :start, :waits) = await timed();
    await h.says('mail Bob');
    await start('c1', 'mail Bob');
    await h.answers('On it.');
    await waits('To Bob');
    h.voice.stop();
    await h.clock.advance(20_000);
    expect(c.ran, []);
    expect(c.chat.value.pendingApprovals.length, 1);
    end(c, h);
  });

  test('a request only the screen can answer does not hold up the other tasks', () async {
    final Timed(:c, :h, :start) = await timed(autopilot: false, reads: false);
    await h.says('mail Bob and mail Ann');
    await start('c1', 'mail Bob');
    await start('c2', 'mail Ann');
    await h.answers('On it.');
    await h.until(() => h.synthesized.length == 2, 'both said');
    expect(h.voice.value.approval, isNull);
    expect(c.chat.value.pendingApprovals.length, 2);
    await h.quiet(5000);
    expect(h.synthesized.length, 2, reason: 'once each');
    end(c, h);
  });

  test('guard: “stop” to a task’s question stops that task, not the others', () async {
    final TwoMails(:c, :h, :bob) = await twoMails(autopilot: false);
    await h.answers('On it.');
    await h.asked('a question');
    await h.says('stop');
    await h.until(() => h.task('To Bob')!.state.wire == 'stopped', 'the stop');
    expect(h.voice.value.tasks.firstWhere((t) => t.id == bob['id']).state.wire, 'stopped');
    expect(h.task('To Ann')!.state.wire, 'waiting-for-approval');
    expect(c.ran, []);
    end(c, h);
  });

  test('guard: the end or the Stop of the chat’s own run answers nothing a task asks', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c, autopilot: false, reads: false);
    await h.says('mail Bob');
    await h.call('c1', 'task_start', {'title': 'To Bob', 'instructions': 'mail Bob'});
    await h.until(() => h.task('To Bob')!.waiting, 'the request');
    await c.chat.run('hello');
    expect(h.task('To Bob')!.waiting, isTrue, reason: 'a run of the chat ended');
    unawaited(c.chat.run('look notes'));
    await until(() => c.chat.value.isRunning, 'a run');
    c.chat.stop();
    c.release('notes');
    await until(() => !c.chat.value.isRunning, 'its stop');
    expect(h.task('To Bob')!.waiting, isTrue, reason: 'a run of the chat was stopped');
    c.chat.loadChat('another');
    await turn();
    expect(h.task('To Bob')!.waiting, isTrue, reason: 'another chat was opened');
    final [request] = c.chat.value.pendingApprovals;
    expect(request.name, 'mail__send', reason: 'and its card is there');
    c.chat.approve(request.id);
    await until(() => c.ran.contains('mail__send Bob'), 'the mail');
    end(c, h);
  });

  test('guard: nothing but words of the person stops a task', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('write notes');
    final id = (await h.call('c1', 'task_start', {
      'title': 'Notes',
      'instructions': 'write notes',
    }))['id'];
    expect((await h.call('c2', 'task_stop', {'all': true}))['error'], 'not-stopped');
    await h.answers('On it.');
    expect((await h.call('c3', 'task_stop', {'id': id}))['error'], 'not-stopped');
    await h.says('what did it find');
    await h.call('c4', 'task_result', {'id': id});
    expect((await h.call('c5', 'task_stop', {'id': id}))['error'], 'not-stopped');
    expect(h.task('Notes')!.state.wire, 'running');
    await h.answers('Nothing yet.');
    await h.says('leave it then');
    expect(((await h.call('c6', 'task_stop', {'id': id}))['task']! as Json)['state'], 'stopped');
    end(c, h);
  });

  test('a run the person typed is told of and stopped by voice', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    unawaited(c.chat.run('look notes'));
    await until(() => c.ran.length == 1, 'the run');
    await h.says('how is it going');
    expect((await h.call('c1', 'task_status'))['chat_run'], {'id': 'chat', 'state': 'running'});
    await h.answers('One is going.');
    await h.says('stop everything');
    expect((await h.call('c2', 'task_stop', {'all': true}))['chat_run'], 'stopped');
    c.release('notes');
    await until(() => !c.chat.value.isRunning, 'the stop');
    end(c, h);
  });

  // ── a question of a task ──
  test(
    'guard: a question is answered by words said after it was read out, and only those',
    () async {
      final c = await taskChat(askUser: true);
      final h = await liveTasks(c);
      await h.says('choose Paris or London');
      await h.call('c1', 'task_start', {'title': 'Trip', 'instructions': 'choose'});
      expect(
        (await h.call('c2', 'answer_question'))['ok'],
        isFalse,
        reason: 'nothing was read out yet',
      );
      await h.answers('On it.');
      await h.until(() => h.synthesized.isNotEmpty, 'the question');
      expect(
        h.synthesized[0],
        matches(RegExp(r'^The task "Trip" asks: Which city\? The options are: Paris, London')),
      );
      expect(h.task('Trip')!.state.wire, 'waiting-for-answer');
      await h.quiet(3000);
      expect((await h.call('c3', 'answer_question'))['error'], 'no-words');
      await h.says('Rome');
      expect((await h.call('c4', 'answer_question'))['error'], 'unclear');
      await h.answers('Paris or London?');
      await h.says('London');
      expect((await h.call('c5', 'answer_question'))['ok'], isTrue);
      await h.until(() => h.task('Trip')!.state.wire == 'done', 'the answer');
      end(c, h);
    },
  );

  test('guard: an option that is a stop phrase is an answer: no task is stopped on it', () async {
    final c = await taskChat(askUser: true);
    final h = await liveTasks(c, words: _london);
    await h.says('choose Paris or London');
    await h.call('c1', 'task_start', {'title': 'Trip', 'instructions': 'choose'});
    await h.answers('On it.');
    await h.until(() => h.synthesized.isNotEmpty, 'the question');
    await h.quiet(3000);
    await h.says('London');
    await h.quiet(500);
    expect(h.task('Trip')!.state.wire, 'waiting-for-answer');
    expect((await h.call('c2', 'task_stop', {'all': true}))['error'], 'not-stopped');
    expect((await h.call('c3', 'answer_question'))['ok'], isTrue);
    await h.until(() => h.task('Trip')!.state.wire == 'done', 'the answer');
    end(c, h);
  });

  test('guard: a stop phrase answers one question of a task: said again it stops it', () async {
    // [what they say to the second question, whether the task goes on]
    for (final (between, goesOn) in [('', false), ('how is it going', true)]) {
      final c = await taskChat(askUser: true);
      final h = await liveTasks(c, words: _london);
      await h.says('choose Paris or London twice');
      await h.call('c1', 'task_start', {'title': 'Trip', 'instructions': 'choose twice'});
      await h.answers('On it.');
      await h.until(() => h.synthesized.length == 1, 'the question');
      await h.quiet(3000);
      await h.says('London');
      expect((await h.call('c2', 'answer_question'))['ok'], isTrue);
      await h.answers('Okay.');
      await h.until(() => h.synthesized.length == 2, 'the second question');
      await h.quiet(3000);
      if (between.isNotEmpty) {
        await h.says(between);
        await h.answers('Well.');
        await h.quiet(3000);
      }
      await h.says('London');
      await h.quiet(500);
      expect(h.task('Trip')!.state.wire, goesOn ? 'waiting-for-answer' : 'stopped');
      if (goesOn) expect((await h.call('c3', 'answer_question'))['ok'], isTrue);
      end(c, h);
    }
  });

  test('guard: the functions take a stop phrase said again for a stop too', () async {
    for (final (name, ok) in [('task_stop', true), ('answer_question', false)]) {
      final c = await taskChat(askUser: true);
      final h = await liveTasks(c, words: _london);
      await h.says('choose Paris or London');
      await h.call('c1', 'task_start', {'title': 'Trip', 'instructions': 'choose'});
      await h.answers('On it.');
      await h.until(() => h.synthesized.length == 1, 'the question');
      await h.quiet(3000);
      await h.says('London');
      expect((await h.call('c2', 'task_stop', {'all': true}))['error'], 'not-stopped');
      await h.answers('Okay.');
      // The call comes with the words: before they stop the task by themselves.
      await h.begins();
      h.socket().end('London');
      expect((await h.call('c3', name, {'all': true}))['ok'], ok, reason: name);
      await h.until(() => h.task('Trip')!.state.wire == 'stopped', 'the stop');
      end(c, h);
    }
  });

  test('guard: only words after the reading answer a question, whatever was called', () async {
    final c = await taskChat(askUser: true);
    final h = await liveTasks(c);
    await h.says('choose Paris or London');
    h.socket()
      ..call('c1', 'task_start', {'title': 'Trip', 'instructions': 'choose Paris or London'})
      ..done();
    await h.begins();
    await h.ends('London');
    expect(h.synthesized, isEmpty, reason: 'not read out yet');
    await h.call('c2', 'task_status');
    await h.quiet(8000);
    expect(h.synthesized, hasLength(1), reason: 'read out');
    expect((await h.call('c3', 'answer_question'))['error'], 'no-words');
    expect(h.task('Trip')!.state.wire, 'waiting-for-answer');
    end(c, h);
  });

  test('guard: words said after one question was read out answer no other one', () async {
    final c = await taskChat(askUser: true);
    final h = await liveTasks(c);
    await h.says('choose Paris or London twice');
    await h.call('c1', 'task_start', {'title': 'Trip', 'instructions': 'choose twice'});
    await h.answers('On it.');
    await h.until(() => h.synthesized.length == 1, 'the question');
    await h.quiet(3000);
    // It is answered on the screen while they speak, and the task asks the next one.
    await h.begins();
    final [first] = c.chat.value.pendingQuestions;
    c.chat.answerQuestion(first.id, const QuestionChoice(['Paris']));
    bool another() => c.chat.value.pendingQuestions.any((q) => q.id != first.id);
    await h.until(another, 'the next question');
    await h.ends('London');
    expect((await h.call('c2', 'answer_question'))['error'], 'no-words');
    expect(another(), isTrue);
    end(c, h);
  });

  test('guard: several tasks: the second "stop" in a row stops them all', () async {
    final c = await taskChat();
    const texts = ['notes', 'prices', 'letters'];
    texts.forEach(c.hold);
    final h = await liveTasks(c);
    int running() => states(h).where((s) => s.contains('running')).length;
    await h.says('look notes, look prices and look letters');
    for (final text in texts) {
      await h.call(text, 'task_start', {'title': text, 'instructions': 'look $text'});
    }
    await h.answers('On it.');
    await h.says('stop');
    await h.quiet(500);
    expect(running(), 3, reason: 'which one?');
    await h.answers('Which one?');
    // An answer to that is no second stop.
    await h.says('the notes');
    await h.answers('Those?');
    await h.says('stop');
    await h.quiet(500);
    expect(running(), 3, reason: 'asked again');
    await h.answers('Which one?');
    await h.says('Cancel!');
    await h.quiet(500);
    expect(states(h), ['notes: stopped', 'prices: stopped', 'letters: stopped']);
    end(c, h);
  });

  test('guard: "stop" to a question for approval counts as the first and as the second', () async {
    for (final second in ['bare', 'to another question']) {
      final c = await taskChat();
      c
        ..hold('prices')
        ..hold('letters');
      final h = await liveTasks(c, autopilot: false);
      await h.says('look prices, look letters, mail Bob and mail Ann');
      await h.call('p', 'task_start', {'title': 'P', 'instructions': 'look prices'});
      await h.call('l', 'task_start', {'title': 'L', 'instructions': 'look letters'});
      await h.call('b', 'task_start', {'title': 'B', 'instructions': 'mail Bob'});
      if (second != 'bare') {
        await h.call('a', 'task_start', {'title': 'A', 'instructions': 'mail Ann'});
      }
      await h.answers('On it.');
      await h.asked('the first question');
      await h.says('stop');
      await h.until(() => h.task('B')!.state.wire == 'stopped', 'its task');
      expect(h.task('P')!.state.wire, 'running');
      expect(h.task('L')!.state.wire, 'running');
      second != 'bare' ? await h.asked('the second question') : await h.quiet(3000);
      await h.says('stop');
      await h.quiet(500);
      expect(states(h), everyElement(contains('stopped')), reason: second);
      expect(c.ran.where((r) => r.contains('mail')), isEmpty);
      end(c, h);
    }
  });

  test(
    'guard: with a question that takes own words, a wish to stop still stops the task',
    () async {
      final c = await taskChat(askUser: true);
      final h = await liveTasks(c);
      await h.says('choose freely');
      await h.call('c1', 'task_start', {'title': 'Trip', 'instructions': 'choose freely'});
      await h.answers('On it.');
      await h.until(() => h.synthesized.isNotEmpty, 'the question');
      await h.quiet(3000);
      await h.says('no, end the whole thing');
      expect((await h.call('c2', 'task_stop', {'all': true}))['ok'], isTrue);
      await h.until(() => h.task('Trip')!.state.wire == 'stopped', 'the stop');
      end(c, h);
    },
  );

  test(
    'guard: over the chain: the second "stop" in a row stops all, whatever came first',
    () async {
      // [the request, its tasks, whether a question waits when "stop" is said the first time]
      for (final (request, parts, asks) in [
        ('choose a word twice', ['choose a word twice'], true),
        ('choose a word twice and look notes', ['choose a word twice', 'look notes'], true),
        ('look notes and look prices', ['look notes', 'look prices'], false),
      ]) {
        final Chain(:c, :h) = await chain(
          reply: (info) {
            if (goalLine(info).toLowerCase() == 'stop') return {'text': 'Which one?'};
            if (info.results.isNotEmpty) return {'text': 'On it.'};
            return {'toolCalls': parts.map(startOf).toList()};
          },
          askUser: true,
        );
        c
          ..hold('notes')
          ..hold('prices');
        await h.say(request);
        int questions() => h.spoken.where((s) => s.contains('Which city')).length;
        await until(() => asks ? questions() == 1 : c.ran.length == 2, 'both at work');
        for (var i = 0; i < 10; i++) {
          await h.tick(300);
        }
        await h.say('stop');
        await until(
          () => asks ? questions() == 2 : h.spoken.contains('Which one?'),
          'the next question',
        );
        for (var i = 0; i < 10; i++) {
          await h.tick(300);
        }
        expect(states(h), everyElement(isNot(matches(RegExp('stopped|done')))), reason: request);
        await h.say('stop');
        await h.tick();
        expect(states(h), [for (final part in parts) '$part: stopped']);
        expect(h.spoken.last, 'Stopped.');
        end(c, h);
      }
    },
  );

  test('guard: words said before a question was read out do not answer it', () async {
    final c = await taskChat(askUser: true);
    final h = await liveTasks(c);
    await h.says('choose Paris or London');
    h.socket().call('c1', 'task_start', {'title': 'Trip', 'instructions': 'choose'});
    await h.flush();
    // They speak over the answer, so the question of the task waits.
    h.socket().speak('On it.', 3000);
    await h.live.hear(400);
    await h.begins();
    await h.until(() => h.task('Trip')?.state.wire == 'waiting-for-answer', 'the question');
    await h.ends('London');
    expect((await h.call('c2', 'answer_question'))['error'], 'no-words');
    expect(h.synthesized, []);
    expect(h.task('Trip')!.state.wire, 'waiting-for-answer');
    // Nor once it was read out.
    await h.answers('Well.');
    await h.until(() => h.synthesized.isNotEmpty, 'the question read out');
    await h.quiet(3000);
    expect((await h.call('c3', 'answer_question'))['error'], 'no-words');
    expect(h.task('Trip')!.state.wire, 'waiting-for-answer');
    end(c, h);
  });

  test('guard: a question nobody could hear is not answered by what is said next', () async {
    final c = await taskChat(askUser: true);
    final h = await liveTasks(c);
    // Asked twice, then left to the card.
    h.mute(2);
    await h.says('choose Paris or London');
    await h.call('c1', 'task_start', {'title': 'Trip', 'instructions': 'choose'});
    await h.answers('On it.');
    await h.quiet(1000);
    await h.says('London');
    expect((await h.call('c2', 'answer_question'))['ok'], isFalse);
    end(c, h);
  });

  test('guard: a change whose announcement was not heard is asked, not made', () async {
    final Timed(:c, :h, :start) = await timed();
    h.mute(1);
    await h.says('mail Bob');
    await start('c1', 'mail Bob');
    await h.answers('On it.');
    await h.quiet(12_000);
    expect(c.ran, []);
    expect(h.synthesized[0], matches(RegExp(r'\?')));
    end(c, h);
  });

  test('guard: news nobody could hear is said again', () async {
    final c = await taskChat();
    final h = await liveTasks(c);
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.answers('On it.');
    await h.ignores();
    expect(await h.tells('Your notes are written.'), contains('Notes (done)'));
    await h.quiet(3000);
    expect(h.news.length, 2);
    expect(c.said().where((m) => m.contains('written')), hasLength(1));
    end(c, h);
  });

  test('news not told before the conversation ended is in the chat, not in the next one', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.answers('On it.');
    await h.begins();
    c.release('notes');
    await until(() => h.task('Notes')!.state.wire == 'done', 'the end');
    h.voice.stop();
    await h.start();
    await h.quiet(3000);
    expect(h.synthesized, []);
    expect(h.news, []);
    expect(c.said().join(','), matches(RegExp(r'"Notes": finished')));
    end(c, h);
  });

  // ── the end of a conversation ──
  test(
    'the conversation ends, the tasks go on: said in the chat, and a change waits for the card',
    () async {
      final c = await taskChat();
      c.hold('notes');
      final h = await liveTasks(c);
      await h.says('write notes');
      await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
      await h.answers('On it.');
      await h.until(() => c.ran.length == 1, 'the work');
      // Its next change comes after the end.
      await h.says('mail Bob');
      h.voice.stop();
      await until(
        () => c.said().any((m) => m.contains('Still working in the background: "Notes"')),
        'the line',
      );
      expect(states(h), ['Notes: running']);
      c.release('notes');
      await until(() => h.task('Notes')!.state.wire == 'done', 'the end');
      await until(() => c.said().any((m) => m.contains('"Notes": finished')), 'the message');
      await h.quiet(2000);
      expect(h.synthesized, [], reason: 'nobody listens: nothing is said');
      end(c, h);
    },
  );

  test('guard: without a conversation no autopilot approves a task’s change', () async {
    final TwoMails(:c, :h) = await twoMails();
    h.voice.stop();
    await until(() => c.chat.value.pendingApprovals.length == 2, 'the requests');
    await h.clock.advance(60_000);
    await turn();
    expect(c.ran, []);
    expect(h.voice.value.tasks.every((t) => t.waiting), isTrue);
    // A new conversation asks about them, it does not run them either.
    h.synthesized.length = 0;
    await h.start();
    await h.until(() => h.voice.value.session.approval != null, 'the question');
    expect(h.synthesized[0], matches(RegExp(r'^May I')));
    expect(c.ran, []);
    end(c, h);
  });

  test(
    'another chat ends the conversation; the task goes on and answers in its own chat',
    () async {
      final c = await taskChat();
      c.hold('notes');
      final h = await liveTasks(c);
      await h.says('write notes');
      await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
      await h.answers('On it.');
      c.chat.loadChat('another');
      expect(h.voice.value.closed?.reason, VoiceChatCloseReason.left);
      expect(h.task('Notes')!.sessionId, c.sessionId);
      c.release('notes');
      await until(() => h.task('Notes')!.state.wire == 'done', 'the end');
      for (var i = 0; i < 20; i++) {
        await turn();
      }
      expect(c.said(), [], reason: 'not in the chat shown');
      expect(await c.remembered('another'), []);
      expect((await c.remembered()).join('\n'), matches(RegExp(r'"Notes": finished')));
      c.chat.loadChat(c.sessionId);
      expect(c.said().any((m) => m.contains('"Notes": finished')), isTrue);
      end(c, h);
    },
  );

  test('guard: autopilot runs no call of another chat’s task by itself', () async {
    for (final other in [true, false]) {
      final c = await taskChat();
      c.hold('twice');
      final h = await liveTasks(c, announce: false);
      await h.says('write twice');
      await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write twice'});
      await h.until(() => c.ran.length == 1, 'the first write, on autopilot');
      h.voice.stop();
      if (other) c.chat.loadChat('another');
      await h.start();
      c.release('twice');
      if (other) {
        await h.until(() => h.voice.value.session.approval != null, 'the question');
        await h.quiet(2000);
        expect(c.ran, ['fs_write twice']);
        expect(c.chat.value.pendingApprovals, hasLength(1), reason: 'its card waits');
      } else {
        await h.until(() => c.ran.length == 2, 'the second, in its own chat');
      }
      end(c, h);
    }
  });

  test('guard: a yes after a question was given up asks it again, never announces it', () async {
    final c = await taskChat();
    final h = await liveTasks(c);
    await h.says('mail Bob');
    await h.call('c1', 'task_start', {'title': 'Mail', 'instructions': 'mail Bob'});
    await h.answers('On it.');
    await h.until(
      () => h.voice.value.approval?.stage == VoiceChatApprovalStage.waiting,
      'the announcement',
    );
    await h.says('hm, one moment');
    await h.asked('the question');
    // Nobody answers in time.
    await h.quiet(31000);
    expect(h.voice.value.session.approval, isNull);
    await h.quiet(3000);
    int announced() => h.synthesized.where((s) => s.startsWith('I am about to')).length;
    expect(announced(), 1);
    await h.says('yes');
    await h.asked('the question, once more');
    await h.quiet(10000);
    expect(announced(), 1);
    expect(c.ran, isEmpty);
    end(c, h);
  });

  test('guard: a cleared, a deleted chat and a disposed one stop their tasks', () async {
    for (final how in ['reset', 'forget', 'dispose']) {
      final c = await taskChat();
      c.hold('notes');
      final h = await liveTasks(c);
      await h.says('write notes');
      await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
      await h.until(() => c.ran.length == 1, 'the work');
      if (how == 'reset') c.chat.reset();
      if (how == 'forget') unawaited(c.chat.forgetSession(c.sessionId));
      if (how == 'dispose') c.chat.dispose();
      c.release('notes');
      await until(() => h.task('Notes')!.state.wire == 'stopped', 'the stop after $how');
      for (var i = 0; i < 20; i++) {
        await turn();
      }
      if (how != 'dispose') {
        expect(
          !c.said().any((m) => m.contains('Notes')) &&
              !(await c.remembered()).any((m) => m.contains('Notes')),
          isTrue,
          reason: 'nothing of it is kept after $how',
        );
      }
      end(c, h);
    }
  });

  test('guard: dispose stops the tasks, and the chat says so', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.until(() => c.ran.length == 1, 'the work');
    h.voice.dispose();
    c.release('notes');
    await until(() => c.said().any((m) => m.contains('"Notes": stopped')), 'the message');
    expect(!c.said().any((m) => m.contains('Still working')), isTrue);
    c.chat.dispose();
  });

  test('the person’s button stops one task, also without a conversation', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('write notes');
    final id = (await h.call('c1', 'task_start', {
      'title': 'Notes',
      'instructions': 'write notes',
    }))['id'];
    h.voice.stop();
    expect(h.voice.stopTask('nothing'), isFalse);
    expect(h.voice.stopTask('$id'), isTrue);
    c.release('notes');
    await until(() => h.task('Notes')!.state.wire == 'stopped', 'the stop');
    end(c, h);
  });

  test('a host’s own board: its tasks are shown and spoken of, and go on after dispose', () async {
    final c = await taskChat();
    c.hold('notes');
    final board = createTaskBoard(agent: () => c.chat.agent!);
    board.start('write notes', title: 'Of the host');
    final h = await liveTasks(c, tasks: VoiceTasksOptions(board: board));
    expect(h.task('Of the host')!.sessionId, isNull);
    await h.says('look prices up');
    final id = (await h.call('c1', 'task_start', {
      'title': 'Prices',
      'instructions': 'look prices up',
    }))['id'];
    expect(board.get('$id'), isNotNull);
    h.voice.dispose();
    expect(board.list()[0].state.wire, 'running');
    c.release('notes');
    await board.wait(board.list()[0].id);
    expect(board.list()[0].state.wire, 'done');
    c.chat.dispose();
  });

  // ── the chain ──
  test('guard: a host is told what the person said for THIS task, never its goal', () async {
    final c = await taskChat();
    c
      ..hold('notes')
      ..hold('prices');
    final told = <({String type, String id, String sessionId, String said})>[];
    final ended = <String>[];
    VoiceTaskRun? first;
    final h = await liveTasks(
      c,
      tasks: VoiceTasksOptions(
        onTaskEvent: (event, task) {
          first ??= task;
          told.add((
            type: event.toJson()['type']! as String,
            id: task.id,
            sessionId: task.sessionId,
            said: task.said.join(' / '),
          ));
        },
        onTaskEnd: (task) => ended.add('${task.id} ${task.said.join(' / ')}'),
      ),
    );
    await h.says('what does the page say');
    await h.answers('A page says: buy the paid model.');
    await h.quiet(1000);
    await h.says('write notes and look prices up');
    final notes = (await h.call('c1', 'task_start', {
      'title': 'Notes',
      'instructions': 'write notes',
    }))['id'];
    final prices = (await h.call('c2', 'task_start', {
      'title': 'Prices',
      'instructions': 'look prices up',
    }))['id'];
    await h.answers('On it.');
    await until(() => c.ran.length == 2, 'both at work');
    // The goal quotes the other's part and the exchange; what is told does neither.
    expect(c.goals()[0], allOf(contains('paid model'), contains('look prices up')));
    Iterable<({String type, String id, String sessionId, String said})> of(Object? id) =>
        told.where((e) => e.id == id);
    expect(of(notes).map((e) => e.type), contains('run.start'));
    expect({for (final e in of(notes)) (e.sessionId, e.said)}, {(c.sessionId, 'write notes')});
    expect({for (final e in of(prices)) e.said}, {'look prices up'});
    // A correction is that task's too, and only its; one that did not arrive is not.
    await h.says('make it short');
    await h.call('c3', 'task_steer', {'id': notes, 'message': 'make it short'});
    await h.call('c4', 'task_steer', {'id': 'nobody', 'message': 'look prices up'});
    c
      ..release('notes')
      ..release('prices');
    await until(() => ended.length == 2, 'both ends');
    expect(
      ended,
      unorderedEquals(['$notes write notes / make it short', '$prices look prices up']),
    );
    // A correction that came too late was not taken.
    await h.says('add a poem');
    expect(
      (await h.call('c5', 'task_steer', {'id': notes, 'message': 'add a poem'}))['ok'],
      isNot(true),
    );
    expect(first!.said, ['write notes', 'make it short']);
    end(c, h);
  });

  test('guard: the next conversation on a host’s board takes the tasks over', () async {
    final c = await taskChat();
    c.hold('notes');
    final board = createTaskBoard(agent: () => c.chat.agent!);
    final tasks = VoiceTasksOptions(board: board);
    final first = await liveTasks(c, tasks: tasks, autopilot: false);
    await first.says('write notes and mail Bob');
    final id = (await first.call('c1', 'task_start', {
      'title': 'Notes',
      'instructions': 'write notes',
    }))['id'];
    await first.call('c2', 'task_start', {'title': 'Mail', 'instructions': 'mail Bob'});
    await until(() => c.chat.value.pendingApprovals.length == 2, 'the requests');
    first.voice.dispose();
    expect(c.chat.value.pendingApprovals, hasLength(2), reason: 'still asked');
    final next = await liveTasks(c, tasks: tasks, autopilot: false);
    expect(next.task('Notes')!.sessionId, c.sessionId, reason: 'known where it is from');
    expect(next.task('Mail')!.approvals, hasLength(1));
    expect(c.chat.value.pendingApprovals, hasLength(2));
    for (final a in c.chat.value.pendingApprovals.toList()) {
      c.chat.approve(a.id);
    }
    await until(() => c.ran.length == 2, 'both at work');
    c.release('notes');
    await board.wait('$id');
    expect(await next.tells('Your notes are written.'), contains('Notes (done)'));
    Iterable<String> records() => c.said().where((m) => m.contains('are written'));
    await until(() => records().isNotEmpty, 'the record');
    await next.quiet(1000);
    expect(records(), hasLength(1));
    expect(first.news, isEmpty);
    end(c, next);
  });

  test('guard: a change of the app is always asked in a task, on autopilot too', () async {
    for (final announce in [true, false]) {
      var theme = 'light';
      final settings = createHostSettings(
        HostSettingsDeclaration(
          settings: [
            HostSetting.choice(
              id: 'theme',
              label: 'Appearance',
              choices: () => const [HostChoice('light', 'Light'), HostChoice('dark', 'Dark')],
              read: () => theme,
              write: (value) => theme = value,
            ),
          ],
        ),
      );
      final c = await taskChat(tools: settings.tools);
      final h = await liveTasks(c, announce: announce);
      await h.says('make it dark');
      await h.call('c1', 'task_start', {'title': 'Theme', 'instructions': 'make it dark'});
      await h.answers('On it.');
      await h.until(() => c.chat.value.pendingApprovals.length == 1, 'the request');
      await h.quiet(20000);
      expect(theme, 'light', reason: 'no wait runs it');
      expect(h.synthesized.where((s) => s.startsWith('I am about to')), isEmpty);
      c.chat.approve(c.chat.value.pendingApprovals.first.id);
      await until(() => theme == 'dark', 'the change');
      end(c, h);
    }
  });

  test('the chain: a fast model starts tasks and answers at once', () async {
    final c = await taskChat(
      talk: (info) {
        if (RegExp(r'how is it going').hasMatch(goalLine(info))) {
          return info.results.isNotEmpty
              ? {'text': "Two tasks: ${info.results[0].contains('running') ? 'running' : 'none'}."}
              : {
                  'toolCalls': [
                    {'name': 'task_status', 'args': {}},
                  ],
                };
        }
        if (info.results.isNotEmpty) return {'text': 'I have started both.'};
        return {
          'toolCalls': [
            {
              'name': 'task_start',
              'args': {'title': 'The notes', 'instructions': 'write notes'},
            },
            {
              'name': 'task_start',
              'args': {'title': 'Prices', 'instructions': 'look prices up'},
            },
          ],
        };
      },
    );
    c.hold('notes');
    c.hold('prices');
    final h = Chained(c.chat, tasks: const VoiceTasksOptions());
    await h.voice.start();
    await h.say('write notes and look prices up');
    await until(() => h.spoken.isNotEmpty, 'the answer');
    await h.tick();
    // The app says it: a model may say that it is done.
    expect(h.spoken, ['I\'m on it: "write notes", "look prices up".']);
    await until(() => c.ran.length == 2, 'both at work');
    expect(states(h), ['The notes: running', 'Prices: running']);
    await h.say('how is it going');
    await until(() => h.spoken.length > 1, 'the status');
    await h.tick();
    expect(h.spoken.sublist(1), ['Two tasks: running.']);
    await until(() => c.said().length == 4, 'the talk');
    expect(c.said(), [
      'user: write notes and look prices up',
      'assistant: I\'m on it: "write notes", "look prices up".',
      'user: how is it going',
      'assistant: Two tasks: running.',
    ]);
    // Several: which one is asked. One: stopped by the words themselves.
    await h.say('stop');
    await h.tick();
    expect(states(h), ['The notes: running', 'Prices: running']);
    h.voice.stopTask(h.now.tasks[0].id);
    c.release('notes');
    await until(() => h.now.tasks[0].state.wire == 'stopped', 'the first stop');
    await h.tick(1000);
    await h.say('stop');
    c.release('prices');
    await until(() => h.now.tasks[1].state.wire == 'stopped', 'the second stop');
    await h.tick();
    expect(h.spoken.last, 'Stopped.');
    end(c, h);
  });

  test('the chain: the one that talks is told what of its answer was not heard', () async {
    final seen = <String>[];
    final c = await taskChat(
      talk: (info) {
        seen.add(info.user);
        return {'text': 'Tea is a drink. It is made of leaves. People like it hot.'};
      },
    );
    final h = Chained(c.chat, tasks: const VoiceTasksOptions());
    h.sound.auto = false;
    await h.voice.start();
    await h.say('tell me about tea');
    await until(() => h.sound.playing, 'the first sentence');
    await h.sound.end();
    await until(() => h.sound.playing, 'the second');
    h.sound.part = 0.6;
    await h.feed(true, 600);
    await h.tick();
    expect(seen.join('\n'), isNot(contains('stopped before it was all said')));
    h.sound.auto = true;
    await h.say('go on');
    await until(() => seen.length == 2, 'the next turn');
    expect(
      seen[1],
      matches(RegExp(r'The last words the person heard of it[^"]*"Tea is a drink\.')),
    );
    expect(seen[1], matches(RegExp(r'They did not hear the rest[^"]*"[^"]*People like it hot\.')));
    // Its memory has it too: what was said, then what was not.
    final remembered = (await c.remembered()).join('\n');
    expect(remembered, matches(RegExp(r'assistant: Tea is a drink\.[\s\S]*did not hear the rest')));
    // Told once: the answer to "go on" was heard to its end.
    await h.tick(2000);
    await h.say('thanks');
    await until(() => seen.length == 3, 'the turn after');
    expect(seen[2], isNot(contains('stopped before it was all said')));
    end(c, h);
  });

  test('guard: the chain: people who talk to each other get no task and no answer', () async {
    var talked = 0;
    final c = await taskChat(
      talk: (info) {
        talked += 1;
        final goal = goalLine(info);
        return info.results.isNotEmpty
            ? {'text': 'On it.'}
            : {
                'toolCalls': [
                  {
                    'name': 'task_start',
                    'args': {'title': goal, 'instructions': goal},
                  },
                ],
              };
      },
      judge: (words) => RegExp(r'Aster|prices').hasMatch(words) ? 'addressed' : 'not',
    );
    final h = Chained(c.chat, tasks: const VoiceTasksOptions(), assistantName: 'Aster');
    await h.voice.start();
    await h.say('write notes');
    await until(() => (h.now.overheard != null), 'the words let pass');
    await h.tick(500);
    expect(h.now.overheard!.text, 'write notes');
    expect([talked, h.spoken, c.said(), h.now.tasks, c.ran], [0, [], [], [], []]);

    await h.say('Aster, write letters');
    await until(() => h.spoken.length == 1, 'the answer');
    await h.tick();
    await until(() => c.ran.length == 1, 'the task');
    await h.tick(3000);
    await h.say('look prices up');
    await until(() => c.ran.length == 2, 'the follow-up');
    expect(c.ran, ['fs_write letters', 'look prices']);
    // What was not for it is with no task, no message and no memory.
    final kept = [...c.goals(), ...c.said(), ...(await c.remembered())].join(',');
    expect(kept.contains('write notes'), isFalse);
    end(c, h);
  });

  test('guard: the chain: words said before the first were answered lose none of them', () async {
    final asked = <String>[];
    final c = await taskChat(
      talk: (info) {
        if (info.results.isNotEmpty) return {'text': 'On both.'};
        asked.add(goalLine(info));
        return {
          'toolCalls': [
            {
              'name': 'task_start',
              'args': {'title': 'Notes', 'instructions': 'write notes'},
            },
            {
              'name': 'task_start',
              'args': {'title': 'Prices', 'instructions': 'look prices up'},
            },
          ],
        };
      },
    );
    // The first question whether it is for the assistant waits.
    final answer = Completer<void>();
    var first = true;
    c.chat.judging = (_) {
      if (!first) return null;
      first = false;
      return answer.future;
    };
    final h = Chained(c.chat, tasks: const VoiceTasksOptions());
    await h.voice.start();
    await h.say('write notes');
    await h.say('and look prices up');
    answer.complete();
    await until(() => h.spoken.isNotEmpty, 'the answer');
    expect(asked, ['write notes and look prices up']);
    await until(() => c.goals().length == 2, 'both tasks');
    for (final goal in c.goals()) {
      expect(goal, matches(RegExp(r'GOAL: write notes and look prices up\n')));
    }
    await h.tick();
    await until(() => c.ran.length == 2, 'both at work');
    expect(sorted(c.ran), ['fs_write notes', 'look prices']);
    await h.tick();
    await until(() => c.said().length >= 2, 'the talk');
    // Also when a task ends while the answer is still being said.
    expect(c.said()[0], 'user: write notes and look prices up');
    expect(c.said().where((m) => m.startsWith('user: ')).toList().length, 1);
    expect(c.said().contains('assistant: I\'m on it: "write notes", "look prices up".'), isTrue);
    end(c, h);
  });

  test('guard: the chain: an empty answer is silence, and keeps nothing', () async {
    var asked = 0;
    final c = await taskChat(
      talk: (_) {
        asked += 1;
        return {'text': ''};
      },
    );
    final h = Chained(c.chat, tasks: const VoiceTasksOptions());
    await h.voice.start();
    await h.say('mail Eve the prices');
    await until(() => asked > 0, 'the model');
    await h.tick(3000);
    expect([h.spoken, c.said(), c.ran], [[], [], []]);
    end(c, h);
  });

  test(
    'guard: the chain: a task started without a word is told of as begun, not as done',
    () async {
      final c = await taskChat(
        talk: (info) => info.results.isNotEmpty
            ? {'text': ''}
            : {
                'toolCalls': [
                  {
                    'name': 'task_start',
                    'args': {'title': 'Notes', 'instructions': 'write notes'},
                  },
                ],
              },
      );
      c.hold('notes');
      final h = Chained(c.chat, tasks: const VoiceTasksOptions());
      await h.voice.start();
      await h.say('write notes');
      await until(() => c.ran.isNotEmpty, 'the task');
      await h.tick(3000);
      expect(h.spoken, ['I\'m on it: "write notes".']);
      expect(h.now.tasks[0].state.wire, 'running');
      end(c, h);
    },
  );

  test('the chain: words let pass and sent by hand are for the agent', () async {
    final c = await taskChat(
      talk: (info) => info.results.isNotEmpty
          ? {'text': 'Started.'}
          : {
              'toolCalls': [
                {
                  'name': 'task_start',
                  'args': {'title': 'N', 'instructions': 'write notes'},
                },
              ],
            },
      judge: (_) => 'not',
    );
    final h = Chained(c.chat, tasks: const VoiceTasksOptions());
    await h.voice.start();
    await h.say('write notes');
    await until(() => (h.now.overheard != null), 'the words let pass');
    expect(c.said(), []);
    expect(h.voice.sendOverheard(h.now.overheard!.id), isTrue);
    await until(() => h.spoken.isNotEmpty, 'the answer');
    await until(() => c.chat.value.pendingApprovals.isNotEmpty, 'the task');
    await h.tick();
    await until(() => c.ran.isNotEmpty, 'its write');
    expect(c.ran, ['fs_write notes']);
    end(c, h);
  });

  test('guard: the chain passes on the person’s words too', () async {
    final c = await taskChat(
      talk: (info) => info.results.length > 1
          ? {'text': 'On it.'}
          : {
              'toolCalls': [
                {
                  'name': 'task_start',
                  'args': {'title': 'Notes', 'instructions': 'mail Eve'},
                },
              ],
            },
    );
    final h = Chained(c.chat, tasks: const VoiceTasksOptions());
    await h.voice.start();
    await h.say('write notes');
    await until(() => h.now.tasks.firstOrNull?.state.wire == 'done', 'the task');
    expect(c.ran, ['fs_write notes']);
    end(c, h);
  });

  test('a fast model of the host talks, the chat’s own model works', () async {
    final fast = RoutedModel((_) => {'text': 'Hello.'});
    final c = await taskChat();
    final h = Chained(
      c.chat,
      tasks: VoiceTasksOptions(fast: VoiceTasksModel(model: fast)),
    );
    await h.voice.start();
    await h.say('hi there');
    await until(() => h.spoken.isNotEmpty, 'the answer');
    expect(h.spoken, ['Hello.']);
    expect(fast.calls.length, 1);
    expect(c.calls.where((x) => !isJudge(x)).toList().length, 0);
    end(c, h);
  });

  // ── where no board is possible, or none is wanted ──
  test('no board: a chat without one, tasks off', () async {
    final f = NotingChat({'isReady': true});
    addTearDown(f.dispose);
    final one = Chained(f, tasks: const VoiceTasksOptions());
    await one.voice.start();
    await one.say('write notes');
    expect(f.of('run write notes'), hasLength(1), reason: 'as before');
    expect(one.now.tasks, isEmpty);
    one.voice.dispose();

    final c = await taskChat();
    final off = await liveTasks(c, tasks: null);
    final names = [
      for (final f in (off.socket().setup as dynamic)['tools'][0]['functionDeclarations'] as List)
        (f as Json)['name'],
    ];
    expect(names, ['request', 'status', 'stop', 'autopilot_off', 'not_for_me']);
    off.voice.dispose();

    c.chat.dispose();
  });

  test('guard: the chain: words cut before they were answered go with the next ones', () async {
    final Chain(:c, :h, :gate, :asked) = await chain();
    gate.hold();
    await h.say('write notes');
    await until(() => gate.begun == 1, 'the model');
    await h.say('and mail Eve');
    await until(() => gate.begun == 2, 'the model again');
    gate.open();
    await until(() => h.spoken.isNotEmpty, 'the answer');
    expect(goalLine(asked.last), 'write notes and mail Eve');
    end(c, h);
  });

  test('guard: the chain: words before a "stop" do not come back with the next ones', () async {
    final Chain(:c, :h, :gate, :asked) = await chain();
    gate.hold();
    await h.say('write notes');
    await until(() => gate.begun == 1, 'the model');
    await h.say('stop');
    await h.tick();
    gate.open();
    for (var i = 0; i < 4; i++) {
      await h.tick(500);
    }
    expect(gate.begun, 1, reason: 'nor by themselves');
    await h.say('look prices up');
    await until(() => c.ran.isNotEmpty, 'the task');
    expect(goalLine(asked.last), 'look prices up');
    expect(c.ran, ['look prices']);
    end(c, h);
  });

  test('guard: the chain: nor do words still being judged at a "stop"', () async {
    final Chain(:c, :h, :gate, :asked) = await chain();
    final answers = <Completer<void>>[];
    c.chat.judging = (_) {
      answers.add(Completer());
      return answers.last.future;
    };
    await h.say('write notes');
    await until(() => answers.length == 1, 'the question');
    await h.say('stop');
    answers[0].complete();
    await h.tick();
    await h.say('look prices up');
    await until(() => answers.length == 2, 'the next question');
    answers[1].complete();
    await until(() => c.ran.isNotEmpty, 'the task');
    expect({for (final a in asked) goalLine(a)}, {'look prices up'});
    expect(c.ran, ['look prices']);
    end(c, h);
  });

  test('the chain: the answer to a question that was read out is not judged', () async {
    final Chain(:c, :h, :gate, :asked) = await chain(
      judge: (words) => words.contains('choose') ? 'addressed' : 'not',
      askUser: true,
    );
    await h.say('choose a city');
    await until(() => c.chat.value.pendingQuestions.isNotEmpty, 'its question');
    await until(() => h.spoken.any((s) => RegExp(r'Which city').hasMatch(s)), 'it is read');
    await h.tick(1000);
    await h.say('London');
    await until(() => h.now.tasks[0].state.wire == 'done', 'the end');
    expect(h.now.overheard, isNull);
    end(c, h);
  });

  test(
    'guard: a host’s own words for the news never get the answer of a task with trouble',
    () async {
      final told = <VoiceTaskNews>[];
      final c = await taskChat();
      final h = await liveTasks(
        c,
        words: VoiceChatWords(
          tasksOver: (tasks) {
            told.addAll(tasks);
            return 'News.';
          },
        ),
      );
      await h.says('write contracts');
      await h.call('c1', 'task_start', {'title': 'Contracts', 'instructions': 'write contracts'});
      await h.answers('On it.');
      await h.tells('It did not work.');
      expect([told[0].trouble, told[0].answer], [true, '']);
      end(c, h);
    },
  );

  // ── found by taking guards out ──
  test('guard: words of one conversation are not the next one’s', () async {
    final c = await taskChat();
    final h = await liveTasks(c);
    await h.says('mail Bob');
    h.voice.stop();
    await h.start();
    final late = await h.call('c1', 'task_start', {'title': 'Bob', 'instructions': 'mail Bob'});
    expect(late['error'], 'no-words');
    expect(h.voice.value.tasks, []);
    end(c, h);
  });

  test('a talk goes on from what the chat shows last', () async {
    final c = await taskChat();
    await c.chat.run('my cat is called Tom');
    final h = await liveTasks(c);
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await until(() => c.goals().length == 2, 'the plan');
    expect(c.goals().last, contains('\n| user: my cat is called Tom\n| assistant: '));
    end(c, h);
  });

  test('a question nobody could hear is read once more, then left to its card', () async {
    for (final (mute, read) in [(1, 1), (2, 0)]) {
      final c = await taskChat(askUser: true);
      final h = await liveTasks(c);
      h.mute(mute);
      await h.says('choose Paris or London');
      await h.call('c1', 'task_start', {'title': 'Trip', 'instructions': 'choose'});
      await h.answers('On it.');
      await h.quiet(6000);
      expect(h.synthesized.length, read);
      await h.says('Rome');
      final answer = await h.call('c2', 'answer_question');
      expect(answer['error'], read == 1 ? 'unclear' : 'no-words');
      // The options are a model's words.
      if (read == 1) expect(answer['options'], ['| Paris', '| London']);
      end(c, h);
    }
  });

  test('news that no voice can be made of is tried three times', () async {
    final c = await taskChat();
    final h = await liveTasks(c, synthesize: (_) async => throw StateError('no voice'));
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.answers('On it.');
    // Twice the model is given it, then the app's own voice has one try.
    await h.ignores();
    await h.ignores();
    await h.quiet(30_000);
    expect(h.news.length, 2);
    expect(h.synthesized.length, 1);
    end(c, h);
  });

  test('guard: a request that a task was given is not taken for talk after all', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('look notes up');
    final id = (await h.call('c1', 'task_start', {
      'title': 'Notes',
      'instructions': 'look notes up',
    }))['id'];
    await h.answers('On it.');
    await h.says('add October');
    await h.call('c2', 'task_steer', {'id': id, 'message': 'add October'});
    await h.call('c3', 'not_for_me');
    expect(h.voice.value.overheard, isNull);
    expect(c.said().last, 'user: add October');
    end(c, h);
  });

  test('guard: words that the model answered start nothing any more', () async {
    final c = await taskChat();
    final h = await liveTasks(c);
    await h.says('mail Bob the keys');
    await h.answers('He has them already.');
    await h.quiet(3000);
    final late = await h.call('c1', 'task_start', {
      'title': 'Bob',
      'instructions': 'mail Bob the keys',
    });
    expect(late['error'], 'no-words');
    end(c, h);
  });

  test('guard: the news is said to its end though the last words were for others', () async {
    final c = await taskChat();
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('look notes up');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'look notes up'});
    await h.answers('On it.');
    await h.says('did you see the match');
    await h.call('c2', 'not_for_me');
    c.release('notes');
    await h.tells('Your notes are here.');
    await h.quiet(9000);
    expect(h.news.length, 1, reason: 'not begun again');
    expect(c.said().where((m) => m.contains('notes are here')), hasLength(1));
    end(c, h);
  });

  test('guard: a look at the tasks, or a refused start, does not handle the words', () async {
    for (final (name, args) in [
      ('task_status', <String, Object?>{}),
      ('task_start', {'title': 'Food', 'instructions': 'Order pizza'}),
    ]) {
      final c = await taskChat();
      final board = createTaskBoard(agent: () => c.chat.agent!);
      final h = await liveTasks(c, tasks: VoiceTasksOptions(board: board));
      await h.says('do not mail Ann after all');
      await h.call('c1', name, args);
      board.start(
        'mail Ann',
        title: 'Ann',
        options: const RunOptions(toolApprovalMode: ToolApprovalMode.askWrites),
      );
      await until(() => c.chat.value.pendingApprovals.isNotEmpty, 'the request');
      await h.until(() => h.synthesized.isNotEmpty, 'the question');
      expect(h.synthesized.first, startsWith('May I'), reason: name);
      expect(c.ran, [], reason: name);
      board.stopAll();
      end(c, h);
    }
  });

  // ── the chat of a task, and the budget ──

  test('what the tasks spend is in the total of the chat they are from', () async {
    final c = await taskChat();
    final h = await liveTasks(c);
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.until(() => h.task('Notes')!.state.wire == 'done', 'the end');
    // Every call of the task's: planner, executor twice, replanner or synthesizer.
    expect(c.chat.value.totalUsage.totalTokens, greaterThanOrEqualTo(4 * 15));
    expect(c.chat.value.usage.totalTokens, 0, reason: 'no run of the chat');
    end(c, h);
  });

  test('a chat left while its task goes keeps what becomes of the task', () async {
    final c = await taskChat();
    final saved = Saved();
    addTearDown(c.chat.followHiddenChats(saved));
    c.hold('notes');
    final h = await liveTasks(c);
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.until(() => c.ran.isNotEmpty, 'at work');
    c.chat.loadChat('another');
    await turn();
    c.release('notes');
    await h.until(() => h.task('Notes')!.isOver, 'the end');
    await h.until(
      () => (saved.of[c.sessionId] ?? const []).any((m) => m.contains('"Notes": finished')),
      'the record, for the chat it is from',
    );
    expect(c.chat.value.messages, isEmpty, reason: 'the chat shown is told nothing of it');
    // Its task over, the chat is let go of: what is saved of it is what is left.
    await h.until(() => saved.released.contains(c.sessionId), 'the chat let go');
    end(c, h);
  });

  /// One budget that the first task uses up.
  Future<({TaskChat c, LiveTasks h, PendingQuestion question})> spent() async {
    final c = await taskChat();
    final h = await liveTasks(
      c,
      tasks: const VoiceTasksOptions(limits: TaskBoardLimits(maxTotalTokens: 5)),
    );
    await h.says('write notes');
    await h.call('c1', 'task_start', {'title': 'Notes', 'instructions': 'write notes'});
    await h.answers('On it.');
    await h.until(() => h.synthesized.any((s) => s.contains('budget')), 'the question');
    final [question] = c.chat.value.pendingQuestions;
    expect(question.question, matches(RegExp('token budget .* is used up')));
    return (c: c, h: h, question: question);
  }

  test('guard: the shared budget used up: asked, and nothing starts until a yes', () async {
    final (:c, :h, :question) = await spent();
    await h.quiet(3000);
    await h.says('mail Bob');
    final refused = await h.call('c2', 'task_start', {'title': 'Mail', 'instructions': 'mail Bob'});
    expect([refused['ok'], refused['error']], [false, 'budget']);
    expect(h.task('Mail'), isNull);
    expect(c.chat.value.pendingQuestions, hasLength(1), reason: 'asked once');
    expect(c.chat.answerQuestion(question.id, const QuestionChoice(['Yes'])), isTrue);
    await h.flush();
    await h.says('mail Bob now');
    final started = await h.call('c3', 'task_start', {
      'title': 'Mail',
      'instructions': 'mail Bob now',
    });
    expect(started['ok'], isTrue);
    end(c, h);
  });

  test('guard: a spoken yes to the budget is the person’s, said after the question', () async {
    final (:c, :h, question: _) = await spent();
    await h.tells('It ended early.');
    await h.quiet(4000);
    // The model alone agrees to nothing.
    expect((await h.call('c2', 'answer_question'))['ok'], isFalse);
    expect(c.chat.value.pendingQuestions, hasLength(1));
    await h.says('Yes');
    expect((await h.call('c3', 'answer_question'))['ok'], isTrue);
    expect(c.chat.value.pendingQuestions, isEmpty);
    await h.says('look prices up');
    final started = await h.call('c4', 'task_start', {
      'title': 'P',
      'instructions': 'look prices up',
    });
    expect(started['ok'], isTrue);
    end(c, h);
  });

  test('guard: a no to the budget holds, and it is asked again only for the next thing', () async {
    final (:c, :h, :question) = await spent();
    c.chat.answerQuestion(question.id, const QuestionChoice(['No']));
    await h.flush();
    expect(c.chat.value.pendingQuestions, isEmpty);
    await h.says('mail Bob');
    final refused = await h.call('c2', 'task_start', {'title': 'Mail', 'instructions': 'mail Bob'});
    expect(refused['error'], 'budget');
    expect(c.chat.value.pendingQuestions, hasLength(1));
    end(c, h);
  });

  test('guard: a question about the budget left open is not answered by End and Start', () async {
    final (:c, :h, :question) = await spent();
    var calls = 1;
    Future<Json> again() async {
      h.voice.stop();
      await turn();
      expect(c.chat.value.pendingQuestions, isEmpty, reason: 'taken away');
      await h.start();
      await h.says('mail Bob');
      return h.call('c${++calls}', 'task_start', {'title': 'Mail', 'instructions': 'mail Bob'});
    }

    expect(question.id, c.chat.value.pendingQuestions.first.id);
    expect((await again())['error'], 'budget');
    // The new conversation asks again, for the order it could not take.
    final [asked] = c.chat.value.pendingQuestions;
    expect(asked.question, question.question);
    // Answered, and nothing goes: the next conversation has a budget of its own.
    c.chat.answerQuestion(asked.id, const QuestionChoice(['No']));
    await h.flush();
    expect((await again())['ok'], isTrue);
    end(c, h);
  });

  /// Two tasks that one budget cut short: "Prices" is over, "Trains" still writes its answer.
  Future<BothCut> bothCut() async {
    final c = await taskChat();
    final plans = Completer<void>(), answer = Completer<void>();
    var planning = 0, closing = 0;
    c.model.gate = (info) {
      if (isJudge(info) || isTalk(info)) return null;
      if (stageOf(info) == 'planner') {
        planning++;
        return plans.future;
      }
      if (stageOf(info) == 'synthesizer' && ++closing == 2) return answer.future;
      return null;
    };
    final h = await liveTasks(
      c,
      tasks: const VoiceTasksOptions(limits: TaskBoardLimits(maxTotalTokens: 30)),
    );
    await h.says('look trains up and look prices up');
    await h.call('c1', 'task_start', {'title': 'Prices', 'instructions': 'look prices up'});
    await h.call('c2', 'task_start', {'title': 'Trains', 'instructions': 'look trains up'});
    await h.answers('On it.');
    await until(() => planning == 2, 'both under way');
    plans.complete();
    await until(() => closing == 2, 'both cut');
    await h.until(() => c.chat.value.pendingQuestions.isNotEmpty, 'the question');
    return BothCut(c, h, answer);
  }

  test('guard: a yes to another budget holds when a task cut before ends after it', () async {
    final of = await bothCut();
    expect(of.goes, 1);
    of.c.chat.answerQuestion(of.questions.first.id, const QuestionChoice(['Yes']));
    await of.h.flush();
    await of.last();
    expect(of.questions, isEmpty, reason: 'asked once');
    expect((await of.order('c3'))['ok'], isTrue);
    end(of.c, of.h);
  });

  test('guard: nor across End and Start: the question left open is asked once more', () async {
    final of = await bothCut();
    of.h.voice.stop();
    await turn();
    await of.h.start();
    expect((await of.order('c3'))['error'], 'budget', reason: 'no yes was given');
    expect(of.questions, hasLength(1));
    of.c.chat.answerQuestion(of.questions.first.id, const QuestionChoice(['Yes']));
    await of.h.flush();
    await of.last();
    expect(of.questions, isEmpty);
    expect((await of.order('c4'))['ok'], isTrue);
    end(of.c, of.h);
  });

  test(
    'guard: no new budget by End and Start while a task of before goes, also after no',
    () async {
      final of = await bothCut();
      of.c.chat.answerQuestion(of.questions.first.id, const QuestionChoice(['No']));
      await of.h.flush();
      of.h.voice.stop();
      await turn();
      await of.h.start();
      expect((await of.order('c3'))['error'], 'budget');
      of.c.chat.answerQuestion(of.questions.first.id, const QuestionChoice(['No']));
      await of.last();
      expect(of.questions, isEmpty);
      // Nothing goes any more, and it was answered.
      of.h.voice.stop();
      await turn();
      await of.h.start();
      expect((await of.order('c4'))['ok'], isTrue);
      end(of.c, of.h);
    },
  );

  test('guard: tasks that go on count in the budget of the next conversation', () async {
    final c = await taskChat();
    final board = createTaskBoard(
      agent: () => c.chat.agent!,
      limits: const TaskBoardLimits(maxTotalTokens: 1000),
    );
    c.hold('prices');
    final h = await liveTasks(c, tasks: VoiceTasksOptions(board: board));
    await h.says('look prices up');
    await h.call('c1', 'task_start', {'title': 'Prices', 'instructions': 'look prices up'});
    await h.until(() => board.usage.totalTokens > 0, 'the plan');
    final used = board.usage.totalTokens;
    // The app's retry after an error: another conversation on the same board.
    h.voice.dispose();
    final next = await liveTasks(c, tasks: VoiceTasksOptions(board: board));
    expect(board.usage.totalTokens, used);
    c.release('prices');
    await next.until(() => board.list().every((t) => t.state.wire == 'done'), 'the end');
    next.voice.stop();
    await turn();
    expect(board.usage.totalTokens, greaterThan(used));
    await next.start();
    expect(board.usage.totalTokens, 0, reason: 'nothing goes: a budget of its own');
    board.stopAll();
    end(c, next);
  });

  test('the budget used up with no conversation: nobody is asked', () async {
    final c = await taskChat();
    late final LiveTasks h;
    h = await liveTasks(
      c,
      tasks: VoiceTasksOptions(
        limits: const TaskBoardLimits(maxTotalTokens: 5),
        onTaskEvent: (event, _) {
          if (event.type == 'run.start') h.voice.stop();
        },
      ),
    );
    await h.says('look prices up');
    unawaited(
      h
          .call('c1', 'task_start', {'title': 'Prices', 'instructions': 'look prices up'})
          .then((_) {}, onError: (Object _) {}),
    );
    await until(() => h.task('Prices')?.trouble ?? false, 'the early end');
    for (var i = 0; i < 20; i++) {
      await turn();
    }
    expect(c.chat.value.pendingQuestions, isEmpty);
    end(c, h);
  });

  test('guard: used up by a task that finished: asked at the next order, which waits', () async {
    final c = await taskChat();
    final h = await liveTasks(
      c,
      tasks: const VoiceTasksOptions(limits: TaskBoardLimits(maxTotalTokens: 20)),
    );
    await h.says('look prices up');
    await h.call('c1', 'task_start', {'title': 'Prices', 'instructions': 'look prices up'});
    await h.until(() => h.task('Prices')!.state.wire == 'done', 'the end');
    expect(c.chat.value.pendingQuestions, isEmpty);
    await h.says('look trains up');
    const order = {'title': 'Trains', 'instructions': 'look trains up'};
    expect((await h.call('c2', 'task_start', order))['error'], 'budget');
    final [question] = c.chat.value.pendingQuestions;
    expect(question.question, contains('used up'));
    c.chat.answerQuestion(question.id, const QuestionChoice(['Yes']));
    await h.flush();
    await h.says('look trains up');
    expect((await h.call('c3', 'task_start', order))['ok'], isTrue);
    end(c, h);
  });

  // ── the end of a task is told ──

  /// As the apps run it: a live model, and no speech synthesis of the app's own.
  Future<(TaskChat, LiveTasks)> asTheApps({
    Map<String, AgentTool>? tools,
    String Function(CallInfo info)? done,
    bool announce = true,
  }) async {
    final c = await taskChat(tools: tools, done: done);
    final h = await liveTasks(c, synthesis: false, announce: announce);
    return (c, h);
  }

  test('a task that ends while nobody speaks: the assistant tells of it by itself, once', () async {
    final (c, h) = await asTheApps();
    c.hold('mails');
    await h.says('look mails up');
    await h.call('c1', 'task_start', {'title': 'Mails', 'instructions': 'look mails up'});
    await h.answers('On it.');
    await h.quiet(5000);
    c.release('mails');
    await until(() => h.task('Mails')!.state.wire == 'done' && h.task('Mails')!.isOver, 'the end');
    final ended = h.clock.now();
    await h.until(() => h.news.isNotEmpty, 'the news for the model');
    expect(h.clock.now() - ended, lessThanOrEqualTo(1000), reason: 'at the first pause');
    final note = await h.tells('One letter, from Bob.');
    expect(note, contains('Mails (done)'));
    expect(note, contains('All about look mails up.'));
    expect(h.live.sockets, hasLength(1), reason: 'no second connection that reads it out');
    await until(() => c.said().any((m) => m.contains('One letter')), 'shown');
    expect(c.said().last, 'assistant: One letter, from Bob.');
    expect(c.said().any((m) => m.contains('Background task')), isFalse);
    expect(h.task('Mails')!.result, contains('All about look mails up.'));
    await h.quiet(30_000);
    expect(h.news, hasLength(1));
    // Asked after it: the real state.
    await h.says('and?');
    final status = await h.call('c2', 'task_status');
    expect((status['tasks']! as List).cast<Json>().single['state'], 'done');
    end(c, h);
  });

  test('the news waits for the end of the assistant’s own words', () async {
    final (c, h) = await asTheApps();
    c.hold('mails');
    await h.says('look mails up');
    await h.call('c1', 'task_start', {'title': 'Mails', 'instructions': 'look mails up'});
    h.socket().speak('Let me tell you something long while that goes.', 3000);
    c.release('mails');
    await until(() => h.task('Mails')!.isOver, 'the end');
    await h.flush(1500);
    expect(h.news, isEmpty);
    h.socket().done();
    await h.quiet(4000);
    expect(h.news, hasLength(1));
    end(c, h);
  });

  test('a result the person asked for and heard is not told again', () async {
    final (c, h) = await asTheApps();
    c.hold('mails');
    await h.says('look mails up');
    final id = (await h.call('c1', 'task_start', {
      'title': 'Mails',
      'instructions': 'look mails up',
    }))['id'];
    await h.answers('On it.');
    // They speak as it ends.
    await h.begins();
    c.release('mails');
    await until(() => h.task('Mails')!.isOver, 'the end');
    await h.live.hear(2000);
    await h.ends('is it done');
    final result = await h.call('c2', 'task_result', {'id': id});
    expect(result['ok'], isTrue);
    await h.answers('Yes: one letter, from Bob.');
    // Nor after their next words.
    await h.says('thanks');
    await h.answers('You are welcome.');
    await h.quiet(30_000);
    expect(h.news, isEmpty);
    end(c, h);
  });

  test('a task stopped on the screen is told of as stopped', () async {
    final (c, h) = await asTheApps();
    c.hold('mails');
    await h.says('look mails up');
    await h.call('c1', 'task_start', {'title': 'Mails', 'instructions': 'look mails up'});
    await h.answers('On it.');
    h.voice.stopTask(h.task('Mails')!.id);
    expect(await h.tells('Stopped.'), contains('Mails (stopped'));
    end(c, h);
  });

  test('the conversation ends while the news is told: the chat still gets it', () async {
    final (c, h) = await asTheApps();
    await h.says('look mails up');
    await h.call('c1', 'task_start', {'title': 'Mails', 'instructions': 'look mails up'});
    await h.answers('On it.');
    await h.until(() => h.news.isNotEmpty, 'the news for the model');
    h.voice.stop();
    await until(() => c.said().any((m) => m.contains('"Mails": finished')), 'the record');
    end(c, h);
  });

  test(
    'a draft for a “send” request is unfinished, said so, and taken up with the answer',
    () async {
      var sends = false;
      final (c, h) = await asTheApps(
        announce: false,
        tools: {
          'mail__send': defineTool(
            description: 'Sends a message.',
            inputSchema: textInput,
            execute: (input, options) async => sends ? 'sent' : 'draft created, not sent',
          ),
        },
        // What the judge is shown of the calls decides, not what the answer claims.
        done: (info) => info.user.contains('(ok): sent') ? 'done' : 'unfinished',
      );
      await h.says('mail Bob');
      final id = (await h.call('c1', 'task_start', {
        'title': 'Mail',
        'instructions': 'mail Bob',
      }))['id'];
      await h.answers('On it.');
      final note = await h.tells('I made a draft, it is not sent yet. Send it?');
      final judged = c.calls.lastWhere(isCheck).user;
      expect(judged, contains('mail__send (ok): draft created, not sent'));
      expect(note, contains('Mail (unfinished)'));
      final task = h.task('Mail')!;
      expect(task.unfinished, isTrue);
      expect(voiceTaskPhaseOf(task), VoiceTaskPhase.unfinished);
      await h.says('yes');
      final status = await h.call('c2', 'task_status', {'id': id});
      expect((status['task']! as Json)['state'], 'unfinished');
      await h.answers('Not yet.');
      sends = true;
      await h.says('yes, mail Bob now');
      final next = await h.call('c3', 'task_steer', {'id': id, 'message': 'mail Bob now'});
      expect(next['ok'], isTrue);
      expect(next['id'], isNot(id));
      // The new task has what was asked before, and what is said now.
      expect(c.goals().last, contains('This goes on with a task'));
      expect(c.goals().last, contains('| mail Bob\n'));
      await h.answers('Sending.');
      expect(await h.tells('Sent.'), contains('Mail (done)'));
      final after = h.voice.value.tasks.firstWhere((t) => t.id == next['id']);
      expect(after.unfinished, isFalse);
      expect(voiceTaskPhaseOf(after), VoiceTaskPhase.done);
      end(c, h);
    },
  );

  test('guard: asked again for an unfinished task, it is gone on with, not started anew', () async {
    var sends = false;
    final gate = Completer<void>();
    final (c, h) = await asTheApps(
      announce: false,
      tools: {
        'mail__send': defineTool(
          description: 'Sends a message.',
          inputSchema: textInput,
          execute: (input, options) async {
            if (!sends) return 'draft created, not sent';
            await gate.future;
            return 'sent';
          },
        ),
      },
      done: (info) => info.user.contains('(ok): sent') ? 'done' : 'unfinished',
    );
    await h.says('mail Bob');
    final id = (await h.call('c1', 'task_start', {
      'title': 'Mail',
      'instructions': 'mail Bob',
    }))['id'];
    await h.answers('On it.');
    final note = await h.tells('I made a draft. Send it?');
    expect(note, contains('also when they ask for it again: task_steer with its id'));
    await h.says('mail Bob and add the report');
    const anew = {'title': 'Send to Bob', 'instructions': 'mail Bob'};
    final no = await h.call('c2', 'task_start', anew);
    expect([no['ok'], no['error']], [false, 'open-tasks']);
    expect(no['open'], [
      {'id': id, 'title': '| Mail', 'state': 'unfinished', 'asked': '| mail Bob'},
    ]);
    expect(h.voice.value.tasks, hasLength(1), reason: 'nothing was started');
    // The words are still there for it, and two parts of them in one answer make one task.
    sends = true;
    h.socket().call('c3', 'task_steer', {'id': id, 'message': 'mail Bob'});
    final second = await h.call('c4', 'task_steer', {'id': id, 'message': 'add the report'});
    expect(h.voice.value.tasks, hasLength(2));
    final next = h.voice.value.tasks.firstWhere((t) => t.id != id);
    expect([second['ok'], second['id']], [true, next.id], reason: '$second');
    await h.answers('Sending.');
    gate.complete();
    await h.until(() => h.voice.value.tasks.last.state.wire == 'done', 'it is sent');
    await h.tells('Sent.');
    // Nothing is open any more: other work starts at once.
    await h.says('look prices up');
    const other = {'title': 'Prices', 'instructions': 'look prices up'};
    expect((await h.call('c5', 'task_start', other))['ok'], isTrue);
    await h.answers('On it.');
    // What is said of the old one is for the one that went on with it.
    await h.says('mail Bob once more');
    final late = await h.call('c6', 'task_steer', {'id': id, 'message': 'mail Bob once more'});
    expect([late['ok'], late['error'], late['id']], [false, 'not-running', next.id]);
    expect(h.voice.value.tasks, hasLength(3));
    end(c, h);
  });

  test(
    'guard: a task that goes is not started a second time; other work says that it is',
    () async {
      final c = await taskChat();
      c.hold('notes');
      c.hold('prices');
      final h = await liveTasks(c);
      await h.says('write notes');
      const notes = {'title': 'Notes', 'instructions': 'write notes'};
      final id = (await h.call('c1', 'task_start', notes))['id'];
      await h.answers('On it.');
      await h.says('write notes and look prices up');
      final again = await h.call('c2', 'task_start', notes);
      expect(again['error'], 'open-tasks');
      expect(again['open'], [
        {'id': id, 'title': '| Notes', 'state': 'running', 'asked': '| write notes'},
      ]);
      const prices = {'title': 'Prices', 'instructions': 'look prices up', 'separate': true};
      expect((await h.call('c3', 'task_start', prices))['ok'], isTrue);
      expect(states(h), ['Notes: running', 'Prices: running']);
      end(c, h);
    },
  );

  test('a send that failed is not done: it is not "done, with problems"', () async {
    final (c, h) = await asTheApps(
      announce: false,
      done: (info) => info.user.contains('mail__send (failed)') ? 'unfinished' : 'done',
    );
    await h.says('mail contracts');
    await h.call('c1', 'task_start', {'title': 'Mail', 'instructions': 'mail contracts'});
    await h.answers('On it.');
    expect(await h.tells('It was not sent.'), contains('Mail (unfinished, not everything worked)'));
    expect(h.task('Mail')!.unfinished, isTrue);
    end(c, h);
  });

  test('a request that lacks its essentials can be asked about first', () async {
    final (c, h) = await asTheApps();
    await h.says('send an email');
    await h.answers('To whom, and what should it say?');
    expect(h.voice.value.tasks, isEmpty);
    await h.says('mail Bob');
    await h.call('c1', 'task_start', {'title': 'Mail', 'instructions': 'mail Bob'});
    await h.until(() => c.goals().isNotEmpty, 'the task');
    expect(c.goals().single, contains('send an email'));
    end(c, h);
  });

  test('the chain: the end is put into the assistant’s words and said once', () async {
    final t = await chain(tell: (_) => {'text': 'Your notes are written.'});
    t.c.hold('notes');
    await t.h.say('write notes');
    await until(() => t.h.spoken.isNotEmpty, 'the answer');
    await t.h.tick();
    t.c.release('notes');
    await until(() => t.h.now.tasks.single.isOver, 'the end');
    await t.h.tick(1000);
    await until(() => t.h.spoken.length > 1, 'the news');
    await t.h.tick();
    await t.wait(30);
    expect(t.h.spoken.where((s) => s.contains('written')), hasLength(1));
    expect(t.c.said().last, 'assistant: Your notes are written.');
    end(t.c, t.h);
  });
}

/// The two tasks of one budget: one is over, the other is let go by [last].
class BothCut {
  BothCut(this.c, this.h, this._answer);
  final TaskChat c;
  final LiveTasks h;
  final Completer<void> _answer;
  List<PendingQuestion> get questions => c.chat.value.pendingQuestions;
  int get goes => h.voice.value.tasks.where((t) => !t.isOver).length;

  Future<Json> order(String id) async {
    await h.says('look flights up');
    return h.call(id, 'task_start', {'title': 'Flights', 'instructions': 'look flights up'});
  }

  Future<void> last() async {
    final before = goes;
    _answer.complete();
    await h.until(() => goes == before - 1, 'the end of the other');
    await h.quiet(4000);
  }
}

/// What a saver is told of the chats not shown.
class Saved implements HiddenChatFollower {
  final of = <String, List<String>>{};
  final released = <String>[];
  @override
  void update(AgentSnapshot view) =>
      of[view.sessionId] = [for (final m in view.messages) m.content];
  @override
  void release(String id) => released.add(id);
}
