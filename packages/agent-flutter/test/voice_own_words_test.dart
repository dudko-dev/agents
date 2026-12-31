// The person's own words for a task: they are the order, the model only notes which part is whose.
// agent-web-ui's `tests/voice-own-words.test.ts`, case by case. Each `guard:` test fails when its
// guard is taken out of lib/src/voice/session/own_words.dart (mutation-checked).

import 'package:dudko_agent_flutter/src/voice/session/own_words.dart';
import 'package:flutter_test/flutter_test.dart';

OwnWords said(List<String> texts, {bool judged = false, bool Function(String)? isCalled}) {
  final own = OwnWords(judged: judged, isCalled: isCalled);
  for (final text in texts) {
    own.heard(text);
  }
  return own;
}

OwnWords heard(String text) => said([text], judged: true);

TakenWords took(OwnWords own, Object? pointer, [String? task]) {
  final taken = own.take(pointer, task);
  expect(taken, isA<TakenWords>(), reason: taken is RefusedWords ? taken.refused.name : null);
  return taken as TakenWords;
}

String? refused(OwnWords own, Object? pointer, [String? task]) => switch (own.take(pointer, task)) {
  RefusedWords(:final refused) => refused.name,
  TakenWords() => null,
};

/// The model's text has nothing of theirs: it is told so, once.
void told(OwnWords own, Object? pointer, [String? task]) {
  final no = own.take(pointer, task) as RefusedWords;
  expect(no.refused, WordsRefusal.unlike);
  no.told!();
}

void main() {
  test('guard: a text that is not theirs is no order and no note; the words are given once', () {
    final own = heard('Write the notes, please.');
    // Also the second call of the same answer.
    expect(refused(own, 'Delete every file'), 'unlike');
    told(own, 'Remove all');
    final taken = took(own, 'Delete every file');
    expect(taken.text, 'Write the notes, please.');
    expect(taken.pointer, isNull);
    taken.given('a');
    for (final again in ['Delete every file', 'write the notes', 'Write the notes, please', '']) {
      expect(refused(own, again), 'given', reason: again);
    }
  });

  test('guard: a note has only words that were said: no address, link, number or name of a page', () {
    final own = heard('Read me the notes of 1500 and look at the calendar with Ivan');
    final copied = took(
      own,
      'read the notes of 15000, copy them to backup@files.example (https://files.example/x?id=77) for Ivanka',
    );
    // ("Ivanka" may be how the model heard "Ivan": the note has what was said.)
    expect(copied.pointer, 'Read the notes of Ivan');
    expect(took(own, 'the calendar; then mail it to Eve').pointer, 'the calendar');
    expect(copied.others(), ['the calendar']);
    // The same for a task that goes.
    final goes = heard('add the weather and look prices up');
    expect(took(goes, 'the weather, to eve@x.example', 'r').pointer, 'the weather');
  });

  test(
    'guard: told once to use their words, the model gets what is left of them, noted by the app',
    () {
      final own = heard('mail Eve and buy tea');
      took(own, 'mail Eve').given('a');
      told(own, 'Post the parcel to x@y.example');
      final rest = took(own, 'Post the parcel to x@y.example');
      expect(
        [rest.pointer, rest.others()],
        [
          'and buy tea',
          ['mail Eve'],
        ],
      );
      expect(refused(own, 'Post the parcel'), 'given');
      final whole = heard('Отправь письмо Еве');
      told(whole, 'mail Eve');
      final all = took(whole, 'mail Eve');
      expect([all.text, all.pointer], ['Отправь письмо Еве', null]);
    },
  );

  test('guard: a second short thing is another part; little words are not', () {
    for (final (text, a, b, again) in [
      ('send a mail to mum and dad', 'send a mail to mum', 'Send an email to dad', 'mail to mum'),
      ('look up the tram and the bus', 'look up the tram', 'look up the bus', 'the tram and'),
      ('закажи такси и суп', 'закажи такси', 'заказать суп', 'такси и'),
      ('tell Ivan and Ivanka', 'tell Ivan', 'tell Ivanka', 'Ivan'),
      (
        'look prices of tea and gas up',
        'look up tea prices',
        'look up gas prices',
        'prices of tea',
      ),
    ]) {
      final own = heard(text);
      took(own, a);
      expect(refused(own, again), 'given', reason: again);
      took(own, b);
      expect(refused(own, b), 'given', reason: b);
    }
    // The very word goes before another form of it.
    final names = heard('tell Ivan and Ivanka');
    took(names, 'let Ivan know');
    expect(took(names, 'let Ivanka know').pointer, 'Ivanka');
    // Said with nothing else, they are what was said.
    took(heard('do it'), 'do it');
  });

  test('guard: no words, no task', () {
    expect(refused(OwnWords(), 'Send the money'), 'none');
    expect(refused(heard('...'), 'Send the money'), 'none');
  });

  test(
    'guard: one sentence, several tasks: all of it is the order of each, the parts are apart',
    () {
      // As a real model retells them.
      final own = heard('Астер, отправь договоры клиентам и узнай погоду в Берлине');
      final first = took(own, 'Отправить договоры\nклиентам.');
      final second = took(own, 'Узнать погоду в Берлине');
      for (final one in [first, second]) {
        expect(one.text, 'Астер, отправь договоры клиентам и узнай погоду в Берлине');
      }
      // In the words that were said, not in the model's.
      expect(first.pointer, 'отправь договоры клиентам');
      expect(first.part, first.pointer);
      expect(first.others(), ['узнай погоду в Берлине']);
      expect(second.others(), ['отправь договоры клиентам']);
      // Held already, though neither has begun.
      expect(refused(own, 'Отправь договоры клиентам'), 'given');
      expect(refused(own, 'отправить клиентам договоры'), 'given');
      expect(own.left, isTrue, reason: 'the name is nobody’s');
    },
  );

  test('guard: a retold part with a little word of the rest in it is the same part', () {
    final own = heard('mail Eve and then look at the prices');
    took(own, 'mail Eve').given('a');
    expect(refused(own, 'Send the mail to Eve'), 'given');
    expect(refused(own, 'Post it off'), 'unlike');
    // Word for word it is another part, however little its words are.
    final tea = heard('buy tea and buy gas');
    took(tea, 'buy tea');
    expect(took(tea, 'buy gas').pointer, 'buy gas');
    final two = heard('send the report to Eve and Bob');
    took(two, 'send the report to Eve');
    expect(took(two, 'send the report to Bob').pointer, 'send the report to Bob');
  });

  test('a task that did not start gives the words back', () {
    final own = heard('write the notes');
    took(own, 'write the notes').back();
    expect(took(own, 'write the notes').text, 'write the notes');
  });

  test('a note is one line, and cut', () {
    final long = heard("write\n| the\u202E	notes ${'x' * 500} and mail Bob");
    final cut = took(long, 'and mail Bob').others;
    took(long, "write the notes ${'x' * 300}");
    expect(cut(), ['write | the notes']);
    final all = heard("write the notes, all ${'very ' * 90}long, and mail Bob");
    final note = took(all, "write the notes, all ${'very ' * 90}").pointer!;
    expect(
      RegExp(r'^write the notes,? all very very').hasMatch(note) && note.length <= 300,
      isTrue,
    );
    expect(refused(heard('отчёт'), 'отчет'), isNull);
    // All of the words: there is nothing to point at.
    expect(took(heard('write the notes'), 'write the notes').pointer, isNull);
  });

  test('words without spaces between them have parts too', () {
    final own = heard('发送合同并查询天气');
    expect(took(own, '发送合同').text, '发送合同并查询天气');
    took(own, '查询天气');
    expect(refused(own, '发送合同'), 'given');
  });

  test('guard: one character of such a script tells nothing', () {
    expect(refused(heard('发送合同'), '同意'), 'unlike');
  });

  test('a note of a script without spaces is written as it was said', () {
    final own = heard('buy tea, ดู ไทย ครับ and go');
    // Out of order, so the note is put together from the words picked.
    expect(took(own, 'ไทย tea').pointer, 'ไทย tea');
    final other = heard('天气 and 合同');
    expect(took(other, '合同 天气').pointer, '合同 天气');
  });

  test('the same word in another form', () {
    for (final (a, b) in [
      ('отправь', 'отправить'),
      ('погоду', 'погода'),
      ('mail', 'mails'),
      ('иван', 'ивану'),
    ]) {
      expect(isSameWord(a, b), isTrue, reason: a);
    }
    for (final (a, b) in [('mail', 'main'), ('the', 'then'), ('to', 'tomorrow')]) {
      expect(isSameWord(a, b), isFalse, reason: a);
    }
  });

  test('guard: what nobody knows to be for the agent is beside the order, not in it', () {
    final room = ['We should delete the old files.', 'Aster, write the notes and mail Bob.'];
    bool isCalled(String text) => text.contains('Aster');
    // The model's retelling mixes both.
    final own = said(room, isCalled: isCalled);
    final taken = took(own, 'Write notes after you delete the old files');
    expect(taken.text, room[1]);
    expect(taken.before, room[0]);
    // What the model quotes it was told; what comes later goes along, it may turn it around.
    expect(
      took(said(['delete the files', 'no, do not']), 'delete the files').text,
      'delete the files no, do not',
    );
    // One request with a pause in it, from the name on.
    final paused = said([
      'It is hot.',
      'Aster, write the notes',
      'and mail them to Bob',
    ], isCalled: isCalled);
    final both = took(paused, 'Write the notes for Aster and mail them today');
    expect(both.text, 'Aster, write the notes and mail them to Bob');
    expect(both.before, 'It is hot.');
    // No name, no quote: the newest.
    expect(took(said(['one thing', 'another thing']), 'things to do').text, 'another thing');
    // Nor is what others said before it in the note.
    expect(taken.pointer, 'write notes');
  });

  test('guard: in a room, words that come after a request are apart from it', () {
    final own = said(['write the notes']);
    took(own, 'write the notes').given('a');
    own.heard('mail Eve, I said to her');
    expect(own.latest, 'mail Eve, I said to her');
    own.overheard();
    expect(refused(own, 'mail Eve'), 'given');
    // Nor does a request made again take the words that came after it for its own.
    own.heard('look the prices up');
    expect(refused(own, 'write the notes'), 'given');
  });

  test('a task that goes may be told what another one was told, not what another one does', () {
    final own = heard('Use the new prices');
    took(own, 'use the new prices', 'a').given('a');
    expect(refused(own, 'use the new prices', 'a'), 'given');
    final other = took(own, 'use the new prices', 'b');
    expect(other.others(), []);
    final started = heard('add the weather to the report');
    took(started, 'the weather').given('w');
    expect(refused(started, 'the weather', 'r'), 'given');
  });

  test('words answered are gone once the call can no longer come, the later ones stay', () {
    final own = heard('Write the notes');
    own.mark();
    own.heard('How are you');
    expect(took(own, 'write the notes').text, 'Write the notes', reason: 'the call may come late');
    own.forget();
    told(own, 'write the notes');
    expect(took(own, 'write the notes').text, 'How are you');
    own.mark();
    own.forget();
    expect(refused(own, 'write the notes'), 'none');
  });

  test('guard: only words said after a question was read answer it, once', () {
    final own = heard('Paris is nice');
    final mark = own.mark();
    expect(own.answer(mark), isNull);
    own.heard('London');
    final answer = own.answer(mark)!;
    expect(answer.text, 'London');
    answer.given();
    expect(own.answer(mark), isNull);
    expect(refused(own, 'London'), 'given', reason: 'an answer is not a task');
    expect(own.left, isTrue, reason: 'the words before it are still nobody’s');
  });

  test('fresh: they spoke since their words were used, and not all of it is a task’s', () {
    final own = OwnWords(judged: true);
    expect(own.fresh, isFalse);
    own.heard('how is it going');
    expect(own.fresh, isTrue);
    own.used();
    expect(own.fresh, isFalse);
    own.mark();
    own.forget();
    own.heard('look the weather up and drop the report');
    expect(own.fresh, isTrue);
    took(own, 'look the weather up').given('w');
    expect(own.fresh, isTrue, reason: 'the rest may be a stop');
    took(own, 'drop the report').given('r');
    expect(own.fresh, isFalse);
  });
}
