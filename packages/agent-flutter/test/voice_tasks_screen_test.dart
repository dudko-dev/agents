// The list of background tasks in the views of a conversation (agent-web-react's
// `e2e/voice-tasks.spec.ts`): on the voice screen, over the bar, beside a wide chat, and after the
// conversation while tasks go on.

import 'package:dudko_agent/dudko_agent.dart' show TaskState;
import 'package:dudko_agent_flutter/voice_screen.dart' show pressSettles;
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/voice_rig.dart';

const _phone = Size(390, 844);
const _wide = Size(1280, 800);

Finder _task(String id) => find.byKey(ValueKey('voice-task-$id'));
Finder _stop(String id) => find.byKey(ValueKey('voice-task-stop-$id'));
Finder _in(Finder of, String words) =>
    find.descendant(of: of, matching: find.textContaining(words));

void main() {
  setUpAll(loadVoiceFonts);

  testWidgets('the voice screen lists the tasks with their state, their steps and a Stop', (
    tester,
  ) async {
    final r = VoiceRig(tester, start: voiceOn());
    r.tasks.value = voiceTasksSome();
    await r.pump(size: _phone);
    expect(voiceKey('screen'), findsOneWidget);
    expect(_in(_task('t1'), r.labels.t('voice.taskWorking')), findsOneWidget);
    expect(_in(_task('t1'), r.labels.n('voice.taskSteps', 5, {'done': 2})), findsOneWidget);
    expect(_in(_task('t2'), r.labels.t('voice.taskApproval')), findsOneWidget);
    expect(_stop('t1'), findsOneWidget);
    // What waits for the person first, then what runs; an ended one has no Stop.
    expect(tester.getTopLeft(_task('t2')).dy, lessThan(tester.getTopLeft(_task('t1')).dy));
    await tester.ensureVisible(_task('t4'));
    await r.settle();
    expect(_stop('t4'), findsNothing);
  });

  testWidgets('a Stop is said once; the row says so until the task is over', (tester) async {
    final r = VoiceRig(tester, start: voiceOn());
    r.tasks.value = [voiceTask('t1')];
    await r.pump(size: _phone);
    await r.tap(_stop('t1'));
    expect(r.calls, ['stop:t1']);
    expect(_in(_task('t1'), r.labels.t('voice.taskStopping')), findsOneWidget);
    await r.tap(_stop('t1'));
    expect(r.calls, ['stop:t1']);
    r.tasks.value = [voiceTask('t1', state: TaskState.stopped, finishedAt: 1)];
    await r.settle();
    expect(_in(_task('t1'), r.labels.t('voice.taskStopped')), findsOneWidget);
  });

  testWidgets('a Stop that could not be is not shown as one', (tester) async {
    final r = VoiceRig(tester, start: voiceOn())..canStop = false;
    r.tasks.value = [voiceTask('t1')];
    await r.pump(size: _phone);
    await r.tap(_stop('t1'));
    expect(_in(_task('t1'), r.labels.t('voice.taskWorking')), findsOneWidget);
  });

  testWidgets('the request asked aloud says which task asks, and its row asks nothing twice', (
    tester,
  ) async {
    final r = VoiceRig(tester, start: voiceOn());
    r.tasks.value = [
      voiceTask(
        't2',
        title: 'Send the letter',
        state: TaskState.waitingForApproval,
        approvals: [voiceTaskRequest('a1')],
      ),
    ];
    await r.pump(size: _phone);
    // Not asked aloud yet: the row has the card.
    expect(find.byKey(const ValueKey('voice-ask-a1')), findsOneWidget);
    await r.show(voiceOn(approval: voiceRequest));
    expect(find.byKey(const ValueKey('voice-ask-a1')), findsOneWidget);
    expect(
      find.text(r.labels.t('voice.taskOf', {'title': '\u2068Send the letter\u2069'})),
      findsOneWidget,
    );
    // Over a request the list gives way.
    expect(_task('t2'), findsNothing);
  });

  testWidgets('a task waiting with a request that is not asked aloud is answered in its row', (
    tester,
  ) async {
    final r = VoiceRig(tester, start: voiceOn());
    r.tasks.value = [
      voiceTask('t2', state: TaskState.waitingForApproval, approvals: [voiceTaskRequest('r1')]),
    ];
    await r.pump(size: _phone);
    expect(_in(_task('t2'), 'reports/r1.md'), findsOneWidget);
    // Its card says nothing of what to say: it is not asked aloud.
    expect(_in(_task('t2'), r.labels.t('voice.yes')), findsNothing);
    await tester.pump(pressSettles);
    await r.tap(
      find.descendant(of: _task('t2'), matching: find.byKey(const ValueKey('voice-allow'))),
    );
    expect(r.calls, ['answer:r1:allow']);
  });

  testWidgets('a question of a task brings the chat: the list is a line over the bar', (
    tester,
  ) async {
    final r = VoiceRig(tester, start: voiceOn());
    r.tasks.value = [voiceTask('t1')];
    await r.pump(size: _phone);
    expect(voiceKey('screen'), findsOneWidget);
    r.tasks.value = [voiceTask('t1', state: TaskState.waitingForAnswer)];
    await r.settle();
    expect(voiceKey('screen'), findsNothing);
    expect(voiceKey('dock'), findsOneWidget);
    final line = voiceKey('tasks-line');
    expect(_in(line, r.labels.n('voice.tasksNeedYou', 1)), findsOneWidget);
    expect(_task('t1'), findsNothing);
    expect(tester.getRect(line).bottom, lessThan(tester.getRect(voiceKey('dock')).top));
    await r.tap(line);
    expect(_in(_task('t1'), r.labels.t('voice.taskAnswer')), findsOneWidget);
  });

  testWidgets('tasks go on after the conversation: seen, stoppable, and put away once over', (
    tester,
  ) async {
    final r = VoiceRig(tester, start: voiceOn());
    r.tasks.value = [voiceTask('t1')];
    await r.pump(size: _phone);
    await r.show(voiceOff);
    expect(voiceKey('screen'), findsNothing);
    expect(voiceKey('dock'), findsNothing);
    expect(find.text(r.labels.t('voice.tasksGoOn')), findsOneWidget);
    expect(voiceKey('tasks-close'), findsNothing);
    await r.tap(voiceKey('tasks-line'));
    await r.tap(_stop('t1'));
    expect(r.calls, ['stop:t1']);
    r.tasks.value = [voiceTask('t1', state: TaskState.stopped, finishedAt: 1)];
    await r.settle();
    await r.tap(voiceKey('tasks-close'));
    expect(voiceKey('tasks-line'), findsNothing);
    // A new one is shown again, and the one put away stays away.
    r.tasks.value = [...r.tasks.value, voiceTask('t2')];
    await r.settle();
    await r.tap(voiceKey('tasks-line'));
    expect(_task('t2'), findsOneWidget);
    expect(_task('t1'), findsNothing);
  });

  testWidgets('beside a wide chat the list is a column of its own, without cards', (tester) async {
    final r = VoiceRig(tester, start: voiceOn());
    await r.pump(size: _wide);
    expect(voiceKey('side'), findsNothing);
    r.tasks.value = voiceTasksSome();
    await r.settle();
    final side = voiceKey('side');
    expect(side, findsOneWidget);
    expect(tester.getRect(side).right, _wide.width);
    expect(tester.getRect(side).width, 300);
    expect(_in(side, r.labels.t('voice.tasks')), findsOneWidget);
    expect(
      find.descendant(of: side, matching: find.byKey(const ValueKey('voice-ask-r1'))),
      findsNothing,
    );
    expect(voiceKey('dock'), findsOneWidget);
    expect(voiceKey('tasks-line'), findsNothing);
    r.tasks.value = const [];
    await r.settle();
    expect(side, findsNothing);
  });

  testWidgets('a card with no room in a row is shown in the chat instead', (tester) async {
    final r = VoiceRig(tester, start: voiceOn());
    r.tasks.value = [
      voiceTask(
        't2',
        state: TaskState.waitingForApproval,
        approvals: [
          voiceTaskRequest('r1', {'summary': List.filled(40, 'a very long line of it').join('\n')}),
        ],
      ),
    ];
    await r.pump(size: const Size(390, 640));
    await r.settle();
    expect(voiceKey('screen'), findsNothing);
    expect(voiceKey('tasks-line'), findsOneWidget);
    // A taller window has the room to measure it again.
    await r.pump(size: const Size(390, 2400));
    await r.settle();
    expect(voiceKey('screen'), findsOneWidget);
  });

  testWidgets('a screen reader is told of a change of state, not of a step', (tester) async {
    final handle = tester.ensureSemantics();
    final r = VoiceRig(tester, start: voiceOn());
    r.tasks.value = [voiceTask('t1', title: 'Report')];
    await r.pump(size: _phone);
    String news() =>
        tester.widget<Semantics>(find.byKey(const ValueKey('voice-tasks-news'))).properties.label!;
    expect(news(), '');
    r.tasks.value = [voiceTask('t1', title: 'Report', done: 1, planned: 3)];
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(news(), '');
    r.tasks.value = [voiceTask('t1', title: 'Report', state: TaskState.done, finishedAt: 1)];
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(news(), 'Report: ${r.labels.t('voice.taskDone')}');
    handle.dispose();
  });

  testWidgets('ended ones fold after a few', (tester) async {
    final r = VoiceRig(tester, start: voiceOn());
    r.tasks.value = [
      for (var i = 0; i < 6; i++) voiceTask('t$i', state: TaskState.done, finishedAt: i),
    ];
    await r.pump(size: _wide);
    expect(_task('t2'), findsNothing);
    await r.tap(voiceKey('tasks-more'));
    expect(_task('t2'), findsOneWidget);
    expect(find.text(r.labels.t('fileShowLess')), findsOneWidget);
  });

  testWidgets('an opened list gives way to the bar: its buttons stay whole', (tester) async {
    for (final (size, scale) in [(const Size(844, 390), 1.0), (const Size(568, 320), 1.0)]) {
      final r = VoiceRig(tester, start: voiceOn());
      r.tasks.value = voiceTasksSome();
      await r.pump(size: size, scale: scale, coarse: true);
      // The message box beside the bar (the chat may be in view already).
      await r.tap(named(r.labels.t('voice.text')).first);
      expect(voiceKey('screen'), findsNothing);
      await r.tap(voiceKey('tasks-line'));
      final end = named(r.labels.t('voice.end'));
      // Inside what clips it.
      final clip = find.ancestor(of: end, matching: find.byType(SingleChildScrollView)).first;
      expect(
        tester.getRect(end).bottom,
        lessThanOrEqualTo(tester.getRect(clip).bottom),
        reason: '$size',
      );
      expect(end.hitTestable(), findsOneWidget, reason: '$size');
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    }
  });
}
