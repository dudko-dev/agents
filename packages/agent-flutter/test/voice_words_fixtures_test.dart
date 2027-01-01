// What a voice conversation says and listens for held to agent-web-ui's TypeScript by what
// `tool/gen_voice_words_fixtures.mjs` recorded (test/generated/voice_words_cases.json). The
// catalogs there are the web's own, of several languages; the package has only the English one.
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ApprovalView;
import 'package:dudko_agent_flutter/src/voice/session/phrases.dart' show optionsSaid;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

typedef Json = Map<String, Object?>;

List<String> strings(Object? of) => (of! as List).cast<String>();

/// Dart has no final sigma. And the TypeScript leaves the blank before what is cut off
/// ("x , details"); the port does not.
Object? folded(Object? of) => switch (of) {
  final String s => s.replaceAll('ς', 'σ').replaceAll(' , ', ', '),
  final List<Object?> l => [for (final x in l) folded(x)],
  _ => of,
};

late Map<String, VoiceChatWords> words;
VoiceChatWords of(Object? tag) => words[tag]!;

List<String> phrases(Object? tag, Object? key) => switch (key) {
  'stopPhrases' => of(tag).stopPhrases,
  'takeBackPhrases' => of(tag).takeBackPhrases,
  'autopilotOffPhrases' => of(tag).autopilotOffPhrases,
  'allowPhrases' => of(tag).allowPhrases,
  'denyPhrases' => of(tag).denyPhrases,
  _ => throw StateError('$key'),
};

String value(VoiceChatWords w, Object? key) => switch (key) {
  'silence' => w.silence,
  'maxDuration' => w.maxDuration,
  'stopped' => w.stopped,
  'autopilotOff' => w.autopilotOff,
  'notReady' => w.notReady,
  'failed' => w.failed,
  'onScreen' => w.onScreen,
  'stillThinking' => w.stillThinking,
  'budgetUsedUp' => w.budgetUsedUp,
  'budgetMore' => w.budgetMore,
  'budgetEnough' => w.budgetEnough,
  _ => throw StateError('$key'),
};

String say(VoiceChatWords w, Object? key, List<Object?> a) => switch (key) {
  'announce' => w.announce(a[0]! as String),
  'mayI' => w.mayI(a[0]! as String, a.elementAtOrNull(1) as String?),
  'question' => w.question(a[0]! as String, strings(a[1])),
  'chooseOption' => w.chooseOption(strings(a[0])),
  'actionOfTask' => w.actionOfTask(a[0]! as String, a[1]! as String),
  'questionOfTask' => w.questionOfTask(a[0]! as String, a[1]! as String),
  'gaveUp' => w.gaveUp(kept: a[0]! as bool),
  'tasksOnScreen' => w.tasksOnScreen(strings(a[0])),
  'onIt' => w.onIt(strings(a[0])),
  'startedOnly' => w.startedOnly(strings(a[0])),
  'tasksGoOn' => w.tasksGoOn(strings(a[0])),
  'tasksOver' => w.tasksOver([
    for (final t in (a[0]! as List).cast<Json>())
      VoiceTaskNews(
        title: t['title']! as String,
        state: VoiceTaskEnd.values.byName(t['state']! as String),
        answer: t['answer']! as String,
        trouble: t['trouble']! as bool,
      ),
  ]),
  'taskMessage' => switch (a[0]! as Json) {
    final t => w.taskMessage(
      title: t['title']! as String,
      end: VoiceTaskEnd.values.byName(t['state']! as String),
      text: t['text']! as String,
      trouble: t['trouble']! as bool,
    ),
  },
  _ => throw StateError('$key'),
};

final functions = <String, Object? Function(List<Object?> a)>{
  'isVoicePhrase': (a) => isVoicePhrase(a[0]! as String, phrases(a[1], a[2])),
  'hasVoicePhrase': (a) => hasVoicePhrase(a[0]! as String, phrases(a[1], a[2])),
  'isMadeOfVoicePhrases': (a) => isMadeOfVoicePhrases(a[0]! as String, phrases(a[1], a[2])),
  'isVoicePhraseOf': (a) => isVoicePhrase(a[0]! as String, strings(a[1])),
  'hasVoicePhraseOf': (a) => hasVoicePhrase(a[0]! as String, strings(a[1])),
  'isMadeOfVoicePhrasesOf': (a) => isMadeOfVoicePhrases(a[0]! as String, strings(a[1])),
  'optionsSaid': (a) => optionsSaid(a[0]! as String, strings(a[1]), strings(a[2])),
  'describe': (a) => of(a[0]).describe(
    ApprovalView({'status': 'pending', ...a[1]! as Json}),
    title: a[2] as String?,
    full: a[3]! as bool,
  ),
  'value': (a) => '${a[1]}'.endsWith('Phrases') ? phrases(a[0], a[1]) : value(of(a[0]), a[1]),
  'say': (a) => say(of(a[0]), a[1], a[2]! as List<Object?>),
  'guard': (a) {
    final guard = OpeningGuard(a[0]! as num);
    return [
      for (final step in (a[1]! as List).cast<List<Object?>>())
        guard.covers(step[0]! as num, step[1]! as bool),
    ];
  },
  'lead': (a) {
    final lead = VoiceLead();
    var now = 0.0, next = 0.0;
    return [
      for (final piece in (a[0]! as List).cast<List<Object?>>())
        () {
          now += (piece[0]! as num).toDouble();
          if (piece[2]! as bool) next = 0;
          final at = lead.startOf(next, now);
          next = at + (piece[1]! as num);
          return num.parse(at.toStringAsFixed(6));
        }(),
    ];
  },
};

void main() {
  final file = jsonDecode(File('test/generated/voice_words_cases.json').readAsStringSync()) as Json;
  final cases = (file['cases']! as List).cast<Json>();
  final catalogs = {
    for (final e in (file['catalogs']! as Json).entries)
      e.key: (e.value! as Json).cast<String, String>(),
  };
  words = {
    '': const VoiceChatWords(),
    for (final e in catalogs.entries) e.key: voiceWordsFromCatalog(e.value),
  };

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

  test('the English of the package is the web’s', () {
    expect(englishVoiceCatalog, catalogs['en']);
  });

  test('a key a catalog lacks is English', () {
    expect(voiceWordsFromCatalog(const {}).stopped, englishVoiceCatalog['stopped']);
  });

  test('guard: a phrase that says yes stops, takes back and switches nothing', () {
    for (final MapEntry(key: tag, value: w) in words.entries) {
      expect(w.allowPhrases, isNotEmpty, reason: tag);
      for (final said in w.allowPhrases) {
        expect(isVoicePhrase(said, w.stopPhrases), isFalse, reason: '$tag: $said');
        expect(isVoicePhrase(said, w.takeBackPhrases), isFalse, reason: '$tag: $said');
        expect(hasVoicePhrase(said, w.autopilotOffPhrases), isFalse, reason: '$tag: $said');
      }
    }
  });

  test('guard: accents that are written count, and are left out only where none is', () {
    for (final (said, tag) in [('annulé', 'fr'), ('arrêté', 'fr'), ('cancelé', 'es')]) {
      expect(isVoicePhrase(said, of(tag).stopPhrases), isFalse, reason: said);
    }
    expect(hasVoicePhrase('das ist schön', ['schon']), isFalse);
    expect(hasVoicePhrase('das ist schon da', ['schön']), isTrue);
    expect(hasVoicePhrase('das ist schon für mich', ['schön']), isFalse);
    expect(isVoicePhrase('ξέχασε το', of('el').takeBackPhrases), isTrue);
    // Another letter is no accent.
    expect(isVoicePhrase('мои', ['мой']), isFalse);
  });

  test('scripts without spaces: a phrase is found inside, and is itself only alone', () {
    expect(isVoicePhrase('やめないで', ['やめて']), isFalse);
    expect(hasVoicePhrase('はい、自動運転をオフにしてください', ['自動運転をオフ']), isTrue);
    expect(isVoicePhrase('가', ['각']), isFalse, reason: 'a mark there is no accent');
    expect(isVoicePhrase('कि', ['क']), isFalse);
    // Where there are spaces, a word stays a whole one.
    expect(hasVoicePhrase('nonstop', ['stop']), isFalse);
  });

  test('the fixtures are up to date (tool/gen_voice_words_fixtures.mjs --check)', () {
    final r = Process.runSync('node', ['tool/gen_voice_words_fixtures.mjs', '--check']);
    expect(r.exitCode, 0, reason: '${r.stdout}${r.stderr}');
  });
}
