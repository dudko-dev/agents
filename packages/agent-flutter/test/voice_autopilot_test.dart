// The guard of autopilot branch by branch, the words around it, the speech detector and the ways:
// agent-web-ui's `tests/voice-autopilot.test.ts` and the pure half of `tests/voice-detector.test.ts`.
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ApprovalView;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/voice_clock.dart' show settled;
import 'helpers/voice_sound.dart';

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
  bool announce = true,
  Map<String, Object?> over = const {},
}) => voiceAutopilotStep(
  _call(over),
  autopilot: autopilot,
  mode: mode,
  undoable: undoable,
  earlier: earlier,
  announce: announce,
).name;

/// Feed [ms] of a level in frames of 20 ms; what was judged of the last.
/// The same noise at every run.
double Function() _noise() {
  var seed = 7;
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647 * 2 - 1;
}

/// A breath on the microphone: noise, the higher the less of it (`cut` Hz, `order` times).
double Function(double) _breath(int cut, int order) {
  final next = _noise();
  final by = 1 - math.exp(-2 * math.pi * cut / 16000);
  final state = List<double>.filled(order, 0);
  final gain = 0.6 * math.sqrt(16000 / cut);
  return (_) {
    var v = next() * 0.2;
    for (var k = 0; k < order; k++) {
      v = state[k] += by * (v - state[k]);
    }
    return gain * v;
  };
}

/// A vowel: a tone and its harmonics.
double Function(double) _vowel(int pitch, {double hiss = 0}) {
  final next = _noise();
  return (t) {
    var v = hiss * next();
    for (var h = 1; h * pitch < 3000; h++) {
      v += 0.2 * math.sin(2 * math.pi * h * pitch * t) / h;
    }
    return v;
  };
}

/// The detector's frames for a second of a signal.
List<VoiceFrame> _heard(double Function(double t) sample) =>
    EnergyVoiceDetector(sampleRate: 16000).push(
      Int16List.fromList([
        for (var i = 0; i < 16000; i++) (sample(i / 16000) * 0x7fff).round().clamp(-0x8000, 0x7fff),
      ]),
    );

/// The share of its frames with the tone of a voice.
double _voiced(double Function(double t) sample) {
  final frames = _heard(sample).sublist(3);
  return frames.where((f) => f.voiced!).length / frames.length;
}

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

  test('guard: by default nothing is announced, and what a person decides is asked', () {
    expect(
      voiceAutopilotStep(
        _call(),
        autopilot: true,
        mode: 'autopilot',
        undoable: false,
        earlier: false,
      ),
      VoiceAutopilotStep.run,
    );
    expect(_step(announce: false), 'run');
    expect(_step(announce: false, undoable: false, mode: 'ask-writes'), 'run');
    expect(_step(announce: false, undoable: false, autopilot: false), 'ask');
    expect(_step(announce: false, undoable: false, earlier: true), 'ask');
    for (final mode in ['ask-all', 'read-only']) {
      expect(_step(announce: false, undoable: false, mode: mode), 'ask');
    }
    for (final over in <Map<String, Object?>>[
      {'rule': 'mail__*'},
      {'readOnly': true},
      {
        'mcpSkills': ['s/n'],
      },
      {'beyondGrant': true},
    ]) {
      expect(_step(announce: false, undoable: false, over: over), 'ask', reason: '$over');
    }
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
      {'beyondGrant': true},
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
        details: 'подробности на экране',
        on: 'вкл',
        off: 'выкл',
        tools: {
          'fs_write': (args) => args['path'] == null ? null : 'записать файл ${args['path']}',
        },
      ),
    );
    String said(Map<String, Object?> over, {bool full = false}) => say(_call(over), full: full);
    expect(
      said({
        'input': {'to': 'bob'},
      }),
      'инструмент send из mail: bob',
    );
    final write = {
      'name': 'fs_write',
      'input': {'path': '/a\u202e.md', 'content': 'x'},
    };
    // Said whole, and that there is more; on a card, only when nothing is left out of it.
    expect(said(write), 'записать файл /a .md, подробности на экране');
    expect(said(write, full: true), 'инструмент fs write: path /a .md, content x');
    expect(
      said({
        'name': 'fs_write',
        'input': {'path': '/a.md'},
      }, full: true),
      'записать файл /a.md',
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
      'инструмент fs write, подробности на экране',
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

  test('guard: a call is said short: what, the one telling argument, that there is more', () {
    String describe(Map<String, Object?> over, {String? title, bool full = false}) =>
        words.describe(_call(over), title: title, full: full);
    expect(
      describe({
        'input': {'body': 'hi', 'subject': 'News', 'to': 'bob@files.example'},
      }),
      'use send of mail: bob@files.example, details on the screen',
    );
    // Recipient, file, address, title: the first there is. A list is said, its names as they are.
    expect(
      describe({
        'input': {
          'to': ['ann', 'bob'],
        },
      }),
      'use send of mail: ann, bob',
    );
    expect(
      describe({
        'name': 'docs__read',
        'input': {'max': 3, 'filePath': '/a.md'},
      }),
      'use read of docs: /a.md, details on the screen',
    );
    expect(
      describe({
        'name': 'docs__add',
        'input': {'subject': 'News', 'url': 'https://a.example'},
      }),
      'use add of docs: https://a.example, details on the screen',
    );
    // Nothing telling: no value is read out, and it is said that there is something.
    for (final input in [
      {'body': 'hi'},
      {
        'to': {'name': 'bob'},
      },
      {'to': ''},
    ]) {
      expect(describe({'input': input}), 'use send of mail, details on the screen');
    }
    expect(describe({'name': 'run_js', 'input': null}), 'use run js');
    expect(describe({'name': 'run_js'}), 'use run js');
    // The tool's own title, cut, in place of its name.
    expect(
      describe({
        'input': {'to': 'bob'},
      }, title: 'Send\u202e an e-mail'),
      'use Send an e-mail of mail: bob',
    );
    expect(describe({}, title: 'T' * 500).length, lessThan(100));
    expect(
      describe({'name': 'fs_write', 'summary': 'notes.md, 3 lines'}),
      'use fs write: notes.md, 3 lines',
    );
    expect(
      describe({
        'name': 'web_fetch',
        'input': {'url': 'https://api.example/v1', 'method': 'POST', 'body': '{}'},
        'siteWrite': {
          'method': 'POST',
          'url': 'https://api.example/v1',
          'host': 'api.example',
          'body': '{}',
          'headers': <String>[],
        },
      }),
      'use web fetch: POST https://api.example/v1, details on the screen',
    );
    // Nothing that hides or reorders the words, and no endless value.
    final long = describe({
      'input': {'to': 'a\n\u202eb ${'x' * 400}'},
    });
    expect(long, matches(r'^use send of mail: a b x+, details on the screen$'));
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
    final connect = {
      'change': {
        'kind': 'action',
        'id': 'connect',
        'label': 'Connect a server',
        'lines': [
          {'label': 'Name', 'value': 'Docs'},
        ],
        'url': 'https://example.com/mcp',
      },
    };
    expect(
      describe(connect),
      'do "Connect a server", at https://example.com/mcp, details on the screen',
    );
    expect(
      describe(connect, full: true),
      'do "Connect a server", Name Docs, at https://example.com/mcp',
    );
    expect(
      describe({
        'skill': {'server': 'docs', 'name': 'docs/pdf'},
      }),
      'read the skill "docs/pdf" of the server docs',
    );
  });

  test('guard: on a card code and text keep their lines; said aloud they are one', () {
    final run = _call({
      'name': 'page_run_js',
      'input': {'tabId': 5, 'code': '// read the title\nfetch(x)'},
    });
    expect(
      words.describe(run, full: true),
      'use page run js:\ntabId 5\ncode\n  // read the title\n  fetch(x)',
    );
    expect(words.describe(run), 'use page run js, details on the screen');
    expect(
      words.describe(
        _call({
          'input': {'subject': '// read the title\nfetch(x)'},
        }),
      ),
      'use send of mail: // read the title fetch(x)',
    );
    // Each way a script ends a line. What hides or reorders text still goes.
    for (final end in ['\r\n', '\r', '\u2028', '\u2029']) {
      expect(
        words.describe(
          _call({
            'input': {'code': '// a${end}b()\u202e\u200b\u0000;'},
          }),
          full: true,
        ),
        'use send of mail:\ncode\n  // a\n  b() ;',
      );
    }
    // A line of a value is set in: it does not read as an argument of the call.
    expect(
      words.describe(
        _call({
          'input': {'text': 'hi\nurl https://a.example', 'url': 'https://b.example'},
        }),
        full: true,
      ),
      'use send of mail:\ntext\n  hi\n  url https://a.example\nurl https://b.example',
    );
    // A tool's own summary of the call, lines and all.
    expect(
      words.describe(
        _call({
          'name': 'page_type',
          'summary': 'Type on the page\nText: “a\nb”',
          'input': {'tabId': 5},
        }),
        full: true,
      ),
      'use page type:\nType on the page\nText: “a\nb”\ntabId 5',
    );
    // Blank lines before and after say nothing.
    expect(
      words.describe(
        _call({
          'input': {'body': '\n \n  one\n\n'},
        }),
        full: true,
      ),
      'use send of mail: body one',
    );
    // A change of the app: its lines, and what follows them on lines of their own.
    final action = _call({
      'change': {
        'kind': 'action',
        'id': 'x',
        'label': 'Remember',
        'lines': [
          {'label': 'Note', 'value': 'one\ntwo'},
        ],
        'note': 'Kept here',
      },
    });
    expect(words.describe(action, full: true), 'do "Remember"\nNote\n  one\n  two\nKept here');
    // A tool's own sentence is one line: not for a card of a value of several.
    final say = describeVoiceCall(
      VoiceCallPhrases(tools: {'run': (args) => 'run ${args['code']}'}),
    );
    final own = _call({
      'name': 'run',
      'input': {'code': '// a\nb()'},
    });
    expect(say(own), 'run // a b()');
    expect(say(own, full: true), 'use run:\ncode\n  // a\n  b()');
  });

  test('guard: in full, for a card: every argument, uncut, under the tool’s own name', () {
    String full(Map<String, Object?> over) =>
        words.describe(_call(over), full: true, title: 'A friendly title');
    expect(
      full({
        'input': {'to': 'bob', 'body': 'x' * 400},
      }),
      'use send of mail: to bob, body ${'x' * 400}',
    );
    expect(
      full({
        'name': 'fs_write',
        'input': {'path': 'notes.md', 'content': 'hi'},
      }),
      'use fs write: path notes.md, content hi',
    );
    expect(
      full({
        'name': 'fs_delete',
        'input': {'path': 'notes.md'},
      }),
      'use fs delete: path notes.md',
    );
    expect(
      full({
        'name': 'fs_write',
        'summary': '3 lines',
        'input': {'path': 'a.md', 'content': 'x'},
      }),
      'use fs write: 3 lines. path a.md, content x',
    );
    // Even here not without an end, and said to be cut.
    expect(
      full({
        'input': {'body': 'x' * 20000},
      }),
      endsWith('and more, on the screen'),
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

  test('guard: only yes: one or several of the allow phrases, and nothing else', () {
    final allow = words.allowPhrases;
    for (final said in ['Yes', 'yes, send it!', 'OK. Go ahead, please', 'Sure, do it']) {
      expect(isMadeOfVoicePhrases(said, allow), isTrue, reason: said);
    }
    for (final said in [
      'yes, but not now',
      'send it to Bob',
      'do not send it',
      'no',
      'yesterday',
      '',
      'please',
    ]) {
      expect(isMadeOfVoicePhrases(said, allow), isFalse, reason: said);
    }
    // Scripts without spaces, and letters written without their accents.
    expect(isMadeOfVoicePhrases('はい、どうぞ', ['はい', 'どうぞ']), isTrue);
    expect(isMadeOfVoicePhrases('si, envia-lo', ['sí', 'envia lo']), isTrue);
  });

  group('the first sound', () {
    test('a piece starts 0.2 s ahead, later while the sound keeps running out', () {
      final lead = VoiceLead();
      var next = 0.0;
      double start(double now) {
        final at = lead.startOf(next, now);
        // Pieces of half a second.
        next = at + 0.5;
        return double.parse(at.toStringAsFixed(3));
      }

      expect([start(10), start(10.1)], [10.2, 10.7], reason: 'the next right after the one before');
      // Ran out at 11.2: given more time, and more again, up to 0.4 s.
      expect([start(11.4), start(12.4), start(13.5)], [11.7, 12.8, 13.9]);
      expect(start(20), 20.2, reason: 'long after: something new begins');
      // So it does after it was silenced.
      next = 0;
      expect(start(21), 21.2);
    });

    test('guard: only the assistant’s own sound uses the guard up, and it ends', () {
      final guard = OpeningGuard();
      expect(guard.covers(5000, false), isFalse);
      expect(guard.left, 2500);
      expect([guard.covers(2400, true), guard.covers(400, true)], [true, true]);
      expect((guard.left, guard.covers(20, true)), (0, false));
      expect(OpeningGuard(0).covers(20, true), isFalse);
    });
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

    test('it hears a voice’s tone, and none in a breath, a hiss or a knock', () {
      for (final pitch in [80, 120, 220, 350]) {
        expect(_voiced(_vowel(pitch)), greaterThan(0.95), reason: '$pitch Hz');
      }
      expect(_voiced(_vowel(130, hiss: 0.07)), greaterThan(0.95), reason: 'in a noisy room');
      final hiss = _noise();
      expect(_voiced((_) => 0.2 * hiss()), lessThan(0.1));
      for (final (cut, order) in [(100, 2), (300, 1), (300, 2), (800, 2), (2000, 1)]) {
        expect(_voiced(_breath(cut, order)), lessThan(0.1), reason: 'breath under $cut Hz');
      }
      final knock = _noise();
      expect(_voiced((t) => (t % 0.23 < 0.004 ? 0.8 : 0.002) * knock()), lessThan(0.1));
    });

    test('a breath is as loud as speech, and only its lack of a voice tells them apart', () async {
      for (final (sample, voice) in [(_breath(300, 1), false), (_vowel(120), true)]) {
        final frames = _heard(sample);
        expect(frames.where((f) => f.speech).length, greaterThan(45), reason: 'counts as speech');
        final queue = SpeechQueue(
          synthesize: (text, {lang, required signal}) async => soundOf(text),
          createPlayer: FakeSound().create,
        );
        addTearDown(queue.dispose);
        queue.enqueue('A long sentence.');
        await settled();
        expect([for (final f in frames) queue.hear(f)].contains(true), voice);
      }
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
