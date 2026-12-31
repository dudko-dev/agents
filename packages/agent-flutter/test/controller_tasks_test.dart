// `taskHost`: what a run beside the chat's own - a background task of the core's board - needs of
// the controller, over a real core with a scripted model. agent-web-ui's
// `tests/controller-tasks.test.ts`, case by case (its older core without a board has no Dart
// equivalent).
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/scripted_model.dart';
import 'helpers/voice_chat.dart' hide Reply;
import 'helpers/voice_tasks.dart';

const ask = RunOptions(toolApprovalMode: ToolApprovalMode.askWrites);

/// A board of the chat's agent that joins what its tasks ask to the chat, as a host's would.
TaskBoard boardOf(TaskChat c) {
  final board = createTaskBoard(agent: () => c.chat.taskHost.current!.agent);
  final holds = <String, void Function()>{};
  board.subscribe((task) {
    for (final id in holds.keys.toList()) {
      if (task.pending.any((p) => p.id == id)) continue;
      holds.remove(id)!();
    }
    for (final event in board.requests(task.id)) {
      final id = event.toJson()['id'] as String?;
      if (id == null || holds.containsKey(id)) continue;
      holds[id] = () {};
      holds[id] = c.chat.taskHost.hold(id, event);
    }
  });
  return board;
}

void main() {
  test(
    'current: the core, the agent and its config, once there is one and until dispose',
    () async {
      final c = await taskChat();
      final now = c.chat.taskHost.current!;
      expect(now.agent, c.chat.agent);
      expect(now.config.sessionId, c.sessionId);
      c.chat.dispose();
      expect(c.chat.taskHost.current, isNull);
    },
  );

  test(
    'guard: what a task asks is beside the chat’s requests, and only its own answer counts',
    () async {
      final c = await taskChat(mode: ToolApprovalMode.askWrites);
      final board = boardOf(c);
      board.start('mail Bob', title: 'A task', options: ask);
      await until(() => c.chat.value.pendingApprovals.length == 1, 'the task’s request');
      final run = c.chat.run('mail Ann');
      await until(() => c.chat.value.pendingApprovals.length == 2, 'the chat’s request');
      final [anns, bobs] = c.chat.value.pendingApprovals;
      expect(
        [anns.input, bobs.input],
        [
          {'text': 'Ann'},
          {'text': 'Bob'},
        ],
      );

      // The Stop of the chat's run answers its own request alone.
      c.chat.stop();
      await run;
      expect(c.chat.value.pendingApprovals.map((a) => a.id).toList(), [bobs.id]);
      // Another chat: still there, still answered.
      c.chat.loadChat('another');
      await turn();
      expect(c.chat.value.pendingApprovals.map((a) => a.id).toList(), [bobs.id]);
      expect(c.ran, []);
      c.chat.approve(bobs.id);
      await until(() => c.ran.isNotEmpty, 'the task goes on');
      expect(c.ran, ['mail__send Bob']);
      await until(() => c.chat.value.pendingApprovals.isEmpty, 'the card goes');
      c.chat.dispose();
    },
  );

  test('a task’s question waits beside the chat’s, and is answered there', () async {
    final c = await taskChat(askUser: true);
    final board = boardOf(c);
    final id = board.start('choose', title: 'A task', options: ask).id;
    await until(() => c.chat.value.pendingQuestions.length == 1, 'the question');
    await c.chat.run('hello');
    final [question] = c.chat.value.pendingQuestions;
    expect(question.question, 'Which city?');
    expect(c.chat.answerQuestion(question.id, const QuestionChoice(['London'])), isTrue);
    await board.wait(id);
    expect(board.get(id)!.state.wire, 'done');
    expect(c.chat.value.pendingQuestions.length, 0);
    c.chat.dispose();
  });

  test('guard: the signal of a conversation ends with it, and with the controller', () async {
    final c = await taskChat();
    final host = c.chat.taskHost;
    final signal = host.signal;
    final mine = signal(c.sessionId);
    final other = signal('another');
    expect(signal(c.sessionId), mine);
    c.chat.reset();
    expect(mine.aborted, isTrue);
    expect(other.aborted, isFalse);
    await c.chat.forgetSession('another');
    expect(other.aborted, isTrue);
    final last = signal('another');
    expect(last.aborted, isFalse, reason: 'a new one');
    c.chat.dispose();
    expect(last.aborted, isTrue);
    expect(signal('more').aborted, isTrue);
  });

  test(
    'guard: autopilot chosen for the chat, told at the end of its run, loosens no task',
    () async {
      final c = await taskChat(mode: ToolApprovalMode.askWrites);
      final board = boardOf(c);
      // A run that a conversation answers keeps its mode; the agent is told when it is over.
      c.chat.askAboutWrites();
      c.hold('prices');
      final run = c.chat.run('look prices');
      await until(() => c.ran.isNotEmpty, 'the run');
      final id = board
          .start(
            'mail Bob',
            title: 'A task',
            options: RunOptions(
              toolApprovalMode: ToolApprovalMode.askWrites,
              signal: c.chat.taskHost.signal(c.sessionId),
            ),
          )
          .id;
      await until(() => c.chat.value.pendingApprovals.length == 1, 'the request');
      c.chat.setApprovalMode('autopilot');
      c.release('prices');
      await run;
      for (var i = 0; i < 20; i++) {
        await turn();
      }
      expect(board.get(id)!.state.wire, 'waiting-for-approval');
      final agent = c.chat.agent;
      expect(agent!.toolApprovalModeOf(id), ToolApprovalMode.askWrites);
      expect(c.ran, ['look prices']);
      board.stopAll();
      c.chat.dispose();
    },
  );

  test('guard: dispose refuses what a task still asks', () async {
    final c = await taskChat();
    final board = boardOf(c);
    final id = board.start('mail Bob', title: 'A task', options: ask).id;
    await until(() => c.chat.value.pendingApprovals.length == 1, 'the request');
    c.chat.dispose();
    await board.wait(id);
    expect(c.ran, []);
  });

  test('an agent on a server has none', () {
    final chat = RemoteAgentController(baseUrl: 'https://agent.example');
    expect(chat.taskHost, isNull);
    chat.dispose();
  });

  test('after a task the typed chat goes by the mode it shows', () async {
    final c = await taskChat();
    final board = boardOf(c);
    board.start(
      'look one',
      title: 'A task',
      options: RunOptions(
        toolApprovalMode: ToolApprovalMode.askWrites,
        signal: c.chat.taskHost.signal(c.sessionId),
      ),
    );
    await until(() => c.ran.length == 1, 'the task');
    c.chat.setApprovalMode('ask-writes');
    c.chat.setApprovalMode('autopilot');
    await c.chat.run('mail Eve');
    expect(c.ran, ['look one', 'mail__send Eve']);
    // And a stricter one asks, also in the middle of a run.
    c.chat.setApprovalMode('ask-writes');
    final run = c.chat.run('mail Ann');
    await until(() => c.chat.value.pendingApprovals.length == 1, 'the request');
    expect(c.ran.length, 2);
    c.chat.stop();
    await run;
    board.stopAll();
    c.chat.dispose();
  });

  test('guard: dispose leaves no question of a task waiting', () async {
    final c = await taskChat(askUser: true);
    final board = boardOf(c);
    final id = board.start('choose', title: 'A task', options: ask).id;
    await until(() => c.chat.value.pendingQuestions.length == 1, 'the question');
    c.chat.dispose();
    await board.wait(id).timeout(const Duration(seconds: 5));
    expect(board.get(id)!.state.wire, anyOf('stopped', 'failed', 'done'));
  });

  test('guard: another agent gets the key of its own provider only', () async {
    final model = await ScriptedModel.start();
    addTearDown(model.close);
    model.use({
      'rules': <Object?>[],
      'fallback': {'text': 'Hello.'},
    });
    final keys = ProviderCredentialStore(MemoryVaultForTests());
    await keys.saveKey(
      ref: 'own',
      providerType: 'openai-compatible',
      baseURL: model.baseURL,
      apiKey: 'sk-own',
    );
    await keys.saveKey(ref: 'other', providerType: 'anthropic', apiKey: 'sk-ant');
    final c = await taskChat();
    for (final (ref, key) in [('own', 'sk-own'), ('other', null)]) {
      model.lastAuthorization = '';
      try {
        final agent = await c.chat.taskHost.create(
          AgentConfig(
            model: ProviderModelSpec(
              providerType: 'openai-compatible',
              model: 'conformance',
              baseURL: model.baseURL,
              credentialRef: ref,
            ),
            credentials: keys,
            planning: false,
            synthesize: false,
          ),
        );
        await agent.run('Hi');
      } catch (_) {
        if (key != null) rethrow;
      }
      expect(model.lastAuthorization, key == null ? isNot(contains('sk-')) : contains(key));
    }
    c.chat.dispose();
  });

  test('guard: after a task an app’s call goes by the mode the chat shows', () async {
    for (final (mode, asks) in [('ask-writes', true), ('autopilot', false)]) {
      final c = await taskChat(
        mode: asks ? ToolApprovalMode.autopilot : ToolApprovalMode.askWrites,
      );
      c.chat.taskHost.signal(c.sessionId);
      c.chat.setApprovalMode(mode);
      final call = c.chat.approveAppToolCall(
        const AppToolCallRequest(
          tool: 'demo__remove_trip',
          toolName: 'remove_trip',
          server: 'demo',
          resourceUri: 'ui://demo/board.html',
          input: <String, Object?>{},
          readOnly: false,
        ),
      )..ignore();
      for (var i = 0; i < 5; i++) {
        await turn();
      }
      expect(c.chat.value.pendingApprovals.length, asks ? 1 : 0, reason: mode);
      if (asks) c.chat.approve(c.chat.value.pendingApprovals.single.id);
      await call.timeout(const Duration(seconds: 5));
      c.chat.dispose();
    }
  });
}
