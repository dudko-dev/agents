// The background tasks of a chat's conversations by voice (apps/app's state/voice-tasks.ts). They
// belong to the chat they were started from, not to the conversation: they go on when it ends and
// when another begins, so their board is kept here, for as long as the chat's agent. Stopping them
// is the app's: whatever ends the chats' answers ends them too.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';

/// At most this many at once; with a model on this device, which answers one at a time, one.
const maxVoiceTasks = 3;

/// The budget all its tasks share; 0 tokens: none.
TaskBoardLimits? _limitsOf(int tokens) =>
    tokens > 0 ? TaskBoardLimits(maxTotalTokens: tokens) : null;

bool _goes(TaskInfo task) =>
    task.state != TaskState.done &&
    task.state != TaskState.failed &&
    task.state != TaskState.stopped;

class VoiceTaskBoard {
  VoiceTaskBoard({required this.chat, required this.agent});

  final AgentController chat;

  /// The agent of a task, asked at each start: a key, a provider or a model changed meanwhile is
  /// the next task's, and nothing is sent that the person has not allowed.
  final Future<TaskAgent> Function() agent;

  /// Whether a task goes or waits: told after the change that made it so.
  final ValueNotifier<bool> going = ValueNotifier(false);

  TaskBoard? _board;
  var _atOnce = 0;
  void Function()? _unsubscribe;
  var _closed = false;

  bool get isGoing => _board?.list().any(_goes) ?? false;

  /// The board for a conversation that begins, its budget [tokens] (0: none); null while the
  /// chat's agent is not there. Made anew only for another kind of model, once no task goes.
  TaskBoard? of(int tokens) {
    final current = chat.taskHost?.current;
    if (current == null || _closed) return null;
    final atOnce = selectToolMode(current.agent.executorModel) == 'prompted' ? 1 : maxVoiceTasks;
    if (_board case final kept? when atOnce == _atOnce || isGoing) {
      return kept..setLimits(_limitsOf(tokens));
    }
    _unsubscribe?.call();
    final board = createTaskBoard(agent: agent, maxConcurrent: atOnce, limits: _limitsOf(tokens));
    // After the change: what hears of it may end the conversation that listens to the board.
    _unsubscribe = board.subscribe((_) => scheduleMicrotask(_follow));
    _atOnce = atOnce;
    return _board = board;
  }

  void _follow() {
    if (!_closed) going.value = isGoing;
  }

  /// The budget was changed in Settings: the tasks that go have the new one from now on.
  void limit(int tokens) => _board?.setLimits(_limitsOf(tokens));

  void stopAll() => _board?.stopAll();

  /// Every task over: once stopped, a run still has to wind down.
  Future<void> ended() async {
    final board = _board;
    if (board == null) return;
    await Future.wait([
      for (final task in board.list())
        if (_goes(task)) board.wait(task.id),
    ]);
  }

  /// The chat's agent goes, or the app: every task is stopped.
  void close() {
    if (_closed) return;
    _closed = true;
    _unsubscribe?.call();
    stopAll();
  }

  void dispose() {
    close();
    going.dispose();
  }
}
