// What a voice conversation needs of a controller that holds several chats (`backgroundRuns`): the
// "lanes" cases of agent-web-ui's `tests/controller-voice.test.ts`, and a deleted chat's.
import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/gated_controller.dart';
import 'helpers/tagged_model.dart';

Future<void> _until(bool Function() ok, String what) async {
  final end = DateTime.now().add(const Duration(seconds: 20));
  while (!ok()) {
    if (DateTime.now().isAfter(end)) fail('timed out waiting for $what');
    await Future<void>.delayed(const Duration(milliseconds: 2));
  }
}

Future<void> _breathe() async {
  for (var i = 0; i < 40; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

class _Views implements HiddenChatFollower {
  final views = <String, AgentSnapshot>{};
  @override
  void update(AgentSnapshot view) => views[view.sessionId] = view;
  @override
  void release(String id) {}
}

/// Writes one message at a time, when it is [let].
class _SlowMemory extends MemoryStore {
  final waiting = <String>[];
  final written = <String>[];
  final _gates = <Completer<void>>[];
  void let() => _gates.removeAt(0).complete();

  @override
  Future<void> append(String sessionId, StoredMessage message) async {
    waiting.add(message.content);
    _gates.add(Completer());
    await _gates.last.future;
    waiting.remove(message.content);
    written.add(message.content);
    await super.append(sessionId, message);
  }
}

/// A controller with its model, tool and memory; the chat shown is `a`.
class _Chats {
  _Chats._(this.model, this.note, this.memory, this.c);
  final TaggedModel model;
  final HeldNotes note;
  final MemoryStore memory;
  final GatedController c;

  static Future<_Chats> open({
    ToolApprovalMode mode = ToolApprovalMode.autopilot,
    bool streamed = false,
    BackgroundRuns? backgroundRuns = const BackgroundRuns(),
    MemoryStore? memory,
  }) async {
    final model = TaggedModel(streamed: streamed);
    final note = HeldNotes();
    memory ??= MemoryStore();
    final c = GatedController(
      AgentConfig(
        model: model,
        planning: false,
        synthesize: streamed,
        logLevel: 'silent',
        tools: {'save_note': note.tool},
        toolApproval: ToolApprovalConfig(mode: mode),
        memory: memory,
        sessionId: 'a',
      ),
      backgroundRuns: backgroundRuns,
    );
    addTearDown(() {
      note.releaseAll();
      c.dispose();
    });
    await _until(() => c.value.isReady, 'the agent');
    return _Chats._(model, note, memory, c);
  }

  List<ApprovalView> get pending => c.value.pendingApprovals;
  void show(String id) => c.loadChat(id, messages: const []);
  Future<void> allow() async {
    await _until(() => pending.isNotEmpty, 'a request');
    c.approve(pending.first.id);
  }

  Future<void> idle() => _until(() => !c.value.isRunning, 'the end');
  Future<List<String>> remembered(String session) async => [
    for (final m in await memory.load(session)) '${m.role}: ${m.content}',
  ];
}

void main() {
  test('guard: a hold is one chat’s, and its run keeps asking with another chat shown', () async {
    final t = await _Chats.open();
    final release = t.c.askAboutWrites()!;
    unawaited(t.c.run('[a] go'));
    t.show('b');
    await t.c.run('[b] go');
    expect(t.note.written, ['b'], reason: 'the other chat writes unasked');
    await _until(() => t.c.value.chats['a'] == ChatActivity.waiting, 'the first chat to ask');
    release();
    t.show('a');
    expect(t.pending, hasLength(1));
    expect(t.c.value.approvalMode, 'autopilot');
    await t.allow();
    await t.idle();
    expect(t.note.written, ['b', 'a']);
  });

  test('guard: autopilot chosen while held reaches the next run, not this one', () async {
    final t = await _Chats.open(mode: ToolApprovalMode.askWrites);
    final release = t.c.askAboutWrites()!;
    unawaited(t.c.run('[w1] go'));
    await _until(() => t.pending.isNotEmpty, 'the first request');
    t.c.setApprovalMode('autopilot');
    expect(t.c.value.approvalMode, 'autopilot');
    await t.allow();
    await _until(() => t.note.written.length == 1 && t.pending.isNotEmpty, 'the second request');
    await t.allow();
    await t.idle();
    release();
    await t.c.run('[w1] again');
    expect(t.note.written, hasLength(4), reason: 'unasked');
  });

  test('guard: a stricter mode chosen while held reaches the run, shown or not', () async {
    final t = await _Chats.open();
    t.c.askAboutWrites();
    unawaited(t.c.run('[w1] go'));
    await _until(() => t.pending.isNotEmpty, 'the first request');
    t.show('b');
    t.c.setApprovalMode('read-only');
    t.show('a');
    await t.allow();
    await t.idle();
    expect(t.note.written, ['w1'], reason: 'the second write is refused');
  });

  test('guard: the end of a held run does not loosen another chat’s run', () async {
    final t = await _Chats.open(mode: ToolApprovalMode.askWrites);
    final first = t.c.run('[w1] go');
    await _until(() => t.pending.isNotEmpty, 'the first request');
    t.show('b');
    t.c.askAboutWrites();
    unawaited(t.c.run('[b] go'));
    await _until(() => t.pending.isNotEmpty, 'the held run to ask');
    t.c.setApprovalMode('autopilot');
    await t.allow();
    await t.idle();
    t.show('a');
    await t.allow();
    await _until(() => t.note.written.length == 2 && t.pending.isNotEmpty, 'its second request');
    await t.allow();
    await first;
    expect(t.note.written, ['b', 'w1', 'w1+']);
  });

  test('guard: the follow-up of a held run asks too, unseen and after the release', () async {
    final t = await _Chats.open(streamed: true);
    final release = t.c.askAboutWrites()!;
    unawaited(t.c.run('[a1] go'));
    await t.allow();
    await _until(() => t.model.writing('a1'), 'the answer');
    // Too late for this run: sent next, as a run of their own.
    expect(t.c.send('[a2] go on'), isTrue);
    release();
    t.show('b');
    t.model.end('a1');
    await _until(() => t.c.value.chats['a'] == ChatActivity.waiting, 'the follow-up to ask');
    expect(t.note.written, ['a1']);
  });

  test('what no run made and what was heard land in their own chat, hidden or not', () async {
    final t = await _Chats.open();
    final follower = _Views();
    t.c.followHiddenChats(follower);
    AgentSnapshot hidden() => follower.views['a']!;
    await t.c.run('[a] go');
    final whole = t.c.value.messages[1].content;
    t.note.hold('a');
    unawaited(t.c.run('[a] again'));
    await _until(() => t.note.written.length == 2, 'the tool');
    t.c.loadChat('b', messages: [for (final m in t.c.value.messages.take(2)) m.json]);
    List<String> shown() => [for (final m in t.c.value.messages) m.content];
    final mine = shown();
    final id = t.c.value.messages[1].id;

    t.c.showSpoken(id, 'Answer', sessionId: 'a');
    expect(t.c.record(user: 'said to the first', sessionId: 'a'), isTrue);
    await _breathe();
    t.c.flushHiddenChats();
    expect(hidden().messages[1].content, 'Answer');
    expect(shown(), mine, reason: 'the chat shown is untouched');

    t.note.release('a');
    await _until(() => t.c.value.chats['a'] == ChatActivity.unseen, 'its end');
    await _breathe();
    expect(await t.remembered('a'), contains('user: said to the first'));
    expect(shown(), mine);
    final stored = [for (final m in hidden().messages) m.json];
    t.c.loadChat('a', messages: stored);
    expect(t.c.value.messages[1].content, 'Answer');
    expect(t.c.value.messages[1].written, whole);
    expect(shown().last, 'said to the first');
  });

  test('an exchange does not wait for the run of another chat', () async {
    final t = await _Chats.open();
    t.show('b');
    t.note.hold('b');
    unawaited(t.c.run('[b] go'));
    await _until(() => t.note.written.isNotEmpty, 'the tool');
    t.c.record(user: 'to b');
    t.c.record(user: 'to a', sessionId: 'a');
    t.c.record(assistant: 'after it', sessionId: 'a');
    await _breathe();
    expect(await t.remembered('a'), ['user: to a', 'assistant: after it']);
    expect(await t.remembered('b'), isNot(contains('user: to b')));
  });

  test('an exchange waits for each one before it in its chat', () async {
    final memory = _SlowMemory();
    final t = await _Chats.open(memory: memory);
    t.c
      ..record(user: '1')
      ..record(user: '2');
    await _until(() => memory.waiting.isNotEmpty, 'the first');
    memory.let();
    await _until(() => memory.waiting.length == 1 && memory.written.isNotEmpty, 'the second');
    // The first is done, the second is being written.
    t.c.record(user: '3');
    await _breathe();
    expect(memory.waiting, ['2']);
    memory.let();
    await _until(() => memory.waiting.contains('3'), 'the third');
    memory.let();
    await _breathe();
    expect(memory.written, ['1', '2', '3']);
  });

  test('guard: decide is charged to the chat that asked, hidden or not', () async {
    final t = await _Chats.open();
    t.note.hold('a');
    unawaited(t.c.run('[a] go'));
    await _until(() => t.note.written.isNotEmpty, 'the tool');
    int cost(AgentSnapshot s) => (s.json['totalUsage']! as Map)['totalTokens'] as int? ?? 0;
    final before = cost(t.c.value);
    final asked = t.c.decide(
      const ClosedQuestion(
        question: 'Which?',
        context: 'c',
        options: [
          DecisionOption(id: 'x'),
          DecisionOption(id: 'y'),
        ],
      ),
    );
    t.show('b');
    await asked;
    await _breathe();
    expect(cost(t.c.value), 0);
    t.show('a');
    expect(cost(t.c.value), greaterThan(before));
  });

  group('a follow-up without background runs', () {
    /// The run of `[a1]` is over, and `[a2] go on` waits at the gate.
    Future<(_Chats, Completer<bool>)> waiting() async {
      final t = await _Chats.open(streamed: true, backgroundRuns: null);
      final release = t.c.askAboutWrites()!;
      unawaited(t.c.run('[a1] go'));
      await t.allow();
      await _until(() => t.model.writing('a1'), 'the answer');
      expect(t.c.send('[a2] go on'), isTrue);
      final gate = t.c.gate = Completer<bool>();
      t.model.end('a1');
      await _until(() => t.c.asked.contains('[a2] go on'), 'the follow-up');
      release();
      t.c.gate = null;
      return (t, gate);
    }

    test('another run took its place: its words are offered, not lost', () async {
      final (t, gate) = await waiting();
      unawaited(t.c.run('[a3] go'));
      gate.complete(true);
      await _until(() => t.model.writing('a3'), 'its answer');
      t.model.end('a3');
      await t.idle();
      expect(t.c.value.undelivered, ['[a2] go on']);
      t.c.sendUndelivered();
      await _until(() => t.model.writing('a2'), 'the words sent');
    });

    test('that other run is stopped with words of its own waiting: both are offered', () async {
      final (t, gate) = await waiting();
      unawaited(t.c.run('[a3] go'));
      gate.complete(true);
      await _until(() => t.model.writing('a3'), 'its answer');
      expect(t.c.send('[a4] and'), isTrue);
      t.c.stop();
      await t.idle();
      expect(t.c.value.undelivered, unorderedEquals(['[a2] go on', '[a4] and']));
      t.c.discardUndelivered();
      t.show('b');
      t.show('a');
      expect(t.c.value.undelivered, isEmpty);
    });

    test('guard: of a run that did not ask: its words stay in their chat too', () async {
      final t = await _Chats.open(streamed: true, backgroundRuns: null);
      unawaited(t.c.run('[a1] go'));
      await _until(() => t.model.writing('a1'), 'the answer');
      expect(t.c.send('[a2] go on'), isTrue);
      final gate = t.c.gate = Completer<bool>();
      t.model.end('a1');
      await _until(() => t.c.asked.contains('[a2] go on'), 'the follow-up');
      t.show('b');
      gate.complete(true);
      await _breathe();
      expect(t.c.value.messages, isEmpty);
      expect(t.note.written, ['a1']);
      t.show('a');
      expect(t.c.value.undelivered, ['[a2] go on']);
    });

    test('what the host runs after it is a run of its own', () async {
      final (t, gate) = await waiting();
      t.c.afterRun = () {
        t.show('b');
        unawaited(t.c.run('[b] go'));
      };
      gate.complete(true);
      await t.allow();
      await _until(() => t.model.writing('a2'), 'its answer');
      t.model.end('a2');
      await _until(() => t.note.written.contains('b'), 'the next one, unasked');
      expect(t.c.value.sessionId, 'b');
    });
  });

  for (final backgroundRuns in [const BackgroundRuns(), null]) {
    group('backgroundRuns: ${backgroundRuns != null}', () {
      // A host's own `run` asks something first; meanwhile the conversation ends.
      for (final (what, gone) in [
        ('stays', false),
        ('loaded again', false),
        ('left', false),
        ('left and back', false),
        ('cleared', true),
      ]) {
        test(
          'guard: the follow-up of a held run that waits for the host asks too: $what',
          () async {
            final t = await _Chats.open(streamed: true, backgroundRuns: backgroundRuns);
            final release = t.c.askAboutWrites()!;
            unawaited(t.c.run('[a1] go'));
            await t.allow();
            await _until(() => t.model.writing('a1'), 'the answer');
            expect(t.c.send('[a2] go on'), isTrue);
            final gate = t.c.gate = Completer<bool>();
            t.model.end('a1');
            await _until(() => t.c.asked.contains('[a2] go on'), 'the follow-up');
            release();
            if (what.startsWith('left')) t.show('b');
            if (what == 'loaded again' || what == 'left and back') t.show('a');
            if (gone) t.c.reset();
            t.c.gate = null;
            gate.complete(true);
            await _breathe();
            expect(t.note.written, ['a1'], reason: 'nothing written unasked');
            if (what == 'left') {
              expect(t.c.value.messages, isEmpty, reason: 'not the other chat’s words');
              expect(t.c.value.undelivered, isEmpty);
              t.show('a');
            }
            if (gone) {
              expect(t.c.value.messages, isEmpty);
              expect(t.c.value.undelivered, isEmpty);
              expect(t.c.value.isRunning, isFalse);
            } else {
              // It asks, or its words are offered in their own chat.
              await _until(
                () => t.pending.isNotEmpty || t.c.value.undelivered.isNotEmpty,
                'the words not to be lost',
              );
              if (t.pending.isEmpty) expect(t.c.value.undelivered, ['[a2] go on']);
            }
          },
        );
      }

      test('guard: a forgotten chat gets no exchange that waited for it', () async {
        final t = await _Chats.open(backgroundRuns: backgroundRuns);
        t.show('b');
        t.c.record(user: 'for a deleted chat', sessionId: 'a');
        await _breathe();
        await t.c.forgetSession('a');
        t.show('a');
        expect(t.c.value.messages, isEmpty);
        expect(await t.remembered('a'), isEmpty);
      });

      test('guard: forgetSession drops what waited for the run of that chat', () async {
        final t = await _Chats.open(backgroundRuns: backgroundRuns);
        t.note.hold('a');
        unawaited(t.c.run('[a] go'));
        await _until(() => t.note.written.isNotEmpty, 'the tool');
        t.c.record(user: 'secret');
        final forgotten = t.c.forgetSession('a');
        t.note.release('a');
        await forgotten;
        await _breathe();
        expect(await t.remembered('a'), isEmpty);
      });
    });
  }
}
