// The pure parts of the voice tasks held to agent-web-ui's TypeScript by what
// `tool/gen_voice_task_fixtures.mjs` recorded (test/generated/voice_task_cases.json).
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart' show ClosedQuestion;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ChatMessageView;
import 'package:dudko_agent_flutter/src/voice/session/addressed.dart';
import 'package:dudko_agent_flutter/src/voice/session/addresses.dart';
import 'package:dudko_agent_flutter/src/voice/session/chat_words.dart';
import 'package:dudko_agent_flutter/src/voice/session/own_words.dart';
import 'package:dudko_agent_flutter/src/voice/session/reply_question.dart';
import 'package:dudko_agent_flutter/src/voice/session/task_words.dart';
import 'package:flutter_test/flutter_test.dart';

typedef Json = Map<String, Object?>;

List<String> strings(Object? of) => (of! as List).cast<String>();

/// Dart has no final sigma: both sides are folded alike.
Object? folded(Object? of) => switch (of) {
  final String s => s.replaceAll('ς', 'σ'),
  final List<Object?> l => [for (final x in l) folded(x)],
  final Map<Object?, Object?> m => {for (final e in m.entries) e.key: folded(e.value)},
  _ => of,
};

Json word(VoiceWord w) => {
  'word': w.word,
  'from': w.from,
  'to': w.to,
  'telling': w.telling,
  // (The port also keeps whether it was written without spaces.)
};

List<Object?> own(bool judged, String? name, List<Object?> steps) {
  final words = OwnWords(
    judged: judged,
    isCalled: name == null ? null : (text) => isCalled(text, name),
  );
  final taken = <TakenWords>[];
  final marks = [0];
  final out = <Object?>[];
  for (final step in steps) {
    final [op as String, ...args] = step! as List<Object?>;
    switch (op) {
      case 'take':
        switch (words.take(args[0], args[1] as String?)) {
          case RefusedWords(:final refused, :final told):
            if (args[2]! as bool) told?.call();
            out.add({'refused': refused.name});
          case final TakenWords got:
            taken.add(got);
            out.add({
              'text': got.text,
              'before': got.before,
              'pointer': got.pointer,
              'part': got.part,
              'others': got.others(),
            });
        }
      case 'given':
        taken.lastOrNull?.given(args[0]! as String);
        out.add([for (final t in taken) t.others()]);
      case 'back':
        if (taken.isNotEmpty) taken.removeLast().back();
        out.add(taken.length);
      case 'answer':
        final got = words.answer(marks[(args[0]! as int) % marks.length]);
        if (args[1]! as bool) got?.given();
        out.add(got?.text);
      case 'mark':
        marks.add(words.mark());
        out.add(marks.last);
      case 'latest':
        out.add(words.latest);
      case 'left':
        out.add(words.left);
      case 'fresh':
        out.add(words.fresh);
      default:
        switch (op) {
          case 'heard':
            words.heard(args[0]! as String);
          case 'forget':
            words.forget();
          case 'overheard':
            words.overheard();
          case 'stopped':
            words.stopped(strings(args[0]));
          case 'used':
            words.used();
          case 'latestGone':
            words.latestGone();
          default:
            throw StateError(op);
        }
        out.add(null);
    }
  }
  return out;
}

Json question(ClosedQuestion q) => {
  'question': q.question,
  'options': [
    for (final o in q.options) {'id': o.id, 'description': o.description},
  ],
  'context': q.context,
};

VoiceTaskNews news(Object? of) {
  final t = of! as Json;
  return VoiceTaskNews(
    title: t['title']! as String,
    state: VoiceTaskEnd.values.byName(t['state']! as String),
    answer: t['answer']! as String,
    trouble: t['trouble']! as bool,
  );
}

final functions = <String, Object? Function(List<Object?> a)>{
  'wordsOf': (a) => [for (final w in wordsOf(a[0]! as String)) word(w)],
  'isSameWord': (a) => isSameWord(a[0]! as String, a[1]! as String),
  'own': (a) => own(a[0]! as bool, a[1] as String?, a[2]! as List<Object?>),
  'addressesOthers': (a) =>
      addressesOthers(a[0], a[1]! as String, a[2]! as String, strings(a[3]).toSet()),
  'tasksOver': (a) => defaultTasksOver([for (final t in a[0]! as List) news(t)]),
  'tasksOnScreen': (a) => defaultTasksOnScreen(strings(a[0])),
  'onIt': (a) => defaultOnIt(strings(a[0])),
  'startedOnly': (a) => defaultStartedOnly(strings(a[0])),
  'tasksGoOn': (a) => defaultTasksGoOn(strings(a[0])),
  'taskMessage': (a) {
    final t = a[0]! as Json;
    return defaultTaskMessage(
      title: t['title']! as String,
      end: VoiceTaskEnd.values.byName(t['state']! as String),
      text: t['text']! as String,
      trouble: t['trouble']! as bool,
    );
  },
  'actionOfTask': (a) => defaultActionOfTask(a[0]! as String, a[1]! as String),
  'questionOfTask': (a) => defaultQuestionOfTask(a[0]! as String, a[1]! as String),
  'stillThinking': (a) => const VoiceChatWords().stillThinking,
  'gaveUp': (a) => defaultGaveUp(kept: a[0]! as bool),
  'cleanAssistantName': (a) => cleanAssistantName(a[0]! as String),
  'isCalled': (a) => isCalled(a[0]! as String, a[1] as String?),
  'addressedQuestion': (a) {
    final h = a[0]! as Json;
    final waits = h['question'] as Json?;
    return question(
      addressedQuestion(
        words: h['words']! as String,
        before: strings(h['before']),
        messages: [
          for (final (i, m) in (h['messages']! as List).cast<Json>().indexed)
            ChatMessageView({'id': '$i', ...m}),
        ],
        working: h['working']! as bool,
        assistantName: h['assistantName'] as String?,
        passed: h['passed'] == null ? const [] : strings(h['passed']),
        waits: waits == null
            ? null
            : (text: waits['text']! as String, options: strings(waits['options'])),
      ),
    );
  },
  'approvalReplyQuestion': (a) {
    final of = a[0]! as Json;
    return question(
      approvalReplyQuestion(question: of['question']! as String, reply: of['reply']! as String),
    );
  },
};

void main() {
  final cases =
      (jsonDecode(File('test/generated/voice_task_cases.json').readAsStringSync()) as List)
          .cast<Json>();

  for (final MapEntry(key: name, value: run) in functions.entries) {
    test('$name answers as the TypeScript', () {
      final of = cases.where((c) => c['fn'] == name);
      expect(of, isNotEmpty);
      for (final c in of) {
        expect(
          folded(run(c['args']! as List<Object?>)),
          folded(c['out']),
          reason: jsonEncode(c['args']),
        );
      }
    });
  }

  test('every case has a function', () {
    expect({for (final c in cases) c['fn']}, functions.keys.toSet());
  });

  test('the fixtures are up to date (tool/gen_voice_task_fixtures.mjs --check)', () {
    final r = Process.runSync('node', ['tool/gen_voice_task_fixtures.mjs', '--check']);
    expect(r.exitCode, 0, reason: '${r.stdout}${r.stderr}');
  });
}
