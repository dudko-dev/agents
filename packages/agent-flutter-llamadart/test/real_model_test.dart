// THE REAL RUNTIME: llama.cpp (llamadart's native library, fetched by its build hook) running a
// real GGUF model on this machine's CPU, through this package and the Dart core. Skipped unless
// a model is named:
//
//   LLAMADART_TEST_MODEL_URL     an https address of a GGUF file (pinned to a revision)
//   LLAMADART_TEST_MODEL_SHA256  its SHA-256
//   LLAMADART_TEST_MODEL_DIR     where it is kept (the workflow caches this folder)
//   LLAMADART_TEST_MODEL         or: the path of a GGUF file that is already here
//   LLAMADART_TEST_REQUIRED=1    a missing model is a failure, not a skip (CI sets it)
//   LLAMADART_TEST_REPORT        a Markdown file the run's facts are written to
//
// It asserts MECHANICS only - pieces were streamed, the counts are the engine's, a stop stopped
// the engine, a schema held the answer to JSON, the agent's loop finished, the unload gave the
// memory back - and never wording: what a 360M model says is not a contract. Whether it drove
// the tool is REPORTED, not asserted.

@Timeout(Duration(minutes: 20))
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter_llamadart/dudko_agent_flutter_llamadart.dart';
import 'package:test/test.dart';

final _env = Platform.environment;
final _report = <String>[];

void note(String line) {
  _report.add(line);
  // ignore: avoid_print
  print('[real-model] $line');
}

String oneLine(String text, [int max = 160]) {
  final flat = text.replaceAll(RegExp(r'\s+'), ' ').trim();
  return flat.length > max ? '${flat.substring(0, max)}…' : flat;
}

String seconds(Stopwatch watch) => '${(watch.elapsedMilliseconds / 1000).toStringAsFixed(1)} s';

int megabytes(int bytes) => (bytes / (1024 * 1024)).round();

void main() {
  final url = _env['LLAMADART_TEST_MODEL_URL'] ?? '';
  final file = _env['LLAMADART_TEST_MODEL'] ?? '';
  final required = _env['LLAMADART_TEST_REQUIRED'] == '1';

  if (url.isEmpty && file.isEmpty) {
    test('a real model', () {
      if (required) fail('LLAMADART_TEST_REQUIRED is set and no model is named.');
    }, skip: required ? false : 'no model named (LLAMADART_TEST_MODEL_URL / LLAMADART_TEST_MODEL)');
    return;
  }

  late LlamadartRuntime runtime;
  late OnDeviceLanguageModel model;
  const modelId = 'test-model';

  setUpAll(() async {
    final dir =
        _env['LLAMADART_TEST_MODEL_DIR'] ?? Directory.systemTemp.createTempSync('gguf-').path;
    runtime = LlamadartRuntime(
      models: {
        modelId: url.isEmpty
            ? LlamaModelSource.file(file)
            : LlamaModelSource.url(Uri.parse(url), sha256: _env['LLAMADART_TEST_MODEL_SHA256']),
      },
      download: url.isEmpty
          ? null
          : ModelDownloadPolicy(
              directory: dir,
              maxBytes: 1024 * 1024 * 1024,
              // The hub and the CDN its `resolve` address redirects to.
              allowedHosts: const {'huggingface.co', '*.huggingface.co', '*.hf.co'},
            ),
      // The runner has no GPU: the CPU, said outright.
      settings: const LlamaRuntimeSettings(gpuLayers: 0),
    );
    note(
      'Machine: ${Platform.operatingSystem} ${Platform.version.split(' ').first}, '
      '${Platform.numberOfProcessors} processors',
    );
    note('Model: ${url.isEmpty ? file : url}');
  });

  tearDownAll(() async {
    final path = _env['LLAMADART_TEST_REPORT'];
    if (path != null && path.isNotEmpty) {
      File(path).writeAsStringSync('${_report.map((l) => '- $l').join('\n')}\n');
    }
  });

  ModelCallOptions call(String text, {int? max, AbortSignal? signal, JsonResponseFormat? format}) =>
      ModelCallOptions(
        messages: [ModelMessage.user(text)],
        maxOutputTokens: max,
        temperature: 0,
        abortSignal: signal,
        responseFormat: format,
      );

  test('the model is fetched under the policy (or found), and loaded with its progress', () async {
    final watch = Stopwatch()..start();
    final seen = <OnDeviceLoadProgress>[];
    var downloadTicks = 0;
    model = await createOnDeviceModel(
      runtime,
      modelId,
      contextWindowTokens: 4096,
      onProgress: (r) {
        seen.add(r);
        if (r.text.startsWith('Downloading')) downloadTicks += 1;
      },
    );
    expect(model.loaded, isTrue);
    expect(seen.last.progress, 1);
    final shares = [for (final r in seen) r.progress];
    expect(shares, orderedEquals([...shares]..sort()), reason: 'the bar never goes back');
    expect(model.contextWindowTokens, 4096, reason: 'the engine runs the window it was asked for');
    expect(contextWindowOf(model), 4096);
    expect(selectToolMode(model), 'prompted');
    note(
      'Load: ${seconds(watch)} ($downloadTicks download progress reports'
      '${downloadTicks > 1 ? ': the file came through this package\'s guarded download' : ': the file was already in the cache'}), '
      'window ${model.contextWindowTokens} tokens, RSS ${megabytes(ProcessInfo.currentRss)} MB',
    );
  });

  test('a plain generation is streamed, with the engine\'s own token counts', () async {
    final watch = Stopwatch()..start();
    final deltas = <String>[];
    int? firstMs;
    FinishPart? finish;
    await for (final part in model.doStream(call('Write two sentences about the sea.', max: 64))) {
      if (part is TextDeltaPart) {
        firstMs ??= watch.elapsedMilliseconds;
        deltas.add(part.text);
      } else if (part is FinishPart) {
        finish = part;
      }
    }
    final text = deltas.join();
    expect(text.trim(), isNotEmpty);
    expect(deltas.length, greaterThan(1), reason: 'the answer came in pieces, not at once');
    expect(finish, isNotNull);
    expect(finish!.finishReason, anyOf('stop', 'length'));
    expect(finish.usage.inputTokens, greaterThan(0));
    expect(finish.usage.outputTokens, inInclusiveRange(1, 64));
    final rate = finish.usage.outputTokens / (watch.elapsedMilliseconds / 1000);
    note(
      'Plain generation: ${deltas.length} pieces, ${finish.usage.inputTokens} prompt + '
      '${finish.usage.outputTokens} output tokens in ${seconds(watch)} '
      '(first piece after $firstMs ms, ${rate.toStringAsFixed(1)} tokens/s), '
      'finish "${finish.finishReason}": "${oneLine(text)}"',
    );
  });

  test('a stop mid-stream stops the engine, and the next call runs', () async {
    final abort = AbortController();
    final watch = Stopwatch()..start();
    var pieces = 0;
    int? stoppedAfterMs;
    Object? error;
    final done = Completer<void>();
    model
        .doStream(
          call('Count from 1 to 1000, one number per line.', max: 2000, signal: abort.signal),
        )
        .listen(
          (part) {
            if (part is! TextDeltaPart) return;
            pieces += 1;
            if (pieces == 3) {
              stoppedAfterMs = watch.elapsedMilliseconds;
              abort.abort();
            }
          },
          onError: (Object e) {
            error = e;
            if (!done.isCompleted) done.complete();
          },
          onDone: () {
            if (!done.isCompleted) done.complete();
          },
        );
    await done.future;
    final endedMs = watch.elapsedMilliseconds;
    expect(stoppedAfterMs, isNotNull, reason: 'the model wrote at least three pieces');
    expect(error, isA<AbortError>());
    final atStop = pieces;
    // The engine holds one context: a call right after the stop runs only once the stopped
    // generation has let go of it - and it must be this call's own answer, promptly.
    final next = Stopwatch()..start();
    final after = await model.doGenerate(call('Say OK.', max: 8));
    expect(after.usage.outputTokens, inInclusiveRange(1, 8));
    expect(pieces, atStop, reason: 'nothing was written after the stop');
    expect(
      next.elapsed,
      lessThan(const Duration(seconds: 30)),
      reason: 'a generation of 2000 tokens was not left running under it',
    );
    note(
      'Stop: aborted at piece 3 ($stoppedAfterMs ms), the stream ended ${endedMs - stoppedAfterMs!} ms '
      'later with ${error.runtimeType}; the next call answered in ${seconds(next)} '
      '(${after.usage.outputTokens} tokens)',
    );
  });

  test('a JSON schema holds the answer to its shape (grammar)', () async {
    final watch = Stopwatch()..start();
    final result = await model.doGenerate(
      call(
        'Is the sea made of water? Answer in JSON.',
        max: 64,
        format: const JsonResponseFormat(
          schema: {
            'type': 'object',
            'properties': {
              'answer': {'type': 'boolean'},
            },
            'required': ['answer'],
            'additionalProperties': false,
          },
        ),
      ),
    );
    final decoded = jsonDecode(result.text);
    expect(decoded, isA<Map<String, Object?>>());
    expect((decoded as Map)['answer'], isA<bool>());
    expect(decoded.keys, ['answer']);
    note('Schema: ${oneLine(result.text)} in ${seconds(watch)}');
  });

  test('the agent\'s loop runs over it, with one tool in prompted mode', () async {
    final calls = <Object?>[];
    final events = <String, int>{};
    final toolEvents = <String>[];
    final agent = await createAgent(
      AgentConfig(
        model: model,
        maxIterations: 4,
        maxStepsPerTask: 3,
        maxPlanSteps: 3,
        temperature: 0,
        tools: {
          'get_weather': defineTool(
            description: 'Get the current weather in a city.',
            readOnly: true,
            inputSchema: const {
              'type': 'object',
              'properties': {
                'city': {'type': 'string'},
              },
              'required': ['city'],
            },
            execute: (input, options) async {
              calls.add(input);
              return {'city': 'Lisbon', 'temperature_c': 21, 'sky': 'clear'};
            },
          ),
        },
      ),
    );
    final watch = Stopwatch()..start();
    final result = await agent.run(
      'What is the weather in Lisbon right now? Use the get_weather tool.',
      RunOptions(
        onEvent: (event) {
          events[event.type] = (events[event.type] ?? 0) + 1;
          if (event is StepToolCallEvent) {
            toolEvents.add('${event.name} ${jsonEncode(event.input)}');
          }
        },
      ),
    );
    // Mechanics: the run went from its start to its end over the real model, and the model
    // wrote something at every stage it was asked.
    expect(events['run.start'], 1);
    expect(events['final'], 1);
    expect(events['error'], isNull);
    expect(result.stopped, isFalse);
    expect(result.usage.inputTokens, greaterThan(0));
    expect(result.usage.outputTokens, greaterThan(0));
    expect(result.steps, greaterThan(0));
    expect(selectToolMode(model, 'auto'), 'prompted');
    note(
      'Agent loop: finished in ${seconds(watch)} - ${result.plan.steps.length} plan steps, '
      '${result.steps} executed, ${result.usage.inputTokens} input + '
      '${result.usage.outputTokens} output tokens; events ${jsonEncode(events)}',
    );
    note(
      'Agent loop, the tool: ${calls.isEmpty ? 'NOT driven by the model in this run' : 'driven ${calls.length} time(s)'}'
      '${toolEvents.isEmpty ? '' : ' - ${toolEvents.join('; ')}'} '
      '(reported, not asserted: a 360M model calling a tool is a coin flip)',
    );
    note('Agent loop, the answer: "${oneLine(result.finalText, 240)}"');
  });

  test('the unload gives the memory back, and the model loads again on its next use', () async {
    final before = ProcessInfo.currentRss;
    await unloadOnDeviceModel(model);
    expect(model.loaded, isFalse);
    // The engine's pages go back to the system.
    await Future<void>.delayed(const Duration(milliseconds: 500));
    final after = ProcessInfo.currentRss;
    note('Unload: RSS ${megabytes(before)} MB -> ${megabytes(after)} MB');
    expect(
      before - after,
      greaterThan(64 * 1024 * 1024),
      reason: 'a model of hundreds of megabytes left the process',
    );
    final watch = Stopwatch()..start();
    final again = await model.doGenerate(call('Say OK.', max: 8));
    expect(model.loaded, isTrue);
    expect(again.usage.outputTokens, greaterThan(0));
    note('Reload on the next call: ${seconds(watch)}');
    await unloadOnDeviceModel(model);
    expect(model.loaded, isFalse);
  });
}
