// The runtime against a FAKE engine (a scripted `LlamaBinding`): no native code, no model file,
// no network. What is tested is this package's own part - where a model comes from, how it is
// started, the session's rules - and that the Dart core's on-device model and agent run over it.
// The real engine is `real_model_test.dart`'s business.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter_llamadart/src/binding.dart';
import 'package:dudko_agent_flutter_llamadart/src/download.dart';
import 'package:dudko_agent_flutter_llamadart/src/runtime.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

typedef Script = Stream<LlamaBindingChunk> Function(LlamaBindingRequest request);

Stream<LlamaBindingChunk> pieces(List<String> texts, {int? prompt, int? completion}) =>
    Stream.fromIterable([
      for (final t in texts) LlamaBindingChunk(text: t),
      LlamaBindingChunk(finishReason: 'stop', promptTokens: prompt, completionTokens: completion),
    ]);

class FakeModel implements LlamaBindingModel {
  FakeModel(this.binding, this.path, this.params);
  final FakeBinding binding;
  final String path;
  final LlamaLoadParams params;
  final requests = <LlamaBindingRequest>[];
  final log = <String>[];
  var running = 0;
  var maxRunning = 0;
  var cancelled = 0;
  var disposed = 0;

  @override
  int? get contextSize => params.contextSize ?? binding.window;

  @override
  Stream<LlamaBindingChunk> generate(LlamaBindingRequest request) {
    requests.add(request);
    late final StreamController<LlamaBindingChunk> out;
    StreamSubscription<LlamaBindingChunk>? sub;
    out = StreamController<LlamaBindingChunk>(
      onListen: () {
        running += 1;
        if (running > maxRunning) maxRunning = running;
        log.add('start');
        sub = binding
            .script(request)
            .listen(
              out.add,
              onError: out.addError,
              onDone: () {
                running -= 1;
                log.add('done');
                out.close();
              },
            );
      },
      onCancel: () async {
        if (!out.isClosed) {
          // The engine takes a moment to stop writing.
          await Future<void>.delayed(const Duration(milliseconds: 5));
          running -= 1;
          cancelled += 1;
          log.add('cancelled');
        }
        await sub?.cancel();
      },
    );
    return out.stream;
  }

  @override
  Future<void> dispose() async {
    disposed += 1;
    log.add('disposed');
  }
}

class FakeBinding implements LlamaBinding {
  FakeBinding({Script? script, this.window = 2048})
    : script = script ?? ((_) => pieces(const ['ok']));
  Script script;
  int window;
  Completer<void>? gate;
  final models = <FakeModel>[];

  @override
  Future<LlamaBindingModel> load(String path, LlamaLoadParams params) async {
    final model = FakeModel(this, path, params);
    models.add(model);
    await gate?.future;
    return model;
  }
}

OnDeviceRequest ask(String text, {AbortSignal? signal, String? system}) => OnDeviceRequest(
  messages: [if (system != null) OnDeviceMessage('system', system), OnDeviceMessage('user', text)],
  abortSignal: signal,
);

ModelCallOptions call(String text, {AbortSignal? signal}) =>
    ModelCallOptions(messages: [ModelMessage.user(text)], abortSignal: signal);

Future<String> textOf(Stream<OnDeviceChunk> stream) async =>
    (await stream.toList()).map((c) => c.text).join();

void main() {
  late Directory dir;
  late File gguf;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('llamadart-runtime-');
    gguf = File(p.join(dir.path, 'tiny.gguf'))..writeAsStringSync('GGUF');
  });
  tearDown(() => dir.deleteSync(recursive: true));

  LlamaOnDeviceRuntime runtime(
    FakeBinding binding, {
    Map<String, LlamaModelSource> models = const {},
    ModelDownloadPolicy? download,
    LlamaRuntimeSettings settings = const LlamaRuntimeSettings(),
    http.Client Function()? httpClient,
    bool supported = true,
  }) => LlamaOnDeviceRuntime(
    binding: binding,
    models: models,
    download: download,
    settings: settings,
    httpClient: httpClient,
    supported: supported,
  );

  group('where a model comes from', () {
    test('a file on the device is started as it is, with the progress told', () async {
      final binding = FakeBinding();
      final seen = <String>[];
      final session = await runtime(binding).load(
        gguf.path,
        OnDeviceLoadOptions(onProgress: (r) => seen.add('${r.progress} ${r.text}')),
      );
      expect(binding.models.single.path, gguf.path);
      expect(seen, ['0.9 Starting the model', '1.0 Ready']);
      expect(session.contextWindowTokens, 2048);
    });

    test('a name of the host, and a file: address, are the file they stand for', () async {
      final binding = FakeBinding();
      final rt = runtime(binding, models: {'tiny': LlamaModelSource.file(gguf.path)});
      await rt.load('tiny', const OnDeviceLoadOptions());
      await rt.load(gguf.uri.toString(), const OnDeviceLoadOptions());
      expect(binding.models.map((m) => m.path), [gguf.path, gguf.path]);
    });

    test('a file that is not there is an error, and the engine is not asked', () async {
      final binding = FakeBinding();
      await expectLater(
        runtime(binding).load(p.join(dir.path, 'none.gguf'), const OnDeviceLoadOptions()),
        throwsA(isA<StateError>()),
      );
      expect(binding.models, isEmpty);
    });

    test('guard: without a download policy an address is refused - nothing is fetched', () async {
      final binding = FakeBinding();
      var clients = 0;
      final rt = runtime(
        binding,
        httpClient: () {
          clients += 1;
          return MockClient((_) async => http.Response('GGUF', 200));
        },
      );
      await expectLater(
        rt.load('https://models.example/tiny.gguf', const OnDeviceLoadOptions()),
        throwsA(isA<ModelDownloadError>()),
      );
      expect(clients, 0);
      expect(binding.models, isEmpty);
    });

    test('an address is downloaded under the policy, then started from the file', () async {
      final binding = FakeBinding();
      final body = utf8.encode('GGUF' * 100);
      final models = Directory(p.join(dir.path, 'models'));
      final requests = <Uri>[];
      final rt = runtime(
        binding,
        models: {
          'remote': LlamaModelSource.url(
            Uri.parse('https://models.example/repo/tiny.gguf'),
            sha256: sha256.convert(body).toString(),
          ),
        },
        download: ModelDownloadPolicy(
          directory: models.path,
          maxBytes: 1 << 20,
          allowedHosts: {'models.example'},
        ),
        httpClient: () => MockClient((request) async {
          requests.add(request.url);
          return http.Response.bytes(body, 200);
        }),
      );
      final seen = <OnDeviceLoadProgress>[];
      await rt.load('remote', OnDeviceLoadOptions(onProgress: seen.add));
      final path = binding.models.single.path;
      expect(p.isWithin(models.path, path), isTrue);
      expect(File(path).readAsBytesSync(), body);
      expect(requests, hasLength(1));
      expect(seen.first.text, startsWith('Downloading the model'));
      expect(
        seen.where((r) => r.text.startsWith('Downloading')).every((r) => r.progress <= 0.9),
        isTrue,
      );
      final shares = [for (final r in seen) r.progress];
      expect(shares, orderedEquals([...shares]..sort()), reason: 'the bar never goes back');
      expect(seen.last.progress, 1);

      // The second load finds the file: no request.
      await rt.load('remote', const OnDeviceLoadOptions());
      expect(requests, hasLength(1));
    });

    test('guard: a download the policy refuses never reaches the engine', () async {
      final body = utf8.encode('GGUF' * 100);
      for (final (address, sum, code) in [
        ('http://models.example/tiny.gguf', null, 'insecure_url'),
        ('https://other.example/tiny.gguf', null, 'host_not_allowed'),
        ('https://models.example/tiny.gguf', 'a' * 64, 'checksum_mismatch'),
      ]) {
        final binding = FakeBinding();
        final rt = runtime(
          binding,
          models: {'m': LlamaModelSource.url(Uri.parse(address), sha256: sum)},
          download: ModelDownloadPolicy(
            directory: p.join(dir.path, 'models'),
            maxBytes: 1 << 20,
            allowedHosts: {'models.example'},
          ),
          httpClient: () => MockClient((_) async => http.Response.bytes(body, 200)),
        );
        await expectLater(
          rt.load('m', const OnDeviceLoadOptions()),
          throwsA(isA<ModelDownloadError>().having((e) => e.code, 'code', code)),
        );
        expect(binding.models, isEmpty, reason: address);
      }
    });

    test('guard: a platform without the engine is told so, and nothing is asked', () async {
      final binding = FakeBinding();
      final rt = runtime(binding, supported: false);
      expect(rt.supported, isFalse);
      await expectLater(
        rt.load(gguf.path, const OnDeviceLoadOptions()),
        throwsA(isA<UnsupportedError>()),
      );
      final model = OnDeviceLanguageModel(rt, gguf.path);
      await expectLater(
        model.load(),
        throwsA(isA<UnsupportedError>().having((e) => e.message, 'message', rt.unsupportedMessage)),
      );
      expect(binding.models, isEmpty);
      expect(runtime(binding).name, 'llamadart');
      expect(model.provider, 'on-device.llamadart');
    });
  });

  group('the window', () {
    test('the window asked for wins over the settings; the model says what it runs with', () async {
      final binding = FakeBinding();
      final rt = runtime(
        binding,
        settings: const LlamaRuntimeSettings(contextSize: 1024, threads: 2, gpuLayers: 0),
      );
      final a = await rt.load(gguf.path, const OnDeviceLoadOptions());
      final b = await rt.load(gguf.path, const OnDeviceLoadOptions(contextWindowTokens: 512));
      expect(binding.models[0].params.contextSize, 1024);
      expect(binding.models[0].params.threads, 2);
      expect(binding.models[0].params.gpuLayers, 0);
      expect(a.contextWindowTokens, 1024);
      expect(b.contextWindowTokens, 512);
    });

    test('the core reads the loaded model\'s window', () async {
      final binding = FakeBinding(window: 3000);
      final model = await createOnDeviceModel(runtime(binding), gguf.path);
      expect(model.contextWindowTokens, 3000);
      expect(contextWindowOf(model), 3000);
    });
  });

  group('a generation', () {
    test('the turns, the caps and the schema reach the engine; the pieces come back', () async {
      final binding = FakeBinding(
        script: (_) => Stream.fromIterable(const [
          LlamaBindingChunk(thinking: 'hm'),
          LlamaBindingChunk(text: 'Hel'),
          LlamaBindingChunk(text: 'lo'),
          LlamaBindingChunk(finishReason: 'length', promptTokens: 11, completionTokens: 2),
        ]),
      );
      final session = await runtime(binding).load(gguf.path, const OnDeviceLoadOptions());
      const schema = {'type': 'object'};
      final chunks = await session
          .generate(
            const OnDeviceRequest(
              messages: [
                OnDeviceMessage('system', 'Be brief.'),
                OnDeviceMessage('user', 'hi'),
                OnDeviceMessage('assistant', 'yes?'),
                OnDeviceMessage('user', 'again'),
              ],
              maxOutputTokens: 64,
              temperature: 0.2,
              jsonSchema: schema,
            ),
          )
          .toList();
      final request = binding.models.single.requests.single;
      expect(request.messages.map((m) => '${m.role}:${m.text}'), [
        'system:Be brief.',
        'user:hi',
        'assistant:yes?',
        'user:again',
      ]);
      expect(request.maxTokens, 64);
      expect(request.temperature, 0.2);
      expect(request.jsonSchema, schema);
      expect(request.enableThinking, isFalse);
      expect(chunks.map((c) => c.reasoning).join(), 'hm');
      expect(chunks.map((c) => c.text).join(), 'Hello');
      expect(chunks.last.finishReason, 'length');
      expect(chunks.last.inputTokens, 11);
      expect(chunks.last.outputTokens, 2);
    });

    test('the schema is not sent when the host turned the grammar off', () async {
      final binding = FakeBinding();
      final session = await runtime(
        binding,
        settings: const LlamaRuntimeSettings(constrainJson: false, enableThinking: true),
      ).load(gguf.path, const OnDeviceLoadOptions());
      await session
          .generate(
            const OnDeviceRequest(
              messages: [OnDeviceMessage('user', 'hi')],
              jsonSchema: {'type': 'object'},
            ),
          )
          .drain<void>();
      expect(binding.models.single.requests.single.jsonSchema, isNull);
      expect(binding.models.single.requests.single.enableThinking, isTrue);
    });

    test('the core\'s model streams it, with the engine\'s own token counts', () async {
      final binding = FakeBinding(
        script: (_) => pieces(const ['Hel', 'lo'], prompt: 9, completion: 2),
      );
      final model = await createOnDeviceModel(runtime(binding), gguf.path, preload: false);
      final result = await model.doGenerate(call('hi'));
      expect(result.text, 'Hello');
      expect(result.usage.inputTokens, 9);
      expect(result.usage.outputTokens, 2);
      expect(result.finishReason, 'stop');
    });

    test('an engine error is the call\'s error, and the next call runs', () async {
      var fail = true;
      final binding = FakeBinding(
        script: (_) => fail ? Stream.error(StateError('out of memory')) : pieces(const ['ok']),
      );
      final session = await runtime(binding).load(gguf.path, const OnDeviceLoadOptions());
      await expectLater(session.generate(ask('hi')).drain<void>(), throwsA(isA<StateError>()));
      fail = false;
      expect(await textOf(session.generate(ask('hi'))), 'ok');
    });

    test('guard: one generation at a time - the next waits for the engine to let go', () async {
      final gates = [Completer<void>(), Completer<void>()];
      var n = 0;
      final binding = FakeBinding(
        script: (_) {
          final gate = gates[n++];
          return Stream.fromFuture(gate.future.then((_) => const LlamaBindingChunk(text: 'x')));
        },
      );
      final session = await runtime(binding).load(gguf.path, const OnDeviceLoadOptions());
      final model = binding.models.single;
      final first = textOf(session.generate(ask('one')));
      final second = textOf(session.generate(ask('two')));
      await pumpEventQueue();
      expect(model.requests, hasLength(1), reason: 'the second has not reached the engine');
      gates[0].complete();
      expect(await first, 'x');
      await pumpEventQueue();
      expect(model.requests, hasLength(2));
      gates[1].complete();
      expect(await second, 'x');
      expect(model.maxRunning, 1);
    });

    test('guard: a stopped generation is over in the engine before the next one starts', () async {
      final binding = FakeBinding(
        script: (r) => r.messages.last.text == 'long'
            ? Stream.periodic(
                const Duration(milliseconds: 1),
                (_) => const LlamaBindingChunk(text: '.'),
              )
            : pieces(const ['ok']),
      );
      final session = await runtime(binding).load(gguf.path, const OnDeviceLoadOptions());
      final model = binding.models.single;
      final sub = session.generate(ask('long')).listen((_) {});
      await Future<void>.delayed(const Duration(milliseconds: 10));
      unawaited(sub.cancel());
      expect(await textOf(session.generate(ask('short'))), 'ok');
      expect(model.log, ['start', 'cancelled', 'start', 'done']);
      expect(model.maxRunning, 1);
    });
  });

  group('a stop', () {
    Script endless() =>
        (_) => Stream.periodic(
          const Duration(milliseconds: 1),
          (_) => const LlamaBindingChunk(text: '.'),
        );

    test('guard: the call\'s abort signal stops the engine mid-stream', () async {
      final binding = FakeBinding(script: endless());
      final session = await runtime(binding).load(gguf.path, const OnDeviceLoadOptions());
      final abort = AbortController();
      final got = <OnDeviceChunk>[];
      final done = session
          .generate(ask('go', signal: abort.signal))
          .listen(got.add)
          .asFuture<void>();
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(got, isNotEmpty);
      abort.abort();
      await done;
      final count = got.length;
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(got, hasLength(count), reason: 'nothing is written after the stop');
      expect(binding.models.single.cancelled, 1);
      expect(binding.models.single.running, 0);
    });

    test('guard: cancelling the subscription stops the engine too', () async {
      final binding = FakeBinding(script: endless());
      final session = await runtime(binding).load(gguf.path, const OnDeviceLoadOptions());
      final sub = session.generate(ask('go')).listen((_) {});
      await Future<void>.delayed(const Duration(milliseconds: 10));
      await sub.cancel();
      await Future<void>.delayed(const Duration(milliseconds: 10));
      expect(binding.models.single.cancelled, 1);
      expect(binding.models.single.running, 0);
    });

    test('guard: a signal already aborted never reaches the engine', () async {
      final binding = FakeBinding();
      final session = await runtime(binding).load(gguf.path, const OnDeviceLoadOptions());
      final chunks = await session.generate(ask('go', signal: AbortSignal.aborted())).toList();
      expect(chunks, isEmpty);
      expect(binding.models.single.requests, isEmpty);
    });

    test('through the core: the run\'s stop is the call\'s error and the engine stops', () async {
      final binding = FakeBinding(script: endless());
      final model = await createOnDeviceModel(runtime(binding), gguf.path);
      final abort = AbortController();
      final parts = <StreamPart>[];
      final done = model
          .doStream(call('go', signal: abort.signal))
          .listen(parts.add)
          .asFuture<void>();
      await Future<void>.delayed(const Duration(milliseconds: 20));
      abort.abort();
      await expectLater(done, throwsA(isA<AbortError>()));
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(parts.whereType<TextDeltaPart>(), isNotEmpty);
      expect(binding.models.single.cancelled, 1);
      expect(binding.models.single.running, 0);
      // The model is still usable.
      binding.script = (_) => pieces(const ['ok']);
      expect((await model.doGenerate(call('again'))).text, 'ok');
    });
  });

  group('the unload', () {
    test('guard: the engine\'s model is freed, once', () async {
      final binding = FakeBinding();
      final session = await runtime(binding).load(gguf.path, const OnDeviceLoadOptions());
      await session.unload();
      await session.unload();
      expect(binding.models.single.disposed, 1);
      await expectLater(session.generate(ask('hi')).drain<void>(), throwsA(isA<StateError>()));
      expect(binding.models.single.requests, isEmpty);
    });

    test('guard: a generation under way is stopped before the model is freed', () async {
      final binding = FakeBinding(
        script: (_) => Stream.periodic(
          const Duration(milliseconds: 1),
          (_) => const LlamaBindingChunk(text: '.'),
        ),
      );
      final session = await runtime(binding).load(gguf.path, const OnDeviceLoadOptions());
      final model = binding.models.single;
      final running = session.generate(ask('go')).drain<void>();
      final queued = session.generate(ask('next')).drain<void>();
      await Future<void>.delayed(const Duration(milliseconds: 10));
      final unloading = session.unload();
      await expectLater(running, throwsA(isA<StateError>()));
      await expectLater(queued, throwsA(isA<StateError>()));
      await unloading;
      expect(model.log, ['start', 'cancelled', 'disposed']);
      expect(model.requests, hasLength(1), reason: 'the queued call never reached the engine');
    });

    test('the core\'s unload frees it, and the next call loads again', () async {
      final binding = FakeBinding();
      final model = await createOnDeviceModel(runtime(binding), gguf.path);
      await unloadOnDeviceModel(model);
      expect(model.loaded, isFalse);
      expect(binding.models.single.disposed, 1);
      expect((await model.doGenerate(call('hi'))).text, 'ok');
      expect(binding.models, hasLength(2));
    });

    test('guard: a load dropped while the engine starts the model frees it', () async {
      final binding = FakeBinding()..gate = Completer<void>();
      final abort = AbortController();
      final loading = runtime(
        binding,
      ).load(gguf.path, OnDeviceLoadOptions(abortSignal: abort.signal));
      // The file check is real I/O: wait until the engine has been asked.
      while (binding.models.isEmpty) {
        await Future<void>.delayed(const Duration(milliseconds: 1));
      }
      abort.abort();
      binding.gate!.complete();
      await expectLater(loading, throwsA(isA<AbortError>()));
      expect(binding.models.single.disposed, 1);
    });

    test('guard: a load dropped before the engine is asked never starts the model', () async {
      final binding = FakeBinding();
      await expectLater(
        runtime(binding).load(gguf.path, OnDeviceLoadOptions(abortSignal: AbortSignal.aborted())),
        throwsA(isA<AbortError>()),
      );
      expect(binding.models, isEmpty);
    });
  });

  group('the agent', () {
    test('runs its loop over the runtime, with a tool in prompted mode', () async {
      final calls = <Object?>[];
      var executorTurns = 0;
      final binding = FakeBinding(
        script: (request) {
          final system = request.messages.first.role == 'system' ? request.messages.first.text : '';
          if (system.contains('You are the PLANNER')) {
            return pieces([
              jsonEncode({
                'reply': '',
                'plan': ['Look the order up'],
              }),
            ]);
          }
          if (system.contains('You are the EXECUTOR')) {
            executorTurns += 1;
            return pieces([
              jsonEncode(
                executorTurns == 1
                    ? {
                        'reply': 'Looking it up.',
                        'actions': [
                          {
                            'tool': 'lookup_order',
                            'args': {'id': '42'},
                          },
                        ],
                      }
                    : {'reply': 'Order 42 has shipped.', 'actions': <Object>[]},
              ),
            ]);
          }
          return pieces(const ['Order 42 has shipped.']);
        },
      );
      final model = await createOnDeviceModel(runtime(binding), gguf.path);
      expect(selectToolMode(model, 'auto'), 'prompted');
      final agent = await createAgent(
        AgentConfig(
          model: model,
          tools: {
            'lookup_order': defineTool(
              description: 'Look up an order by id.',
              readOnly: true,
              inputSchema: const {
                'type': 'object',
                'properties': {
                  'id': {'type': 'string'},
                },
                'required': ['id'],
              },
              execute: (input, options) async {
                calls.add(input);
                return {'status': 'shipped'};
              },
            ),
          },
        ),
      );
      final result = await agent.run('Where is order 42?');
      expect(result.finalText, isNotEmpty);
      expect(calls, [
        {'id': '42'},
      ]);
      expect(binding.models.single.maxRunning, 1);
    });
  });
}
