// A conversation by voice in the app (lib/voice_chat/, Settings → Voice → Conversation), over a
// scripted microphone: what may open it, what must be agreed before, and what ends it. The sound
// itself is `live_audio_test.dart`'s; the conversation's own rules are the package's.
//
// GUARDs, each mutation-checked: the microphone opens by a tap only; no microphone before the person
// agreed to where the sound goes; a "no" opens nothing; Settings over the chat, the switch, leaving
// the app and a model that would send to someone not allowed end it; no words go to such a one; the
// permission is forgotten with the switch or a withdrawn consent. And a spoken request runs the
// app's own agent, with its consent in front: as the chat's one run where several things at once
// are switched off (the background tasks: `voice_tasks_app_test.dart`).

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:audioplayers/audioplayers.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/voice_ui.dart' show readProviderLabel;
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/engines/live_audio/mic_errors.dart';
import 'package:dudko_agent_app/engines/live_audio/pausable.dart';
import 'package:dudko_agent_app/engines/speech_out_native.dart' show talkAudioContext;
import 'package:dudko_agent_app/privacy/consent.dart';
import 'package:dudko_agent_app/voice_chat/conversation.dart';
import 'package:dudko_agent_app/voice_chat/logic.dart'
    show Hearing, Reading, isBilled, voiceWayChain, voiceWayLive;
import 'package:dudko_agent_app/voice_chat/microphone.dart';
import 'package:dudko_agent_app/voice_chat/session.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_app/update/web_update.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'demo_app_test.dart';

/// The microphone and the loudspeaker, scripted: how often they were opened and let go.
/// One that lets its microphone go and takes it again, as the browser's does.
class PausableFakeAudio extends FakeLiveAudio implements PausableLiveAudio {
  var paused = 0;
  var resumed = 0;
  Object? refuse;

  @override
  void pauseMicrophone() => paused++;
  @override
  Future<void> resumeMicrophone() async {
    resumed++;
    if (refuse case final error?) throw error;
  }
}

class FakeLiveAudio implements GeminiLiveAudio {
  static final made = <FakeLiveAudio>[];
  FakeLiveAudio() {
    made.add(this);
  }
  var opened = 0;
  var closed = 0;
  void Function(Int16List pcm)? _hear;

  /// [ms] of sound reach the microphone, loud or silent.
  Future<void> hear(int ms, {required bool loud}) async {
    for (var at = 0; at < ms; at += 50) {
      _frame(loud);
      await Future<void>.delayed(const Duration(milliseconds: 1));
    }
  }

  /// The same with no wait between, for a test that runs on its own clock.
  void say(int ms, {required bool loud}) {
    for (var at = 0; at < ms; at += 50) {
      _frame(loud);
    }
  }

  /// Samples as they come, whatever they are.
  void push(Int16List pcm) => _hear!(pcm);

  void _frame(bool loud) => _hear!(
    Int16List.fromList([for (var i = 0; i < 800; i++) !loud ? 0 : (i.isEven ? 9000 : -9000)]),
  );

  /// The ones opened and not let go.
  static List<FakeLiveAudio> get listening => [
    for (final a in made)
      if (a.opened > 0 && a.closed == 0) a,
  ];
  static int get openedEver => made.fold(0, (n, a) => n + a.opened);

  @override
  Future<void> open({
    required void Function(Int16List pcm) onAudio,
    required void Function(Object error) onLost,
  }) async {
    _hear = onAudio;
    opened++;
  }

  @override
  void play(Int16List pcm) {}
  @override
  num playedMs() => 0;
  @override
  void silence() {}
  @override
  Future<Int16List> decode(SpeechAudio audio) async => Int16List(0);
  @override
  void close() => closed++;
}

class _RefusedAudio extends FakeLiveAudio {
  @override
  Future<void> open({
    required void Function(Int16List pcm) onAudio,
    required void Function(Object error) onLost,
  }) async => throw StateError('refused');
}

Finder _key(String key) => find.byKey(ValueKey(key));

/// A page of build `a1`, over a server that answers with [server].
class _Page implements WebBuild {
  @override
  String? running = 'a1';
  String? server = 'a1';
  int reloads = 0;

  @override
  Future<String?> latest() async => server;

  @override
  void reload() => reloads++;

  @override
  bool takeTurn(String build) => true;
}

Future<Harness> _pump(
  WidgetTester tester, {
  Size size = const Size(390, 844),
  bool openai = false,
  bool google = true,
  WebBuild? webBuild,
  void Function()? Function(bool Function() losing)? askBeforeLeaving,
  http.Client? modelClient,
}) async {
  FakeLiveAudio.made.clear();
  final h = await harness(tester, googleKey: google);
  if (!google) {
    await h.keys.saveKey(
      ref: 'anthropic',
      providerType: 'anthropic',
      apiKey: 'sk-ant-${'Hv8r' * 10}',
    );
  }
  if (openai) {
    await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: 'sk-${'Hv8r' * 10}');
  }
  await pumpApp(
    tester,
    h,
    size: size,
    liveAudio: FakeLiveAudio.new,
    webBuild: webBuild,
    askBeforeLeaving: askBeforeLeaving,
    modelClient: modelClient,
    speechEngine: FakeSpeechEngine(),
    audioPlayer: SilentPlayer.new,
    capture: FakeCapture.new,
  );
  return h;
}

/// The recognition-and-read-aloud way chosen in Settings → Voice → Conversation (no socket is
/// opened by it before anything is said), and back to the chat.
Future<void> _chooseChain(WidgetTester tester) async {
  await openSettings(tester, 'voice');
  await tap(tester, _key('talk-way-chain'));
  await tap(tester, _key('screen-close'));
}

/// The header's button, the dialog's "Start" and, when asked, the permissions.
Future<void> _start(WidgetTester tester) async {
  await tap(tester, _key('voice-entry'));
  await _tapSettled(tester, _key('voice-begin'));
}

/// What opens under a finger takes no press at first.
Future<void> _tapSettled(WidgetTester tester, Finder finder) async {
  await tester.pump(pressSettles);
  await tap(tester, finder);
}

Future<void> _agree(WidgetTester tester) async {
  if (_key('voice-consent-allow').evaluate().isNotEmpty) {
    await _tapSettled(tester, _key('voice-consent-allow'));
  }
  if (_key('consent-continue').evaluate().isNotEmpty) {
    await _tapSettled(tester, _key('consent-continue'));
  }
}

/// A chat whose state the test sets, folded by the real reducer.
class _Chat extends AgentController {
  _Chat() : super(spread(createInitialAgentState(), {'status': 'running'}));

  @override
  Json snapshotOf(Json s) => {
    ...s,
    'isRunning': true,
    'isReady': false,
    'pendingApprovals': pendingApprovalsOf(s),
    'pendingQuestions': const <Json>[],
    'approvalMode': 'ask-writes',
    'sessionId': 'chat-1',
  };

  void event(Json e) => apply(EventAction(e, at: 1700000000000));

  /// The chat tells its listeners, as it does when its model changed.
  void poke() => changed();

  @override
  void noSuchMethod(Invocation invocation) {}
}

/// A voice that has said everything at once.
class _Said implements SpeechPlayback {
  @override
  Future<void> get done async {}
  @override
  void pause() {}
  @override
  void resume() {}
  @override
  void stop() {}
}

/// A model that answers one thing, and says of any words that they were for the assistant.
class ScriptedVoiceModel extends LanguageModel {
  final prompts = <String>[];

  /// The names of the tools a call offered it.
  final tools = <String>{};

  /// Set: an answer (not the question about the heard words) waits for it.
  Completer<void>? hold;

  @override
  String get provider => 'test';
  @override
  String get modelId => 'scripted';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final system = (options.system ?? '').toLowerCase();
    final asked = [
      for (final m in options.messages)
        if (m.role == 'user') m.text,
    ].join('\n');
    prompts.add(asked);
    for (final tool in options.tools ?? const <ToolSpec>[]) {
      tools.add(tool.name);
    }
    if (!asked.contains('The new words')) await hold?.future;
    yield TextDeltaPart(switch (system) {
      _ when asked.contains('The new words') => 'addressed',
      _ when system.contains('you are the replanner') => '{"decision":"finish","reason":"done"}',
      _ when system.contains('you are the planner') =>
        '{"thought":"Say it.","steps":[{"description":"Answer."}]}',
      _ => 'Paris is the capital of France.',
    });
    yield const FinishPart(
      finishReason: 'stop',
      usage: Usage(inputTokens: 3, outputTokens: 1, totalTokens: 4),
    );
  }
}

const _question = 'What is the capital of France?';

/// The app's own agent, its consent in front, over a scripted model; [allowed]: whom the person
/// allowed of the two it sends to.
Future<({ConsentedAgentController chat, ScriptedVoiceModel model, List<String> asked})> consented(
  List<String> allowed, {
  BackgroundRuns? backgroundRuns,
}) async {
  final store = ConsentStore(
    SembastRecords.main(await databaseFactoryMemory.openDatabase('talk-consent-${_stores++}')),
  );
  await store.load();
  for (final id in allowed) {
    await store.grant(Recipient.provider(id, id));
  }
  final model = ScriptedVoiceModel();
  final asked = <String>[];
  final chat = ConsentedAgentController(
    AgentConfig(model: model),
    backgroundRuns: backgroundRuns,
    gate: ConsentGate(
      store: store,
      recipients: () => [Recipient.provider('google', 'google'), Recipient.provider('two', 'two')],
      ask: (r) async {
        asked.add(r.id);
        return false;
      },
    ),
  );
  for (var i = 0; i < 200 && !chat.value.isReady; i++) {
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
  expect(chat.value.isReady, isTrue);
  return (chat: chat, model: model, asked: asked);
}

var _stores = 0;

Conversation _conversation(
  AgentController chat, {
  required List<String> said,
  bool Function()? allowed,
  String transcript = _question,
  Hearing Function()? hearing,
  List<String> consent = const [],
}) => Conversation(
  chat: chat,
  host: ConversationHost(
    settings: () => (
      on: true,
      way: voiceWayChain,
      name: '',
      silenceMinutes: 3,
      maxMinutes: 30,
      strict: false,
      turnsBargeIn: 'off',
      autopilot: false,
      autopilotSeenVersion: 0,
      consent: consent,
      approvalMode: 'ask-writes',
      tasks: false,
      taskTokens: 0,
    ),
    save: (_) {},
    route: () => (
      googleKey: false,
      chain: (
        stt: hearing?.call() ?? (provider: null, own: false),
        tts: (engine: 'device', provider: null, own: false),
      ),
      canSpeak: true,
    ),
    nameOf: (provider) => provider,
    approvalModeName: () => 'Ask',
    allowed: (_) => allowed?.call() ?? true,
    allow: (_) async => true,
    soundKey: (provider) => provider,
    askSound: (_, _) async => true,
    toolTitle: (_) => null,
    taskAgent: () => throw StateError('no task here'),
    onTaskEvent: (_, _) {},
    transport: (way, agentSpeaks, onProblem, speaker) => chainTransport(
      transcribe: (_, {required lang, required signal}) async => transcript,
      speak: (text, {lang, required onState}) {
        said.add(text);
        return _Said();
      },
      lang: 'en-US',
      agentSpeaks: agentSpeaks,
      audio: FakeLiveAudio.new,
    ),
  ),
);

void main() {
  test('a way is said to be billed only where a side is billed (no amount is said)', () {
    const Hearing device = (provider: null, own: false);
    const Hearing cloud = (provider: 'openai', own: false);
    const Hearing server = (provider: 'local:main', own: true);
    const Reading voices = (engine: 'device', provider: null, own: false);
    const Reading provider = (engine: 'provider', provider: 'google', own: false);
    expect(isBilled(voiceWayLive, (stt: device, tts: voices)), isTrue);
    expect(isBilled(voiceWayChain, (stt: cloud, tts: provider)), isTrue);
    expect(isBilled(voiceWayChain, (stt: cloud, tts: voices)), isTrue);
    expect(isBilled(voiceWayChain, (stt: device, tts: provider)), isTrue);
    expect(isBilled(voiceWayChain, (stt: device, tts: voices)), isFalse);
    expect(isBilled(voiceWayChain, (stt: server, tts: voices)), isFalse);
    expect(isBilled(voiceWayChain, (stt: null, tts: null)), isFalse);
  });

  test('turn by turn: the microphone is let go while the agent works, and taken again', () async {
    FakeLiveAudio.made.clear();
    final microphone = ChainMicrophone(audio: FakeLiveAudio.new, agentSpeaks: () => false);
    final heard = <VoiceFrame>[];
    await microphone.start(heard.add, (error) => fail('$error'));
    final first = FakeLiveAudio.made.single;
    await first.hear(200, loud: false);
    var count = heard.length;
    expect(count, greaterThan(0));
    microphone.pause();
    expect(FakeLiveAudio.listening, isEmpty, reason: 'it is let go, not only unheard');
    await first.hear(200, loud: true);
    expect(heard, hasLength(count), reason: 'what was on its way is dropped');
    await microphone.resume();
    final second = FakeLiveAudio.listening.single;
    expect(second, isNot(same(first)));
    await first.hear(200, loud: true);
    expect(heard, hasLength(count), reason: 'nothing of the one let go');
    await second.hear(200, loud: true);
    expect(heard.length, greaterThan(count));
    microphone.stop();
    expect(FakeLiveAudio.listening, isEmpty);
    await microphone.resume();
    expect(FakeLiveAudio.listening, isEmpty, reason: 'stopped stays stopped');

    // Not had again: the one asked for is let go, the caller is told.
    var opens = 0;
    final refused = ChainMicrophone(
      audio: () => opens++ == 0 ? FakeLiveAudio() : _RefusedAudio(),
      agentSpeaks: () => false,
    );
    await refused.start((_) {}, (error) => fail('$error'));
    refused.pause();
    await expectLater(refused.resume(), throwsStateError);
    expect(FakeLiveAudio.made.last.closed, 1);
    refused.stop();
  });

  test('turn by turn: the microphone gives no lag of its own, so a gap stays a gap', () async {
    FakeLiveAudio.made.clear();
    var now = 1000;
    final audio = PausableFakeAudio();
    final microphone = ChainMicrophone(
      audio: () => audio,
      agentSpeaks: () => false,
      now: () => now,
    );
    final lags = <num?>[];
    await microphone.start((frame) => lags.add(frame.lagMs), (error) => fail('$error'));
    for (var i = 0; i < 4; i++) {
      now += 50;
      audio.say(50, loud: false);
    }
    // Two seconds the microphone delivers nothing of.
    now += 2000;
    audio.say(50, loud: false);
    expect(lags, isNotEmpty);
    // Only how far into its own chunk a frame is: nothing of the two seconds.
    expect(lags, everyElement(lessThan(50)), reason: 'dated as it comes');
    microphone.stop();
  });

  test('turn by turn: a microphone that pauses is kept; one not had again fails', () async {
    FakeLiveAudio.made.clear();
    final audio = PausableFakeAudio();
    final microphone = ChainMicrophone(audio: () => audio, agentSpeaks: () => false);
    final heard = <VoiceFrame>[];
    await microphone.start(heard.add, (error) => fail('$error'));
    await audio.hear(100, loud: false);
    final count = heard.length;
    microphone.pause();
    microphone.pause();
    expect((audio.paused, audio.closed), (1, 0));
    await audio.hear(100, loud: true);
    expect(heard, hasLength(count));
    await microphone.resume();
    expect((audio.resumed, audio.opened), (1, 1));
    await audio.hear(100, loud: true);
    expect(heard.length, greaterThan(count));
    microphone.pause();
    audio.refuse = StateError('refused');
    await expectLater(microphone.resume(), throwsStateError);
    microphone.stop();
    expect(audio.closed, 1);
  });

  test('GUARD: a spoken request runs the app\'s own agent, and its answer is read', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    FakeLiveAudio.made.clear();
    final (:chat, :model, :asked) = await consented(['google', 'two']);
    final said = <String>[];
    final conversation = _conversation(chat, said: said);
    addTearDown(() {
      conversation.dispose();
      chat.dispose();
    });
    conversation.screen.onStart(const VoiceStartChoice(way: voiceWayChain));
    await Future<void>.delayed(const Duration(milliseconds: 50));
    final mic = FakeLiveAudio.listening.single;
    await mic.hear(500, loud: false);
    await mic.hear(700, loud: true);
    await mic.hear(1500, loud: false);
    for (var i = 0; i < 400 && !said.join(' ').contains('Paris'); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    await Future<void>.delayed(const Duration(milliseconds: 100));
    expect(said.join(' '), contains('Paris is the capital of France.'));
    expect(
      [for (final m in chat.value.messages) '${m.role}: ${m.content}'],
      ['user: $_question', 'assistant: Paris is the capital of France.'],
    );
    expect(asked, isEmpty);
  });

  test('GUARD: with tasks switched off, a spoken request is the chat\'s one run', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    FakeLiveAudio.made.clear();
    final (:chat, :model, :asked) = await consented(['google', 'two']);
    final held = model.hold = Completer<void>();
    final conversation = _conversation(chat, said: []);
    addTearDown(() {
      conversation.dispose();
      chat.dispose();
    });
    conversation.screen.onStart(const VoiceStartChoice(way: voiceWayChain));
    await Future<void>.delayed(const Duration(milliseconds: 50));
    final mic = FakeLiveAudio.listening.single;
    await mic.hear(500, loud: false);
    await mic.hear(700, loud: true);
    await mic.hear(1500, loud: false);
    for (var i = 0; i < 400 && !chat.value.isRunning; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    expect(chat.value.isRunning, isTrue);
    expect(model.tools.where((name) => name.startsWith('task_')), isEmpty);
    held.complete();
  });

  test('GUARD: the words go to nobody who is not allowed, a question about them either', () async {
    final (:chat, :model, :asked) = await consented(['google']);
    addTearDown(chat.dispose);
    const question = ClosedQuestion(
      question: 'Were the new words said to the assistant?',
      options: [DecisionOption(id: 'addressed', description: 'yes')],
      context: 'The new words (JSON): "hello"',
    );
    expect(await chat.decide(question), isNull);
    expect(model.prompts, isEmpty);
    expect(asked, isEmpty, reason: 'the run asks, not the question');
    expect(await chat.run('hello'), isNull);
    expect(asked, ['two']);
    expect(model.prompts, isEmpty);
  });

  testWidgets('GUARD: a model that would send to someone not allowed ends the conversation', (
    tester,
  ) async {
    FakeLiveAudio.made.clear();
    final chat = _Chat();
    var allowed = true;
    final conversation = _conversation(chat, said: [], allowed: () => allowed);
    addTearDown(conversation.dispose);
    conversation.screen.onStart(const VoiceStartChoice(way: voiceWayChain));
    await tester.pump(const Duration(milliseconds: 100));
    chat.poke();
    expect(conversation.active, isTrue);
    allowed = false;
    chat.poke();
    await tester.pump(const Duration(seconds: 1));
    expect(conversation.active, isFalse);
    expect(FakeLiveAudio.listening, isEmpty);
  });

  testWidgets('GUARD: a model that moves the sound to someone not allowed it ends it', (
    tester,
  ) async {
    FakeLiveAudio.made.clear();
    final chat = _Chat();
    var hears = 'google';
    final conversation = _conversation(
      chat,
      said: [],
      hearing: () => (provider: hears, own: false),
      consent: const ['google'],
    );
    addTearDown(conversation.dispose);
    conversation.screen.onStart(const VoiceStartChoice(way: voiceWayChain));
    await tester.pump(const Duration(milliseconds: 100));
    chat.poke();
    expect(conversation.active, isTrue);
    // Words may still go to both: only the sound's own permission is missing.
    hears = 'openai';
    chat.poke();
    await tester.pump(const Duration(seconds: 1));
    expect(conversation.active, isFalse);
    expect(FakeLiveAudio.listening, isEmpty);
  });

  test(
    'GUARD: another chat opened while talking ends it, and the run left goes on by itself',
    () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      FakeLiveAudio.made.clear();
      final (:chat, :model, :asked) = await consented([
        'google',
        'two',
      ], backgroundRuns: const BackgroundRuns());
      final held = model.hold = Completer<void>();
      final conversation = _conversation(chat, said: []);
      addTearDown(() {
        conversation.dispose();
        chat.dispose();
      });
      conversation.screen.onStart(const VoiceStartChoice(way: voiceWayChain));
      await Future<void>.delayed(const Duration(milliseconds: 50));
      final mic = FakeLiveAudio.listening.single;
      await mic.hear(500, loud: false);
      await mic.hear(700, loud: true);
      await mic.hear(1500, loud: false);
      for (var i = 0; i < 400 && !chat.value.isRunning; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      expect(chat.value.isRunning, isTrue);
      final left = chat.value.sessionId;
      // One with words of its own: an empty one would look like a chat cleared.
      chat.loadChat(
        'another',
        messages: [
          {'id': 'm', 'role': 'user', 'content': 'stored'},
        ],
      );
      expect(conversation.active, isFalse);
      expect(FakeLiveAudio.listening, isEmpty);
      // The other chat is free, and the one left is still being answered.
      expect(chat.value.isRunning, isFalse);
      expect(chat.value.chats[left], ChatActivity.working);
      held.complete();
    },
  );

  testWidgets('GUARD: a request a voice cannot ask about brings the chat\'s card forward', (
    tester,
  ) async {
    FakeLiveAudio.made.clear();
    final chat = _Chat();
    final conversation = _conversation(chat, said: []);
    addTearDown(conversation.dispose);
    conversation.screen.onStart(const VoiceStartChoice(way: voiceWayChain));
    await tester.pump(const Duration(milliseconds: 100));
    expect(conversation.active, isTrue);
    expect(conversation.screen.options.needsChat, isFalse);

    chat.event({
      'type': 'tool.approval-requested',
      'id': 'p1',
      'name': 'read_skill',
      'input': {'name': 'gardening'},
      'readOnly': false,
      'skill': {'name': 'gardening', 'description': 'How to prune', 'server': 'garden'},
      'step': {'id': 's1', 'description': 'Read it'},
    });
    await tester.pump(const Duration(seconds: 1));
    expect(conversation.state.value.approval, isNull);
    expect(conversation.screen.options.needsChat, isTrue);
    conversation.stop();
    await tester.pump(const Duration(seconds: 1));
    expect(conversation.screen.options.needsChat, isFalse);
    expect(FakeLiveAudio.listening, isEmpty);
  });

  testWidgets('GUARD: on from the start, the microphone opened by nothing but a tap; switched off '
      'there is no way in', (tester) async {
    await _pump(tester);
    expect(_key('voice-entry'), findsOneWidget);
    await openSettings(tester, 'voice');
    expect(FakeLiveAudio.openedEver, 0);
    await tap(tester, _key('talk-on'));
    expect(_key('talk-way-chain'), findsNothing);
    await tap(tester, _key('screen-close'));
    expect(_key('voice-entry'), findsNothing);
    expect(FakeLiveAudio.openedEver, 0);
  });

  testWidgets('no way in where no way of talking can work', (tester) async {
    await _pump(tester, google: false);
    expect(_key('voice-entry'), findsNothing);
    await openSettings(tester, 'voice');
    expect(find.byKey(const ValueKey('talk-none')), findsOneWidget);
  });

  testWidgets('GUARD: the microphone opens only after the person agreed where its sound goes', (
    tester,
  ) async {
    final h = await _pump(tester);
    await _chooseChain(tester);
    // Offered, and still nothing listens.
    expect(_key('voice-entry'), findsOneWidget);
    expect(FakeLiveAudio.openedEver, 0);

    await _start(tester);
    expect(_key('voice-consent'), findsOneWidget);
    expect(FakeLiveAudio.openedEver, 0);
    expect(find.textContaining('Send the sound to Google'), findsOneWidget);
    expect(find.textContaining('{provider}'), findsNothing);
    await tap(tester, _key('voice-consent-cancel'));
    expect(FakeLiveAudio.openedEver, 0);
    expect(await tester.runAsync(h.dump), isNot(contains('voiceChatConsent: [provider:google]')));

    await _start(tester);
    // GUARD: each opens under the finger that pressed Start, and takes no press at first.
    await tap(tester, _key('voice-consent-allow'));
    expect(_key('voice-consent'), findsOneWidget);
    await _tapSettled(tester, _key('voice-consent-allow'));
    // And the permission for what is sent as text.
    expect(FakeLiveAudio.openedEver, 0);
    await tap(tester, _key('consent-continue'));
    expect(_key('consent-dialog'), findsOneWidget);
    expect(FakeLiveAudio.openedEver, 0);
    await _tapSettled(tester, _key('consent-continue'));
    expect(FakeLiveAudio.openedEver, 1);
    expect(await tester.runAsync(h.dump), contains('voiceChatConsent: [provider:google]'));
  });

  testWidgets('GUARD: while a conversation is on, a newer web build waits and the page asks '
      'before it goes', (tester) async {
    final page = _Page();
    bool Function()? losing;
    await _pump(
      tester,
      size: const Size(1280, 800),
      webBuild: page,
      askBeforeLeaving: (ask) {
        losing = ask;
        return () {};
      },
    );
    await _chooseChain(tester);
    expect(losing!(), isFalse);
    // The open start dialog holds the newer build back until the conversation is on.
    await tap(tester, _key('voice-entry'));
    page.server = 'b2';
    for (final state in [
      AppLifecycleState.inactive,
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
    await settle(tester);
    expect(page.reloads, 0);
    await _tapSettled(tester, _key('voice-begin'));
    await _agree(tester);
    await tester.pump(const Duration(seconds: 2));
    await settle(tester);
    expect(FakeLiveAudio.listening, hasLength(1));
    expect(page.reloads, 0);
    expect(losing!(), isTrue);
    // Over, and nothing else to lose: taken.
    await openSettings(tester, 'providers');
    await tap(tester, _key('screen-close'));
    expect(FakeLiveAudio.listening, isEmpty);
    await tester.pump(const Duration(seconds: 2));
    await settle(tester);
    expect(page.reloads, 1);
    expect(losing!(), isFalse);
  });

  testWidgets('GUARD: Settings over the chat end it', (tester) async {
    await _pump(tester);
    await _chooseChain(tester);
    await _start(tester);
    await _agree(tester);
    expect(FakeLiveAudio.openedEver, 1);
    expect(FakeLiveAudio.listening, hasLength(1));
    await openSettings(tester, 'providers');
    expect(FakeLiveAudio.listening, isEmpty);
  });

  testWidgets('GUARD: the app left ends it (the web build keeps it)', (tester) async {
    await _pump(tester);
    await _chooseChain(tester);
    await _start(tester);
    await _agree(tester);
    expect(FakeLiveAudio.listening, hasLength(1));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await settle(tester);
    // Another window in front, a system sheet: not left.
    expect(FakeLiveAudio.listening, hasLength(1));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    await settle(tester);
    expect(FakeLiveAudio.listening, isEmpty);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await settle(tester);
    // Coming back opens nothing by itself.
    expect(FakeLiveAudio.openedEver, 1);
  });

  testWidgets('GUARD: switched off, the permission for sound is forgotten', (tester) async {
    final h = await _pump(tester);
    await _chooseChain(tester);
    await _start(tester);
    await _agree(tester);
    expect(await tester.runAsync(h.dump), contains('voiceChatConsent: [provider:google]'));
    await openSettings(tester, 'voice');
    await tap(tester, _key('talk-on'));
    expect(await tester.runAsync(h.dump), contains('voiceChat: false'));
    expect(await tester.runAsync(h.dump), isNot(contains('voiceChatConsent: [provider:google]')));
    await tap(tester, _key('screen-close'));
    expect(_key('voice-entry'), findsNothing);
  });

  testWidgets('GUARD: a consent withdrawn takes the permission for its sound with it', (
    tester,
  ) async {
    final h = await _pump(tester);
    await _chooseChain(tester);
    await _start(tester);
    await _agree(tester);
    expect(await tester.runAsync(h.dump), contains('voiceChatConsent: [provider:google]'));
    await openSettings(tester, 'app');
    await tap(tester, _key('withdraw-provider:google'));
    expect(await tester.runAsync(h.dump), isNot(contains('voiceChatConsent: [provider:google]')));
  });

  testWidgets('GUARD: the gates of its own refuse a provider the person did not allow', (
    tester,
  ) async {
    await _pump(tester, openai: true);
    await _chooseChain(tester);
    final app = tester.state<DemoAppState>(find.byType(DemoApp));
    // Nothing was asked yet, so nothing was agreed to.
    expect(await tester.runAsync(app.talkKey), isNull);
    final heard = await tester.runAsync(() async {
      try {
        await app.talkHeard(
          RecordedAudio(bytes: Uint8List(32), mediaType: 'audio/wav', durationMs: 1),
        );
        return 'sent';
      } catch (error) {
        return '$error';
      }
    });
    expect(heard, contains('Google'));
    expect(heard, isNot('sent'));

    // A provider's voice: the answer's words go to it only once the person allowed it.
    await openSettings(tester, 'voice');
    await choose(tester, 'tts-provider', readProviderLabel('OpenAI'));
    final voice = app.talkVoice();
    expect(voice, isNotNull);
    final said = await tester.runAsync(() async {
      try {
        await voice!('Hello', signal: AbortController().signal);
        return 'sent';
      } catch (error) {
        return '$error';
      }
    });
    expect(said, contains('OpenAI'));
    expect(said, isNot('sent'));
  });

  testWidgets('a phrase goes to the provider with the chat’s language', (tester) async {
    final sent = <Map<String, Object?>>[];
    final client = MockClient((request) async {
      if (request.url.path.endsWith('/interactions')) {
        sent.add(jsonDecode(request.body) as Map<String, Object?>);
      }
      return http.Response.bytes(
        utf8.encode(
          jsonEncode({
            'steps': [
              {
                'content': [
                  {'text': 'а завтра'},
                ],
              },
            ],
          }),
        ),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });
    await _pump(tester, modelClient: client);
    await _chooseChain(tester);
    await _start(tester);
    await _agree(tester);
    final app = tester.state<DemoAppState>(find.byType(DemoApp));
    final heard = await tester.runAsync(
      () => app.talkHeard(
        RecordedAudio(bytes: Uint8List(32), mediaType: 'audio/wav', durationMs: 1),
        lang: 'ru-RU',
      ),
    );
    expect(heard, 'а завтра');
    expect(sent.single['generation_config'], {
      'transcription_config': {
        'language_codes': ['ru-RU'],
      },
    });
  });

  test('GUARD: what Settings keeps of a conversation is bounded', () {
    final settings = DemoSettings({
      'voiceChat': 'yes',
      'voiceChatWay': 'satellite',
      'voiceChatName': 'x' * 41,
      'voiceChatSilenceMinutes': 0,
      'voiceChatMaxMinutes': 100000,
      'voiceChatConsent': List.generate(17, (i) => 'p$i'),
    });
    // Not a switch's value: the default, on.
    expect(settings.voiceChat, isTrue);
    expect(DemoSettings({'voiceChat': false}).voiceChat, isFalse);
    expect(settings.voiceChatWay, '');
    expect(settings.voiceChatName, '');
    expect(settings.voiceChatSilenceMinutes, 3);
    expect(settings.voiceChatMaxMinutes, 30);
    expect(settings.voiceChatConsent, isEmpty);
    // A made-up value shaped as a Google key, in two pieces: whole in the source, a secret
    // scanner reports it as a leaked one.
    const madeUpKey =
        'AIza'
        'SyA1234567890abcdefghijklmnopqrstuv';
    final secret = DemoSettings({'voiceChatName': madeUpKey});
    expect(secret.voiceChatName, '');
  });

  test('the browser\'s refusal of the microphone is said as what it is', () {
    for (final (thrown, code) in [
      ('NotAllowedError: Permission denied', 'not-allowed'),
      ('SecurityError: blocked', 'not-allowed'),
      ('NotFoundError: Requested device not found', 'audio-capture'),
      ('NotReadableError: Could not start audio source', 'busy'),
      ('TypeError: something else', 'failed'),
    ]) {
      expect(microphoneRefused(thrown).code, code, reason: thrown);
    }
  });

  test('the conversation\'s player: other sound goes on, headphones keep the answer', () async {
    for (final headphones in [true, false]) {
      final context = await talkAudioContext(headphones: () async => headphones);
      expect(context.android.audioFocus, AndroidAudioFocus.none);
      expect(context.android.isSpeakerphoneOn, !headphones);
      expect(context.iOS.category, AVAudioSessionCategory.playAndRecord);
    }
  });
}
