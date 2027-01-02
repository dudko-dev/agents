// Voice turn by turn in the app (lib/voice_chat/turns.dart, the waveform button of the message
// box), over a scripted microphone: what may open it, what must be agreed before, and what ends
// it. The mode's own rules and its widgets are the package's.
//
// GUARDs, each mutation-checked: the microphone opens by a tap only, inside it where nothing is to
// be asked; no microphone before the person agreed to where the sound goes and to what the chat
// sends to; a "no" switches the mode off, and switched off while asked it never opens; Settings
// over the chat, leaving the app, a conversation started, another agent of the chat, another
// provider for the sound, a recipient not allowed and a withdrawn permission end it. A phrase said is the person's message,
// marked as spoken.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_app/app/i18n.dart';
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/engines/live_audio/headphones.dart';
import 'package:dudko_agent_app/voice_chat/logic.dart';
import 'package:dudko_agent_app/voice_chat/session.dart';
import 'package:dudko_agent_app/voice_chat/turns.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'demo_app_test.dart';
import 'helpers/scripted_gemini.dart';
import 'voice_chat_test.dart';

Finder _key(String key) => find.byKey(ValueKey(key));

const _question = 'What is the capital of France?';

/// A voice that has said everything at once.
class _Said implements SpeechPlayback {
  /// A sentence that goes on until this completes.
  static Completer<void>? hold;

  @override
  Future<void> get done => hold?.future ?? Future.value();
  @override
  void pause() {}
  @override
  void resume() {}
  @override
  void stop() {}
}

/// A voice of the device that says until it is told to have finished.
class _Speech extends FakeSpeechEngine {
  final finished = Completer<void>();

  @override
  Future<void> say(
    String text, {
    String? lang,
    SpeechVoice? voice,
    double rate = 1,
    void Function()? onStart,
  }) async {
    await super.say(text, lang: lang, voice: voice, rate: rate, onStart: onStart);
    await finished.future;
  }
}

/// What the app gives the mode, set by the test.
class _Setup {
  String? hears = 'google';
  var consent = <String>['google'];

  /// Everything the chat sends to was allowed before; else [allowRun] answers the question.
  var runAllowed = true;
  var allowRun = true;
  var sayYes = true;
  Completer<bool>? hold;
  var autopilot = false;
  var strict = false;
  var bargeIn = 'off';
  var canSpeak = true;
  final reading = <bool Function()>[];
  final asks = <String>[];
  final saved = <Map<String, Object?>>[];
  final said = <String>[];
}

TurnMode _mode(AgentController chat, _Setup s) => TurnMode(
  chat: chat,
  host: TurnsHost(
    settings: () => (
      on: false,
      way: voiceWayChain,
      name: '',
      silenceMinutes: 4,
      maxMinutes: 20,
      strict: s.strict,
      autopilot: s.autopilot,
      autopilotSeenVersion: 0,
      consent: s.consent,
      approvalMode: 'ask-writes',
      tasks: false,
      taskTokens: 0,
      turnsBargeIn: s.bargeIn,
    ),
    save: (patch) {
      s.saved.add(patch);
      if (patch['voiceChatConsent'] case final List<Object?> consent) {
        s.consent = consent.cast<String>();
      }
    },
    route: () => (
      googleKey: false,
      chain: (
        stt: s.hears == null ? null : (provider: s.hears, own: false),
        tts: (engine: 'device', provider: null, own: false),
      ),
      canSpeak: s.canSpeak,
    ),
    nameOf: (provider) => provider,
    approvalModeName: () => 'Ask',
    soundKey: (provider) => provider,
    askSound: (_, providers) async {
      s.asks.add('sound ${providers.join(' ')}');
      return s.hold?.future ?? s.sayYes;
    },
    allowed: (_) => s.runAllowed,
    allow: (_) async {
      s.asks.add('run');
      return s.allowRun;
    },
    audio: (reading, onProblem, speaker) => (
      input: turnsInput(
        audio: PausableFakeAudio.new,
        reading: (s.reading..add(reading)).last,
        speaker: speaker,
      ),
      transcribe: (_, {required lang, required signal}) async => _question,
      synthesize: null,
      createPlayer: null,
      speak: (text, {lang, required onState}) {
        s.said.add(text);
        return _Said();
      },
      lang: 'en-US',
    ),
    onSettings: () {},
  ),
);

/// The mode switched on without its dialog (the widgets' tests are the package's).
void _on(TurnMode mode) {
  mode.screen.options = VoiceTurnsScreenOptions(
    create: mode.screen.options.create,
    consentKey: mode.screen.options.consentKey,
    confirm: false,
  );
  mode.screen.toggle();
}

Future<void> _until(bool Function() done) async {
  for (var i = 0; i < 1000 && !done(); i++) {
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
  expect(done(), isTrue);
}

VoiceTurnsStatus _status(TurnMode mode) => mode.screen.state.value.status;

/// A mode over the app's own agent, its consent in front, over a scripted model.
Future<({TurnMode mode, AgentController chat, _Setup setup})> _unit([_Setup? setup]) async {
  TestWidgetsFlutterBinding.ensureInitialized();
  FakeLiveAudio.made.clear();
  final s = setup ?? _Setup();
  final (:chat, model: _, asked: _) = await consented(['google', 'two']);
  final mode = _mode(chat, s);
  addTearDown(() {
    mode.dispose();
    chat.dispose();
  });
  return (mode: mode, chat: chat, setup: s);
}

/// The app with a Google key, on a phone.
Future<({Harness h, DemoAppState app})> _pump(
  WidgetTester tester, {
  http.Client? model,
  FakeSpeechEngine? speech,
}) async {
  FakeLiveAudio.made.clear();
  final h = await harness(tester);
  final app = await pumpApp(
    tester,
    h,
    liveAudio: PausableFakeAudio.new,
    speechEngine: speech ?? FakeSpeechEngine(),
    audioPlayer: SilentPlayer.new,
    capture: FakeCapture.new,
    modelClient: model,
  );
  return (h: h, app: app);
}

/// [ScriptedGemini], which also writes down what it is sent to transcribe: the question.
http.Client _hearingGemini() {
  final gemini = ScriptedGemini();
  return MockClient((r) async {
    if (r.url.path.endsWith('/interactions')) {
      return http.Response(
        jsonEncode({
          'steps': [
            {
              'content': [
                {'type': 'text', 'text': _question},
              ],
            },
          ],
        }),
        200,
        headers: {'content-type': 'application/json'},
      );
    }
    final copy = http.Request(r.method, r.url)
      ..headers.addAll(r.headers)
      ..bodyBytes = r.bodyBytes;
    return http.Response.fromStream(await gemini.client.send(copy));
  });
}

/// What opens under a finger takes no press at first.
Future<void> _tapSettled(WidgetTester tester, Finder finder) async {
  await tester.pump(pressSettles);
  await tap(tester, finder);
}

/// The button, the dialog's "Start" and the permissions asked.
Future<void> _switchOn(WidgetTester tester) async {
  await tap(tester, _key('composer-turns'));
  if (_key('voice-begin').evaluate().isNotEmpty) await _tapSettled(tester, _key('voice-begin'));
  if (_key('voice-consent-allow').evaluate().isNotEmpty) {
    await _tapSettled(tester, _key('voice-consent-allow'));
  }
  if (_key('consent-continue').evaluate().isNotEmpty) {
    await _tapSettled(tester, _key('consent-continue'));
  }
}

void main() {
  test('a phrase is sent as a spoken message, read aloud, and the mode listens again', () async {
    final (:mode, :chat, :setup) = await _unit();
    _on(mode);
    await _until(() => _status(mode) == VoiceTurnsStatus.listening);
    final mic = FakeLiveAudio.listening.single;
    await mic.hear(500, loud: false);
    await mic.hear(700, loud: true);
    await mic.hear(1500, loud: false);
    await _until(() => setup.said.isNotEmpty && _status(mode) == VoiceTurnsStatus.listening);
    final said = chat.value.messages.where((m) => m.isUser).single;
    expect((said.content, said.byVoice), (_question, true));
    expect(setup.said.join(' '), contains('Paris is the capital of France.'));
    expect(setup.asks, isEmpty, reason: 'all of it allowed before');
  });

  test('GUARD: with nothing to ask, the microphone is asked for inside the call', () async {
    final (:mode, chat: _, setup: _) = await _unit();
    _on(mode);
    expect(FakeLiveAudio.openedEver, 1);
    await _until(() => _status(mode) == VoiceTurnsStatus.listening);
  });

  test('it takes the conversation\'s limits and how it approves', () async {
    final (:mode, chat: _, :setup) = await _unit();
    final create = mode.screen.options.create!;
    final plain = create(const VoiceTurnsChoice());
    addTearDown(plain.dispose);
    expect(
      (plain.silenceTimeoutMs, plain.maxDurationMs, plain.approvals),
      (4 * 60000, 20 * 60000, VoiceTurnsApprovals.voice),
    );
    setup.strict = true;
    final strict = create(const VoiceTurnsChoice());
    addTearDown(strict.dispose);
    expect(strict.approvals, VoiceTurnsApprovals.card);
  });

  test('barge-in is off until switched on, and then the mode hears over a reading', () async {
    final (:mode, chat: _, :setup) = await _unit();
    VoiceTurns made() {
      final options = mode.screen.options;
      final turns = options.create!(VoiceTurnsChoice(bargeIn: options.bargeIn));
      addTearDown(turns.dispose);
      return turns;
    }

    expect(mode.screen.options.bargeIn, VoiceTurnsBargeIn.off);
    expect(made().bargeIn, VoiceTurnsBargeIn.off);
    for (final (chosen, mode_) in [
      ('auto', VoiceTurnsBargeIn.auto),
      ('confirmed', VoiceTurnsBargeIn.confirmed),
    ]) {
      setup.bargeIn = chosen;
      mode.refresh();
      expect(mode.screen.options.bargeIn, mode_);
      expect(made().bargeIn, mode_);
    }
  });

  for (final bargeIn in ['off', 'auto', 'confirmed']) {
    test('what silences the microphone over a reading, barge-in $bargeIn: with "Always" only '
        'on a phone, whose app knows of headphones; with `auto` never', () async {
      final speech = Completer<void>();
      final setup = _Setup()..bargeIn = bargeIn;
      final (:mode, chat: _, setup: _) = await _unit(setup);
      mode.screen.options = VoiceTurnsScreenOptions(
        create: mode.screen.options.create,
        bargeIn: mode.screen.options.bargeIn,
        consentKey: mode.screen.options.consentKey,
        confirm: false,
      );
      _Said.hold = speech;
      addTearDown(() {
        _Said.hold = null;
        if (!speech.isCompleted) speech.complete();
      });
      mode.screen.toggle();
      await _until(() => _status(mode) == VoiceTurnsStatus.listening);
      final mic = FakeLiveAudio.listening.single;
      await mic.hear(500, loud: false);
      await mic.hear(700, loud: true);
      await mic.hear(1500, loud: false);
      await _until(() => _status(mode) == VoiceTurnsStatus.reading);
      // What the microphone is told of the reading, by which it silences what it hears (on a
      // phone only without headphones).
      addTearDown(() => debugDefaultTargetPlatformOverride = null);
      for (final platform in [TargetPlatform.android, TargetPlatform.iOS, TargetPlatform.macOS]) {
        debugDefaultTargetPlatformOverride = platform;
        expect(
          setup.reading.last(),
          bargeIn == 'off' || (bargeIn == 'confirmed' && platform != TargetPlatform.macOS),
          reason: platform.name,
        );
      }
      debugDefaultTargetPlatformOverride = null;
    });
  }

  // A phone's loudspeaker: what is read comes back into the microphone with nothing to take it
  // out, so "Always" is off there, and the mode says so; headphones, and it hears the person.
  for (final platform in [TargetPlatform.android, TargetPlatform.iOS]) {
    for (final worn in [false, true]) {
      test(
        '"Always" on ${platform.name} ${worn ? 'in headphones' : 'on its loudspeaker'}',
        () async {
          debugDefaultTargetPlatformOverride = platform;
          addTearDown(() => debugDefaultTargetPlatformOverride = null);
          final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
          addTearDown(() => messenger.setMockMethodCallHandler(headphonesChannel, null));
          messenger.setMockMethodCallHandler(
            headphonesChannel,
            (call) async => call.method == 'headphones' ? worn : null,
          );
          final speech = Completer<void>();
          final setup = _Setup()..bargeIn = 'confirmed';
          final (:mode, chat: _, setup: _) = await _unit(setup);
          mode.screen.options = VoiceTurnsScreenOptions(
            create: mode.screen.options.create,
            bargeIn: mode.screen.options.bargeIn,
            consentKey: mode.screen.options.consentKey,
            confirm: false,
          );
          _Said.hold = speech;
          addTearDown(() {
            _Said.hold = null;
            if (!speech.isCompleted) speech.complete();
          });
          mode.screen.toggle();
          await _until(() => _status(mode) == VoiceTurnsStatus.listening);
          final mic = FakeLiveAudio.listening.single;
          await mic.hear(500, loud: false);
          await mic.hear(700, loud: true);
          await mic.hear(1500, loud: false);
          await _until(() => _status(mode) == VoiceTurnsStatus.reading);
          final snapshot = mode.screen.state.value;
          expect(snapshot.bargeInUnavailable, worn ? null : VoiceTurnsBargeInUnavailable.speaker);
          expect(snapshot.bargeIn, worn ? VoiceTurnsBargeIn.confirmed : null);
          // Let go over the reading, and taken again only where the person is heard.
          final held = mic as PausableFakeAudio;
          expect(held.paused - held.resumed, worn ? 0 : 1, reason: 'let go over the reading');
        },
      );
    }
  }

  test('no recognition: no engine, the button says what is missing; no voice: no button', () async {
    final (:mode, chat: _, :setup) = await _unit();
    expect(mode.screen.options.create, isNotNull);
    setup.hears = null;
    mode.refresh();
    expect(mode.screen.options.create, isNull);
    expect(mode.screen.options.showButton, isTrue);
    setup
      ..hears = 'google'
      ..canSpeak = false;
    mode.refresh();
    expect(mode.screen.options.create, isNull);
    expect(mode.screen.options.showButton, isFalse);
  });

  test('GUARD: the sound is asked about first, then what the chat sends to', () async {
    final setup = _Setup()
      ..consent = []
      ..runAllowed = false;
    final (:mode, chat: _, setup: _) = await _unit(setup);
    final hold = setup.hold = Completer<bool>();
    _on(mode);
    await _until(() => setup.asks.isNotEmpty);
    expect(FakeLiveAudio.openedEver, 0);
    hold.complete(true);
    await _until(() => _status(mode) == VoiceTurnsStatus.listening);
    expect(setup.asks, ['sound google', 'run']);
    expect(setup.consent, ['google']);
    expect(FakeLiveAudio.openedEver, 1);
  });

  test('GUARD: a "no" to the sound switches the mode off, the microphone never opened', () async {
    final setup = _Setup()
      ..consent = []
      ..sayYes = false;
    final (:mode, chat: _, setup: _) = await _unit(setup);
    _on(mode);
    await _until(() => setup.asks.isNotEmpty && !mode.active);
    expect(FakeLiveAudio.openedEver, 0);
    expect(setup.consent, isEmpty);
  });

  test('GUARD: a "no" to what the chat sends to switches it off too', () async {
    final setup = _Setup()
      ..runAllowed = false
      ..allowRun = false;
    final (:mode, chat: _, setup: _) = await _unit(setup);
    _on(mode);
    await _until(() => setup.asks.isNotEmpty && !mode.active);
    expect(FakeLiveAudio.openedEver, 0);
  });

  test('GUARD: switched off while asked, the microphone never opens', () async {
    final setup = _Setup()..consent = [];
    final (:mode, chat: _, setup: _) = await _unit(setup);
    final hold = setup.hold = Completer<bool>();
    _on(mode);
    await _until(() => setup.asks.isNotEmpty);
    mode.stop();
    hold.complete(true);
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(mode.active, isFalse);
    expect(FakeLiveAudio.openedEver, 0);
  });

  test('GUARD: another provider would get the sound: the mode ends', () async {
    final setup = _Setup()..consent = ['google', 'openai'];
    final (:mode, chat: _, setup: _) = await _unit(setup);
    _on(mode);
    await _until(() => _status(mode) == VoiceTurnsStatus.listening);
    mode.refresh();
    expect(mode.active, isTrue);
    setup.hears = 'openai';
    mode.refresh();
    expect(mode.active, isFalse);
    expect(FakeLiveAudio.listening, isEmpty);
  });

  test('nobody to get the sound for a moment does not end it', () async {
    final (:mode, chat: _, :setup) = await _unit();
    _on(mode);
    await _until(() => _status(mode) == VoiceTurnsStatus.listening);
    setup.hears = null;
    mode.refresh();
    expect(mode.active, isTrue);
  });

  test('GUARD: a chat that would send to someone not allowed ends it', () async {
    final (:mode, chat: _, :setup) = await _unit();
    _on(mode);
    await _until(() => _status(mode) == VoiceTurnsStatus.listening);
    // Another model was picked: its provider was never allowed.
    setup.runAllowed = false;
    mode.refresh();
    expect(mode.active, isFalse);
    expect(FakeLiveAudio.listening, isEmpty);
  });

  test('GUARD: a permission for the sound withdrawn ends it', () async {
    final (:mode, chat: _, :setup) = await _unit();
    _on(mode);
    await _until(() => _status(mode) == VoiceTurnsStatus.listening);
    setup.consent = [];
    mode.refresh();
    expect(mode.active, isFalse);
    expect(FakeLiveAudio.listening, isEmpty);
  });

  test('the autopilot warning accepted is marked seen once the mode began', () async {
    final setup = _Setup()
      ..autopilot = true
      ..consent = [];
    final (:mode, chat: _, setup: _) = await _unit(setup);
    expect(mode.screen.options.warnAutopilot, isTrue);
    final hold = setup.hold = Completer<bool>();
    final turns = mode.screen.options.create!(const VoiceTurnsChoice(autopilot: true));
    addTearDown(turns.dispose);
    unawaited(turns.start());
    await _until(() => setup.asks.isNotEmpty);
    expect(setup.saved, isEmpty, reason: 'nothing began yet');
    hold.complete(true);
    await _until(() => turns.value.status == VoiceTurnsStatus.listening);
    expect(setup.saved.last, {'voiceChatAutopilotSeenVersion': autopilotWarningVersion});
    expect(turns.value.autopilot, isTrue);
  });

  testWidgets('GUARD: the button beside "+" opens the microphone only after both permissions', (
    tester,
  ) async {
    final (:h, :app) = await _pump(tester);
    expect(_key('composer-turns'), findsOneWidget);
    expect(FakeLiveAudio.openedEver, 0);
    await tap(tester, _key('composer-turns'));
    expect(find.textContaining('Google'), findsWidgets);
    // A device's words: talking does not stop the reading there.
    expect(find.text(tr('fl.talk.turnsLead')), findsOneWidget);
    await _tapSettled(tester, _key('voice-begin'));
    expect(_key('voice-consent'), findsOneWidget);
    expect(FakeLiveAudio.openedEver, 0);
    await _tapSettled(tester, _key('voice-consent-cancel'));
    expect(app.turns!.active, isFalse);
    expect(FakeLiveAudio.openedEver, 0);

    // Again: the dialog came once for this chat, the permission is asked again.
    await tap(tester, _key('composer-turns'));
    expect(_key('voice-begin'), findsNothing);
    await _tapSettled(tester, _key('voice-consent-allow'));
    // And the permission for what is sent as text.
    expect(FakeLiveAudio.openedEver, 0);
    await _tapSettled(tester, _key('consent-continue'));
    expect(FakeLiveAudio.listening, hasLength(1));
    expect(app.turns!.active, isTrue);
    expect(await tester.runAsync(h.dump), contains('voiceChatConsent: [provider:google]'));

    // Off, and on again: nothing to ask, and the microphone is asked for inside the tap.
    await tap(tester, _key('composer-turns'));
    expect(FakeLiveAudio.listening, isEmpty);
    final finger = await tester.startGesture(tester.getCenter(_key('composer-turns')));
    final up = finger.up();
    // Read before anything waits: the browser gives a microphone to the tap itself.
    final opened = FakeLiveAudio.openedEver;
    await up;
    expect(opened, 2);
    await settle(tester);
  });

  testWidgets('GUARD: Settings over the chat end it', (tester) async {
    final (h: _, :app) = await _pump(tester);
    await _switchOn(tester);
    expect(FakeLiveAudio.listening, hasLength(1));
    await openSettings(tester, 'voice');
    expect(app.turns!.active, isFalse);
    expect(FakeLiveAudio.listening, isEmpty);
  });

  testWidgets('GUARD: the app left ends it', (tester) async {
    final (h: _, :app) = await _pump(tester);
    await _switchOn(tester);
    expect(FakeLiveAudio.listening, hasLength(1));
    for (final state in [AppLifecycleState.inactive, AppLifecycleState.hidden]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
    await settle(tester);
    expect(app.turns!.active, isFalse);
    expect(FakeLiveAudio.listening, isEmpty);
    for (final state in [AppLifecycleState.inactive, AppLifecycleState.resumed]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
    await settle(tester);
    expect(app.turns!.active, isFalse, reason: 'a tap starts it, nothing else');
  });

  testWidgets('GUARD: the app asked to close ends it', (tester) async {
    final (h: _, :app) = await _pump(tester);
    await _switchOn(tester);
    expect(FakeLiveAudio.listening, hasLength(1));
    unawaited(tester.binding.handleRequestAppExit());
    await settle(tester);
    expect(app.turns!.active, isFalse);
    expect(FakeLiveAudio.listening, isEmpty);
  });

  testWidgets('GUARD: a conversation started ends it', (tester) async {
    final (h: _, :app) = await _pump(tester);
    await _switchOn(tester);
    expect(app.turns!.active, isTrue);
    app.talk!.screen.onStart(const VoiceStartChoice(way: voiceWayChain));
    await settle(tester);
    expect(app.turns!.active, isFalse);
    app.talk!.stop();
    await settle(tester);
  });

  testWidgets('GUARD: another agent for the chat has a mode of its own', (tester) async {
    final (h: _, :app) = await _pump(tester);
    final first = app.turns!;
    expect(first.chat, same(app.controller));
    Future<void> remove(String provider) async {
      app.openSettings('providers');
      await settle(tester);
      await tap(tester, _key('remove-key-$provider'));
      await tap(tester, _key('confirm-yes'));
      await settle(tester);
    }

    // The last key gone: the agent is let go, and another is built for the next one.
    await remove('google');
    await openConnect(tester, 'google');
    await connectKey(tester, fakeKey);
    await settle(tester);
    expect(app.turns, isNot(same(first)));
    expect(app.turns!.chat, same(app.controller));
  });

  testWidgets('Settings → Voice says what turn by turn runs on; the limits are both modes\'', (
    tester,
  ) async {
    final (h: _, :app) = await _pump(tester);
    expect(app.turns!.screen.options.warnAutopilot, isTrue);
    await openSettings(tester, 'voice');
    Finder within(String card, String words) =>
        find.descendant(of: _key(card), matching: find.textContaining(words));
    expect(_key('mode-conversation'), findsOneWidget);
    expect(within('mode-turns', 'Google'), findsWidgets);
    // The conversation switched off: what turn by turn keeps to stays.
    await tap(tester, _key('talk-on'));
    for (final kept in ['talk-silence', 'talk-max', 'talk-autopilot', 'talk-strict']) {
      expect(_key(kept), findsOneWidget, reason: kept);
    }
    expect(_key('talk-tasks'), findsNothing);
    // Its "Change" goes up to what recognises and reads.
    final change = find.descendant(of: _key('mode-turns'), matching: find.text(tr('talk.change')));
    await tester.ensureVisible(change);
    await settle(tester);
    final before = tester.getTopLeft(_key('mode-turns')).dy;
    await tap(tester, change);
    expect(tester.getTopLeft(_key('mode-turns')).dy, greaterThan(before));
    // What is changed here reaches the mode.
    await tap(tester, _key('talk-autopilot'));
    // "Interrupt the reading by voice": two choices, the closed microphone by default.
    expect(find.text(tr('talk.bargeInOffHint')), findsOneWidget);
    await tap(tester, _key('talk-bargein'));
    await settle(tester);
    await tap(tester, find.text(tr('talk.bargeInAlways')).last);
    await settle(tester);
    expect(find.text(tr('talk.bargeInAlwaysHint')), findsOneWidget);
    await tap(tester, _key('screen-close'));
    expect(app.turns!.screen.options.warnAutopilot, isFalse);
    expect(app.turns!.screen.options.bargeIn, VoiceTurnsBargeIn.confirmed);
  });

  testWidgets('no speech to text: the button says so, and leads to the setting', (tester) async {
    FakeLiveAudio.made.clear();
    final h = await harness(tester, googleKey: false);
    await h.keys.saveKey(
      ref: 'anthropic',
      providerType: 'anthropic',
      apiKey: 'sk-ant-${'Hv8r' * 10}',
    );
    await pumpApp(tester, h, liveAudio: PausableFakeAudio.new, speechEngine: FakeSpeechEngine());
    await tap(tester, _key('composer-turns'));
    await _tapSettled(tester, _key('turns-set-up'));
    expect(_key('settings-screen'), findsOneWidget);
    expect(
      find.descendant(
        of: _key('mode-turns'),
        matching: find.text(
          AgentLabels.of(tester.element(_key('mode-turns'))).t('turns.needsRecognition'),
        ),
      ),
      findsOneWidget,
    );
    expect(_key('talk-strict'), findsNothing, reason: 'neither mode works');
    expect(FakeLiveAudio.openedEver, 0);
  });

  testWidgets('a phrase said through the app is the person\'s message, and the answer read', (
    tester,
  ) async {
    final speech = _Speech();
    final (h: _, :app) = await _pump(tester, model: _hearingGemini(), speech: speech);
    await _switchOn(tester);
    final mic = FakeLiveAudio.listening.single;
    mic.say(500, loud: false);
    mic.say(700, loud: true);
    mic.say(1500, loud: false);
    Future<void> until(VoiceTurnsStatus status) async {
      for (var i = 0; i < 100 && _status(app.turns!) != status; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
        await tester.pump(const Duration(milliseconds: 200));
      }
      expect(_status(app.turns!), status);
    }

    await until(VoiceTurnsStatus.reading);
    final said = app.controller!.value.messages.where((m) => m.isUser).single;
    expect((said.content, said.byVoice), (_question, true));
    expect(speech.said.join(' '), contains('Paris'));
    // On a device, talking does not stop the reading: the box says what is so.
    expect(tester.widget<Text>(_key('turns-hint')).data, tr('fl.talk.hintSpeaking'));
    speech.finished.complete();
    await until(VoiceTurnsStatus.listening);
    await tap(tester, _key('composer-turns'));
    expect(FakeLiveAudio.listening, isEmpty);
  });
}
