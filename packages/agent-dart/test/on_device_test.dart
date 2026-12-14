// A model on the device (`providers/on_device.dart`) against a FAKE runtime - scripted pieces,
// progress, a failed load, a stop, an unload. No model file is downloaded here, ever. Also the
// model's own window (`context_window.dart`): a port of the browser core's
// `tests/context-window.test.ts`, with the fake runtime in WebLLM's place.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

/// What a test scripts for one generation.
typedef Script = Stream<OnDeviceChunk> Function(OnDeviceRequest request, FakeSession session);

class FakeSession extends OnDeviceSession {
  FakeSession(this.runtime, this.modelId, this.window);
  final FakeRuntime runtime;
  final String modelId;
  final int? window;
  final requests = <OnDeviceRequest>[];
  var running = 0;
  var maxRunning = 0;
  var cancelled = 0;
  var unloaded = 0;

  @override
  int? get contextWindowTokens => window;

  @override
  Stream<OnDeviceChunk> generate(OnDeviceRequest request) {
    requests.add(request);
    late final StreamController<OnDeviceChunk> out;
    StreamSubscription<OnDeviceChunk>? sub;
    out = StreamController<OnDeviceChunk>(
      onListen: () {
        running += 1;
        if (running > maxRunning) maxRunning = running;
        sub = runtime
            .script(request, this)
            .listen(
              out.add,
              onError: out.addError,
              onDone: () {
                running -= 1;
                out.close();
              },
            );
      },
      onCancel: () {
        // A stop: the runtime must not go on writing.
        if (!out.isClosed) {
          running -= 1;
          cancelled += 1;
        }
        return sub?.cancel();
      },
    );
    return out.stream;
  }

  @override
  Future<void> unload() async {
    unloaded += 1;
    if (runtime.unloadFails) throw StateError('the runtime could not free it');
  }
}

class FakeRuntime extends OnDeviceRuntime {
  FakeRuntime({Script? script, this.window = 4096, this.canRun = true})
    : script = script ?? ((_, _) => Stream.fromIterable(const [OnDeviceChunk.text('ok')]));
  Script script;
  int? window;
  bool canRun;
  bool unloadFails = false;

  /// A load waits on this when set (a download under way).
  Completer<void>? gate;
  Object? failure;
  final loads = <({String modelId, OnDeviceLoadOptions options})>[];
  final sessions = <FakeSession>[];

  @override
  String get name => 'fake';
  @override
  bool get supported => canRun;
  @override
  String get unsupportedMessage => 'No GPU here.';

  @override
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options) async {
    loads.add((modelId: modelId, options: options));
    options.onProgress?.call(const OnDeviceLoadProgress(0.25, 'Downloading'));
    await gate?.future;
    final err = failure;
    if (err != null) throw err;
    options.onProgress?.call(const OnDeviceLoadProgress(1, 'Ready'));
    final session = FakeSession(this, modelId, options.contextWindowTokens ?? window);
    sessions.add(session);
    return session;
  }
}

Stream<OnDeviceChunk> pieces(List<String> texts) =>
    Stream.fromIterable([for (final t in texts) OnDeviceChunk.text(t)]);

ModelCallOptions ask(String text, {AbortSignal? signal, String? system}) =>
    ModelCallOptions(system: system, messages: [ModelMessage.user(text)], abortSignal: signal);

/// The stage of a call, read from the role phrase of its system prompt.
String stageOf(OnDeviceRequest r) {
  final system = r.messages.first.role == 'system' ? r.messages.first.text : '';
  for (final s in const ['PLANNER', 'EXECUTOR', 'REPLANNER', 'SYNTHESIZER']) {
    if (system.contains('You are the $s')) return s.toLowerCase();
  }
  return 'other';
}

/// A runtime that answers as an agent's stages expect on the prompted path.
Script agentScript({String executor = 'Done.'}) => (request, _) {
  final stage = stageOf(request);
  if (stage == 'planner') {
    return pieces([
      jsonEncode({
        'reply': '',
        'plan': ['Look it up'],
      }),
    ]);
  }
  return pieces([stage == 'executor' ? executor : 'Done.']);
};

void main() {
  group('the load', () {
    test('guard: nothing is loaded until asked - not by building the model', () async {
      final rt = FakeRuntime();
      final model = OnDeviceLanguageModel(rt, 'tiny');
      await createOnDeviceModel(rt, 'tiny', preload: false);
      await pumpEventQueue();
      expect(rt.loads, isEmpty, reason: 'a download starts only on a load or a first call');
      expect(model.loaded, isFalse);
      expect(model.provider, 'on-device.fake');
      expect(model.modelId, 'tiny');
    });

    test('createOnDeviceModel loads at once, with the progress told', () async {
      final rt = FakeRuntime();
      final seen = <String>[];
      final model = await createOnDeviceModel(
        rt,
        'tiny',
        onProgress: (r) => seen.add('${r.progress} ${r.text}'),
        contextWindowTokens: 8192,
      );
      expect(model.loaded, isTrue);
      expect(seen, ['0.25 Downloading', '1.0 Ready']);
      expect(rt.loads.single.modelId, 'tiny');
      expect(rt.loads.single.options.contextWindowTokens, 8192);
      expect(model.contextWindowTokens, 8192);
    });

    test('a lazy model loads on its first call, once', () async {
      final rt = FakeRuntime(script: (_, _) => pieces(['Hel', 'lo']));
      final model = OnDeviceLanguageModel(rt, 'tiny');
      final a = await model.doGenerate(ask('hi'));
      final b = await model.doGenerate(ask('again'));
      expect(a.text, 'Hello');
      expect(b.text, 'Hello');
      expect(rt.loads, hasLength(1));
    });

    test('two loads at once share one download', () async {
      final rt = FakeRuntime()..gate = Completer<void>();
      final model = OnDeviceLanguageModel(rt, 'tiny');
      final first = model.load();
      final second = model.load();
      rt.gate!.complete();
      await Future.wait([first, second]);
      expect(rt.loads, hasLength(1));
      await model.load();
      expect(rt.loads, hasLength(1), reason: 'a loaded model is not loaded again');
    });

    test('a failed load is an error, and the next load tries again', () async {
      final rt = FakeRuntime()..failure = StateError('disk full');
      final model = OnDeviceLanguageModel(rt, 'tiny');
      await expectLater(model.load(), throwsA(isA<StateError>()));
      expect(model.loaded, isFalse);
      await expectLater(model.doGenerate(ask('hi')), throwsA(isA<StateError>()));
      rt.failure = null;
      expect((await model.doGenerate(ask('hi'))).text, 'ok');
      expect(rt.loads, hasLength(3));
    });

    test('guard: a device that cannot run it is told so, and the runtime is never asked', () async {
      final rt = FakeRuntime(canRun: false);
      final model = OnDeviceLanguageModel(rt, 'tiny');
      await expectLater(
        model.load(),
        throwsA(isA<UnsupportedError>().having((e) => e.message, 'message', 'No GPU here.')),
      );
      await expectLater(model.doGenerate(ask('hi')), throwsA(isA<UnsupportedError>()));
      await expectLater(createOnDeviceModel(rt, 'tiny'), throwsA(isA<UnsupportedError>()));
      expect(rt.loads, isEmpty);
    });
  });

  group('the unload', () {
    test('frees the model; the next call loads it again', () async {
      final rt = FakeRuntime();
      final model = await createOnDeviceModel(rt, 'tiny');
      await model.unload();
      expect(rt.sessions.single.unloaded, 1);
      expect(model.loaded, isFalse);
      await model.unload();
      expect(rt.sessions.single.unloaded, 1, reason: 'freed once');
      expect((await model.doGenerate(ask('hi'))).text, 'ok');
      expect(rt.loads, hasLength(2));
      await unloadOnDeviceModel(model);
      expect(rt.sessions.last.unloaded, 1);
    });

    test(
      'guard: unloaded while it loads - the load is dropped and what it built is freed',
      () async {
        final rt = FakeRuntime()..gate = Completer<void>();
        final seen = <double>[];
        final model = OnDeviceLanguageModel(rt, 'tiny', onProgress: (r) => seen.add(r.progress));
        final loading = model.load();
        final failed = expectLater(loading, throwsA(isA<OnDeviceUnloadedError>()));
        await pumpEventQueue();
        await model.unload();
        expect(
          rt.loads.single.options.abortSignal!.aborted,
          isTrue,
          reason: 'the download is told',
        );
        rt.gate!.complete();
        await failed;
        expect(model.loaded, isFalse);
        expect(rt.sessions.single.unloaded, 1, reason: 'no model left in memory behind our back');
        expect(seen, [0.25], reason: 'a dropped load reports no more progress');
      },
    );

    test('a runtime that fails to free it does not fail the unload', () async {
      final rt = FakeRuntime()..unloadFails = true;
      final model = await createOnDeviceModel(rt, 'tiny');
      await model.unload();
      expect(model.loaded, isFalse);
      await unloadOnDeviceModel(FakeCloud());
    });
  });

  group('a generation', () {
    test('streams the pieces, then one finish with the usage the runtime counted', () async {
      final rt = FakeRuntime(
        script: (_, _) => Stream.fromIterable(const [
          OnDeviceChunk(reasoning: 'hm'),
          OnDeviceChunk.text('Hel'),
          OnDeviceChunk.text('lo'),
          OnDeviceChunk(finishReason: 'length', inputTokens: 7, outputTokens: 2),
        ]),
      );
      final model = OnDeviceLanguageModel(rt, 'tiny');
      final parts = await model.doStream(ask('hi')).toList();
      expect(parts.whereType<TextDeltaPart>().map((p) => p.text), ['Hel', 'lo']);
      expect(parts.whereType<ReasoningDeltaPart>().single.text, 'hm');
      final finish = parts.last as FinishPart;
      expect(parts.whereType<FinishPart>(), hasLength(1));
      expect(finish.finishReason, 'length');
      expect(finish.usage.inputTokens, 7);
      expect(finish.usage.outputTokens, 2);
      expect(finish.usage.totalTokens, 9);
    });

    test('guard: a runtime that counts nothing is estimated, so token limits still hold', () async {
      final rt = FakeRuntime(script: (_, _) => pieces(['The committee reviews the budget.']));
      final model = OnDeviceLanguageModel(rt, 'tiny');
      final r = await model.doGenerate(ask('What does the committee do?', system: 'Be brief.'));
      expect(r.finishReason, 'stop');
      expect(
        r.usage.inputTokens,
        estimateTokens('Be brief.') + estimateTokens('What does the committee do?'),
      );
      expect(r.usage.outputTokens, estimateTokens('The committee reviews the budget.'));
      expect(r.usage.outputTokens, greaterThan(0));
    });

    test(
      'the request: system first, text turns, a tool turn written out, caps passed on',
      () async {
        final rt = FakeRuntime();
        final model = OnDeviceLanguageModel(rt, 'tiny');
        await model.doGenerate(
          ModelCallOptions(
            system: 'You are terse.',
            messages: [
              ModelMessage.user('hi'),
              const ModelMessage('assistant', [
                ReasoningPart('thinking'),
                TextPart('calling'),
                ToolCallPart(toolCallId: 'c1', toolName: 'echo', input: {'v': 'z'}),
              ]),
              const ModelMessage('tool', [
                ToolResultPart(
                  toolCallId: 'c1',
                  toolName: 'echo',
                  output: ToolResultOutput('text', 'echo:z'),
                ),
              ]),
            ],
            maxOutputTokens: 64,
            temperature: 0.2,
            responseFormat: const JsonResponseFormat(schema: {'type': 'object'}),
          ),
        );
        final request = rt.sessions.single.requests.single;
        expect(
          [for (final m in request.messages) '${m.role}: ${m.text}'],
          [
            'system: You are terse.',
            'user: hi',
            'assistant: calling\n[tool call] echo {"v":"z"}',
            'user: [tool result] echo echo:z',
          ],
        );
        expect(request.maxOutputTokens, 64);
        expect(request.temperature, 0.2);
        expect(request.jsonSchema, {'type': 'object'});
      },
    );

    test('native tools are refused in words, before anything loads', () async {
      final rt = FakeRuntime();
      final model = OnDeviceLanguageModel(rt, 'tiny');
      await expectLater(
        model.doGenerate(
          ModelCallOptions(
            messages: [ModelMessage.user('hi')],
            tools: const [
              ToolSpec(name: 'echo', inputSchema: {'type': 'object'}),
            ],
          ),
        ),
        throwsA(isA<UnsupportedError>().having((e) => e.message, 'message', contains('toolMode'))),
      );
      expect(rt.loads, isEmpty);
    });

    test('guard: one generation at a time - a second call waits for the first', () async {
      final gates = [Completer<void>(), Completer<void>()];
      var n = 0;
      final rt = FakeRuntime(
        script: (_, _) async* {
          final mine = n++;
          yield OnDeviceChunk.text('start$mine ');
          await gates[mine].future;
          yield OnDeviceChunk.text('end$mine');
        },
      );
      final model = await createOnDeviceModel(rt, 'tiny');
      final a = model.doGenerate(ask('one'));
      final b = model.doGenerate(ask('two'));
      await pumpEventQueue();
      expect(rt.sessions.single.requests, hasLength(1), reason: 'the second has not started');
      gates[0].complete();
      await a;
      await pumpEventQueue();
      expect(rt.sessions.single.requests, hasLength(2));
      gates[1].complete();
      expect((await b).text, 'start1 end1');
      expect(rt.sessions.single.maxRunning, 1);
    });

    test('a runtime error is the stream\'s error, and the next call still runs', () async {
      var n = 0;
      final rt = FakeRuntime(
        script: (_, _) async* {
          if (n++ == 0) {
            yield const OnDeviceChunk.text('par');
            throw StateError('out of memory');
          }
          yield const OnDeviceChunk.text('fine');
        },
      );
      final model = OnDeviceLanguageModel(rt, 'tiny');
      await expectLater(model.doGenerate(ask('hi')), throwsA(isA<StateError>()));
      expect((await model.doGenerate(ask('hi'))).text, 'fine');
    });
  });

  group('a stop', () {
    test('guard: an aborted call stops the runtime and ends with the abort reason', () async {
      final never = Completer<void>();
      final rt = FakeRuntime(
        script: (_, _) async* {
          yield const OnDeviceChunk.text('one ');
          await never.future;
          yield const OnDeviceChunk.text('never');
        },
      );
      final model = await createOnDeviceModel(rt, 'tiny');
      final abort = AbortController();
      final seen = <String>[];
      Object? error;
      final done = Completer<void>();
      model
          .doStream(ask('hi', signal: abort.signal))
          .listen(
            (p) {
              if (p is TextDeltaPart) seen.add(p.text);
            },
            onError: (Object e) => error = e,
            onDone: done.complete,
          );
      await pumpEventQueue();
      expect(seen, ['one ']);
      abort.abort();
      await done.future;
      expect(error, isA<AbortError>());
      expect(rt.sessions.single.cancelled, 1, reason: 'the runtime was told to stop writing');
      expect(rt.sessions.single.running, 0);
      // The model is free for the next call.
      rt.script = (_, _) => pieces(['next']);
      expect((await model.doGenerate(ask('again'))).text, 'next');
    });

    test('guard: a call aborted before it starts never reaches the runtime', () async {
      final rt = FakeRuntime();
      final model = OnDeviceLanguageModel(rt, 'tiny');
      await expectLater(
        model.doGenerate(ask('hi', signal: AbortSignal.aborted(TimeoutError()))),
        throwsA(isA<TimeoutError>()),
      );
      expect(rt.loads, isEmpty);
    });

    test('a call aborted while it waits its turn never starts', () async {
      final gate = Completer<void>();
      final rt = FakeRuntime(
        script: (_, _) async* {
          await gate.future;
          yield const OnDeviceChunk.text('first');
        },
      );
      final model = await createOnDeviceModel(rt, 'tiny');
      final a = model.doGenerate(ask('one'));
      final abort = AbortController();
      final b = expectLater(
        model.doGenerate(ask('two', signal: abort.signal)),
        throwsA(isA<AbortError>()),
      );
      await pumpEventQueue();
      abort.abort();
      await b;
      gate.complete();
      expect((await a).text, 'first');
      await pumpEventQueue();
      expect(rt.sessions.single.requests, hasLength(1));
      // And the queue is not stuck behind the call that never ran.
      rt.script = (_, _) => pieces(['third']);
      expect((await model.doGenerate(ask('three'))).text, 'third');
    });

    test('a listener that leaves stops the runtime too', () async {
      final never = Completer<void>();
      final rt = FakeRuntime(
        script: (_, _) async* {
          yield const OnDeviceChunk.text('one');
          await never.future;
        },
      );
      final model = await createOnDeviceModel(rt, 'tiny');
      final first = await model.doStream(ask('hi')).first;
      expect((first as TextDeltaPart).text, 'one');
      await pumpEventQueue();
      expect(rt.sessions.single.cancelled, 1);
      rt.script = (_, _) => pieces(['next']);
      expect((await model.doGenerate(ask('again'))).text, 'next');
    });
  });

  group('what the agent makes of it', () {
    test('selectToolMode: a model on the device takes tools through the prompt', () {
      final model = OnDeviceLanguageModel(FakeRuntime(), 'tiny');
      expect(selectToolMode(model), 'prompted');
      expect(selectToolMode(model, 'auto'), 'prompted');
      // An explicit mode always wins.
      expect(selectToolMode(model, 'native'), 'native');
      expect(selectToolMode(FakeCloud()), 'native');
    });

    test('a vision model on the device takes images; other ones and PDFs do not', () async {
      final rt = FakeRuntime(script: agentScript());
      final vision = OnDeviceLanguageModel(rt, 'Phi-3.5-vision-instruct-q4');
      final text = OnDeviceLanguageModel(rt, 'qwen3-0.6b');
      expect(supportsImages(vision), isTrue);
      expect(supportsPdf(vision), isFalse);
      expect(supportsImages(text), isFalse);
      expect(supportsPdf(text), isFalse);
      final agent = await createAgent(AgentConfig(model: vision, logLevel: 'silent'));
      expect(agent.capabilities.images, isTrue);
      expect(agent.capabilities.pdf, isFalse);
      expect(
        (await createAgent(AgentConfig(model: text, logLevel: 'silent'))).capabilities.images,
        isFalse,
      );
    });

    test(
      'contextWindowOf: the loaded window, the asked one before the load, none for a cloud',
      () async {
        final rt = FakeRuntime(window: 16384);
        expect(contextWindowOf(FakeCloud()), isNull);
        expect(contextWindowOf(null), isNull);
        final asked = OnDeviceLanguageModel(rt, 'tiny', contextWindowTokens: 8192);
        expect(contextWindowOf(asked), 8192);
        final bare = OnDeviceLanguageModel(rt, 'tiny');
        expect(contextWindowOf(bare), isNull, reason: 'not loaded, nothing asked: unknown');
        await bare.load();
        expect(contextWindowOf(bare), 16384);
        // A runtime that does not say: unknown, never zero.
        final silent = await createOnDeviceModel(FakeRuntime(window: null), 'tiny');
        expect(contextWindowOf(silent), isNull);
        expect(contextWindowOf(await createOnDeviceModel(FakeRuntime(window: 0), 'tiny')), isNull);
      },
    );

    test('fitCompactionToWindow caps the window and everything sized from it', () {
      const configured = CompactionConfig(contextWindowTokens: 8000, thresholdTokens: 6000);
      final fitted = fitCompactionToWindow(resolveCompaction(configured), configured, 4096);
      expect(fitted.contextWindowTokens, 4096);
      // A threshold set for a larger window comes down to 95% of the model's real one...
      expect(fitted.thresholdTokens, 3891);
      // ...and an unset one is the default share (85%) of it.
      final bare = fitCompactionToWindow(resolveCompaction(null), null, 4096);
      expect(bare.thresholdTokens, 3481);
      expect(fitted.clearToolResultsAfterTokens, 1024);
      expect(fitted.maxToolOutputChars, 4096);
      expect(fitted.keepToolResults, 1);
      // A larger model window does not raise what the host chose.
      final roomy = fitCompactionToWindow(resolveCompaction(configured), configured, 32768);
      expect(roomy.contextWindowTokens, 8000);
      // No known model window: the configuration stands as it is.
      final cloud = resolveCompaction(configured);
      expect(identical(fitCompactionToWindow(cloud, configured, null), cloud), isTrue);
      // "Never" stays never.
      const never = CompactionConfig(clearToolResultsAfterTokens: 0, maxToolOutputChars: 0);
      final kept = fitCompactionToWindow(resolveCompaction(never), never, 4096);
      expect(kept.clearToolResultsAfterTokens, 0);
      expect(kept.maxToolOutputChars, 0);
      // The ratio follows the window of the model that is really loaded.
      const ratio = CompactionConfig(thresholdRatio: 0.9);
      expect(fitCompactionToWindow(resolveCompaction(ratio), ratio, 4096).thresholdTokens, 3686);
    });

    test('guard: the agent never assumes more than the window of a model on the device', () async {
      Future<OnDeviceLanguageModel> local(int window) =>
          createOnDeviceModel(FakeRuntime(script: agentScript(), window: window), 'tiny');
      final agent = await createAgent(
        AgentConfig(
          model: await local(4096),
          compaction: const CompactionConfig(contextWindowTokens: 8000, thresholdTokens: 6000),
          logLevel: 'silent',
        ),
      );
      expect(agent.contextWindowTokens, 4096);
      // Without any compaction config the model's window is used too.
      final bare = await createAgent(AgentConfig(model: await local(32768), logLevel: 'silent'));
      expect(bare.contextWindowTokens, 32768);
      // A cloud model keeps the configured window.
      final cloud = await createAgent(
        AgentConfig(
          model: FakeCloud(),
          compaction: const CompactionConfig(contextWindowTokens: 8000),
          logLevel: 'silent',
        ),
      );
      expect(cloud.contextWindowTokens, 8000);
      // The smallest window of the models in play governs: a planner on the device, the rest
      // in the cloud.
      final mixed = await createAgent(
        AgentConfig(model: FakeCloud(), planner: await local(2048), logLevel: 'silent'),
      );
      expect(mixed.contextWindowTokens, 2048);
    });

    test('auto tool selection searches once tool definitions would crowd the window', () async {
      AgentTool wordy(int i) => defineTool(
        description: 'Tool $i. ${'Explains at length what it does and when to call it. ' * 12}',
        inputSchema: {
          'type': 'object',
          'properties': {
            'query': {'type': 'string', 'description': 'What to look for, in detail. ' * 6},
            'limit': {'type': 'number', 'description': 'How many results to return at most.'},
          },
          'required': ['query'],
        },
        execute: (_, _) => 'ok',
      );
      final tools = {for (var i = 0; i < 8; i++) 'tool_$i': wordy(i)};
      Future<Agent> on(LanguageModel model) =>
          createAgent(AgentConfig(model: model, tools: tools, logLevel: 'silent'));
      final small = await on(await createOnDeviceModel(FakeRuntime(window: 4096), 'tiny'));
      expect(small.toolStrategy, 'search', reason: 'eight wordy tools fill a quarter of 4k');
      final roomy = await on(await createOnDeviceModel(FakeRuntime(window: 32768), 'tiny'));
      expect(roomy.toolStrategy, 'all');
      expect((await on(FakeCloud())).toolStrategy, 'all');
    });

    test('a whole run on the device: a plan, a prompted tool call, the answer', () async {
      var executorCalls = 0;
      final rt = FakeRuntime(
        script: (request, _) {
          switch (stageOf(request)) {
            case 'planner':
              return pieces([
                jsonEncode({
                  'reply': '',
                  'plan': ['Look up the weather'],
                }),
              ]);
            case 'executor':
              executorCalls += 1;
              return pieces([
                executorCalls == 1
                    ? '{"reply":"","actions":[{"tool":"lookup","args":{"query":"weather"}}]}'
                    : '{"reply":"It is sunny.","actions":[]}',
              ]);
          }
          return pieces(['It is sunny today.']);
        },
      );
      final calls = <Object?>[];
      final agent = await createAgent(
        AgentConfig(
          model: OnDeviceLanguageModel(rt, 'tiny'),
          tools: {
            'lookup': defineTool(
              description: 'Look something up.',
              readOnly: true,
              inputSchema: const {
                'type': 'object',
                'properties': {
                  'query': {'type': 'string'},
                },
                'required': ['query'],
              },
              execute: (input, _) {
                calls.add(input);
                return 'sunny';
              },
            ),
          },
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      final result = await agent.run('What is the weather?', RunOptions(onEvent: events.add));
      expect(calls, [
        {'query': 'weather'},
      ]);
      expect(result.finalText, isNotEmpty);
      expect(rt.loads, hasLength(1), reason: 'the first call loaded the model');
      // No call was offered native tools: they went through the prompt.
      expect(rt.sessions.single.maxRunning, 1);
      expect(agent.usage.totalTokens, greaterThan(0), reason: 'the estimate was counted');
    });

    test('a prompt the model refuses for length surfaces as the clear error', () async {
      final rt = FakeRuntime(
        script: (request, _) {
          if (stageOf(request) == 'executor') {
            return Stream.error(StateError('Prompt tokens exceed context window size'));
          }
          return agentScript()(request, FakeSession(FakeRuntime(), 'x', null));
        },
      );
      final model = OnDeviceLanguageModel(rt, 'tiny');
      final overflow = contextOverflowOf(StateError('context length exceeded'), model);
      expect(overflow, isA<ContextWindowExceededError>());
      final agent = await createAgent(
        AgentConfig(
          model: model,
          tools: {
            'lookup': defineTool(
              description: 'Look something up.',
              inputSchema: const {'type': 'object'},
              execute: (_, _) => 'ok',
            ),
          },
          maxIterations: 1,
          replan: false,
          logLevel: 'silent',
        ),
      );
      final events = <AgentEvent>[];
      await agent.run('Look up the weather in Paris', RunOptions(onEvent: events.add));
      final errors = [
        for (final e in events)
          if (e.toJson()['type'] == 'error') '${e.toJson()['error']}',
      ];
      expect(errors, isNotEmpty);
      expect(errors.first, contains('no longer fits the context window of "tiny'));
    });
  });
}

/// A model that is NOT on the device.
class FakeCloud extends LanguageModel {
  @override
  String get provider => 'openai.chat';
  @override
  String get modelId => 'gpt-test';
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) => Stream.fromIterable(const [
    TextDeltaPart('ok'),
    FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 1, outputTokens: 1)),
  ]);
}
