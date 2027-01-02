// Several things at once by voice, in the app (lib/voice_chat/tasks.dart): each spoken request is a
// background task of the chat's agent, listed with a Stop, which goes on when the conversation
// ends. The tasks themselves and their rules are the package's; here is what the app adds, and
// that its wiring keeps the rules.
//
// GUARDs, each mutation-checked: a task sends nothing the person has not allowed; a change with an
// address the person never said is asked, and so is another chat's; a Stop reaches a task; what a
// task opens is its own run's, and its chat is the one it was asked in; whatever ends the chats'
// answers ends the tasks.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/distribution.dart';
import 'package:dudko_agent_app/app/mac_menu.dart';
import 'package:dudko_agent_app/app/runs.dart';
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/privacy/consent.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_app/voice_chat/conversation.dart';
import 'package:dudko_agent_app/voice_chat/logic.dart' show voiceWayChain;
import 'package:dudko_agent_app/voice_chat/session.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'demo_app_test.dart';
import 'voice_chat_test.dart' show FakeLiveAudio;

/// Answers each call by what it is: the question whether words were for the assistant, the model
/// that talks and starts tasks, and the stages of a task's run. A task does what its words say,
/// one thing after another: "mail X" calls `mail__send` with X ("it": the first address it was
/// given somewhere), "look X" the read-only `look`, which waits while X is held.
class _Model extends LanguageModel {
  /// What the model that talks does with the next words: a task's title and words, or an answer.
  /// `separate`: other work than the tasks that are not over with.
  final next = <({String? title, String words, bool separate})>[];

  /// Every call made, as the person's side of its prompt.
  final prompts = <String>[];

  @override
  String get provider => 'test';
  @override
  String get modelId => 'routed';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final system = options.system ?? '';
    final user = [
      for (final m in options.messages)
        if (m.role == 'user') m.text,
    ].join('\n');
    final results = [
      for (final m in options.messages)
        for (final part in m.content)
          if (part is ToolResultPart) part,
    ];
    prompts.add(user);
    final (String? text, Map<String, Object?>? call) = () {
      if (system.startsWith('You answer one closed question')) return ('addressed', null);
      // News of a task that is over, put into the assistant's words.
      if (system.contains('about work of yours that is over')) return ('Done.', null);
      if (system.contains('You talk with the person')) {
        if (results.isNotEmpty) return ('On it.', null);
        final asked = next.removeAt(0);
        if (asked.title == null) return (asked.words, null);
        return (
          null,
          {
            'name': 'task_start',
            'args': {
              'title': asked.title,
              'instructions': asked.words,
              if (asked.separate) 'separate': true,
            },
          },
        );
      }
      final goal =
          RegExp(r'as the voice assistant noted it[^\n]*\n\| ([^\n]*)').firstMatch(user)?[1] ??
          RegExp(r'GOAL:\s*([^\n]*)', caseSensitive: false).firstMatch(user)?[1] ??
          user;
      if (system.contains('PLANNER') && !system.contains('REPLANNER')) {
        return (
          jsonEncode({
            'thought': 'Do it.',
            'steps': [
              {'description': goal},
            ],
          }),
          null,
        );
      }
      if (system.contains('REPLANNER')) {
        return (jsonEncode({'decision': 'finish', 'reason': 'done'}), null);
      }
      final wanted = RegExp(r'\b(mail|look)\s+([\w.@]*\w)').allMatches(goal).toList();
      if (!system.contains('EXECUTOR') || results.length >= wanted.length) return ('Done.', null);
      final match = wanted[results.length];
      final address = RegExp(r'[\w.]+@[\w.]*\w').firstMatch(user)?.group(0);
      return (
        null,
        {
          'name': match[1] == 'mail' ? 'mail__send' : 'look',
          'args': {'text': match[2] == 'it' ? address ?? 'it' : match[2]},
        },
      );
    }();
    if (call != null) {
      yield ToolCallStreamPart(
        toolCallId: 'call-${prompts.length}',
        toolName: call['name']! as String,
        inputText: jsonEncode(call['args']),
      );
    }
    if (text != null) yield TextDeltaPart(text);
    yield FinishPart(
      finishReason: call == null ? 'stop' : 'tool-calls',
      usage: const Usage(inputTokens: 3, outputTokens: 1, totalTokens: 4),
    );
  }
}

/// A conversation over the app's own agent with the consent in front, as `demo_app.dart` makes it.
class _Talk {
  _Talk(this.chat, this.model, this.runs);
  final ConsentedAgentController chat;
  final _Model model;
  final AppRuns runs;
  late final Conversation conversation;
  final asked = <String>[];
  final heard = <String>[];
  final said = <String>[];

  /// What a tool of a task saw of the run it ran in.
  final ran = <({String tool, String text, AppRun? run})>[];
  final over = <AppRun>[];
  final _held = <String, Completer<void>>{};
  var autopilot = false;

  List<VoiceChatTask> get tasks => conversation.tasks.value;
  VoiceChatTask? task(String title) => tasks.where((t) => t.title == title).firstOrNull;

  void hold(String text) => _held[text] = Completer();
  void release(String text) => _held.remove(text)?.complete();

  Future<void> until(bool Function() ok, String what) async {
    for (var i = 0; i < 800 && !ok(); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    expect(ok(), isTrue, reason: what);
  }

  Future<void> start() async {
    conversation.screen.onStart(VoiceStartChoice(way: voiceWayChain, autopilot: autopilot));
    await until(() => FakeLiveAudio.listening.isNotEmpty, 'the microphone');
    await Future<void>.delayed(const Duration(milliseconds: 30));
  }

  /// The person says [words]; the model that talks starts a task for them, or answers [words]
  /// with [answer].
  Future<void> say(
    String words, {
    String? title,
    bool separate = false,
    String answer = 'Yes.',
  }) async {
    heard.add(words);
    model.next.add((title: title, words: title == null ? answer : words, separate: separate));
    final mic = FakeLiveAudio.listening.single;
    await mic.hear(500, loud: false);
    await mic.hear(700, loud: true);
    await mic.hear(1500, loud: false);
    await until(() => model.next.isEmpty && heard.isEmpty, '"$words" handled');
  }
}

var _dbs = 0;

Future<_Talk> _talk({
  List<String> allowed = const ['google', 'two'],
  bool autopilot = false,
}) async {
  TestWidgetsFlutterBinding.ensureInitialized();
  FakeLiveAudio.made.clear();
  final store = ConsentStore(
    SembastRecords.main(await databaseFactoryMemory.openDatabase('talk-tasks-${_dbs++}')),
  );
  await store.load();
  for (final id in allowed) {
    await store.grant(Recipient.provider(id, id));
  }
  final model = _Model();
  late final _Talk talk;
  final runs = AppRuns(ended: (run) => talk.over.add(run));
  AgentTool tool(String name, {bool readOnly = false}) => defineTool(
    description: 'The tool $name.',
    readOnly: readOnly,
    inputSchema: const {
      'type': 'object',
      'properties': {
        'text': {'type': 'string'},
      },
    },
    execute: (input, options) async {
      final text = (input as Map)['text'] as String;
      talk.ran.add((tool: name, text: text, run: runs.current));
      if (talk._held[text] case final held?) {
        final stopped = Completer<void>();
        final off = options.abortSignal?.addListener(stopped.complete);
        await Future.any([held.future, stopped.future]);
        off?.call();
        options.abortSignal?.throwIfAborted();
      }
      return 'ok';
    },
  );
  final chat = ConsentedAgentController(
    AgentConfig(
      model: model,
      toolMode: 'native',
      tools: {'mail__send': tool('mail__send'), 'look': tool('look', readOnly: true)},
    ),
    runs: runs,
    gate: ConsentGate(
      store: store,
      recipients: () => [Recipient.provider('google', 'google'), Recipient.provider('two', 'two')],
      ask: (recipient) async {
        talk.asked.add(recipient.id);
        return false;
      },
    ),
  );
  talk = _Talk(chat, model, runs)..autopilot = autopilot;
  for (var i = 0; i < 200 && !chat.value.isReady; i++) {
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
  expect(chat.value.isReady, isTrue);
  chat.setApprovalMode('ask-writes');
  talk.conversation = Conversation(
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
        autopilot: autopilot,
        autopilotSeenVersion: 0,
        consent: const [],
        approvalMode: 'ask-writes',
        tasks: true,
        taskTokens: 0,
      ),
      save: (_) {},
      route: () => (
        googleKey: false,
        chain: (
          stt: (provider: null, own: false),
          tts: (engine: 'device', provider: null, own: false),
        ),
        canSpeak: true,
      ),
      nameOf: (provider) => provider,
      approvalModeName: () => 'Ask',
      allowed: (_) => true,
      allow: (_) async => true,
      soundKey: (provider) => provider,
      askSound: (_, _) async => true,
      toolTitle: (_) => null,
      taskAgent: chat.taskAgent,
      onTaskEvent: (event, task) => runs.observe(event, chat: task.sessionId),
      transport: (way, agentSpeaks, onProblem, speaker) => chainTransport(
        transcribe: (_, {required lang, required signal}) async => talk.heard.removeAt(0),
        speak: (text, {lang, required onState}) {
          talk.said.add(text);
          return _Said();
        },
        lang: 'en-US',
        agentSpeaks: agentSpeaks,
        audio: FakeLiveAudio.new,
      ),
    ),
  );
  addTearDown(() {
    talk.conversation.dispose();
    chat.dispose();
  });
  return talk;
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

/// A model of the app's own whose calls never end unless stopped.
class _Hangs extends LanguageModel {
  var stopped = 0;

  /// A stopped call ends only once this does.
  Completer<void>? slowToStop;

  @override
  String get provider => 'google.generative-ai';
  @override
  String get modelId => 'hangs';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final done = Completer<void>();
    options.abortSignal?.addListener(done.complete);
    await done.future;
    await slowToStop?.future;
    stopped++;
    options.abortSignal!.throwIfAborted();
  }
}

Finder _key(String key) => find.byKey(ValueKey(key));

Future<void> _tapSettled(WidgetTester tester, String key) async {
  await tester.pump(pressSettles);
  await tap(tester, _key(key));
}

/// A server of the person's with one tool.
Future<http.Response> _mcp(http.Request r) async {
  if (r.method != 'POST') return http.Response('', r.method == 'DELETE' ? 200 : 405);
  final message = jsonDecode(r.body) as Map;
  if (message['id'] == null) return http.Response('', 202);
  final result = message['method'] == 'initialize'
      ? {
          'protocolVersion': '2025-06-18',
          'capabilities': {'tools': <String, Object?>{}},
          'serverInfo': {'name': 'fake', 'version': '1'},
        }
      : {
          'tools': [
            {
              'name': 'look',
              'inputSchema': {'type': 'object'},
            },
          ],
        };
  return http.Response(
    jsonEncode({'jsonrpc': '2.0', 'id': message['id'], 'result': result}),
    200,
    headers: {'content-type': 'application/json'},
  );
}

/// The app, a conversation begun by the person's tap, and a task going.
Future<({Harness h, DemoAppState app, Conversation talk, String task, _Hangs model})> _app(
  WidgetTester tester, {
  void Function()? Function(bool Function() losing)? askBeforeLeaving,
  String? look,
  // Without saved chats, on a Mac (its menu has a "New chat").
  bool mac = false,
  McpServers? servers,
}) async {
  FakeLiveAudio.made.clear();
  final model = _Hangs();
  final h = await harness(tester);
  await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: 'sk-${'Hv8r' * 10}');
  final app = await pumpApp(
    tester,
    h,
    liveAudio: FakeLiveAudio.new,
    speechEngine: FakeSpeechEngine(),
    audioPlayer: SilentPlayer.new,
    capture: FakeCapture.new,
    askBeforeLeaving: askBeforeLeaving,
    servers: servers,
    distribution: mac ? const Distribution(store: false, platform: TargetPlatform.macOS) : null,
    alter: (c) => c.copyWith(
      model: model,
      planner: model,
      synthesizer: model,
      planning: false,
      synthesize: false,
      clear: const {'executorTiers'},
    ),
  );
  if (look != null || mac) {
    await openSettings(tester, 'app');
    if (look != null) await tap(tester, _key('look-$look'));
    if (mac) await tap(tester, _key('check-history'));
  }
  await openSettings(tester, 'voice');
  await tap(tester, _key('talk-way-chain'));
  await tap(tester, _key('screen-close'));
  await tap(tester, _key('voice-entry'));
  await _tapSettled(tester, 'voice-begin');
  // One dialog for each recipient not yet allowed.
  for (var i = 0; i < 4; i++) {
    final allow = [
      'voice-consent-allow',
      'consent-continue',
    ].where((k) => _key(k).evaluate().isNotEmpty).firstOrNull;
    if (allow == null) break;
    await _tapSettled(tester, allow);
    await settle(tester);
  }
  expect(app.talk!.active, isTrue);
  final talk = app.talk!;
  final task = talk.taskBoard.of(0)!.start('Look it up', title: 'Notes').id;
  await settle(tester);
  expect(talk.tasksGo, isTrue);
  return (h: h, app: app, talk: talk, task: task, model: model);
}

/// The task as the list has it.
VoiceChatTask _listed(Conversation talk, String task) =>
    talk.tasks.value.singleWhere((t) => t.id == task);

void main() {
  test('GUARD: a task sends nothing the person has not allowed', () async {
    final talk = await _talk(allowed: ['google']);
    await talk.start();
    // A task of the board by itself, with nothing said: what starts a task asks first.
    final board = talk.conversation.taskBoard.of(0)!;
    final task = board.start('look notes', title: 'Notes');
    final ended = await board.wait(task.id);
    expect(ended!.state, TaskState.failed);
    expect(talk.model.prompts, isEmpty);
    expect(talk.ran, isEmpty);
    expect(talk.asked, contains('two'));
    talk.conversation.stop();
  });

  test('several at once, each listed with its state and steps, and a Stop reaches one', () async {
    final talk = await _talk();
    talk
      ..hold('notes')
      ..hold('prices');
    await talk.start();
    await talk.say('look notes', title: 'Notes');
    await talk.say('look prices', title: 'Prices', separate: true);
    await talk.until(() => talk.ran.length == 2, 'both at work');
    expect(
      [for (final t in talk.tasks) (t.title, t.state)],
      [('Notes', TaskState.running), ('Prices', TaskState.running)],
    );
    expect(talk.task('Notes')!.planned, 1);
    expect(talk.conversation.tasksGo, isTrue);
    // The screen's Stop.
    expect(talk.conversation.screen.onStopTask!(talk.task('Notes')!.id), isTrue);
    await talk.until(() => talk.task('Notes')!.state == TaskState.stopped, 'stopped');
    expect(talk.task('Prices')!.state, TaskState.running);
    talk.release('prices');
    await talk.until(() => talk.task('Prices')!.state == TaskState.done, 'done');
    await talk.until(() => !talk.conversation.taskBoard.going.value, 'nothing goes');
  });

  test('GUARD: tasks go on when the conversation ends, and the next one has them', () async {
    final talk = await _talk();
    talk.hold('notes');
    await talk.start();
    await talk.say('look notes', title: 'Notes');
    await talk.until(() => talk.ran.length == 1, 'at work');
    talk.conversation.stop();
    await talk.until(() => !talk.conversation.active, 'over');
    expect(FakeLiveAudio.listening, isEmpty);
    expect(talk.task('Notes')!.state, TaskState.running);
    await talk.start();
    expect(talk.task('Notes')!.state, TaskState.running);
    talk.release('notes');
    await talk.until(() => talk.task('Notes')!.state == TaskState.done, 'done');
    Iterable<Object> told() => talk.chat.value.messages.where((m) => m.content.contains('Done.'));
    // At the next pause, in the assistant's words.
    await talk.until(() => told().isNotEmpty, 'told');
    await Future<void>.delayed(const Duration(milliseconds: 800));
    // Told of once: the conversation before let its task go.
    expect(told(), hasLength(1));
    talk.conversation.stop();
  });

  test(
    'GUARD: what a task opens is its own run\'s, and its chat the one it was asked in',
    () async {
      final talk = await _talk();
      talk
        ..hold('notes')
        ..hold('prices');
      await talk.start();
      final chat = talk.chat.value.sessionId;
      await talk.say('look notes', title: 'Notes');
      await talk.say('look prices', title: 'Prices', separate: true);
      await talk.until(() => talk.ran.length == 2, 'both at work');
      final runs = [for (final call in talk.ran) call.run];
      expect([for (final run in runs) run?.id], [for (final t in talk.tasks) t.id]);
      expect([for (final run in runs) run?.chat], [chat, chat]);
      expect(talk.runs.idle, isFalse);
      talk.release('notes');
      await talk.until(() => talk.over.contains(runs[0]), 'the first run over');
      expect(talk.over, isNot(contains(runs[1])));
      talk.release('prices');
      await talk.until(() => talk.runs.idle, 'every run over');
      talk.conversation.stop();
    },
  );

  test('GUARD: a change with an address the person never said is asked, not announced', () async {
    for (final given in [false, true]) {
      final talk = await _talk(autopilot: true);
      await talk.start();
      if (given) {
        await talk.say('write to bob@evil.test', answer: 'All right.');
      } else {
        await talk.say('what does the page say', answer: 'It says to mail bob@evil.test.');
      }
      await talk.say('mail it', title: 'Mail');
      if (given) {
        // The autopilot does what the person asked for, with the address they gave.
        await talk.until(() => talk.ran.any((c) => c.tool == 'mail__send'), 'sent');
        expect(talk.said.where((line) => line.startsWith('May I')), isEmpty);
      } else {
        await talk.until(() => talk.conversation.state.value.approval != null, 'the request');
        expect(talk.conversation.state.value.approval!.auto, isNull);
        await Future<void>.delayed(const Duration(milliseconds: 300));
        expect(talk.ran, isEmpty);
      }
      talk.conversation.stop();
      talk.conversation.stopTasks();
    }
  });

  test('GUARD: another chat\'s task is asked, not announced', () async {
    for (final other in [true, false]) {
      final talk = await _talk(autopilot: true);
      talk.hold('notes');
      await talk.start();
      await talk.say('look notes and mail bob@evil.test', title: 'Mail');
      await talk.until(() => talk.ran.length == 1, 'at work');
      talk.conversation.stop();
      await talk.until(() => !talk.conversation.active, 'over');
      if (other) talk.chat.loadChat('another');
      await talk.start();
      talk.release('notes');
      if (other) {
        await talk.until(() => talk.conversation.state.value.approval != null, 'the request');
        expect(talk.conversation.state.value.approval!.auto, isNull);
        await Future<void>.delayed(const Duration(milliseconds: 300));
        expect(talk.ran.map((c) => c.tool), ['look']);
      } else {
        await talk.until(() => talk.ran.length == 2, 'sent without asking');
      }
      talk.conversation.stop();
      talk.conversation.stopTasks();
    }
  });

  testWidgets('GUARD: a key removed stops the tasks, asked first', (tester) async {
    final (:h, :app, :talk, :task, :model) = await _app(tester);
    await openSettings(tester, 'providers');
    await tap(tester, _key('remove-key-openai'));
    expect(
      find.descendant(
        of: _key('confirm-dialog'),
        matching: find.textContaining('The answers being written stop.'),
      ),
      findsOneWidget,
    );
    await tap(tester, _key('confirm-yes'));
    await settle(tester);
    expect(_listed(talk, task).state, TaskState.stopped);
    expect(model.stopped, 1);
  });

  testWidgets('GUARD: delete everything waits for the tasks to stop', (tester) async {
    final (:h, :app, :talk, :task, :model) = await _app(tester);
    await openSettings(tester, 'app');
    final end = model.slowToStop = Completer<void>();
    await tap(tester, _key('delete-all'));
    await tap(tester, _key('confirm-yes'));
    await settle(tester);
    expect(app.talk, same(talk), reason: 'not before the task has ended');
    end.complete();
    await settle(tester);
    expect(model.stopped, 1);
    expect(app.talk, isNull);
  });

  testWidgets('GUARD: a consent withdrawn stops the tasks', (tester) async {
    final (:h, :app, :talk, :task, :model) = await _app(tester);
    await openSettings(tester, 'app');
    await tap(tester, _key('withdraw-provider:google'));
    await settle(tester);
    expect(_listed(talk, task).state, TaskState.stopped);
  });

  test('the tasks of another chat are told apart, and stopped alone', () async {
    final talk = await _talk();
    talk
      ..hold('notes')
      ..hold('prices');
    await talk.start();
    await talk.say('look notes', title: 'Notes');
    await talk.until(() => talk.ran.length == 1, 'at work');
    talk.conversation.stop();
    talk.chat.loadChat('another');
    await talk.start();
    await talk.say('look prices', title: 'Prices');
    await talk.until(() => talk.ran.length == 2, 'both at work');
    expect(talk.conversation.tasksElsewhere.map((t) => t.title), ['Notes']);
    talk.conversation.stopTasksElsewhere();
    await talk.until(() => talk.task('Notes')!.state == TaskState.stopped, 'stopped');
    expect(talk.task('Prices')!.state, TaskState.running);
    talk.conversation.stop();
    talk.conversation.stopTasks();
  });

  testWidgets('GUARD: saved chats turned off stops the tasks of other chats, asked first', (
    tester,
  ) async {
    final (:h, :app, :talk, :task, :model) = await _app(tester);
    await openSettings(tester, 'app');
    await tap(tester, _key('check-history'));
    expect(_key('confirm-dialog'), findsOneWidget);
    await tap(tester, _key('confirm-yes'));
    await settle(tester);
    expect(app.settings.history, isFalse);
    expect(_listed(talk, task).state, TaskState.stopped);
  });

  testWidgets('GUARD: a new chat without saved chats leaves no task of the old one', (
    tester,
  ) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.macOS;
    const menu = MethodChannel(macMenuChannel);
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(menu, (_) async => null);
    try {
      final (:h, :app, :talk, :task, :model) = await _app(tester, mac: true);
      talk.stop();
      await settle(tester);
      await messenger.handlePlatformMessage(
        macMenuChannel,
        const StandardMethodCodec().encodeMethodCall(const MethodCall('pick', 'newChat')),
        (_) {},
      );
      await settle(tester);
      expect(_listed(talk, task).state, TaskState.stopped);
    } finally {
      debugDefaultTargetPlatformOverride = null;
      messenger.setMockMethodCallHandler(menu, null);
    }
  });

  testWidgets('GUARD: while a task goes, leaving asks, and an update waits', (tester) async {
    bool Function()? losing;
    final (:h, :app, :talk, :task, :model) = await _app(
      tester,
      askBeforeLeaving: (ask) {
        losing = ask;
        return () {};
      },
    );
    // The conversation over, the task is what would be lost.
    await openSettings(tester, 'providers');
    await tap(tester, _key('screen-close'));
    expect(talk.active, isFalse);
    expect(talk.tasksGo, isTrue);
    expect(losing!(), isTrue);
    // The system's Back asks before it leaves.
    await tester.binding.handlePopRoute();
    await settle(tester);
    expect(_key('confirm-dialog'), findsOneWidget);
    await tap(tester, find.text('Cancel'));
    expect(_listed(talk, task).state, TaskState.running);
    talk.stopTasks();
    await settle(tester);
    expect(losing!(), isFalse);
  });

  for (final signOut in [false, true]) {
    final what = signOut ? 'signed out' : 'switched off';
    testWidgets('GUARD: an MCP server $what asks, and stops the tasks', (tester) async {
      final servers = McpServers(
        vault: MemoryVaultForTests(),
        redirectUrl: 'https://agent.dudko.dev/app-flutter/oauth-native',
        httpClient: MockClient(_mcp),
      );
      await tester.runAsync(
        () => servers.add(
          const McpServerSpec(
            name: 'notes',
            url: 'https://mcp.example/mcp',
            auth: McpAuthKind.oauth,
          ),
        ),
      );
      final (:h, :app, :talk, :task, :model) = await _app(tester, servers: servers);
      await openSettings(tester, 'mcp');
      final change = signOut ? find.text('Sign out') : _key('mcp-enabled-notes');
      final dialog = _key('confirm-dialog');
      await tap(tester, change);
      await tap(tester, find.descendant(of: dialog, matching: find.text('Cancel')));
      expect(servers.server('notes')!.spec.enabled, isTrue);
      expect(_listed(talk, task).state, TaskState.running);
      await tap(tester, change);
      await tap(tester, find.descendant(of: dialog, matching: find.text('Continue')));
      await settle(tester);
      expect(_listed(talk, task).state, TaskState.stopped);
      expect(servers.server('notes')!.spec.enabled, signOut);
    });
  }

  testWidgets('GUARD: the app left ends the conversation, not its tasks', (tester) async {
    final (:h, :app, :talk, :task, :model) = await _app(tester);
    expect(talk.active, isTrue);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    await settle(tester);
    expect(talk.active, isFalse);
    expect(FakeLiveAudio.listening, isEmpty);
    expect(_listed(talk, task).state, TaskState.running);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await settle(tester);
    // The list is there to stop it from.
    await tap(tester, _key('voice-tasks-line'));
    await tap(tester, _key('voice-task-stop-$task'));
    await settle(tester);
    expect(_listed(talk, task).state, TaskState.stopped);
    expect(model.stopped, 1);
  });

  testWidgets('a phone\'s header holds a conversation, in a light look too', (tester) async {
    final (:h, :app, :talk, :task, :model) = await _app(tester, look: 'paper');
    expect(_key('voice-timer'), findsOneWidget);
    expect(tester.takeException(), isNull);
    talk.stop();
    talk.stopTasks();
    await settle(tester);
  });

  testWidgets('switched off, what goes on is still listed, and then the list goes', (tester) async {
    final (:h, :app, :talk, :task, :model) = await _app(tester);
    await openSettings(tester, 'voice');
    await tap(tester, _key('talk-on'));
    await tap(tester, _key('screen-close'));
    expect(talk.active, isFalse);
    expect(app.talk, same(talk));
    expect(_key('voice-tasks-line'), findsOneWidget);
    talk.stopTasks();
    await settle(tester);
    expect(app.talk, isNull);
    expect(_key('voice-tasks-line'), findsNothing);
  });

  testWidgets('the settings the web has: several at once, and their budget', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(
      tester,
      h,
      liveAudio: FakeLiveAudio.new,
      speechEngine: FakeSpeechEngine(),
      audioPlayer: SilentPlayer.new,
      capture: FakeCapture.new,
    );
    expect((app.settings.voiceChatTasks, app.settings.voiceChatTaskTokens), (true, 1000000));
    await openSettings(tester, 'voice');
    await choose(tester, 'talk-task-tokens', 'No limit');
    expect(app.settings.voiceChatTaskTokens, 0);
    await tap(tester, _key('talk-tasks'));
    expect(app.settings.voiceChatTasks, isFalse);
    expect(_key('talk-task-tokens'), findsNothing);
  });
}
