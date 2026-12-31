// The list of background tasks as data (agent-web-ui's `tests/voice-tasks-view.test.ts`): the words
// of each state, the order, what is folded, the line that sums up and what is read out.

import 'package:dudko_agent/dudko_agent.dart' show TaskState;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

final l = AgentLabels.forLocale('en');

VoiceChatTask task(
  String id, {
  TaskState state = TaskState.running,
  int? finishedAt,
  bool trouble = false,
  List<ApprovalView> approvals = const [],
  int done = 0,
  int? planned,
  String? title,
}) => VoiceChatTask(
  id: id,
  title: title ?? 'Task $id',
  state: state,
  createdAt: 0,
  finishedAt: finishedAt,
  trouble: trouble,
  approvals: approvals,
  done: done,
  planned: planned,
);

VoiceChatTask over(String id, int at, {TaskState state = TaskState.done, bool trouble = false}) =>
    task(id, state: state, finishedAt: at, trouble: trouble);

String ids(List<VoiceChatTask> tasks) => tasks.map((t) => t.id).join(' ');

ApprovalView approval(String id, [Map<String, Object?> more = const {}]) => ApprovalView({
  'id': id,
  'name': 'fs_write',
  'input': <String, Object?>{},
  'readOnly': false,
  'status': 'pending',
  ...more,
});

void main() {
  test('each state has words of its own, and trouble is never plain "done"', () {
    final cases = [
      (task('a', state: TaskState.queued), 'voice.taskQueued'),
      (task('a'), 'voice.taskWorking'),
      (task('a', state: TaskState.waitingForApproval), 'voice.taskApproval'),
      (task('a', state: TaskState.waitingForAnswer), 'voice.taskAnswer'),
      (task('a', state: TaskState.done), 'voice.taskDone'),
      (task('a', state: TaskState.done, trouble: true), 'voice.taskTrouble'),
      (task('a', state: TaskState.failed, trouble: true), 'voice.taskFailed'),
      (task('a', state: TaskState.stopped), 'voice.taskStopped'),
    ];
    final words = [for (final (of, _) in cases) voiceTaskStateText(voiceTaskPhaseOf(of), l)];
    expect(words, [for (final (_, key) in cases) l.t(key)]);
    expect(words.toSet(), hasLength(cases.length));
  });

  test('a stopped task says so until it is over', () {
    const stopping = {'a'};
    for (final state in [TaskState.queued, TaskState.running, TaskState.waitingForApproval]) {
      expect(voiceTaskPhaseOf(task('a', state: state), stopping), VoiceTaskPhase.stopping);
    }
    expect(voiceTaskPhaseOf(task('b'), stopping), VoiceTaskPhase.working);
    // It may have ended by itself first.
    expect(voiceTaskPhaseOf(task('a', state: TaskState.done), stopping), VoiceTaskPhase.done);
    expect(voiceTaskPhaseOf(task('a', state: TaskState.stopped), stopping), VoiceTaskPhase.stopped);
  });

  test('the order: what waits for the person, running, queued, ended with the newest first', () {
    final (:shown, :folded) = voiceTasksViewOf([
      over('old', 10),
      task('q', state: TaskState.queued),
      task('r1'),
      over('new', 20),
      task('ask', state: TaskState.waitingForAnswer),
      task('r2'),
      task('allow', state: TaskState.waitingForApproval),
    ]);
    expect(ids(shown), 'ask allow r1 r2 q new old');
    expect(folded, isEmpty);
  });

  test('those still going keep the order they were started in, however many there are', () {
    // More than what Dart's sort keeps in order by itself (32).
    final many = [for (var i = 0; i < 50; i++) task('t$i')];
    expect(ids(voiceTasksViewOf(many).shown), ids(many));
  });

  test('ended ones fold after a few; one that failed never does', () {
    final (:shown, :folded) = voiceTasksViewOf([
      over('failed', 1, state: TaskState.failed),
      over('trouble', 2, trouble: true),
      over('stopped-with-trouble', 3, state: TaskState.stopped, trouble: true),
      over('stopped', 4, state: TaskState.stopped),
      over('done', 5),
      for (final n in [6, 7, 8]) over('n$n', n),
      task('live'),
    ]);
    expect(voiceTasksEnded, 3);
    expect(ids(shown), 'live n8 n7 n6 stopped-with-trouble trouble failed');
    expect(ids(folded), 'done stopped');
  });

  test('how far it is, when that is known', () {
    String text(int done, [int? planned]) =>
        voiceTaskProgressText(task('a', done: done, planned: planned), l);
    expect(text(0), '');
    expect(text(2), '2 steps done');
    expect(text(0, 4), '0 of 4 steps');
    expect(text(2, 5), '2 of 5 steps');
    // A plan made shorter on the way.
    expect(text(5, 3), '3 of 3 steps');
  });

  test('the line: what goes on, and what went wrong; the rest once nothing goes on', () {
    final some = [
      task('a'),
      task('b'),
      task('c', state: TaskState.waitingForApproval),
      over('d', 1),
      over('e', 1, state: TaskState.failed),
    ];
    expect(voiceTasksSummary(some.sublist(0, 4), l), '2 working, 1 needs you');
    expect(voiceTasksSummary(some, l), '2 working, 1 needs you, 1 failed');
    expect(
      voiceTasksSummary([over('a', 1), over('b', 1, trouble: true), over('c', 1)], l),
      '1 with problems, 2 done',
    );
    expect(voiceTasksSummary(const [], l), '');
  });

  test('a title is one line', () {
    expect(voiceTaskTitle(task('a', title: ' Sales\n report\t2026 ')), 'Sales report 2026');
  });

  test('a request belongs to the task it names, else to the one that holds it', () {
    final tasks = [
      task('a'),
      task('b', approvals: [approval('r1')]),
    ];
    expect(voiceTaskOfApproval(tasks, id: 'x', taskId: 'a')?.id, 'a');
    expect(voiceTaskOfApproval(tasks, id: 'r1')?.id, 'b');
    expect(voiceTaskOfApproval(tasks, id: 'x'), isNull);
  });

  test('a screen reader is told of a change of state, not of a step', () {
    final before = voiceTaskPhases([task('a'), task('b')]);
    final further = [task('a', done: 3, planned: 4), task('b')];
    expect(voiceTasksNews(before, further, l), '');
    expect(
      voiceTasksNews(before, [over('a', 1, trouble: true), task('b'), task('c')], l),
      'Task a: ${l.t('voice.taskTrouble')}. Task c: ${l.t('voice.taskWorking')}',
    );
    expect(voiceTasksNews(before, further, l, {'b'}), 'Task b: ${l.t('voice.taskStopping')}');
  });

  test('another request of a task that waits already is told too', () {
    List<VoiceChatTask> asks(String id) => [
      task('a', state: TaskState.waitingForApproval, approvals: [approval(id)]),
    ];
    final before = voiceTaskPhases(asks('r1'));
    expect(voiceTasksNews(before, asks('r1'), l), '');
    expect(voiceTasksNews(before, asks('r2'), l), 'Task a: ${l.t('voice.taskApproval')}');
  });

  test('the line counts a task that needs an answer with those that need approval', () {
    final answer = task('a', state: TaskState.waitingForAnswer);
    expect(voiceTasksSummary([answer], l), l.n('voice.tasksNeedYou', 1));
    expect(
      voiceTasksSummary([answer, task('b', state: TaskState.waitingForApproval)], l),
      l.n('voice.tasksNeedYou', 2),
    );
  });

  test('a row takes the first request that nothing else shows', () {
    final two = task(
      'a',
      state: TaskState.waitingForApproval,
      approvals: [approval('r1'), approval('r2')],
    );
    expect(voiceTaskRequestOf(two, null)?.id, 'r1');
    expect(voiceTaskRequestOf(two, 'r1')?.id, 'r2');
  });

  test('the chat is needed for what no row can take', () {
    final plain = task('a', state: TaskState.waitingForApproval, approvals: [approval('r1')]);
    final skill = task(
      'b',
      state: TaskState.waitingForApproval,
      approvals: [
        approval('r2', {
          'skill': {'name': 'invoices'},
        }),
      ],
    );
    expect(voiceTasksNeedChat([plain]), isFalse);
    expect(voiceTasksNeedChat([plain], noRoom: {'r1'}), isTrue);
    // The one asked aloud has its own card.
    expect(voiceTasksNeedChat([skill], asking: 'r2'), isFalse);
    expect(voiceTasksNeedChat([skill]), isTrue);
    expect(voiceTasksNeedChat([task('c', state: TaskState.waitingForAnswer)]), isTrue);
    // A stopped one waits for nobody.
    expect(voiceTasksNeedChat([skill], stopping: {'b'}), isFalse);
  });
}
