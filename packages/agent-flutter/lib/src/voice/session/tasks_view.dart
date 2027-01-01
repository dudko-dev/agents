// The list of background tasks as a screen draws it: the order, what is folded, the words of each
// state and the line that sums them up. Pure functions over `VoiceChatTask`s: agent-web-ui's
// `voice/tasks-view.ts`, and which request a row takes (agent-web-react's `voice/VoiceTasks.tsx`).

import 'dart:math' as math;

import 'package:dudko_agent/dudko_agent.dart' show TaskState;

import '../../l10n/labels.dart';
import '../../state/types.dart' show ApprovalView;
import 'tasks.dart';

/// The one thing a row says of its task.
enum VoiceTaskPhase {
  approval,
  answer,
  working,
  queued,

  /// The person has tapped Stop, and it is not over yet.
  stopping,
  done,

  /// It ended, and something in it did not work.
  trouble,

  /// It ended, and not all of what was asked was done.
  unfinished,
  failed,
  stopped,
}

/// [stopping]: the ids of the tasks the person has stopped.
VoiceTaskPhase voiceTaskPhaseOf(VoiceChatTask task, [Set<String> stopping = const {}]) {
  if (stopping.contains(task.id) && !task.isOver) return VoiceTaskPhase.stopping;
  return switch (task.state) {
    TaskState.queued => VoiceTaskPhase.queued,
    TaskState.running => VoiceTaskPhase.working,
    TaskState.waitingForApproval => VoiceTaskPhase.approval,
    TaskState.waitingForAnswer => VoiceTaskPhase.answer,
    TaskState.done =>
      task.unfinished
          ? VoiceTaskPhase.unfinished
          : task.trouble
          ? VoiceTaskPhase.trouble
          : VoiceTaskPhase.done,
    TaskState.failed => VoiceTaskPhase.failed,
    TaskState.stopped => VoiceTaskPhase.stopped,
  };
}

/// The state of a task in words.
String voiceTaskStateText(VoiceTaskPhase phase, AgentLabels l) => l.t(switch (phase) {
  VoiceTaskPhase.approval => 'voice.taskApproval',
  VoiceTaskPhase.answer => 'voice.taskAnswer',
  VoiceTaskPhase.working => 'voice.taskWorking',
  VoiceTaskPhase.queued => 'voice.taskQueued',
  VoiceTaskPhase.stopping => 'voice.taskStopping',
  VoiceTaskPhase.done => 'voice.taskDone',
  VoiceTaskPhase.trouble => 'voice.taskTrouble',
  VoiceTaskPhase.unfinished => 'voice.taskUnfinished',
  VoiceTaskPhase.failed => 'voice.taskFailed',
  VoiceTaskPhase.stopped => 'voice.taskStopped',
});

/// How far it is: "2 of 5 steps", "2 steps done" while the plan is not known, else nothing.
String voiceTaskProgressText(VoiceChatTask task, AgentLabels l) {
  final VoiceChatTask(:done, :planned) = task;
  if (planned != null && planned > 0) {
    return l.n('voice.taskSteps', planned, {'done': math.min(done, planned)});
  }
  return done > 0 ? l.n('voice.taskStepsDone', done) : '';
}

final _blanks = RegExp(r'\s+');

/// The title as the views draw it: one line, whatever the person or a model put into it.
String voiceTaskTitle(VoiceChatTask task) => task.title.replaceAll(_blanks, ' ').trim();

/// How many of the ended tasks are shown, the newest ones; one that failed always is.
const voiceTasksEnded = 3;

/// [shown] in the order of the list: what waits for the person, running, queued, ended (newest
/// first). [folded]: ended ones behind "4 more finished", the newest first - never one with a
/// problem.
typedef VoiceTasksView = ({List<VoiceChatTask> shown, List<VoiceChatTask> folded});

VoiceTasksView voiceTasksViewOf(List<VoiceChatTask> tasks) {
  // Not by `stopping`: a tap on Stop does not move the row from under the finger.
  int rank(VoiceChatTask task) => switch (voiceTaskPhaseOf(task)) {
    VoiceTaskPhase.approval || VoiceTaskPhase.answer => 0,
    VoiceTaskPhase.working || VoiceTaskPhase.stopping => 1,
    VoiceTaskPhase.queued => 2,
    _ => 3,
  };
  int ended(VoiceChatTask task) => task.finishedAt ?? task.createdAt;
  // (By the place too: those still going keep the order they were started in.)
  final sorted = tasks.indexed.toList()
    ..sort((a, b) {
      final (at, first) = a;
      final (bt, second) = b;
      var by = rank(first) - rank(second);
      if (by == 0 && first.isOver) by = ended(second) - ended(first);
      return by != 0 ? by : at - bt;
    });
  final shown = <VoiceChatTask>[];
  final folded = <VoiceChatTask>[];
  var over = 0;
  for (final (_, task) in sorted) {
    final keep = !task.isOver || ++over <= voiceTasksEnded || task.trouble || task.unfinished;
    (keep || task.state == TaskState.failed ? shown : folded).add(task);
  }
  return (shown: shown, folded: folded);
}

/// All of them in one line: "2 working, 1 needs you". Ended ones that went well are counted once
/// nothing goes on; one that did not is always in it.
String voiceTasksSummary(List<VoiceChatTask> tasks, AgentLabels l) {
  final count = <VoiceTaskPhase, int>{};
  for (final task in tasks) {
    final phase = voiceTaskPhaseOf(task);
    count[phase] = (count[phase] ?? 0) + 1;
  }
  final quiet = tasks.every((t) => t.isOver);
  final needs = (count[VoiceTaskPhase.approval] ?? 0) + (count[VoiceTaskPhase.answer] ?? 0);
  String? some(int? n, String key) => n == null || n == 0 ? null : l.n(key, n);
  return [
    some(count[VoiceTaskPhase.working], 'voice.tasksWorking'),
    some(needs, 'voice.tasksNeedYou'),
    some(count[VoiceTaskPhase.queued], 'voice.tasksQueued'),
    some(count[VoiceTaskPhase.failed], 'voice.tasksFailed'),
    // (In one line a task that was not all done counts with those that had problems.)
    some(
      (count[VoiceTaskPhase.trouble] ?? 0) + (count[VoiceTaskPhase.unfinished] ?? 0),
      'voice.tasksTrouble',
    ),
    if (quiet) some(count[VoiceTaskPhase.done], 'voice.tasksDone'),
    if (quiet) some(count[VoiceTaskPhase.stopped], 'voice.tasksStopped'),
  ].nonNulls.join(', ');
}

/// The task a request for approval is of: by its [taskId], else by the request's own [id].
VoiceChatTask? voiceTaskOfApproval(
  List<VoiceChatTask> tasks, {
  required String id,
  String? taskId,
}) =>
    tasks.where((task) => task.id == taskId).firstOrNull ??
    tasks.where((task) => task.approvals.any((a) => a.id == id)).firstOrNull;

/// What a screen reader has been told of a task: its state, and which requests it waits with.
String _toldOf(VoiceChatTask task, Set<String> stopping) {
  final phase = voiceTaskPhaseOf(task, stopping);
  return phase == VoiceTaskPhase.approval
      ? [phase.name, for (final a in task.approvals) a.id].join(' ')
      : phase.name;
}

/// The states of the tasks at a moment, by id: what [voiceTasksNews] compares with.
Map<String, String> voiceTaskPhases(List<VoiceChatTask> tasks, [Set<String> stopping = const {}]) =>
    {for (final task in tasks) task.id: _toldOf(task, stopping)};

/// What a screen reader is told: the tasks whose state is another than in [before], or that have
/// another request.
String voiceTasksNews(
  Map<String, String> before,
  List<VoiceChatTask> tasks,
  AgentLabels l, [
  Set<String> stopping = const {},
]) => [
  for (final task in tasks)
    if (before[task.id] != _toldOf(task, stopping))
      '${l.t('voice.speakerLine', {'name': voiceTaskTitle(task)})} '
          '${voiceTaskStateText(voiceTaskPhaseOf(task, stopping), l)}',
].join('. ');

/// The request of a task that nothing else on the screen shows ([asking]: the id of the one that
/// is shown already).
ApprovalView? voiceTaskRequestOf(VoiceChatTask task, String? asking) =>
    task.approvals.where((a) => a.id != asking).firstOrNull;

/// One about a skill, an app, a site or a change of the app has more to say than the card in a
/// row can: the chat's own card shows it.
bool isPlainRequest(ApprovalView a) =>
    a.skill == null && a.app == null && a.change == null && a.site == null;

/// Something waits for the person that no row can take: a question, a request that is not plain,
/// or one whose card has no room ([noRoom], by the request's id). The chat has to be in view.
bool voiceTasksNeedChat(
  List<VoiceChatTask> tasks, {
  String? asking,
  Set<String> stopping = const {},
  Set<String> noRoom = const {},
}) => tasks.any((task) {
  final phase = voiceTaskPhaseOf(task, stopping);
  if (phase == VoiceTaskPhase.answer) return true;
  final request = phase == VoiceTaskPhase.approval ? voiceTaskRequestOf(task, asking) : null;
  return request != null && (!isPlainRequest(request) || noRoom.contains(request.id));
});
