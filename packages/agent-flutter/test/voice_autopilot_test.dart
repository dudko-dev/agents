// The guard of autopilot branch by branch, the words around it, the speech detector and the ways:
// agent-web-ui's `tests/voice-autopilot.test.ts` and the pure half of `tests/voice-detector.test.ts`.
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ApprovalView;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

ApprovalView _call([Map<String, Object?> over = const {}]) => ApprovalView({
  'id': 'a',
  'name': 'mail__send',
  'input': <String, Object?>{},
  'readOnly': false,
  'status': 'pending',
  ...over,
});

String _step({
  bool autopilot = true,
  String mode = 'autopilot',
  bool undoable = true,
  bool earlier = false,
  Map<String, Object?> over = const {},
}) => voiceAutopilotStep(
  _call(over),
  autopilot: autopilot,
  mode: mode,
  undoable: undoable,
  earlier: earlier,
).name;

/// Feed [ms] of a level in frames of 20 ms; what was judged of the last.
bool _feed(EnergyVad vad, double db, int ms) {
  var speech = false;
  for (var t = 0; t < ms; t += 20) {
    speech = vad.push(db, 20);
  }
  return speech;
}

void main() {
  test('guard: on autopilot what can be undone runs, what cannot is announced', () {
    expect(_step(), 'run');
    expect(_step(undoable: false), 'announce');
    expect(_step(mode: 'ask-writes'), 'run');
    expect(_step(mode: 'ask-writes', undoable: false), 'announce');
  });

  test('guard: off, from before the conversation, or a stricter chat: asked', () {
    expect(_step(autopilot: false), 'ask');
    expect(_step(earlier: true), 'ask');
    for (final mode in ['ask-all', 'read-only', 'something new']) {
      expect(_step(mode: mode), 'ask', reason: mode);
    }
  });

  test('guard: what a person has to decide is asked, undoable or not', () {
    for (final over in <Map<String, Object?>>[
      {
        'change': {'kind': 'setting', 'id': 's', 'label': 'Model'},
      },
      {
        'change': {'kind': 'action', 'id': 'x', 'label': 'Delete the chat'},
      },
      {
        'app': {'server': 's', 'tool': 't', 'resourceUri': 'ui://x'},
      },
      {
        'skill': {'server': 's', 'name': 's/n'},
      },
      {'rule': 'mail__*'},
      {
        'mcpSkills': ['s/n'],
      },
      {'readOnly': true},
    ]) {
      expect(_step(over: over), 'ask', reason: '$over');
      expect(_step(undoable: false, over: over), 'ask', reason: '$over');
    }
    expect(_step(undoable: false, over: {'mcpSkills': <String>[]}), 'announce');
  });

  test('guard: only the workspace’s file tools count as undoable by default', () {
    expect(voiceUndoableTools, ['fs_write', 'fs_delete']);
  });

  const words = VoiceChatWords();

  test('a host\'s phrases: the same cleaning and cutting, and tools it says whole', () {
    final say = describeVoiceCall(
      VoiceCallPhrases(
        skill: (name, server) => 'навык $name ($server)',
        setting: (label, from, to) => 'настройка $label: $from → $to',
        action: (label) => 'действие $label',
        address: (url) => 'на $url',
        tool: (tool, server) => 'инструмент $tool${server == null ? '' : ' из $server'}',
        more: 'и ещё на экране',
        on: 'вкл',
        off: 'выкл',
        tools: {
          'fs_write': (args) => args['path'] == null ? null : 'записать файл ${args['path']}',
        },
      ),
    );
    String said(Map<String, Object?> over) => say(_call(over));
    expect(
      said({
        'input': {'to': 'bob'},
      }),
      'инструмент send из mail: to bob',
    );
    expect(
      said({
        'name': 'fs_write',
        'input': {'path': '/a\u202e.md', 'content': 'x'},
      }),
      'записать файл /a .md',
    );
    // Cut, and said to be; a tool it has no words for, and one that gives none, are said as any.
    expect(
      said({
        'name': 'fs_write',
        'input': {'path': 'p' * 400},
      }),
      endsWith('p и ещё на экране'),
    );
    expect(
      said({
        'name': 'fs_write',
        'input': {'content': 'x'},
      }),
      'инструмент fs write: content x',
    );
    expect(
      said({
        'change': {
          'kind': 'setting',
          'id': 'x',
          'label': 'Поиск',
          'from': {'value': false},
          'to': {'value': true},
        },
      }),
      'настройка Поиск: выкл → вкл',
    );
  });

  test('what is said of a call', () {
    String describe(Map<String, Object?> over) => words.describe(_call(over));
    expect(
      describe({
        'input': {'to': 'bob', 'body': 'hi'},
      }),
      'use send of mail: to bob, body hi',
    );
    expect(describe({'name': 'run_js', 'input': null}), 'use run js');
    expect(
      describe({'name': 'fs_write', 'summary': 'notes.md, 3 lines'}),
      'use fs write: notes.md, 3 lines',
    );
    // Nothing that hides or reorders the words, and no endless value.
    final long = describe({
      'input': {'body': 'a\n\u202eb ${'x' * 400}'},
    });
    expect(long, matches(r'^use send of mail: body a b x+ and more, on the screen$'));
    expect(long.length, lessThan(180));
    expect(
      describe({
        'change': {
          'kind': 'setting',
          'id': 'autopilot',
          'label': 'Theme',
          'from': {'value': 'light'},
          'to': {'value': 'dark', 'text': 'Dark'},
        },
      }),
      'change the setting "Theme" from light to Dark',
    );
    expect(
      describe({
        'change': {
          'kind': 'setting',
          'id': 'x',
          'label': 'Search',
          'from': {'value': false},
          'to': {'value': true},
          'note': 'It costs more',
        },
      }),
      'change the setting "Search" from off to on. It costs more',
    );
    expect(
      describe({
        'change': {
          'kind': 'action',
          'id': 'connect',
          'label': 'Connect a server',
          'lines': [
            {'label': 'Name', 'value': 'Docs'},
          ],
          'url': 'https://example.com/mcp',
        },
      }),
      'do "Connect a server", Name Docs, at https://example.com/mcp',
    );
    expect(
      describe({
        'skill': {'server': 'docs', 'name': 'docs/pdf'},
      }),
      'read the skill "docs/pdf" of the server docs',
    );
  });

  test('the announcement, the question with its code, the model’s question', () {
    expect(words.mayI('use run js', null), 'May I use run js?');
    expect(words.mayI('use run js', '42'), 'May I use run js? To allow it, say yes and 42.');
    expect(words.question('Which?', ['a', 'b']), 'Which? The options are: a, b.');
    expect(words.question('What name?', []), 'What name?');
  });

  test('a phrase is all of an utterance for stop, a part of it for autopilot off', () {
    final stop = words.stopPhrases;
    expect(isVoicePhrase('Stop!', stop), isTrue);
    expect(isVoicePhrase('  please, stop the task. ', stop), isTrue);
    expect(isVoicePhrase('do not stop', stop), isFalse);
    expect(isVoicePhrase('stop by the shop', stop), isFalse);
    expect(isVoicePhrase('', stop), isFalse);
    expect(isVoicePhrase('…', ['', '.']), isFalse);
    final off = words.autopilotOffPhrases;
    expect(hasVoicePhrase('OK, turn off the autopilot now', off), isTrue);
    expect(hasVoicePhrase('Please ask me first', off), isTrue);
    expect(hasVoicePhrase('the autopilot is offline', off), isFalse);
    expect(hasVoicePhrase('turn autopilot on', off), isFalse);
    expect(hasVoicePhrase('anything', ['']), isFalse);
    // Letters of any language, not only of English.
    expect(isVoicePhrase('Стоп.', ['стоп']), isTrue);
    expect(isVoicePhrase('ΑΚΥΡΩΣ', ['ακυρως']), isTrue);
  });

  group('the detector', () {
    test('speech is what is louder than the room', () {
      final vad = EnergyVad();
      expect(_feed(vad, -50, 1000), isFalse, reason: 'the room’s own noise');
      expect(_feed(vad, -42, 100), isFalse, reason: 'less than 10 dB above it');
      expect(_feed(vad, -30, 100), isTrue);
      expect(_feed(vad, -50, 100), isFalse);
    });

    test('in a silent room a whisper of the device is still not speech', () {
      final vad = EnergyVad();
      _feed(vad, -90, 1000);
      expect(_feed(vad, -60, 100), isFalse, reason: 'below -55 dBFS');
      expect(_feed(vad, -50, 100), isTrue);
    });

    test('once it is speech it stays so a little below what started it', () {
      final vad = EnergyVad();
      _feed(vad, -50, 1000);
      expect(
        [
          for (final db in [-43.0, -38.0, -43.0, -45.0, -43.0]) _feed(vad, db, 20),
        ],
        [false, true, true, false, false],
      );
    });

    test('somebody speaking from the first moment is heard', () {
      expect(EnergyVad().push(-18, 20), isTrue);
    });

    test('a new steady noise becomes the room after a few seconds', () {
      final vad = EnergyVad();
      _feed(vad, -70, 1000);
      expect(_feed(vad, -40, 1000), isTrue, reason: 'at first it stands out');
      expect(_feed(vad, -40, 4000), isFalse);
    });

    test('digital silence before the microphone gives sound says nothing of the room', () {
      final vad = EnergyVad();
      _feed(vad, -200, 1000);
      expect(_feed(vad, -45, 200), isFalse, reason: 'this is the room');
    });

    test('its thresholds are the host’s to set', () {
      final vad = EnergyVad(thresholdDb: 20, minDb: -40);
      _feed(vad, -60, 1000);
      expect(_feed(vad, -41, 40), isFalse);
      expect(_feed(vad, -39, 40), isTrue);
    });

    test('PCM in pieces of any size becomes frames of 20 ms, each with its age and level', () {
      final detector = EnergyVoiceDetector(sampleRate: 16000);
      final loud = Int16List(1000)..fillRange(0, 1000, 0x8000 ~/ 4);
      expect(detector.push(Int16List.sublistView(loud, 0, 300)), isEmpty);
      final found = detector.push(Int16List.sublistView(loud, 300), lagMs: 5);
      expect(found, hasLength(3));
      expect([for (final f in found) f.ms], everyElement(20));
      // 1000 samples: the third frame ended 40 samples ago.
      expect([for (final f in found) f.lagMs], [47.5, 27.5, 7.5]);
      expect(found.first.speech, isTrue);
      expect(found.first.level, closeTo(0.9592, 1e-3));
      expect(levelOfDb(-60), 0);
      expect(levelOfDb(0), 1);
      expect(levelOfRms(math.pow(10, -35 / 20)), closeTo(0.5, 1e-6));
    });
  });

  test('voiceWays: Gemini Live with a Google key, else the chain, with the host’s prices', () {
    const price = {VoiceWay.geminiLive: 0.05, VoiceWay.chain: 0.02};
    List<(VoiceWay, num?)> of(VoiceWays w) => [for (final c in w.ways) (c.way, c.pricePerMinute)];
    final both = voiceWays(
      googleKey: true,
      speechToText: true,
      textToSpeech: true,
      pricePerMinute: price,
    );
    expect(of(both), [(VoiceWay.geminiLive, 0.05), (VoiceWay.chain, 0.02)]);
    expect(both.defaultWay, VoiceWay.geminiLive);
    final chain = voiceWays(speechToText: true, textToSpeech: true);
    expect(of(chain), [(VoiceWay.chain, null)]);
    expect(chain.defaultWay, VoiceWay.chain);
    expect(voiceWays(googleKey: true).defaultWay, VoiceWay.geminiLive);
    for (final none in [
      voiceWays(),
      voiceWays(speechToText: true),
      voiceWays(textToSpeech: true),
    ]) {
      expect(none.ways, isEmpty);
      expect(none.defaultWay, isNull);
    }
  });
}
