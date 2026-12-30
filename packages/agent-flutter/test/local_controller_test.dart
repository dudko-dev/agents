// The local controller over the Dart core: a real agent (`dudko_agent`) against the scripted
// OpenAI-compatible model on loopback, its key in the provider-bound credential store - the run's
// events folded into the snapshot, a write tool behind the consent queue (approve / deny), a
// question answered, Stop, steering, the undelivered follow-up and dispose.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/scripted_model.dart';

Future<void> _until(bool Function() ok, String what) async {
  final end = DateTime.now().add(const Duration(seconds: 20));
  while (!ok()) {
    if (DateTime.now().isAfter(end)) fail('timed out waiting for $what');
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
}

/// A model in the test's hands: it waits on [gate], then fails or answers.
class _Held extends LanguageModel {
  Completer<void>? gate;

  /// Only the calls whose instruction holds this wait (null: every call).
  String? gateOn;
  bool fails = false;
  int calls = 0;

  /// A call is at [gate].
  bool waiting = false;

  @override
  String get provider => 'test';

  @override
  String get modelId => 'held';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    calls++;
    if (gate case final g? when gateOn == null || (options.system ?? '').contains(gateOn!)) {
      waiting = true;
      await g.future;
    }
    if (fails) throw ApiCallError(message: 'no', statusCode: 401);
    yield const TextDeltaPart('Done.');
    yield const FinishPart(finishReason: 'stop', usage: Usage.empty);
  }
}

void main() {
  late ScriptedModel model;
  late ProviderCredentialStore credentials;
  final notes = <String>[];

  setUpAll(() async => model = await ScriptedModel.start());
  tearDownAll(() => model.close());
  setUp(() async {
    notes.clear();
    credentials = ProviderCredentialStore(MemoryVaultForTests());
    await credentials.saveKey(
      ref: 'local',
      providerType: 'openai-compatible',
      baseURL: model.baseURL,
      apiKey: 'sk-test',
    );
  });

  AgentConfig config({Object? askUser, ToolApprovalMode mode = ToolApprovalMode.askWrites}) =>
      AgentConfig(
        model: ProviderModelSpec(
          providerType: 'openai-compatible',
          model: 'conformance',
          baseURL: model.baseURL,
          credentialRef: 'local',
        ),
        credentials: credentials,
        planning: false,
        synthesize: false,
        askUser: askUser,
        toolApproval: ToolApprovalConfig(mode: mode),
        tools: {
          'write_note': defineTool(
            description: 'Save a note.',
            readOnly: false,
            inputSchema: const {
              'type': 'object',
              'properties': {
                'text': {'type': 'string'},
              },
              'required': ['text'],
            },
            execute: (input, _) async {
              notes.add('${(input as Map)['text']}');
              return {'saved': true};
            },
          ),
        },
      );

  Future<LocalAgentController> ready(AgentConfig c) async {
    final controller = LocalAgentController(c);
    await _until(() => controller.value.isReady, 'the agent to be built');
    return controller;
  }

  test('a plain answer: the transcript, the usage, the status', () async {
    model.use({
      'rules': <Object?>[],
      'fallback': {'text': 'Hello there.'},
    });
    final c = await ready(config());
    var told = 0;
    c.addListener(() => told++);
    final result = await c.run('Say hello.');
    expect(result?.finalText, 'Hello there.');
    final s = c.value;
    expect(s.status, 'ready');
    expect(s.messages.map((m) => m.role), ['user', 'assistant']);
    expect(s.messages.last.content, 'Hello there.');
    expect(s.messages.last.pending, isFalse);
    expect(s.totalUsage.totalTokens, greaterThan(0));
    expect(told, greaterThan(2));
    expect(model.lastAuthorization, 'Bearer sk-test', reason: 'its own key, for its provider');
    c.dispose();
  });

  test('a site question: "Always" allows the host and records no consent for web_fetch', () async {
    const urls = [
      'https://example.com/one',
      'https://example.com/two',
      'https://other.example/three',
    ];
    model.use({
      'rules': <Object?>[
        for (var i = 0; i < urls.length; i++)
          {
            'when': {'stage': 'executor', 'toolResults': i},
            'reply': {
              'toolCalls': [
                {
                  'name': 'web_fetch',
                  'args': {'url': urls[i]},
                },
              ],
            },
          },
      ],
      'fallback': {'text': 'Done.'},
    });
    final fetched = <String>[];
    final allowed = <String>[];
    final base = config(mode: ToolApprovalMode.askAll);
    final c = await ready(
      AgentConfig(
        model: base.model,
        credentials: credentials,
        planning: false,
        synthesize: false,
        toolApproval: base.toolApproval,
        egress: EgressPolicy(
          allow: const ['docs.example.com'],
          ask: true,
          onAllowHost: allowed.add,
          fetch: (request) async {
            fetched.add('${request.url}');
            return EgressResponse(
              status: 200,
              headers: const {'content-type': 'text/plain'},
              url: '${request.url}',
              body: Stream.value(utf8.encode('a page')),
            );
          },
        ),
      ),
    );
    final done = c.run('Read the pages.');
    final asked = <String>{};
    Future<ApprovalView> next() async {
      ApprovalView? fresh() =>
          c.value.pendingApprovals.where((a) => !asked.contains(a.id)).firstOrNull;
      await _until(() => fresh() != null, 'the next question');
      final a = fresh()!;
      asked.add(a.id);
      return a;
    }

    final first = await next();
    expect(first.site?.host, 'example.com');
    c.approve(first.id, remember: true);
    // Under "ask always" the tool's own consent is still asked, for the very host just allowed.
    final second = await next();
    expect(second.name, 'web_fetch');
    expect(second.site, isNull);
    c.approve(second.id);
    final third = await next();
    expect(third.site?.host, 'other.example');
    c.deny(third.id, 'the person declined');
    await done;
    expect(allowed, ['example.com']);
    expect(fetched, ['https://example.com/one', 'https://example.com/two']);
    c.dispose();
  });

  test('the host\'s page context reaches the run as data, read at each message', () async {
    model.use({
      'rules': <Object?>[],
      'fallback': {'text': 'Seen.'},
    });
    var screen = 'Inbox';
    final c = LocalAgentController(config(), pageContext: () => {'title': screen});
    await _until(() => c.value.isReady, 'the agent to be built');
    final before = model.requests.length;
    await c.run('What am I looking at?');
    final sent = model.requests.skip(before).map((r) => '$r').join('\n');
    expect(sent, contains('title: Inbox'));
    screen = 'Settings';
    final next = model.requests.length;
    await c.run('And now?');
    final again = model.requests.skip(next).map((r) => '$r').join('\n');
    expect(again, contains('title: Settings'));
    expect(again, isNot(contains('title: Inbox')), reason: 'read again for each message');
    c.dispose();
  });

  test('the page context options reach the run; an empty context sends none', () async {
    model.use({
      'rules': <Object?>[],
      'fallback': {'text': 'Seen.'},
    });
    final c = LocalAgentController(
      config(),
      pageContextOptions: PageContextOptions(extra: () => {'screen': 'Orders'}),
      pageContext: () => {'item': 'A-42'},
    );
    await _until(() => c.value.isReady, 'the agent to be built');
    expect(c.previewPageContext(), {'screen': 'Orders', 'item': 'A-42'});
    final before = model.requests.length;
    await c.run('What am I looking at?');
    final sent = model.requests.skip(before).map((r) => '$r').join('\n');
    expect(sent, contains('screen: Orders'));
    expect(sent, contains('item: A-42'));
    final next = model.requests.length;
    await c.run('And without it?', context: const {});
    final none = model.requests.skip(next).map((r) => '$r').join('\n');
    expect(none, isNot(contains('screen: Orders')), reason: 'the person turned it off');
    expect(none, isNot(contains('PAGE CONTEXT')));
    c.dispose();
  });

  test('a write asks: approve runs it, the card is decided', () async {
    model.use({
      'rules': [
        {
          'when': {'toolResults': 0},
          'reply': {
            'toolCalls': [
              {
                'name': 'write_note',
                'args': {'text': 'buy milk'},
              },
            ],
          },
        },
      ],
      'fallback': {'text': 'Saved.'},
    });
    final c = await ready(config());
    final run = c.run('Note: buy milk.');
    await _until(() => c.value.pendingApprovals.isNotEmpty, 'the consent card');
    final card = c.value.pendingApprovals.single;
    expect(card.name, 'write_note');
    expect(notes, isEmpty, reason: 'nothing runs before the person says yes');
    c.approve(card.id);
    await run;
    expect(notes, ['buy milk']);
    expect(c.value.approvals.single.status, 'approved');
    expect(c.value.pendingApprovals, isEmpty);
    expect(c.value.messages.last.approvals.single.status, 'approved');
    c.dispose();
  });

  test('a write denied does not run', () async {
    model.use({
      'rules': [
        {
          'when': {'toolResults': 0},
          'reply': {
            'toolCalls': [
              {
                'name': 'write_note',
                'args': {'text': 'nope'},
              },
            ],
          },
        },
      ],
      'fallback': {'text': 'Not saved.'},
    });
    final c = await ready(config());
    final run = c.run('Note: nope.');
    await _until(() => c.value.pendingApprovals.isNotEmpty, 'the consent card');
    c.deny(c.value.pendingApprovals.single.id, 'no');
    await run;
    expect(notes, isEmpty);
    expect(c.value.approvals.single.status, 'denied');
    c.dispose();
  });

  test('the mode switches live: autopilot asks nothing', () async {
    model.use({
      'rules': [
        {
          'when': {'toolResults': 0},
          'reply': {
            'toolCalls': [
              {
                'name': 'write_note',
                'args': {'text': 'auto'},
              },
            ],
          },
        },
      ],
      'fallback': {'text': 'Saved.'},
    });
    final c = await ready(config());
    c.setApprovalMode('autopilot');
    expect(c.value.approvalMode, 'autopilot');
    await c.run('Note: auto.');
    expect(notes, ['auto']);
    expect(c.value.approvals, isEmpty);
    c.dispose();
  });

  test('a question waits in pendingQuestions and the answer reaches the model', () async {
    model.use({
      'rules': [
        {
          'when': {'toolResults': 0},
          'reply': {
            'toolCalls': [
              {
                'name': 'ask_user',
                'args': {
                  'question': 'Which colour?',
                  'options': [
                    {'label': 'Red'},
                    {'label': 'Blue'},
                  ],
                },
              },
            ],
          },
        },
      ],
      'fallback': {'text': 'Blue it is.'},
    });
    final c = await ready(config(askUser: true));
    final run = c.run('Pick a colour.');
    await _until(() => c.value.pendingQuestions.isNotEmpty, 'the question');
    final q = c.value.pendingQuestions.single;
    expect(q.question, 'Which colour?');
    expect(q.options.map((o) => o.label), ['Red', 'Blue']);
    expect(q.expiresAt, isNotNull);
    expect(c.answerQuestion(q.id, const QuestionChoice(['Blue'])), isTrue);
    expect(c.answerQuestion(q.id, const QuestionChoice(['Red'])), isFalse, reason: 'once');
    await run;
    expect(c.value.questions.single.status, 'choice');
    expect(c.value.questions.single.choice, ['Blue']);
    expect(c.value.pendingQuestions, isEmpty);
    final toolResults = model.requests.last['messages'] as List;
    expect(toolResults.toString(), contains('Blue'));
    c.dispose();
  });

  test('own words never stay in the state', () async {
    model.use({
      'rules': [
        {
          'when': {'toolResults': 0},
          'reply': {
            'toolCalls': [
              {
                'name': 'ask_user',
                'args': {
                  'question': 'Anything else?',
                  'options': [
                    {'label': 'No'},
                    {'label': 'Yes'},
                  ],
                  'allowOther': true,
                },
              },
            ],
          },
        },
      ],
      'fallback': {'text': 'Noted.'},
    });
    final c = await ready(config(askUser: true));
    final run = c.run('Ask me.');
    await _until(() => c.value.pendingQuestions.isNotEmpty, 'the question');
    c.answerQuestion(c.value.pendingQuestions.single.id, const QuestionOther('my secret plan'));
    await run;
    expect(jsStringify(c.value.json), isNot(contains('my secret plan')));
    c.dispose();
  });

  test('a helper the model starts is shown as a subagent; stopSubagent stops only it', () async {
    model.use({
      'rules': [
        {
          'when': {'stage': 'executor', 'userIncludes': 'SUBTASK'},
          'reply': {'text': 'never seen', 'hold': true},
        },
        {
          'when': {'stage': 'executor', 'toolResults': 0, 'offersTool': 'spawn_subagent'},
          'reply': {
            'toolCalls': [
              {
                'name': 'spawn_subagent',
                'args': {'task': 'SUBTASK: count the boxes', 'role': 'a clerk'},
              },
            ],
          },
        },
      ],
      'fallback': {'text': 'Went on without it.'},
    });
    final c = await ready(config().copyWith(subagents: const SubagentsConfig(dynamic: true)));
    expect(c.stopSubagent('nobody'), isFalse);
    final run = c.run('Count them.');
    await _until(() => c.value.subagents.isNotEmpty, 'the helper');
    final helper = c.value.subagents.single;
    expect(helper.dynamic, isTrue);
    expect(helper.role, 'a clerk');
    expect(helper.task, 'SUBTASK: count the boxes');
    expect(helper.status, 'running');
    expect(c.stopSubagent(helper.id), isTrue);
    final result = await run;
    model.release();
    expect(result?.stopped, isFalse);
    expect(c.value.messages.last.content, 'Went on without it.');
    final stopped = c.value.messages.last.subagents.single;
    expect(stopped.status, 'stopped');
    expect(c.stopSubagent(helper.id), isFalse);
    c.dispose();
  });

  test('a stopped run is resumed from its checkpoint on the device', () async {
    final db = await databaseFactoryMemory.openDatabase(newChatId());
    addTearDown(db.close);
    final runs = SembastRunStore(db);
    model.use({
      'rules': [
        {
          'when': {'stage': 'planner'},
          'reply': {
            'json': {
              'thought': 'two',
              'steps': [
                {'description': 'First part'},
                {'description': 'Second part'},
              ],
            },
          },
        },
        {
          'when': {'stage': 'executor', 'userIncludes': 'STEP 2/2'},
          'reply': {'text': 'Second done.', 'hold': true},
        },
        {
          'when': {'stage': 'executor'},
          'reply': {'text': 'First done.'},
        },
      ],
      'fallback': {'text': 'Both parts are done.'},
    });
    final c = await ready(
      config().copyWith(planning: true, synthesize: true, persistence: runs.persistence),
    );
    final run = c.run('Do two parts.');
    await _until(
      () => model.requests.any((r) => '${r['messages']}'.contains('STEP 2/2')),
      'step 2',
    );
    c.stop();
    expect((await run)?.stopped, isTrue);
    model.release();
    final left = await runs.interrupted();
    expect(left.single.status, 'cancelled');
    expect(left.single.remaining.single.description, 'Second part');
    final result = await c.resume(left.single.runId);
    expect(result?.finalText, 'Both parts are done.');
    expect(c.value.messages.last.content, 'Both parts are done.');
    expect(await runs.interrupted(), isEmpty);
    expect((await runs.load(left.single.runId))!.attempt, 2);
    expect(await c.resume('no-such-run'), isNull);
    expect(jsStringify(c.value.json), contains('No persisted run'));
    c.dispose();
  });

  test('stop: the run ends stopped, the queue answered', () async {
    model.use({
      'rules': <Object?>[],
      'fallback': {'text': 'Too late.', 'hold': true},
    });
    final c = await ready(config());
    final run = c.run('Take your time.');
    await model.waitForRequests(1);
    c.stop();
    final result = await run;
    model.release();
    expect(result?.stopped ?? true, isTrue);
    expect(c.value.stopped, isTrue);
    expect(c.value.messages.last.stopped, isTrue);
    expect(c.value.status, 'ready');
    c.dispose();
  });

  test('another chat shown mid-run takes nothing of the run left behind', () async {
    model.use({
      'rules': <Object?>[],
      'fallback': {'text': 'Too late.', 'hold': true},
    });
    final heard = <String>[];
    final c = LocalAgentController(config(), onEvent: (e) => heard.add(e.type));
    await _until(() => c.value.isReady, 'the agent to be built');
    final old = c.value.sessionId;
    final run = c.run('A question for the old chat.');
    await model.waitForRequests(1);
    // Said into it, never shown to the model.
    expect(c.send('and this, for the old chat'), isTrue);
    // A saved chat whose last run never took a message said to it.
    final other = [
      {'id': 'msg-0', 'role': 'user', 'content': 'Another chat.'},
      {
        'id': 'msg-1',
        'role': 'assistant',
        'content': 'As saved.',
        'queued': [
          {'id': 'q', 'text': 'Offered by the other chat.'},
        ],
      },
    ];
    c.loadChat('other', messages: other);
    final shown = jsStringify(c.value.json['messages']);
    final before = heard.length;
    expect(c.send('for the other chat?'), isFalse, reason: 'nothing more goes to the old run');
    // The old run is still winding down: nothing can be sent yet, so nothing is taken.
    c.sendUndelivered();
    expect(c.value.undelivered, ['Offered by the other chat.']);
    final result = await run.timeout(const Duration(seconds: 20));
    model.release();
    expect(result?.stopped, isTrue);
    final s = c.value;
    expect(s.sessionId, 'other');
    expect(jsStringify(s.json['messages']), shown);
    expect(s.status, 'ready');
    expect(s.stopped, isFalse);
    expect(s.error, isNull);
    expect(s.undelivered, [
      'Offered by the other chat.',
    ], reason: 'the old chat\'s words are not offered here, its own stay');
    expect(heard.length, greaterThan(before), reason: 'the host hears the rest of the run');
    expect(s.queued, isEmpty);
    expect(model.requests, hasLength(1), reason: 'and not sent from here');
    // Back in the chat they were said in, they are offered, until discarded.
    c.loadChat(old, messages: const []);
    expect(c.value.undelivered, ['and this, for the old chat']);
    c.loadChat('other', messages: const []);
    expect(c.value.undelivered, isEmpty);
    c.loadChat(old, messages: const []);
    expect(c.value.undelivered, ['and this, for the old chat']);
    c.discardUndelivered();
    c.loadChat('other', messages: const []);
    c.loadChat(old, messages: const []);
    expect(c.value.undelivered, isEmpty);
    c.dispose();
  });

  test('New chat mid-run stops the run, its question for consent with it', () async {
    model.use({
      'rules': [
        {
          'when': {'toolResults': 0},
          'reply': {
            'toolCalls': [
              {
                'name': 'write_note',
                'args': {'text': 'one'},
              },
            ],
          },
        },
      ],
      'fallback': {'text': 'Done.'},
    });
    final c = await ready(config(mode: ToolApprovalMode.askAll));
    final run = c.run('Write one.');
    await _until(() => c.value.pendingApprovals.isNotEmpty, 'the consent card');
    // Said into the conversation that is dropped: gone with it.
    expect(c.send('never mind'), isTrue);
    c.reset();
    final result = await run.timeout(const Duration(seconds: 20));
    expect(result?.stopped ?? true, isTrue);
    expect(notes, isEmpty);
    expect(c.value.messages, isEmpty);
    expect(c.value.approvals, isEmpty);
    expect(c.value.pendingApprovals, isEmpty);
    expect(c.value.undelivered, isEmpty);
    expect(c.value.stopped, isFalse);
    expect(c.value.status, 'ready');
    final now = c.value.sessionId;
    c.loadChat('other', messages: const []);
    c.loadChat(now, messages: const []);
    expect(c.value.undelivered, isEmpty, reason: 'dropped with the conversation');
    c.dispose();
  });

  test('back in the chat before its stopped run ends, its words are offered there', () async {
    model.use({
      'rules': <Object?>[],
      'fallback': {'text': 'Too late.', 'hold': true},
    });
    final c = await ready(config());
    final old = c.value.sessionId;
    final run = c.run('A question.');
    await model.waitForRequests(1);
    expect(c.send('queued for this chat'), isTrue);
    c.loadChat('other', messages: const []);
    c.loadChat(old, messages: const []);
    expect(c.value.undelivered, isEmpty);
    await run.timeout(const Duration(seconds: 20));
    model.release();
    expect(c.value.undelivered, ['queued for this chat']);
    expect(c.value.messages, isEmpty);
    expect(c.value.isRunning, isFalse);
    c.dispose();
  });

  test('a run left before it began keeps its goal for its own chat', () async {
    model.use({
      'rules': <Object?>[],
      'fallback': {'text': 'Done.'},
    });
    // Left while the run starts, or already while the page context is read for it.
    for (final options in [
      null,
      PageContextOptions(extra: () => {'screen': 'Orders'}),
    ]) {
      final c = LocalAgentController(config(), pageContextOptions: options);
      await _until(() => c.value.isReady, 'the agent to be built');
      final old = c.value.sessionId;
      final asked = model.requests.length;
      final run = c.run('The goal');
      expect(c.value.isRunning, isTrue, reason: 'at once, also while the context is read');
      c.loadChat('other', messages: const []);
      await run.timeout(const Duration(seconds: 20));
      expect(model.requests, hasLength(asked), reason: 'nothing is asked of the model');
      expect(c.value.messages, isEmpty);
      expect(c.value.undelivered, isEmpty);
      c.loadChat(old, messages: const []);
      expect(c.value.undelivered, ['The goal']);
      // Sent from there: no longer owed.
      c.sendUndelivered();
      await _until(() => model.requests.length > asked && c.value.isReady, 'the run of the goal');
      c.loadChat(old, messages: const []);
      expect(c.value.undelivered, isEmpty);
      c.dispose();
    }
  });

  test('send steers the running run; nothing to steer when idle', () async {
    model.use({
      'rules': [
        {
          'when': {'toolResults': 0},
          'reply': {
            'toolCalls': [
              {
                'name': 'write_note',
                'args': {'text': 'one'},
              },
            ],
          },
        },
      ],
      'fallback': {'text': 'Done.'},
    });
    final c = await ready(config(mode: ToolApprovalMode.askAll));
    expect(c.send('too early'), isFalse);
    final run = c.run('Write one.');
    await _until(() => c.value.pendingApprovals.isNotEmpty, 'the consent card');
    expect(c.send('also two'), isTrue);
    expect(c.value.queued.single.text, 'also two');
    c.approve(c.value.pendingApprovals.single.id);
    await run;
    expect(c.value.notes.single.text, 'also two');
    c.dispose();
  });

  test('a key saved for another provider is not handed out', () async {
    model.use({
      'rules': <Object?>[],
      'fallback': {'text': 'Hello.'},
    });
    await credentials.saveKey(ref: 'other', providerType: 'anthropic', apiKey: 'sk-ant');
    final c = LocalAgentController(
      AgentConfig(
        model: ProviderModelSpec(
          providerType: 'openai-compatible',
          model: 'conformance',
          baseURL: model.baseURL,
          credentialRef: 'other',
        ),
        credentials: credentials,
        planning: false,
        synthesize: false,
      ),
    );
    await _until(() => c.value.isReady || c.value.status == 'error', 'the build');
    model.lastAuthorization = '';
    await c.run('Hi');
    // The anthropic key never reaches the openai-compatible endpoint: the stage has no key (the
    // build or the call fails, or goes without one).
    expect(model.lastAuthorization, isNot(contains('sk-ant')));
    expect(await credentials.scopedTo(c.config).getApiKey('other'), isNull);
    c.dispose();
  });

  test('dispose: the pending card is answered, nothing is told after', () async {
    model.use({
      'rules': [
        {
          'when': {'toolResults': 0},
          'reply': {
            'toolCalls': [
              {
                'name': 'write_note',
                'args': {'text': 'x'},
              },
            ],
          },
        },
      ],
      'fallback': {'text': 'Done.'},
    });
    final c = await ready(config());
    final run = c.run('Write.');
    await _until(() => c.value.pendingApprovals.isNotEmpty, 'the consent card');
    c.dispose();
    await run.timeout(const Duration(seconds: 10));
    expect(notes, isEmpty);
    expect(c.disposed, isTrue);
    expect(await c.run('again'), isNull);
  });

  group('thinking', () {
    void plain() => model.use({
      'rules': <Object?>[],
      'fallback': {'text': 'ok'},
    });
    List<Object?> efforts() => [for (final r in model.requests) r['reasoning_effort']];

    test("the person's level reaches the NEXT run (off = none, auto = nothing); a level not "
        'offered is refused', () async {
      plain();
      final c = LocalAgentController(
        config().copyWith(thinking: 'medium'),
        thinkingLevels: const ['auto', 'off', 'high'],
      );
      await _until(() => c.value.isReady, 'the agent to be built');
      expect(c.value.thinking, 'auto');
      expect(c.value.thinkingLevels, ['auto', 'off', 'high']);
      // 'auto': the config's thinking decides.
      await c.run('one');
      expect(efforts(), isNotEmpty);
      expect(efforts(), everyElement('medium'), reason: 'the config');
      var told = 0;
      c.addListener(() => told += 1);
      expect(c.setThinking('high'), isTrue);
      expect(c.value.thinking, 'high');
      expect(told, 1, reason: 'a change of the snapshot');
      expect(c.setThinking('high'), isTrue);
      expect(told, 1, reason: 'the same level changes nothing');
      plain();
      await c.run('two');
      expect(efforts(), isNotEmpty);
      expect(efforts(), everyElement('high'), reason: 'the run asked for high');
      expect(c.setThinking('off'), isTrue);
      plain();
      await c.run('three');
      // 'off' is the core's 'none': over Chat Completions no effort is asked for at all - and
      // the config's 'medium' is not sent either.
      expect(efforts(), isNotEmpty);
      expect(efforts(), everyElement(isNull), reason: "'off' is the core's 'none'");
      // Not offered (and not a level at all): refused, nothing changes.
      final before = c.value;
      expect(c.setThinking('low'), isFalse);
      expect(c.setThinking('max'), isFalse);
      expect(c.setThinking('none'), isFalse);
      expect(identical(c.value, before), isTrue);
      // Other levels offered: the current one stays while it is among them, else the start rule.
      c.update(
        c.config,
        rebuild: false,
        options: const ThinkingOptions(thinkingLevels: ['auto', 'low']),
      );
      expect(c.value.thinking, 'auto');
      expect(c.value.thinkingLevels, ['auto', 'low']);
      c.dispose();
      expect(c.setThinking('low'), isFalse, reason: 'nothing after dispose');
    });

    test('every level goes to the run under its own name; the initial level is the option when '
        'offered', () async {
      plain();
      final c = LocalAgentController(config(), thinking: 'low');
      expect(c.value.thinking, 'low');
      expect(c.value.thinkingLevels, thinkingChoices);
      await _until(() => c.value.isReady, 'the agent to be built');
      for (final level in ['low', 'medium', 'high', 'xhigh', 'max']) {
        expect(c.setThinking(level), isTrue);
        plain();
        await c.run('go');
        expect(efforts(), isNotEmpty);
        expect(efforts(), everyElement(level));
      }
      // 'auto' with nothing in the config: nothing about thinking is sent.
      expect(c.setThinking('auto'), isTrue);
      plain();
      await c.run('go');
      expect(model.requests.every((r) => !r.containsKey('reasoning_effort')), isTrue);
      c.dispose();
      final other = LocalAgentController(
        config(),
        autoStart: false,
        thinking: 'low',
        thinkingLevels: const ['off', 'high'],
      );
      expect(other.value.thinking, 'off', reason: 'not offered, no auto: the first level');
      other.dispose();
    });

    test('setThinkingLevels - a live chat offers other levels: no rebuild, a level no longer '
        'offered becomes auto, nothing sent until the next run', () async {
      plain();
      final c = LocalAgentController(config(), thinkingLevels: const ['auto', 'low', 'high']);
      await _until(() => c.value.isReady, 'the agent to be built');
      final agent = c.agent;
      expect(agent, isNotNull);
      expect(c.setThinking('high'), isTrue);
      var told = 0;
      c.addListener(() => told += 1);
      // Still offered: kept.
      c.setThinkingLevels(['auto', 'off', 'high']);
      expect(c.value.thinkingLevels, ['auto', 'off', 'high']);
      expect(c.value.thinking, 'high');
      expect(told, 1);
      // The same levels again (another order, an unknown entry): nothing changes.
      final same = c.value;
      c.setThinkingLevels(['high', 'off', 'auto', 'bogus']);
      expect(identical(c.value, same), isTrue);
      expect(told, 1);
      // No longer offered: 'auto'. Nothing was run, the agent is the same one.
      c.setThinkingLevels(['auto', 'low']);
      expect(c.value.thinking, 'auto');
      expect(c.value.thinkingLevels, ['auto', 'low']);
      expect(model.requests, isEmpty, reason: 'nothing sent');
      expect(identical(c.agent, agent), isTrue, reason: 'no rebuild');
      expect(c.setThinking('high'), isFalse, reason: 'the old level is refused now');
      // Without 'auto' among them: the first level offered.
      c.setThinkingLevels(['medium', 'high']);
      expect(c.value.thinking, 'medium');
      // An update whose options carry the SAME levels as before does not undo it.
      c.update(
        c.config,
        rebuild: false,
        options: const ThinkingOptions(thinkingLevels: ['auto', 'low', 'high']),
      );
      expect(c.value.thinkingLevels, ['medium', 'high']);
      // A new value of the option is followed.
      c.update(
        c.config,
        rebuild: false,
        options: const ThinkingOptions(thinkingLevels: ['auto', 'off']),
      );
      expect(c.value.thinkingLevels, ['auto', 'off']);
      expect(c.value.thinking, 'auto');
      // One level offered at a time (`thinking` + `[thinking]`): taken live.
      c.update(
        c.config,
        rebuild: false,
        options: const ThinkingOptions(thinking: 'high', thinkingLevels: ['high']),
      );
      expect(c.value.thinking, 'high');
      expect(c.value.thinkingLevels, ['high']);
      expect(identical(c.agent, agent), isTrue, reason: 'no rebuild');
      await c.run('go');
      expect(efforts(), isNotEmpty);
      expect(efforts(), everyElement('high'));
      c.dispose();
      final frozen = c.value;
      c.setThinkingLevels(['low']);
      expect(identical(c.value, frozen), isTrue, reason: 'nothing after dispose');
    });
  });

  group('the hooks of a run', () {
    late List<String> heard;

    LocalAgentController hooked(AgentConfig c, {bool broken = false}) => LocalAgentController(
      c,
      onEvent: (e) => e is RunStartEvent ? heard.add('event ${e.runId}') : null,
      onRunEvent: (e, run) {
        if (e is RunStartEvent) heard.add('run event ${run.runId} in ${run.sessionId}');
        if (broken) throw StateError('a bad host handler');
      },
      onRunEnd: (run) {
        heard.add('end ${run.runId} in ${run.sessionId}');
        if (broken) throw StateError('a bad host handler');
      },
    );

    setUp(() => heard = []);

    Future<LocalAgentController> built(AgentConfig c, {bool broken = false}) async {
      final controller = hooked(c, broken: broken);
      await _until(() => controller.value.isReady, 'the agent to be built');
      return controller;
    }

    test('each run\'s events carry its id, after onEvent; then its end', () async {
      model.use({
        'rules': <Object?>[],
        'fallback': {'text': 'Hello.'},
      });
      final c = await built(config());
      final s = c.value.sessionId;
      final first = (await c.run('One.'))!.runId;
      final second = (await c.run('Two.'))!.runId;
      expect(first, isNot(second));
      expect(heard, [
        'event $first',
        'run event $first in $s',
        'end $first in $s',
        'event $second',
        'run event $second in $s',
        'end $second in $s',
      ]);
      c.dispose();
    });

    test('handlers that throw leave the run and the other handlers alone', () async {
      model.use({
        'rules': <Object?>[],
        'fallback': {'text': 'Hello.'},
      });
      final c = await built(config(), broken: true);
      final result = await c.run('One.');
      expect(result?.finalText, 'Hello.');
      expect(c.value.status, 'ready');
      expect(heard.last, 'end ${result!.runId} in ${c.value.sessionId}');
      c.dispose();
    });

    test('a run that failed ends too, and one that was stopped', () async {
      final held = _Held()..fails = true;
      final c = await built(AgentConfig(model: held, planning: false, synthesize: false));
      await c.run('Fail.');
      expect(c.value.messages.last.content, 'Error: no');
      expect(heard.where((h) => h.startsWith('end ')), hasLength(1));
      heard.clear();
      held
        ..fails = false
        ..gate = Completer<void>();
      final before = held.calls;
      final run = c.run('Wait.');
      await _until(() => held.calls > before, 'the call');
      expect(heard.where((h) => h.startsWith('end ')), isEmpty);
      c.stop();
      held.gate!.complete();
      expect((await run.timeout(const Duration(seconds: 20)))?.stopped, isTrue);
      expect(heard.where((h) => h.startsWith('end ')), hasLength(1));
      c.dispose();
    });

    test(
      'a run of a chat that was left, and of a controller disposed, ends for the host',
      () async {
        model.use({
          'rules': <Object?>[],
          'fallback': {'text': 'Too late.', 'hold': true},
        });
        final c = await built(config());
        final old = c.value.sessionId;
        var run = c.run('A question.');
        await model.waitForRequests(1);
        c.loadChat('other', messages: const []);
        await run.timeout(const Duration(seconds: 20));
        expect(heard.last, endsWith(' in $old'));
        expect(heard.last, startsWith('end '));
        heard.clear();
        run = c.run('Another.');
        await model.waitForRequests(2);
        c.dispose();
        await run.timeout(const Duration(seconds: 20));
        model.release();
        expect(heard.last, 'end ${heard.first.split(' ')[1]} in other');
      },
    );

    test('a run ends before the follow-up it starts begins', () async {
      final held = _Held()
        ..gate = Completer<void>()
        ..gateOn = 'SYNTHESIZER';
      final c = await built(AgentConfig(model: held, planning: false, synthesize: true));
      final run = c.run('One.');
      await _until(() => held.waiting, 'the final answer to be asked for');
      // Said while the final answer is written: the run never shows it to the model.
      expect(c.send('and then this'), isTrue);
      held.gate!.complete();
      await run.timeout(const Duration(seconds: 20));
      await _until(() => heard.where((h) => h.startsWith('end ')).length == 2, 'the follow-up');
      final kinds = [for (final h in heard) h.split(' in ').first];
      final first = kinds.first.split(' ').last;
      final next = kinds.indexWhere((h) => h.startsWith('event ') && h != 'event $first');
      expect(next, greaterThan(kinds.indexOf('end $first')));
      c.dispose();
    });
  });
}
